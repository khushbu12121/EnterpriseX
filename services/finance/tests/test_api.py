from tests.conftest import make_token


def test_health_and_openapi(client):
    assert client.get("/health").json()["status"] == "ok"
    spec = client.get("/openapi.json").json()
    assert "/finance/journal/validate" in spec["paths"] and "/reports/sales" in spec["paths"]
    assert client.get("/docs").status_code == 200


def test_requires_authentication(client):
    r = client.post("/finance/journal/validate", json={"lines": []})
    assert r.status_code == 401
    assert r.json()["error"]["code"] == "UNAUTHORIZED"


def test_rejects_expired_forged_and_wrong_type_tokens(client):
    for tok in (make_token(expired=True), make_token(secret="an-attacker-controlled-secret-of-32-plus-bytes"), make_token(typ="refresh")):
        r = client.get("/reports/summary", headers={"Authorization": f"Bearer {tok}"})
        assert r.status_code == 401


def test_role_authorization(client, auth):
    body = {"lines": [{"account_code": "5200", "debit": "1"}, {"account_code": "1100", "credit": "1"}]}
    assert client.post("/finance/journal/validate", json=body, headers=auth("WAREHOUSE_OPERATOR")).status_code == 403
    assert client.post("/finance/journal/validate", json=body, headers=auth("SALES_USER")).status_code == 403
    assert client.post("/finance/journal/validate", json=body, headers=auth("FINANCE_OFFICER")).status_code == 200


def test_journal_validate_endpoint(client, auth):
    r = client.post("/finance/journal/validate", headers=auth(), json={"lines": [{"account_code": "5200", "debit": "100"}, {"account_code": "1100", "credit": "99"}]})
    assert r.status_code == 200
    assert r.json()["valid"] is False and r.json()["difference"] == "1.00"


def test_validation_errors_are_structured(client, auth):
    r = client.post("/finance/journal/validate", headers=auth(), json={"lines": [{"account_code": "XX", "debit": "-5"}]})
    assert r.status_code == 422
    body = r.json()
    assert body["success"] is False and body["error"]["code"] == "VALIDATION_ERROR"
    assert {d["path"] for d in body["error"]["details"]} >= {"lines.0.account_code", "lines.0.debit"}


def test_tax_endpoint_and_business_rule_error(client, auth):
    ok = client.post("/finance/tax/calculate", headers=auth("SALES_USER"), json={"supply_type": "INTRA_STATE", "lines": [{"description": "x", "quantity": 2, "unit_price": "100", "tax_rate": 18}]})
    assert ok.status_code == 200 and ok.json()["tax_total"] == "36.00"
    bad = client.post("/finance/tax/calculate", headers=auth(), json={"supply_type": "INTRA_STATE", "lines": [{"description": "x", "quantity": 1, "unit_price": "1", "tax_rate": 7}]})
    assert bad.status_code == 422 and "allowed rate" in bad.json()["error"]["message"]


def test_reconcile_endpoint(client, auth):
    r = client.post("/finance/reconcile", headers=auth(), json={"statement": [{"id": "S1", "date": "2026-11-01", "amount": "10"}], "book": [{"id": "B1", "date": "2026-11-02", "amount": "10"}]})
    assert r.status_code == 200 and r.json()["match_rate"] == 1.0


def test_request_id_propagates(client):
    r = client.get("/health", headers={"x-request-id": "abc-123-xyz"})
    assert r.headers["x-request-id"] == "abc-123-xyz"


def test_report_param_validation(client, auth):
    assert client.get("/reports/sales?group_by=planet", headers=auth()).status_code == 422
    assert client.get("/reports/sales?from=2026-05-01&to=2026-01-01", headers=auth()).status_code == 422
    assert client.get("/reports/inventory-valuation?warehouse=bad;drop", headers=auth()).status_code == 422
