import { DbClient, getDb } from '../db/pool';

export interface AuditEntry {
  orgId: string;
  actorId?: string | null;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  requestId: string;
  ipAddress?: string;
  beforeState?: unknown;
  afterState?: unknown;
  changedFields?: string[];
  metadata?: Record<string, unknown>;
}

export async function recordAuditLog(entry: AuditEntry, txClient?: DbClient): Promise<void> {
  const runner = txClient ?? getDb();
  await runner.query(
    `INSERT INTO audit_logs (org_id, actor_id, actor_role, action, entity_type, entity_id, request_id, ip_address, before_state, after_state, changed_fields, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [
      entry.orgId,
      entry.actorId ?? null,
      entry.actorRole,
      entry.action,
      entry.entityType,
      entry.entityId,
      entry.requestId,
      entry.ipAddress ?? null,
      entry.beforeState ? JSON.stringify(entry.beforeState) : null,
      entry.afterState ? JSON.stringify(entry.afterState) : null,
      JSON.stringify(entry.changedFields ?? []),
      JSON.stringify(entry.metadata ?? {}),
    ]
  );
}
