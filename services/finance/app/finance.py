"""Pure finance computations (no I/O) — journal validation, configurable GST, reconciliation.

All money math uses Decimal with ROUND_HALF_UP to 2 dp so results are deterministic.
"""
from __future__ import annotations

from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from enum import Enum

from pydantic import BaseModel, Field, field_validator, model_validator

CENT = Decimal("0.01")


def money(v: Decimal | int | float | str) -> Decimal:
    return Decimal(str(v)).quantize(CENT, rounding=ROUND_HALF_UP)


# ───────────────────────── Journal validation ─────────────────────────

class JournalLine(BaseModel):
    account_code: str = Field(pattern=r"^\d{4}$")
    debit: Decimal = Field(default=Decimal("0"), ge=0, max_digits=14, decimal_places=2)
    credit: Decimal = Field(default=Decimal("0"), ge=0, max_digits=14, decimal_places=2)
    memo: str | None = Field(default=None, max_length=200)


class JournalValidationRequest(BaseModel):
    entry_date: date | None = None
    description: str | None = Field(default=None, max_length=300)
    lines: list[JournalLine] = Field(min_length=1, max_length=500)
    known_accounts: list[str] | None = Field(default=None, description="Optional chart of accounts codes to validate against")


class JournalValidationResult(BaseModel):
    valid: bool
    total_debit: Decimal
    total_credit: Decimal
    difference: Decimal
    line_count: int
    errors: list[str]


def validate_journal(req: JournalValidationRequest) -> JournalValidationResult:
    errors: list[str] = []
    non_zero = [ln for ln in req.lines if ln.debit != 0 or ln.credit != 0]
    for i, ln in enumerate(req.lines, start=1):
        if ln.debit > 0 and ln.credit > 0:
            errors.append(f"Line {i}: a line cannot carry both a debit and a credit")
        if ln.debit == 0 and ln.credit == 0:
            errors.append(f"Line {i}: zero-value line")
        if req.known_accounts is not None and ln.account_code not in req.known_accounts:
            errors.append(f"Line {i}: unknown account {ln.account_code}")
    if len(non_zero) < 2:
        errors.append("A journal entry needs at least two non-zero lines")
    td = money(sum((ln.debit for ln in req.lines), Decimal(0)))
    tc = money(sum((ln.credit for ln in req.lines), Decimal(0)))
    if td != tc:
        errors.append(f"Unbalanced: total debit {td} != total credit {tc}")
    return JournalValidationResult(valid=not errors, total_debit=td, total_credit=tc, difference=money(td - tc), line_count=len(req.lines), errors=errors)


# ───────────────────────── Configurable GST calculation ─────────────────────────

class SupplyType(str, Enum):
    INTRA_STATE = "INTRA_STATE"  # CGST + SGST split
    INTER_STATE = "INTER_STATE"  # IGST


class PriceMode(str, Enum):
    EXCLUSIVE = "EXCLUSIVE"
    INCLUSIVE = "INCLUSIVE"


class RoundingMode(str, Enum):
    LINE = "LINE"        # round tax on each line
    INVOICE = "INVOICE"  # accumulate unrounded, round once per rate


DEFAULT_GST_RATES = [Decimal(x) for x in ("0", "5", "12", "18", "28")]


class TaxLine(BaseModel):
    description: str = Field(min_length=1, max_length=200)
    quantity: Decimal = Field(gt=0, max_digits=12, decimal_places=3)
    unit_price: Decimal = Field(ge=0, max_digits=14, decimal_places=2)
    tax_rate: Decimal = Field(ge=0, le=100)
    discount_pct: Decimal = Field(default=Decimal("0"), ge=0, le=100)


class TaxRequest(BaseModel):
    supply_type: SupplyType | None = None
    seller_state_code: str | None = Field(default=None, pattern=r"^\d{2}$")
    buyer_state_code: str | None = Field(default=None, pattern=r"^\d{2}$")
    price_mode: PriceMode = PriceMode.EXCLUSIVE
    rounding: RoundingMode = RoundingMode.LINE
    allowed_rates: list[Decimal] = Field(default_factory=lambda: list(DEFAULT_GST_RATES))
    lines: list[TaxLine] = Field(min_length=1, max_length=1000)

    @model_validator(mode="after")
    def _supply(self):
        if self.supply_type is None:
            if not (self.seller_state_code and self.buyer_state_code):
                raise ValueError("Provide supply_type or both seller_state_code and buyer_state_code")
            self.supply_type = SupplyType.INTRA_STATE if self.seller_state_code == self.buyer_state_code else SupplyType.INTER_STATE
        return self

    @field_validator("allowed_rates")
    @classmethod
    def _rates(cls, v: list[Decimal]):
        if not v:
            raise ValueError("allowed_rates cannot be empty")
        return v


class TaxLineResult(BaseModel):
    description: str
    taxable_value: Decimal
    tax_rate: Decimal
    cgst: Decimal
    sgst: Decimal
    igst: Decimal
    total_tax: Decimal
    line_total: Decimal


class TaxResult(BaseModel):
    supply_type: SupplyType
    price_mode: PriceMode
    lines: list[TaxLineResult]
    by_rate: list[dict]
    taxable_total: Decimal
    cgst_total: Decimal
    sgst_total: Decimal
    igst_total: Decimal
    tax_total: Decimal
    grand_total: Decimal


def _split(tax: Decimal, supply: SupplyType) -> tuple[Decimal, Decimal, Decimal]:
    if supply == SupplyType.INTER_STATE:
        return Decimal("0.00"), Decimal("0.00"), money(tax)
    half = money(tax / 2)
    return half, money(tax - half), Decimal("0.00")  # remainder paisa goes to SGST so cgst+sgst == tax exactly


def calculate_tax(req: TaxRequest) -> TaxResult:
    allowed = {money(r) for r in req.allowed_rates}
    results: list[TaxLineResult] = []
    raw_by_rate: dict[Decimal, list[Decimal]] = {}
    for i, ln in enumerate(req.lines, start=1):
        if money(ln.tax_rate) not in allowed:
            raise ValueError(f"Line {i}: tax rate {ln.tax_rate}% is not an allowed rate {sorted(allowed)}")
        gross = ln.quantity * ln.unit_price * (Decimal(1) - ln.discount_pct / 100)
        if req.price_mode == PriceMode.INCLUSIVE:
            taxable_raw = gross / (Decimal(1) + ln.tax_rate / 100)
        else:
            taxable_raw = gross
        taxable = money(taxable_raw)
        tax_raw = taxable * ln.tax_rate / 100
        raw_by_rate.setdefault(money(ln.tax_rate), []).append(tax_raw)
        tax = money(tax_raw)
        if req.price_mode == PriceMode.INCLUSIVE:  # inclusive: total must equal the price paid
            tax = money(money(gross) - taxable)
        c, s, ig = _split(tax, req.supply_type)  # type: ignore[arg-type]
        results.append(TaxLineResult(description=ln.description, taxable_value=taxable, tax_rate=money(ln.tax_rate), cgst=c, sgst=s, igst=ig,
                                     total_tax=tax, line_total=money(taxable + tax)))
    by_rate = []
    for rate in sorted({r.tax_rate for r in results}):
        rows = [r for r in results if r.tax_rate == rate]
        taxable = money(sum((r.taxable_value for r in rows), Decimal(0)))
        tax = money(sum(raw_by_rate[rate], Decimal(0))) if req.rounding == RoundingMode.INVOICE and req.price_mode == PriceMode.EXCLUSIVE \
            else money(sum((r.total_tax for r in rows), Decimal(0)))
        c, s, ig = _split(tax, req.supply_type)  # type: ignore[arg-type]
        by_rate.append({"rate": rate, "taxable_value": taxable, "cgst": c, "sgst": s, "igst": ig, "tax": tax})
    taxable_total = money(sum((b["taxable_value"] for b in by_rate), Decimal(0)))
    cgst = money(sum((b["cgst"] for b in by_rate), Decimal(0)))
    sgst = money(sum((b["sgst"] for b in by_rate), Decimal(0)))
    igst = money(sum((b["igst"] for b in by_rate), Decimal(0)))
    tax_total = money(cgst + sgst + igst)
    return TaxResult(supply_type=req.supply_type, price_mode=req.price_mode, lines=results, by_rate=by_rate,  # type: ignore[arg-type]
                     taxable_total=taxable_total, cgst_total=cgst, sgst_total=sgst, igst_total=igst, tax_total=tax_total,
                     grand_total=money(taxable_total + tax_total))


# ───────────────────────── Bank reconciliation ─────────────────────────

class StatementLine(BaseModel):
    id: str = Field(min_length=1, max_length=60)
    date: date
    amount: Decimal = Field(max_digits=14, decimal_places=2)
    reference: str | None = Field(default=None, max_length=60)


class ReconciliationRequest(BaseModel):
    statement: list[StatementLine] = Field(max_length=5000)
    book: list[StatementLine] = Field(max_length=5000)
    date_tolerance_days: int = Field(default=3, ge=0, le=31)


class ReconciliationResult(BaseModel):
    matched: list[dict]
    unmatched_statement: list[StatementLine]
    unmatched_book: list[StatementLine]
    statement_total: Decimal
    book_total: Decimal
    difference: Decimal
    match_rate: float


def reconcile(req: ReconciliationRequest) -> ReconciliationResult:
    """Two-pass deterministic matching: (1) reference + amount, (2) amount + date within tolerance (closest date wins)."""
    stmt = sorted(req.statement, key=lambda s: (s.date, s.id))
    book = sorted(req.book, key=lambda b: (b.date, b.id))
    used_book: set[str] = set()
    matched: list[dict] = []
    remaining: list[StatementLine] = []
    for s in stmt:
        hit = next((b for b in book if b.id not in used_book and s.reference and b.reference
                    and s.reference.strip().upper() == b.reference.strip().upper() and money(s.amount) == money(b.amount)), None)
        if hit:
            used_book.add(hit.id)
            matched.append({"statement_id": s.id, "book_id": hit.id, "amount": money(s.amount), "rule": "REFERENCE"})
        else:
            remaining.append(s)
    unmatched_statement: list[StatementLine] = []
    for s in remaining:
        candidates = [b for b in book if b.id not in used_book and money(b.amount) == money(s.amount)
                      and abs((b.date - s.date).days) <= req.date_tolerance_days]
        if candidates:
            best = min(candidates, key=lambda b: (abs((b.date - s.date).days), b.id))
            used_book.add(best.id)
            matched.append({"statement_id": s.id, "book_id": best.id, "amount": money(s.amount), "rule": "AMOUNT_DATE"})
        else:
            unmatched_statement.append(s)
    unmatched_book = [b for b in book if b.id not in used_book]
    st = money(sum((s.amount for s in req.statement), Decimal(0)))
    bt = money(sum((b.amount for b in req.book), Decimal(0)))
    total = max(len(req.statement), 1)
    return ReconciliationResult(matched=matched, unmatched_statement=unmatched_statement, unmatched_book=unmatched_book,
                                statement_total=st, book_total=bt, difference=money(st - bt), match_rate=round(len(matched) / total, 4))
