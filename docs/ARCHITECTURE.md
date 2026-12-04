# ClientSphere Architecture, ER Model & Data-Flow Specifications

## 1. High-Level System Architecture

```mermaid
flowchart LR
  User["Browser / Client App"] -->|HTTPS| Web["Next.js 14 App Router UI (:3000)"]
  Web -->|"/backend/* Runtime Proxy"| Api["Node.js / Express Core API (:4000)"]
  Ext["External Webhooks & Forms"] -->|"HMAC-SHA256 / API Key"| Api
  Api -->|"SQL Transactions & RLS Logic"| Pg[("PostgreSQL 16 (System of Record)")]
  Api -->|"Queue Jobs & Cache"| Redis[("Redis 7 / BullMQ")]
  Redis --> Worker["Automation Worker Process"]
  Worker --> Pg
  Api -->|"HTTP / JSON (X-Service-Token)"| Intel["Python 3 FastAPI Intelligence (:8000)"]
  Intel -->|"Read-Only Analytical Queries"| Pg
```

## 2. Service Boundaries & Data Ownership

| Service | Runtime | Owns / Writes | Responsibility |
|---|---|---|---|
| **Web UI (`apps/web`)** | Next.js 14 App Router, TypeScript, Tailwind, TanStack Query, Zod | UI session state (JWT tokens) | Responsive CRM workspace, Kanban, Import Wizard, Analytics Console |
| **Core CRM API (`apps/api`)** | Node.js 22, Express 4, Zod, `pg`, BullMQ | **All authoritative CRM tables** (`leads`, `contacts`, `companies`, `contact_companies`, `opportunities`, `opportunity_team_members`, `activities`, `audit_logs`, `automation_*`, `integration_*`) | Authentication, RBAC, field masking, transactions, optimistic locking, automation dispatch, webhook verification |
| **Worker (`apps/api/src/worker.ts`)** | Node.js 22 + BullMQ | `automation_executions`, `automation_jobs`, `activities` | Delayed follow-ups, exponential backoff retries, DLQ isolation, loop safeguards |
| **Intelligence (`apps/intelligence`)** | Python 3.12, FastAPI, Pydantic, `psycopg` | Stateless / read-only over PostgreSQL | CSV normalization, fuzzy+exact deduplication, explainable lead scoring, pipeline conversion, sales velocity, forecasting |

## 3. Core Database Entity-Relationship (ER) Diagram

```mermaid
erDiagram
  ORGANIZATIONS ||--o{ TEAMS : has
  ORGANIZATIONS ||--o{ USERS : employs
  TEAMS ||--o{ USERS : contains
  USERS ||--o{ REFRESH_TOKENS : holds

  CONTACTS }o--o{ COMPANIES : "contact_companies (M2M)"
  OPPORTUNITIES }o--|| COMPANIES : primary_company
  OPPORTUNITIES }o--|| PIPELINE_STAGES : stage
  OPPORTUNITIES }o--o{ USERS : "opportunity_team_members (M2M)"
  OPPORTUNITIES }o--o{ CONTACTS : "opportunity_contacts (M2M)"

  LEADS }o--o| CONTACTS : converts_to
  LEADS }o--o| COMPANIES : converts_to
  LEADS }o--o| OPPORTUNITIES : converts_to

  ACTIVITIES }o--o| LEADS : tracks
  ACTIVITIES }o--o| CONTACTS : tracks
  ACTIVITIES }o--o| COMPANIES : tracks
  ACTIVITIES }o--o| OPPORTUNITIES : tracks

  AUTOMATION_RULES ||--o{ AUTOMATION_EXECUTIONS : spawns
  AUTOMATION_EXECUTIONS ||--o{ AUTOMATION_JOBS : schedules
  ORGANIZATIONS ||--o{ AUDIT_LOGS : records
```

## 4. End-to-End Request & Automation Data Flow

```mermaid
sequenceDiagram
  actor Rep as Sales Rep / Marketing User
  participant Web as Next.js UI
  participant API as Express Core API
  participant Intel as FastAPI Intelligence
  participant PG as PostgreSQL
  participant Worker as BullMQ / Job Worker

  Rep->>Web: Submit Lead / Upload CSV
  Web->>API: POST /api/v1/leads (JWT + Idempotency-Key)
  API->>Intel: POST /api/v1/leads/score
  Intel-->>API: {score: 94, tier: "hot", factors: [...]}
  API->>PG: BEGIN -> INSERT lead + audit_log -> COMMIT
  API->>Worker: Enqueue automation rule ("lead.created")
  API-->>Web: 201 Created + X-Request-Id
  Worker->>PG: Evaluate conditions + loop_depth < 5
  Worker->>PG: Create urgent follow-up task + sandbox email event
```

## 5. Concurrency & ORM Justification
- **Query Layer Justification:** ClientSphere uses parameterized `pg` SQL queries with an explicit PostgreSQL adapter (`PgAdapter` for production/Docker/CI and `PgliteAdapter` for zero-install local development) rather than a heavy active-record ORM. This ensures deterministic control over `SELECT ... FOR UPDATE` row locks, `ON CONFLICT` idempotent upserts, `JSON_AGG` single-query projections (eliminating N+1 queries), and explicit `version` optimistic concurrency checks on `opportunities` and `leads`.
- **Concurrency Control:** Multi-entity mutations (lead conversion, deal team split updates, contact-company primary flag swaps, stage transitions) wrap inside explicit `BEGIN ... COMMIT` transactions with row-level `FOR UPDATE` locking and integer `version` verification returning HTTP `409 CONCURRENT_MODIFICATION` on stale writes.
