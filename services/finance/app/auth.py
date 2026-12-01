"""JWT verification shared with the Express API (same HS256 secret + issuer)."""
from typing import Annotated

import jwt
from fastapi import Depends, Header, HTTPException, status

from .config import settings

REPORT_ROLES = {"ADMIN", "FINANCE_OFFICER", "DEPARTMENT_MANAGER", "PROCUREMENT_OFFICER", "SALES_USER"}
FINANCE_ROLES = {"ADMIN", "FINANCE_OFFICER"}


class Principal:
    def __init__(self, user_id: int, role: str, email: str):
        self.user_id, self.role, self.email = user_id, role, email


def current_principal(authorization: Annotated[str | None, Header()] = None) -> Principal:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail={"code": "UNAUTHORIZED", "message": "Authentication required"})
    try:
        payload = jwt.decode(authorization[7:], settings.jwt_secret, algorithms=["HS256"], issuer=settings.jwt_issuer)
    except jwt.ExpiredSignatureError:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail={"code": "UNAUTHORIZED", "message": "Access token expired"}) from None
    except jwt.PyJWTError:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail={"code": "UNAUTHORIZED", "message": "Invalid access token"}) from None
    if payload.get("typ") != "access":
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail={"code": "UNAUTHORIZED", "message": "Invalid access token"})
    return Principal(int(payload["sub"]), payload.get("role", ""), payload.get("email", ""))


def require_roles(roles: set[str]):
    def dep(p: Annotated[Principal, Depends(current_principal)]) -> Principal:
        if p.role not in roles:
            raise HTTPException(status.HTTP_403_FORBIDDEN, detail={"code": "FORBIDDEN", "message": "Your role cannot access this resource"})
        return p

    return dep
