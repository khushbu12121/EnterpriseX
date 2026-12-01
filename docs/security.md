# Security notes

| Control | Implementation |
|---|---|
| Password storage | bcrypt (cost 10). Hashes are never returned by the API. |
| Authentication | HS256 JWT access token (15 min, `typ=access`, issuer check). Opaque refresh token stored **hashed** (SHA-256), rotated on every use (reuse rejected), revoked on logout (single or all devices). |
| Brute force | Per-email throttling: 8 failures → 5 min lock (in-memory per instance, documented). Failed logins are audited. |
| Authorization | Permissions in `roles/permissions/role_permissions` tables, enforced by `requirePermission()` on every route. Resource-level checks: warehouse scope for stock operations, department scope and **approval limit** for approvals, **segregation of duties** (no self-approval), creator-only edits. The UI hides actions too, but the server is the authority. |
| Deactivated users | Checked on every request (token alone is not enough). |
| Input validation | Zod schemas on every body, query and param. Pydantic in FastAPI. Body size limit 1 MB, uploads 5 MB with a MIME allow-list. |
| SQL injection | Parameterised queries only. Dynamic filters use a positional-parameter builder. Report group-by values are from an allow-list. |
| Error handling | Safe envelopes with codes. Postgres errors are mapped to 409/422 without SQL text. Unhandled errors return a generic 500 with a request ID (stack traces only in server logs). |
| Secrets | No secrets in source. `JWT_SECRET` is mandatory in production. `.env` is git-ignored and `.env.example` holds placeholders. Compose fails fast if they are missing. |
| Logging hygiene | Audit metadata keys matching password/token/secret/card are redacted. Request logs exclude bodies. |
| Headers / CORS | helmet (CSP disabled on the API only for Swagger UI), explicit CORS origin allow-list. Next.js sets X-Frame-Options DENY, nosniff and Referrer-Policy. |
| Exports | CSV cells starting with `= + - @` are prefixed to prevent formula injection. |
| Network | Postgres and Redis are not published to the host in Docker Compose. Containers run as non-root users. |
| Data | Synthetic data only. Payment records only, with no gateway or card data. |

**Trade-offs / not done:** access tokens are kept in `localStorage` (an XSS risk; httpOnly SameSite cookies + CSRF tokens would be the production choice). There is no MFA. Rate limiting is in-process. The FastAPI service trusts the role claim in the JWT (15-minute TTL bounds staleness; the Express API re-reads the user from the DB on every request). Production would also need HTTPS termination at a reverse proxy, a secrets manager and DB roles where the app user does not own the tables (so triggers cannot be disabled).
