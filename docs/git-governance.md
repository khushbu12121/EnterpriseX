# Git & domain governance (Assessment 10)

Prepared in the repository (nothing has been pushed or configured remotely):

* **CODEOWNERS** (`.github/CODEOWNERS`): domain ownership per module. `apps/api/migrations/` needs a data-owner review.
* **PR template** (`.github/pull_request_template.md`): schema-change checklist, OpenAPI/Postman sync, no-secrets confirmation.
* **Migration sequencing:** `NNN_description.sql`, never edited after merge (the runner verifies SHA-256 checksums and refuses modified migrations). `002_integration_logs.sql` shows an additive follow-up migration.
* **CI as a required check** (`.github/workflows/ci.yml`): lint, types, migrations applied twice, API/Python/web tests, builds, docker build. No deployment.

### Recommended remote settings (to apply when the repo is pushed)
1. Protect `main`: require a PR, 1 approving review, CODEOWNERS review, the `CI` checks passing, and a linear history. Block force pushes.
2. Branch naming: `feat/<module>-…`, `fix/…`, `db/<migration>`.
3. Conventional commits (`feat(procurement): …`, `db: add 003_…`).
4. Release tags: `v<major>.<minor>.<patch>` on `main`, with migrations listed in release notes. Migrations must be backward-compatible with the previous app version (expand → migrate → contract).
