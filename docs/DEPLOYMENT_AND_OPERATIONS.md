# Assessment 14 – Production Deployment, Security & Backup Runbook

## 1. Multi-Service Topology (Railway Production)
- **Public HTTPS Services:**
  - `clientsphere-web` (Next.js 14 standalone container, port `3000`, TLS terminated at Railway Edge)
  - `clientsphere-api` (Express 4 REST API + Swagger `/api-docs`, port `4000`, TLS terminated at Railway Edge)
- **Private Internal Services (No Public Domains):**
  - `clientsphere-intelligence` (Python FastAPI service, internal private DNS `clientsphere-intelligence.railway.internal:8000`)
  - `Postgres` (PostgreSQL managed private instance with persistent volume, reachable ONLY inside private network via `${{Postgres.DATABASE_URL}}`)
  - `Redis` (Redis managed private instance with persistent volume, reachable ONLY inside private network via `${{Redis.REDIS_URL}}`)

## 2. Environment Secrets Hygiene
- Secrets (`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `WEBHOOK_SIGNING_SECRET`, `EXTERNAL_LEAD_CAPTURE_KEY`, `INTELLIGENCE_SERVICE_TOKEN`, `DATABASE_URL`, `REDIS_URL`) are injected strictly via Railway environment variables and never committed to Git. `.env.example` contains placeholder values only.

## 3. Backup & Restore Verification
Automated logical backups use `pg_dump` in custom compressed format (`scripts/backup-postgres.sh`) and verify restoration into a scratch database (`scripts/restore-postgres.sh`):
```bash
# Create compressed backup
DATABASE_URL="postgresql://..." ./scripts/backup-postgres.sh ./backups/clientsphere_$(date +%F).dump

# Verify restore to scratch verification DB
VERIFY_DATABASE_URL="postgresql://..." ./scripts/restore-postgres.sh ./backups/clientsphere_2026-12-04.dump
```

## 4. Synthetic Data & Mocked Integrations Disclosure (Section 11 & 13)
- All seeded organizations, users (`DemoPass123!`), contacts, leads, and financial values are 100% synthetic test fixtures.
- Outbound Email (`email_sandbox`), Calendar (`calendar_sandbox`), and Telephony (`telephony_webhook`) are simulated sandbox adapters storing consent, HMAC signatures, and event audit logs in PostgreSQL without dispatching real external emails or PSTN calls.
