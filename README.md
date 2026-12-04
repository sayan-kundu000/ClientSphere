# ClientSphere — Enterprise CRM, Sales Pipeline & Workflow Automation Platform

ClientSphere is a multi-tenant Enterprise CRM platform engineered to satisfy all **15 Mandatory Assessments**, **Domain Capstone Challenge**, and **Production Engineering Expectations** for Orion LMS Project 06.

## Quick Links
- **Frontend UI (Localhost):** `http://localhost:3000`
- **Core API & Swagger UI (Localhost):** `http://localhost:4000/api-docs`
- **FastAPI Sales Intelligence (Localhost):** `http://localhost:8000/docs`
- **Architecture, ER & Data-Flow Diagrams:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- **Incident Simulation & RCA (Assessment 15):** [docs/incidents/INCIDENT_SIMULATION_RCA.md](docs/incidents/INCIDENT_SIMULATION_RCA.md)
- **OpenAPI Spec & Postman Collection (Assessment 13):** [docs/api/openapi.yaml](docs/api/openapi.yaml), [docs/api/ClientSphere.postman_collection.json](docs/api/ClientSphere.postman_collection.json)
- **Test Strategy (Assessment 12):** [docs/TEST_STRATEGY.md](docs/TEST_STRATEGY.md)
- **Git Collaboration & Protection (Assessment 10):** [docs/GIT_WORKFLOW_AND_PROTECTION.md](docs/GIT_WORKFLOW_AND_PROTECTION.md)
- **Deployment & Backup Runbook (Assessment 14):** [docs/DEPLOYMENT_AND_OPERATIONS.md](docs/DEPLOYMENT_AND_OPERATIONS.md)

---

## Technology Stack
| Layer | Stack |
|---|---|
| **Frontend** | React 18, Next.js 14 App Router, TypeScript, Tailwind CSS, TanStack Query v5, Zod |
| **Core Backend** | Node.js 22, Express 4, Zod, `pg` + PGlite adapter, JWT + Refresh Token Rotation, Swagger UI |
| **Worker & Queue** | Redis 7 + BullMQ (with automatic PostgreSQL durable queue fallback for local dev) |
| **Python Intelligence** | Python 3.12, FastAPI, Pydantic v2, `psycopg`, `pytest`, `HTTPX` |
| **Database** | PostgreSQL 16 (System of Record with reviewed SQL migrations & composite indexes) |
| **Testing** | Vitest, Supertest, React Testing Library, `pytest`, Playwright E2E |
| **DevOps** | Docker, Multi-Service Docker Compose, GitHub Actions CI/CD, Railway Production |

---

## Synthetic Demo Accounts (All use password `DemoPass123!`)
| Persona | Email | Role |
|---|---|---|
| Alex Rivera | `admin@clientsphere.demo` | `crm_admin` (Full tenant control, audit logs, custom fields) |
| Sarah Chen | `manager@clientsphere.demo` | `sales_manager` (Team forecasts, audited PII reveal, imports) |
| Maya Lin | `rep@clientsphere.demo` | `sales_rep` (Enterprise North owner & pipeline Kanban) |
| Jordan Park | `jordan@clientsphere.demo` | `sales_rep` (Growth West collaborator on shared deals) |
| Nadia Patel | `marketing@clientsphere.demo` | `marketing_user` (Lead capture, CSV import, deduplication) |
| Marcus Brooks | `support@clientsphere.demo` | `support_user` (Read-only accounts/contacts, blocked from deal margins) |

---

## Running Locally

### Option A: Zero-Dependency Local Dev (Windows / macOS / Linux without local Postgres/Docker)
1. Copy `.env.example` to `.env` (or rely on built-in local defaults).
2. Install dependencies:
   ```bash
   npm install
   pip install -r apps/intelligence/requirements.txt
   ```
3. Build shared types and run migrations + seed:
   ```bash
   npm --workspace=packages/shared run build
   npm --workspace=apps/api run build
   npm --workspace=apps/api run seed
   ```
4. Start the three services in separate terminals (or run `node scripts/start-local.mjs`):
   - **Intelligence Service (`:8000`):** `cd apps/intelligence && python -m uvicorn app.main:app --port 8000`
   - **Core API (`:4000`):** `npm --workspace=apps/api run start`
   - **Next.js UI (`:3000`):** `npm --workspace=apps/web run dev`

### Option B: Full Containerized Stack (Assessment 09)
```bash
docker compose up --build -d
docker compose ps
```
Starts PostgreSQL 16, Redis 7, FastAPI Intelligence, Express Core API, BullMQ Worker, and Next.js Web UI with healthchecks and persistent volumes.

---

## Running Automated Test Suites
- **Python FastAPI Tests & Benchmark:**
  ```bash
  cd apps/intelligence && python -m pytest -v && python -m benchmarks.benchmark_lead_processing
  ```
- **API Integration & Incident Regression Tests (Vitest + Supertest):**
  ```bash
  npm --workspace=apps/api run test
  ```
- **Frontend React Testing Library Suite:**
  ```bash
  npm --workspace=apps/web run test
  ```
- **Playwright End-to-End Browser Tests:**
  ```bash
  npx playwright test
  ```

---

## Assessment Coverage Summary (15 / 15)
1. **Assessment 01 (CRM Frontend):** Dashboard, Leads, M2M Contacts, Companies, Pipeline Kanban, Opportunity Teams, Activities, CSV Import Wizard, Automations, Intelligence, Integrations, Admin.
2. **Assessment 02 (CRM Backend APIs):** Full modular CRUD + workflow REST APIs (`/api/v1/*`) with Zod validation, pagination, correlation IDs, and error envelopes.
3. **Assessment 03 (CRM Relational Model):** Multi-tenant schema with `contact_companies` (M2M), `opportunity_team_members` (M2M), `opportunity_contacts`, custom fields, deduplication keys, and `audit_logs`.
4. **Assessment 04 (CRM Access Control):** 5 roles, record ownership, sharing rules, field-level PII masking, and `SENSITIVE_DATA_ACCESS` audit trail.
5. **Assessment 05 (Python Lead Processing):** FastAPI CSV normalization, validation reports, fuzzy+exact duplicate detection, explainable scoring, and 7,500+ rows/sec benchmark.
6. **Assessment 06 (FastAPI Sales Intelligence):** Pipeline conversion funnel, sales velocity formula, weighted/commit/best-case forecasts, lead priority, and documented assumptions.
7. **Assessment 07 (Workflow Automation Engine):** Triggers, conditions, actions, delays, exponential backoff retries, DLQ recovery, and loop depth/cycle safeguards.
8. **Assessment 08 (External Integrations):** Consent-enforced Email Sandbox, Calendar Sandbox, HMAC-SHA256 Telephony Webhook with replay & idempotency protection, and Web Lead Capture endpoint.
9. **Assessment 09 (Docker CRM Stack):** Multi-stage Dockerfiles + 6-service `docker-compose.yml` with healthchecks and persistent volumes.
10. **Assessment 10 (Git Collaboration):** `.github/CODEOWNERS`, `.github/PULL_REQUEST_TEMPLATE.md`, branch protection rules, and reviewed SQL migrations.
11. **Assessment 11 (CRM CI/CD):** `.github/workflows/ci-cd.yml` automating typechecks, linting, Node & Python suites, security scanning, GHCR Docker builds, staging deploy, and rollback.
12. **Assessment 12 (Test Strategy):** Comprehensive automated tests across unit, API, integration, security, concurrency, incident regression, and Playwright E2E layers.
13. **Assessment 13 (API Documentation):** `docs/api/openapi.yaml`, live Swagger UI at `/api-docs`, and `docs/api/ClientSphere.postman_collection.json`.
14. **Assessment 14 (Production Deployment):** Multi-service Railway HTTPS deployment with private PostgreSQL & Redis, backups, metrics, and operations runbook.
15. **Assessment 15 (Incident Simulation):** Full RCA and automated regression tests for duplicate imports, wrong assignment, failed automation/loops, forecast double-counting, and slow reporting.
