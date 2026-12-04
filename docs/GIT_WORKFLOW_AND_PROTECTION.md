# Assessment 10 – Git Collaboration, Branch Protection & Migration Discipline

## Branching Model
- `main`: Protected production branch. Direct pushes blocked in GitHub repository settings; requires Pull Request approval, passing CI checks (`quality-and-tests`, `security-scan`), and Code Owner review.
- `staging`: Pre-production integration branch triggering staging image builds and smoke validation.
- `feat/<ticket>-<topic>` / `fix/<ticket>-<topic>`: Short-lived feature and bugfix branches created off `main`.

## Required Pull Request Gates
1. **CODEOWNERS Review (`.github/CODEOWNERS`):** Any changes to `apps/api/src/db/migrations/`, `apps/api/src/middleware/auth.ts`, `apps/intelligence/`, or `.github/workflows/` require explicit owner sign-off.
2. **Automated Status Checks (`.github/workflows/ci-cd.yml`):**
   - TypeScript typechecks (`shared`, `api`, `web`)
   - Python `ruff` lint + `pytest`
   - Node `vitest` API integration tests + React Testing Library tests
   - Security scan (`npm audit` + Trivy)
3. **Reviewed SQL Migrations:**
   - Migrations are strictly append-only (`001_initial_schema.sql`, `002_performance_and_constraints.sql`) tracked in `schema_migrations`.
   - Destructive column drops require a two-phase expand/contract PR plan.
4. **PR Checklist (`.github/PULL_REQUEST_TEMPLATE.md`):** Enforces security, RBAC, test coverage, and zero-secret checks on every merge.
