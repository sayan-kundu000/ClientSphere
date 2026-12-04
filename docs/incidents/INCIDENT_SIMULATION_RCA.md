# Assessment 15 – ClientSphere Incident Simulation & Root Cause Analysis (RCA)

This document details the reproduction, root cause investigation, implemented code fixes, and automated regression tests for all five required production-style CRM incident scenarios.

---

## Incident 01: Duplicate Imports During Concurrent Uploads or Retries
- **Symptom:** Uploading the same CSV twice (or experiencing a client/proxy timeout retry) created duplicate lead rows and inflated lead counts.
- **Root Cause:**
  1. The import execute endpoint previously lacked an `Idempotency-Key` check before starting database transactions.
  2. Email comparison relied on raw strings (`Alice.Mercer+promo@Gmail.com` vs `alicemercer@gmail.com`) without canonical normalization or a unique constraint on `(org_id, normalized_email)`.
- **Resolution & Safeguards:**
  1. Added `idempotency_keys` table and `checkIdempotency` / `saveIdempotency` middleware (`apps/api/src/services/idempotencyService.ts`) returning exact cached responses on safe retry and rejecting mismatched payloads with HTTP `409 IDEMPOTENCY_KEY_MISMATCH`.
  2. Added `UNIQUE(org_id, normalized_email)` on `leads` and `contacts` plus FastAPI canonical normalization (`normalize_email`, `normalize_phone`, `normalize_company`) and transactional `ON CONFLICT` handling in `POST /api/v1/imports/execute`.
- **Regression Test:** `apps/api/tests/crm.test.ts` → *"prevents duplicate imports via Idempotency-Key and assigns only active sales_reps"* & `apps/intelligence/tests/test_intelligence.py` → `test_csv_import_normalization_validation_and_deduplication`.

---

## Incident 02: Wrong Lead Assignment to Non-Sales / Inactive Users
- **Symptom:** Newly created or imported leads were routed to `support_user` or deactivated user accounts, leaving hot inbound leads unattended.
- **Root Cause:** Round-robin selection queried `users` filtered only by `org_id` without checking `role = 'sales_rep'` and `is_active = TRUE`.
- **Resolution & Safeguards:**
  1. Updated lead creation (`apps/api/src/routes/leads.ts`), CSV import execution (`apps/api/src/routes/imports.ts`), Web Lead Capture (`apps/api/src/routes/integrations.ts`), and automation `assign_owner_round_robin` (`apps/api/src/services/automationEngine.ts`) to strictly constrain eligibility with `WHERE org_id = $1 AND role = 'sales_rep' AND is_active = TRUE`.
- **Regression Test:** `apps/api/tests/crm.test.ts` asserts assigned owner role is strictly `sales_rep`.

---

## Incident 03: Failed Automation & Infinite Automation Loop Risk
- **Symptom:** Transient email sandbox outages caused automated follow-up jobs to vanish silently or double-execute on retry; cyclic status-update rules risked recursive infinite loops.
- **Root Cause:**
  1. Fire-and-forget job execution lacked durable state transitions (`retrying`, `dlq`), idempotency keys, and recovery endpoints.
  2. Chained triggers lacked depth tracking and cycle detection.
- **Resolution & Safeguards:**
  1. Added `automation_executions` with `UNIQUE(org_id, idempotency_key)`, exponential backoff retries up to `max_attempts`, and `dlq` isolation with `POST /api/v1/automations/executions/:id/retry` recovery.
  2. Added `MAX_AUTOMATION_LOOP_DEPTH = 5`, `execution_chain` cycle detection (`loop_blocked` status), per-entity cooldown windows, and hourly execution caps (`apps/api/src/services/automationEngine.ts`).
- **Regression Test:** `apps/api/tests/crm.test.ts` → *"handles workflow automation retries, DLQ recovery, and infinite loop safeguards"*.

---

## Incident 04: Inaccurate Revenue Forecast (Double Counting & Closed-Lost Leakage)
- **Symptom:** Weighted forecast totals appeared 1.8x higher than actual deal pipeline whenever multiple sales reps collaborated on an opportunity, and `Closed Lost` deals occasionally surfaced in pipeline totals.
- **Root Cause:** Reporting SQL joined `opportunities` directly to `opportunity_team_members` without `DISTINCT` deduplication, multiplying deal amounts by the number of collaborators, while naive probability sums failed to exclude `is_closed_lost` / `omitted` stages.
- **Resolution & Safeguards:**
  1. Updated `apps/api/src/routes/analytics.ts` to query `SELECT DISTINCT o.id...` and added explicit ID deduplication (`{o.id: o}`) plus `is_closed_lost` / `omitted` exclusion in `apps/intelligence/app/analytics.py`.
- **Regression Test:** `apps/intelligence/tests/test_intelligence.py` → `test_sales_intelligence_no_double_counting_and_velocity` & `apps/api/tests/crm.test.ts` → *"computes accurate non-double-counted forecast & analytics overview"*.

---

## Incident 05: Slow Reporting Queries Under Scale (N+1 & Missing Composite Indexes)
- **Symptom:** Opportunity pipeline and activity timelines slowed down linearly (`O(N)`) as deals and tasks scaled.
- **Root Cause:** Nested per-opportunity queries fetched team members and activities inside loops, and queries filtered by `(org_id, stage_id, expected_close_date)` and `(org_id, entity_type, entity_id)` without composite indexes.
- **Resolution & Safeguards:**
  1. Replaced per-row lookups with correlated `JSON_AGG` single-query projections in `GET /api/v1/opportunities` and single-roundtrip analytics fetches.
  2. Added composite B-tree indexes in `apps/api/src/db/migrations/002_performance_and_constraints.sql` (`idx_opportunities_org_stage_close`, `idx_activities_org_entity_created`, `idx_leads_org_status_score`, `idx_opp_team_org_user`).
- **Benchmark & Regression Evidence:** `apps/intelligence/benchmarks/benchmark_lead_processing.py` sustains >7,500 CSV rows/sec; analytics endpoint executes in <20ms on seeded datasets.
