import os
from datetime import datetime, timedelta, timezone

import jwt
import pytest
from fastapi.testclient import TestClient

os.environ.setdefault("DATABASE_URL", "postgresql://postgres@localhost:5432/enterprisex")

from app.config import settings  # noqa: E402
from app.main import app  # noqa: E402


def make_token(role: str = "FINANCE_OFFICER", expired: bool = False, secret: str | None = None, typ: str = "access") -> str:
    exp = datetime.now(timezone.utc) + (timedelta(seconds=-10) if expired else timedelta(minutes=5))
    return jwt.encode({"sub": "6", "role": role, "typ": typ, "iss": settings.jwt_issuer, "exp": exp}, secret or settings.jwt_secret, algorithm="HS256")


@pytest.fixture(scope="session")
def client():
    with TestClient(app) as c:
        yield c
    from app.db import close_pool
    close_pool()


@pytest.fixture
def auth():
    def _h(role: str = "FINANCE_OFFICER"):
        return {"Authorization": f"Bearer {make_token(role)}"}
    return _h


def db_available() -> bool:
    try:
        from app.db import ping
        return ping()
    except Exception:
        return False
