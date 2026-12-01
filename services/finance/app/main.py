"""EnterpriseX Finance & Analytics Service (FastAPI).

Bounded responsibility: finance processing (journal validation, configurable GST, reconciliation,
financial summaries/exports) and consolidated read-only business reporting over the shared PostgreSQL
system of record. It never writes business data — the Express API owns all writes.
"""
from __future__ import annotations

import logging
import time
import uuid
from contextlib import asynccontextmanager
from datetime import date, timedelta
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, PlainTextResponse

from . import reports
from .auth import FINANCE_ROLES, REPORT_ROLES, Principal, require_roles
from .config import settings
from .db import close_pool, ping
from .finance import (
    JournalValidationRequest,
    JournalValidationResult,
    ReconciliationRequest,
    ReconciliationResult,
    TaxRequest,
    TaxResult,
    calculate_tax,
    reconcile,
    validate_journal,
)

logging.basicConfig(level=logging.INFO, format='{"ts":"%(asctime)s","level":"%(levelname)s","service":"enterprisex-finance","msg":%(message)s}')
log = logging.getLogger("finance")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    yield
    close_pool()  # graceful shutdown


app = FastAPI(
    title="EnterpriseX Finance & Analytics Service",
    version="1.0.0",
    description="Journal validation, configurable GST, reconciliation and consolidated ERP reporting. Read-only over the ERP database.",
    lifespan=lifespan,
)
app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins, allow_methods=["GET", "POST"], allow_headers=["*"],
                   expose_headers=["x-request-id", "content-disposition"])


@app.middleware("http")
async def request_context(request: Request, call_next):
    rid = request.headers.get("x-request-id") or str(uuid.uuid4())
    request.state.request_id = rid
    started = time.perf_counter()
    response = await call_next(request)
    response.headers["x-request-id"] = rid
    log.info('"%s %s -> %s in %.1fms rid=%s"', request.method, request.url.path, response.status_code, (time.perf_counter() - started) * 1000, rid)
    return response


def _err(request: Request, status: int, code: str, message: str, details=None):
    body = {"success": False, "error": {"code": code, "message": message}, "requestId": getattr(request.state, "request_id", None)}
    if details is not None:
        body["error"]["details"] = details
    return JSONResponse(status_code=status, content=body)


@app.exception_handler(HTTPException)
async def http_exc(request: Request, exc: HTTPException):
    if isinstance(exc.detail, dict):
        return _err(request, exc.status_code, exc.detail.get("code", "ERROR"), exc.detail.get("message", ""))
    return _err(request, exc.status_code, "ERROR", str(exc.detail))


@app.exception_handler(RequestValidationError)
async def validation_exc(request: Request, exc: RequestValidationError):
    details = [{"path": ".".join(str(p) for p in e["loc"][1:]), "message": e["msg"]} for e in exc.errors()]
    return _err(request, 422, "VALIDATION_ERROR", "Invalid request data", details)


@app.exception_handler(ValueError)
async def value_exc(request: Request, exc: ValueError):
    return _err(request, 422, "VALIDATION_ERROR", str(exc))


@app.exception_handler(Exception)
async def unhandled(request: Request, exc: Exception):
    log.error('"unhandled %s rid=%s"', type(exc).__name__, getattr(request.state, "request_id", None))
    return _err(request, 500, "INTERNAL_ERROR", "An unexpected error occurred")


ReportUser = Annotated[Principal, Depends(require_roles(REPORT_ROLES))]
FinanceUser = Annotated[Principal, Depends(require_roles(FINANCE_ROLES))]
Fmt = Annotated[Literal["json", "csv"], Query()]


def _respond(result: dict, fmt: str):
    if fmt == "csv":
        return PlainTextResponse(reports.to_csv(result["rows"]), media_type="text/csv",
                                 headers={"content-disposition": f'attachment; filename="{result["report"]}.csv"'})
    return {"success": True, "data": result}


def _range(date_from: date | None, date_to: date | None) -> tuple[date, date]:
    t = date_to or date.today()
    f = date_from or (t - timedelta(days=365))
    if f > t:
        raise HTTPException(422, detail={"code": "VALIDATION_ERROR", "message": "'from' must be on or before 'to'"})
    if (t - f).days > 3660:
        raise HTTPException(422, detail={"code": "VALIDATION_ERROR", "message": "Date range may not exceed 10 years"})
    return f, t


# ───────── Health ─────────
@app.get("/health", tags=["health"])
def health():
    return {"status": "ok", "service": "enterprisex-finance"}


@app.get("/ready", tags=["health"])
def ready():
    if not ping():
        return JSONResponse(status_code=503, content={"status": "not_ready", "database": "down"})
    return {"status": "ready", "database": "up"}


# ───────── Finance processing ─────────
@app.post("/finance/journal/validate", response_model=JournalValidationResult, tags=["finance"])
def journal_validate(body: JournalValidationRequest, _: FinanceUser):
    """Validate a proposed journal (Σdebit = Σcredit, ≥2 lines, one side per line, optional known-account check)."""
    return validate_journal(body)


@app.post("/finance/tax/calculate", response_model=TaxResult, tags=["finance"])
def tax_calculate(body: TaxRequest, _: ReportUser):
    """Configurable GST: intra-state CGST+SGST vs inter-state IGST, inclusive/exclusive prices, line/invoice rounding, allowed rate slabs."""
    return calculate_tax(body)


@app.post("/finance/reconcile", response_model=ReconciliationResult, tags=["finance"])
def bank_reconcile(body: ReconciliationRequest, _: FinanceUser):
    """Match bank statement lines to book entries (reference+amount, then amount+date tolerance)."""
    return reconcile(body)


@app.get("/finance/reconciliation/inventory", tags=["finance"])
def recon_inventory(_: FinanceUser):
    return {"success": True, "data": reports.inventory_reconciliation()}


@app.get("/finance/reconciliation/subledgers", tags=["finance"])
def recon_subledgers(_: FinanceUser):
    return {"success": True, "data": reports.subledger_reconciliation()}


@app.get("/finance/summary", tags=["finance"])
def fin_summary(_: FinanceUser, date_from: Annotated[date | None, Query(alias="from")] = None, date_to: Annotated[date | None, Query(alias="to")] = None):
    return {"success": True, "data": reports.financial_summary(date_from, date_to)}


@app.get("/finance/trial-balance", tags=["finance"])
def fin_tb(_: FinanceUser, format: Fmt = "json", date_from: Annotated[date | None, Query(alias="from")] = None, date_to: Annotated[date | None, Query(alias="to")] = None):
    return _respond(reports.trial_balance(date_from, date_to), format)


# ───────── Business reporting ─────────
@app.get("/reports/summary", tags=["reports"])
def rpt_summary(_: ReportUser):
    return {"success": True, "data": reports.business_summary()}


@app.get("/reports/sales", tags=["reports"])
def rpt_sales(_: ReportUser, group_by: Literal["day", "month", "product", "customer"] = "month", format: Fmt = "json",
              date_from: Annotated[date | None, Query(alias="from")] = None, date_to: Annotated[date | None, Query(alias="to")] = None):
    f, t = _range(date_from, date_to)
    return _respond(reports.sales(f, t, group_by), format)


@app.get("/reports/purchases", tags=["reports"])
def rpt_purchases(_: ReportUser, group_by: Literal["month", "vendor", "product"] = "month", format: Fmt = "json",
                  date_from: Annotated[date | None, Query(alias="from")] = None, date_to: Annotated[date | None, Query(alias="to")] = None):
    f, t = _range(date_from, date_to)
    return _respond(reports.purchases(f, t, group_by), format)


@app.get("/reports/inventory-valuation", tags=["reports"])
def rpt_inventory(_: ReportUser, format: Fmt = "json", warehouse: Annotated[str | None, Query(pattern=r"^[A-Z0-9-]{2,20}$")] = None):
    return _respond(reports.inventory_valuation(warehouse), format)


@app.get("/reports/stock-movements", tags=["reports"])
def rpt_movements(_: ReportUser, format: Fmt = "json", date_from: Annotated[date | None, Query(alias="from")] = None,
                  date_to: Annotated[date | None, Query(alias="to")] = None):
    f, t = _range(date_from, date_to)
    return _respond(reports.stock_movements(f, t), format)


@app.get("/reports/receivables", tags=["reports"])
def rpt_receivables(_: ReportUser, format: Fmt = "json", as_of: date | None = None):
    return _respond(reports.receivables(as_of or date.today()), format)


@app.get("/reports/payables", tags=["reports"])
def rpt_payables(_: ReportUser, format: Fmt = "json", as_of: date | None = None):
    return _respond(reports.payables(as_of or date.today()), format)


@app.get("/reports/vendor-performance", tags=["reports"])
def rpt_vendor(_: ReportUser, format: Fmt = "json"):
    return _respond(reports.vendor_performance(), format)


@app.get("/reports/low-stock", tags=["reports"])
def rpt_low_stock(_: ReportUser, format: Fmt = "json"):
    return _respond(reports.low_stock(), format)
