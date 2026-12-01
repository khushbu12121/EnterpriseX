import os


class Settings:
    database_url: str = os.getenv("DATABASE_URL", "postgresql://postgres@localhost:5432/enterprisex")
    jwt_secret: str = os.getenv("JWT_SECRET", "dev-only-insecure-secret-change-me")
    jwt_issuer: str = "enterprisex"
    cors_origins: list[str] = [o.strip() for o in os.getenv("CORS_ORIGINS", "http://localhost:3000").split(",")]
    statement_timeout_ms: int = int(os.getenv("REPORT_STATEMENT_TIMEOUT_MS", "5000"))


settings = Settings()
