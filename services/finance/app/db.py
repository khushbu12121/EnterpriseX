"""Read-only access to the shared PostgreSQL system of record.

The Express API owns all writes. This service only reads (every transaction is
READ ONLY with a statement timeout), so no authoritative data is duplicated.
"""
from contextlib import contextmanager

from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from .config import settings

_pool: ConnectionPool | None = None


def get_pool() -> ConnectionPool:
    global _pool
    if _pool is None:
        _pool = ConnectionPool(settings.database_url, min_size=1, max_size=5, open=True, timeout=5,
                               kwargs={"row_factory": dict_row})
    return _pool


@contextmanager
def read_only():
    with get_pool().connection() as conn:
        with conn.transaction():
            conn.execute("SET TRANSACTION READ ONLY")
            conn.execute(f"SET LOCAL statement_timeout = {int(settings.statement_timeout_ms)}")
            yield conn


def fetch_all(sql: str, params: dict | tuple | None = None) -> list[dict]:
    with read_only() as conn:
        return list(conn.execute(sql, params).fetchall())


def ping() -> bool:
    try:
        with read_only() as conn:
            conn.execute("SELECT 1")
        return True
    except Exception:
        return False


def close_pool():
    global _pool
    if _pool is not None:
        _pool.close()
        _pool = None
