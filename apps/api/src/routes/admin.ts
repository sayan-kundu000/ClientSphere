import { Router } from 'express';
import crypto from 'crypto';
import { getDb } from '../db/pool';
import { authenticateJwt, requirePermission } from '../middleware/auth';
import { AppError } from '../middleware/requestContext';
import { recordAuditLog } from '../services/auditService';

export const adminRouter = Router();
adminRouter.use(authenticateJwt);

adminRouter.get('/users', async (req, res, next) => {
  try {
    const db = getDb();
    const resUsers = await db.query(
      `SELECT u.id, u.email, u.full_name, u.role, u.is_active, u.team_id, t.name AS team_name
       FROM users u LEFT JOIN teams t ON t.id = u.team_id
       WHERE u.org_id = $1
       ORDER BY u.full_name ASC`,
      [req.user!.orgId]
    );
    res.json({ data: resUsers.rows, meta: { requestId: req.requestId } });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/teams', async (req, res, next) => {
  try {
    const db = getDb();
    const teams = await db.query(
      `SELECT t.*, u.full_name AS manager_name
       FROM teams t LEFT JOIN users u ON u.id = t.manager_id
       WHERE t.org_id = $1 ORDER BY t.name ASC`,
      [req.user!.orgId]
    );
    res.json({ data: teams.rows, meta: { requestId: req.requestId } });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/sharing-rules', requirePermission('sharing:manage'), async (req, res, next) => {
  try {
    const db = getDb();
    const rules = await db.query(
      `SELECT sr.*, st.name AS source_team_name, tt.name AS target_team_name
       FROM sharing_rules sr
       LEFT JOIN teams st ON st.id = sr.source_team_id
       LEFT JOIN teams tt ON tt.id = sr.target_team_id
       WHERE sr.org_id = $1 ORDER BY sr.created_at DESC`,
      [req.user!.orgId]
    );
    res.json({ data: rules.rows, meta: { requestId: req.requestId } });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/sharing-rules', requirePermission('sharing:manage'), async (req, res, next) => {
  try {
    const user = req.user!;
    const entityType = String(req.body?.entityType || '');
    const accessLevel = String(req.body?.accessLevel || 'read');
    if (!['lead', 'contact', 'company', 'opportunity'].includes(entityType)) {
      throw new AppError(400, 'INVALID_ENTITY_TYPE', 'Invalid sharing entityType');
    }
    const db = getDb();
    const id = crypto.randomUUID();
    const ins = await db.query(
      `INSERT INTO sharing_rules (id, org_id, entity_type, source_team_id, target_team_id, target_role, access_level, description)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [
        id,
        user.orgId,
        entityType,
        req.body?.sourceTeamId || null,
        req.body?.targetTeamId || null,
        req.body?.targetRole || null,
        accessLevel === 'read_write' ? 'read_write' : 'read',
        String(req.body?.description || ''),
      ]
    );
    await recordAuditLog({
      orgId: user.orgId,
      actorId: user.userId,
      actorRole: user.role,
      action: 'SHARING_RULE_CREATED',
      entityType: 'sharing_rule',
      entityId: id,
      requestId: req.requestId,
      afterState: ins.rows[0],
    });
    res.status(201).json({ data: ins.rows[0], meta: { requestId: req.requestId } });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/custom-fields', async (req, res, next) => {
  try {
    const db = getDb();
    const rows = await db.query(
      `SELECT * FROM custom_field_definitions WHERE org_id = $1 ORDER BY entity_type, field_key`,
      [req.user!.orgId]
    );
    res.json({ data: rows.rows, meta: { requestId: req.requestId } });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/custom-fields', requirePermission('*'), async (req, res, next) => {
  try {
    const user = req.user!;
    const { entityType, fieldKey, label, fieldType, options, isRequired, isSensitive } = req.body || {};
    if (!entityType || !fieldKey || !label || !fieldType) {
      throw new AppError(400, 'VALIDATION_ERROR', 'entityType, fieldKey, label, and fieldType are required');
    }
    const db = getDb();
    const id = crypto.randomUUID();
    const ins = await db.query(
      `INSERT INTO custom_field_definitions (id, org_id, entity_type, field_key, label, field_type, options, is_required, is_sensitive)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
      [
        id,
        user.orgId,
        entityType,
        String(fieldKey).toLowerCase().replace(/[^a-z0-9_]/g, '_'),
        label,
        fieldType,
        JSON.stringify(options || []),
        Boolean(isRequired),
        Boolean(isSensitive),
      ]
    );
    res.status(201).json({ data: ins.rows[0], meta: { requestId: req.requestId } });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/audit-logs', async (req, res, next) => {
  try {
    const user = req.user!;
    if (user.role !== 'crm_admin' && user.role !== 'sales_manager') {
      throw new AppError(403, 'FORBIDDEN', 'Only CRM Admins and Sales Managers can view audit logs');
    }
    const db = getDb();
    const logs = await db.query(
      `SELECT al.*, u.full_name AS actor_name, u.email AS actor_email
       FROM audit_logs al LEFT JOIN users u ON u.id = al.actor_id
       WHERE al.org_id = $1
       ORDER BY al.created_at DESC
       LIMIT 100`,
      [user.orgId]
    );
    res.json({ data: logs.rows, meta: { requestId: req.requestId } });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/system-diagnostics', requirePermission('*'), async (req, res, next) => {
  try {
    const db = getDb();
    const [migrations, counts] = await Promise.all([
      db.query(`SELECT version, applied_at FROM schema_migrations ORDER BY version`),
      db.query(`
        SELECT
          (SELECT COUNT(*)::int FROM leads WHERE org_id = $1) AS leads,
          (SELECT COUNT(*)::int FROM contacts WHERE org_id = $1) AS contacts,
          (SELECT COUNT(*)::int FROM companies WHERE org_id = $1) AS companies,
          (SELECT COUNT(*)::int FROM opportunities WHERE org_id = $1) AS opportunities,
          (SELECT COUNT(*)::int FROM activities WHERE org_id = $1) AS activities,
          (SELECT COUNT(*)::int FROM audit_logs WHERE org_id = $1) AS audit_logs
      `, [req.user!.orgId]),
    ]);
    res.json({
      data: {
        dbAdapter: db.kind,
        migrations: migrations.rows,
        counts: counts.rows[0],
        timestamp: new Date().toISOString(),
      },
      meta: { requestId: req.requestId },
    });
  } catch (err) {
    next(err);
  }
});
