import { Router } from 'express';
import crypto from 'crypto';
import { createActivitySchema } from '@clientsphere/shared';
import { getDb } from '../db/pool';
import { authenticateJwt, authorizeRecordAccess, requirePermission } from '../middleware/auth';
import { AppError } from '../middleware/requestContext';
import { recordAuditLog } from '../services/auditService';

export const activitiesRouter = Router();
activitiesRouter.use(authenticateJwt);

activitiesRouter.get('/', requirePermission('activities:read'), async (req, res, next) => {
  try {
    const db = getDb();
    const user = req.user!;
    const entityType = String(req.query.entityType || '').trim();
    const entityId = String(req.query.entityId || '').trim();
    const type = String(req.query.type || '').trim();
    const status = String(req.query.status || '').trim();
    const overdue = req.query.overdue === 'true';

    const conditions = ['a.org_id = $1'];
    const params: unknown[] = [user.orgId];

    if (entityType) {
      params.push(entityType);
      conditions.push(`a.entity_type = $${params.length}`);
    }
    if (entityId) {
      params.push(entityId);
      conditions.push(`a.entity_id = $${params.length}`);
    }
    if (type) {
      params.push(type);
      conditions.push(`a.type = $${params.length}`);
    }
    if (status) {
      params.push(status);
      conditions.push(`a.status = $${params.length}`);
    }
    if (overdue) {
      conditions.push(`a.status IN ('open', 'in_progress') AND a.due_at IS NOT NULL AND a.due_at < NOW()`);
    }

    const resRows = await db.query(
      `SELECT a.*, u.full_name AS actor_name, au.full_name AS assigned_to_name
       FROM activities a
       LEFT JOIN users u ON u.id = a.actor_id
       LEFT JOIN users au ON au.id = a.assigned_to_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY COALESCE(a.due_at, a.created_at) DESC
       LIMIT 100`,
      params
    );

    res.json({ data: resRows.rows, meta: { requestId: req.requestId } });
  } catch (err) {
    next(err);
  }
});

activitiesRouter.post('/', requirePermission('activities:write'), async (req, res, next) => {
  try {
    const input = createActivitySchema.parse(req.body);
    const user = req.user!;
    const access = await authorizeRecordAccess({
      user,
      entityType: input.entityType,
      recordId: input.entityId,
      requiredAccess: 'read',
    });
    if (!access.allowed) {
      throw new AppError(403, 'FORBIDDEN', 'You cannot log activities on a record you cannot access');
    }

    const db = getDb();
    const id = crypto.randomUUID();
    const fkCol =
      input.entityType === 'lead'
        ? 'lead_id'
        : input.entityType === 'contact'
        ? 'contact_id'
        : input.entityType === 'company'
        ? 'company_id'
        : 'opportunity_id';

    const completedAt = input.status === 'completed' ? new Date().toISOString() : null;
    const inserted = await db.query(
      `INSERT INTO activities (id, org_id, entity_type, entity_id, ${fkCol}, actor_id, assigned_to_id, type, subject, body, due_at, completed_at, priority, status)
       VALUES ($1, $2, $3, $4, $4, $5, $5, $6, $7, $8, $9, $10, $11, $12)
       RETURNING *`,
      [
        id,
        user.orgId,
        input.entityType,
        input.entityId,
        user.userId,
        input.type,
        input.subject,
        input.body,
        input.dueAt ?? null,
        completedAt,
        input.priority,
        input.status,
      ]
    );

    await recordAuditLog({
      orgId: user.orgId,
      actorId: user.userId,
      actorRole: user.role,
      action: 'ACTIVITY_LOGGED',
      entityType: input.entityType,
      entityId: input.entityId,
      requestId: req.requestId,
      afterState: inserted.rows[0],
    });

    res.status(201).json({ data: inserted.rows[0], meta: { requestId: req.requestId } });
  } catch (err) {
    next(err);
  }
});

activitiesRouter.patch('/:id', requirePermission('activities:write'), async (req, res, next) => {
  try {
    const db = getDb();
    const user = req.user!;
    const status = req.body?.status;
    if (status && !['open', 'in_progress', 'completed', 'cancelled'].includes(status)) {
      throw new AppError(400, 'INVALID_STATUS', 'Invalid activity status');
    }

    const curr = await db.query<any>(`SELECT * FROM activities WHERE id = $1 AND org_id = $2`, [
      req.params.id,
      user.orgId,
    ]);
    if (curr.rows.length === 0) {
      throw new AppError(404, 'NOT_FOUND', 'Activity not found');
    }

    const nextStatus = status ?? curr.rows[0].status;
    const completedAt = nextStatus === 'completed' ? new Date().toISOString() : null;

    const upd = await db.query(
      `UPDATE activities SET status = $1, completed_at = $2, subject = COALESCE($3, subject), body = COALESCE($4, body), updated_at = NOW()
       WHERE id = $5 AND org_id = $6 RETURNING *`,
      [nextStatus, completedAt, req.body?.subject ?? null, req.body?.body ?? null, req.params.id, user.orgId]
    );

    res.json({ data: upd.rows[0], meta: { requestId: req.requestId } });
  } catch (err) {
    next(err);
  }
});
