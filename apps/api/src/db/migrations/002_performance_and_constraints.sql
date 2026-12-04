-- Migration 002: Composite Indexes, Deduplication Guards & Reporting Optimizations
-- Directly addresses Assessment 03 (dedup keys & integrity) and Assessment 15 (slow reporting & duplicate imports)

CREATE UNIQUE INDEX IF NOT EXISTS uidx_companies_org_norm_domain
  ON companies(org_id, normalized_domain)
  WHERE normalized_domain IS NOT NULL AND normalized_domain <> '';

CREATE UNIQUE INDEX IF NOT EXISTS uidx_import_jobs_org_idemp
  ON import_jobs(org_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_leads_org_status_score
  ON leads(org_id, status, score DESC);

CREATE INDEX IF NOT EXISTS idx_leads_org_dedup_key
  ON leads(org_id, dedup_key);

CREATE INDEX IF NOT EXISTS idx_contacts_org_dedup_key
  ON contacts(org_id, dedup_key);

CREATE INDEX IF NOT EXISTS idx_contact_companies_org_contact
  ON contact_companies(org_id, contact_id);

CREATE INDEX IF NOT EXISTS idx_contact_companies_org_company
  ON contact_companies(org_id, company_id);

CREATE INDEX IF NOT EXISTS idx_opportunities_org_stage_close
  ON opportunities(org_id, stage_id, expected_close_date);

CREATE INDEX IF NOT EXISTS idx_opportunities_org_owner_team
  ON opportunities(org_id, owner_id, team_id);

CREATE INDEX IF NOT EXISTS idx_opp_team_org_user
  ON opportunity_team_members(org_id, user_id, opportunity_id);

CREATE INDEX IF NOT EXISTS idx_activities_org_entity_created
  ON activities(org_id, entity_type, entity_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_activities_org_due_status
  ON activities(org_id, status, due_at);

CREATE INDEX IF NOT EXISTS idx_automation_exec_org_rule_entity_time
  ON automation_executions(org_id, rule_id, entity_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_automation_jobs_pending
  ON automation_jobs(status, run_at)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_audit_logs_org_created
  ON audit_logs(org_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_org_entity
  ON audit_logs(org_id, entity_type, entity_id, created_at DESC);
