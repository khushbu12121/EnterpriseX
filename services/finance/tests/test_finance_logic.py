from datetime import date
from decimal import Decimal as D

import pytest
from pydantic import ValidationError

from app.finance import JournalValidationRequest, ReconciliationRequest, TaxRequest, calculate_tax, reconcile, validate_journal


def jr(lines, **kw):
    return JournalValidationRequest(lines=lines, **kw)


class TestJournalValidation:
    def test_balanced_entry_is_valid(self):
        r = validate_journal(jr([{"account_code": "5200", "debit": "1000.50"}, {"account_code": "1100", "credit": "1000.50"}]))
        assert r.valid and r.total_debit == D("1000.50") and r.difference == D("0.00")

    def test_unbalanced_entry_is_rejected(self):
        r = validate_journal(jr([{"account_code": "5200", "debit": "100"}, {"account_code": "1100", "credit": "90"}]))
        assert not r.valid
        assert r.difference == D("10.00")
        assert any("Unbalanced" in e for e in r.errors)

    def test_single_line_and_double_sided_lines_rejected(self):
        assert not validate_journal(jr([{"account_code": "5200", "debit": "1"}])).valid
        r = validate_journal(jr([{"account_code": "5200", "debit": "5", "credit": "5"}, {"account_code": "1100", "credit": "0"}]))
        assert any("both a debit and a credit" in e for e in r.errors)

    def test_unknown_account_flagged(self):
        r = validate_journal(jr([{"account_code": "5200", "debit": "1"}, {"account_code": "7777", "credit": "1"}], known_accounts=["5200", "1100"]))
        assert r.errors == ["Line 2: unknown account 7777"]

    def test_decimal_precision_no_float_drift(self):
        r = validate_journal(jr([{"account_code": "1000", "debit": "0.10"}, {"account_code": "1001", "debit": "0.20"}, {"account_code": "1002", "credit": "0.30"}]))
        assert r.valid

    def test_input_validation(self):
        with pytest.raises(ValidationError):
            jr([{"account_code": "12", "debit": "1"}])
        with pytest.raises(ValidationError):
            jr([{"account_code": "1200", "debit": "-1"}])
        with pytest.raises(ValidationError):
            jr([])


class TestTax:
    def test_intra_state_split_cgst_sgst(self):
        r = calculate_tax(TaxRequest(supply_type="INTRA_STATE", lines=[{"description": "Sensor", "quantity": 4, "unit_price": "1150", "tax_rate": 18}]))
        assert r.taxable_total == D("4600.00") and r.cgst_total == D("414.00") and r.sgst_total == D("414.00") and r.igst_total == D("0.00")
        assert r.grand_total == D("5428.00")

    def test_inter_state_igst_derived_from_state_codes(self):
        r = calculate_tax(TaxRequest(seller_state_code="27", buyer_state_code="29", lines=[{"description": "PCB", "quantity": 2, "unit_price": "1890", "tax_rate": 18}]))
        assert r.supply_type == "INTER_STATE" and r.igst_total == D("680.40") and r.cgst_total == D("0.00")

    def test_odd_paisa_split_keeps_total_exact(self):
        r = calculate_tax(TaxRequest(supply_type="INTRA_STATE", lines=[{"description": "x", "quantity": 1, "unit_price": "0.55", "tax_rate": 18}]))
        line = r.lines[0]
        assert line.total_tax == D("0.10") and line.cgst + line.sgst == line.total_tax

    def test_inclusive_pricing_back_calculates(self):
        r = calculate_tax(TaxRequest(supply_type="INTRA_STATE", price_mode="INCLUSIVE", lines=[{"description": "Retail", "quantity": 1, "unit_price": "118", "tax_rate": 18}]))
        assert r.taxable_total == D("100.00") and r.tax_total == D("18.00") and r.grand_total == D("118.00")

    def test_discount_and_multi_rate_summary(self):
        r = calculate_tax(TaxRequest(supply_type="INTER_STATE", lines=[
            {"description": "Box", "quantity": 100, "unit_price": "42", "tax_rate": 12, "discount_pct": 10},
            {"description": "Drill", "quantity": 1, "unit_price": "5400", "tax_rate": 18}]))
        assert [b["rate"] for b in r.by_rate] == [D("12.00"), D("18.00")]
        assert r.by_rate[0]["taxable_value"] == D("3780.00") and r.by_rate[0]["tax"] == D("453.60")

    def test_invoice_level_rounding_differs_from_line_rounding(self):
        lines = [{"description": f"i{i}", "quantity": 1, "unit_price": "0.33", "tax_rate": 5} for i in range(10)]
        line_r = calculate_tax(TaxRequest(supply_type="INTER_STATE", rounding="LINE", lines=lines))
        inv_r = calculate_tax(TaxRequest(supply_type="INTER_STATE", rounding="INVOICE", lines=lines))
        assert line_r.tax_total == D("0.20") and inv_r.tax_total == D("0.17")

    def test_disallowed_rate_and_missing_supply_info(self):
        with pytest.raises(ValueError, match="not an allowed rate"):
            calculate_tax(TaxRequest(supply_type="INTRA_STATE", lines=[{"description": "x", "quantity": 1, "unit_price": "1", "tax_rate": 7}]))
        with pytest.raises(ValidationError):
            TaxRequest(lines=[{"description": "x", "quantity": 1, "unit_price": "1", "tax_rate": 18}])
        # configurable slabs
        r = calculate_tax(TaxRequest(supply_type="INTRA_STATE", allowed_rates=["7"], lines=[{"description": "x", "quantity": 1, "unit_price": "100", "tax_rate": 7}]))
        assert r.tax_total == D("7.00")

    def test_deterministic(self):
        req = TaxRequest(supply_type="INTRA_STATE", lines=[{"description": "a", "quantity": "3", "unit_price": "33.33", "tax_rate": 18}])
        assert calculate_tax(req).model_dump() == calculate_tax(req).model_dump()


class TestReconciliation:
    def test_reference_then_amount_date_matching(self):
        r = reconcile(ReconciliationRequest(
            statement=[{"id": "S1", "date": date(2026, 11, 3), "amount": "15222", "reference": "utr-otc-1"},
                       {"id": "S2", "date": date(2026, 11, 5), "amount": "-24604"},
                       {"id": "S3", "date": date(2026, 11, 9), "amount": "500"}],
            book=[{"id": "PAY-1", "date": date(2026, 11, 2), "amount": "15222", "reference": "UTR-OTC-1"},
                  {"id": "PAY-2", "date": date(2026, 11, 3), "amount": "-24604"},
                  {"id": "PAY-3", "date": date(2026, 11, 20), "amount": "750"}],
        ))
        assert [(m["statement_id"], m["book_id"], m["rule"]) for m in r.matched] == [("S1", "PAY-1", "REFERENCE"), ("S2", "PAY-2", "AMOUNT_DATE")]
        assert [s.id for s in r.unmatched_statement] == ["S3"] and [b.id for b in r.unmatched_book] == ["PAY-3"]
        assert r.difference == D("-250.00")

    def test_date_tolerance_respected_and_one_to_one(self):
        r = reconcile(ReconciliationRequest(date_tolerance_days=1,
            statement=[{"id": "S1", "date": date(2026, 1, 10), "amount": "100"}, {"id": "S2", "date": date(2026, 1, 10), "amount": "100"}],
            book=[{"id": "B1", "date": date(2026, 1, 11), "amount": "100"}, {"id": "B2", "date": date(2026, 1, 15), "amount": "100"}]))
        assert len(r.matched) == 1 and r.matched[0]["book_id"] == "B1"
