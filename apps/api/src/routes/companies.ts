import { Router } from 'express';
import crypto from 'crypto';
import { createCompanySchema } from '@clientsphere/shared';
import { getDb } from '../db/pool';
import { authenticateJwt, authorizeRecordAccess, requirePermission } from '../middleware/auth';
import { AppError } from '../middleware/requestContext';
import { recordAuditLog } from '../services/auditService';
import { normalizeCompanyName } from '../utils/crypto';

export const companiesRouter = Router();
companiesRouter.use(authenticateJwt);

companiesRouter.get('/', requirePermission('companies:read'), async (req, res, next) => {
  try {
    const db = getDb();
    const user = req.user!;
    const q = String(req.query.q || '').trim().toLowerCase();
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 25)));
    const offset = (page - 1) * limit;

    const params: unknown[] = [user.orgId];
    let filterSql = 'c.org_id = $1';
    if (q) {
      params.push(`%${q}%`);
      filterSql += ` AND (LOWER(c.name) LIKE $${params.length} OR LOWER(COALESCE(c.domain, '')) LIKE $${params.length} OR LOWER(COALESCE(c.industry, '')) LIKE $${params.length})`;
    }

    const countRes = await db.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM companies c WHERE ${filterSql}`, params);
    const total = Number(countRes.rows[0]?.cnt || 0);

    const rowsRes = await db.query(
      `SELECT c.*, u.full_name AS owner_name,
              COUNT(DISTINCT cc.contact_id)::int AS contact_count,
              COUNT(DISTINCT o.id)::int AS opportunity_count,
              COALESCE(SUM(DISTINCT CASE WHEN ps.is_closed_lost IS NOT TRUE THEN o.amount ELSE 0 END), 0)::float AS pipeline_value
       FROM companies c
       LEFT JOIN users u ON u.id = c.owner_id
       LEFT JOIN contact_companies cc ON cc.company_id = c.id AND cc.is_active = TRUE
       LEFT JOIN opportunities o ON o.primary_company_id = c.id
       LEFT JOIN pipeline_stages ps ON ps.id = o.stage_id
       WHERE ${filterSql}
       GROUP BY c.id, u.full_name
       ORDER BY c.name ASC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    );

    res.json({
      data: rowsRes.rows,
      meta: {
        requestId: req.requestId,
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (err) {
    next(err);
  }
});

companiesRouter.post('/', requirePermission('companies:write'), async (req, res, next) => {
  try {
    const input = createCompanySchema.parse(req.body);
    const user = req.user!;
    const db = getDb();
    const id = crypto.randomUUID();
    const normDomain = input.domain ? input.domain.trim().toLowerCase() : null;
    const normName = normalizeCompanyName(input.name);

    const inserted = await db.query(
      `INSERT INTO companies (id, org_id, owner_id, team_id, name, normalized_name, domain, normalized_domain, industry, employee_count, annual_revenue, website, dedup_key, custom_fields)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       RETURNING *`,
      [
        id,
        user.orgId,
        input.ownerId ?? user.userId,
        user.teamId,
        input.name,
        normName,
        input.domain ?? null,
        normDomain,
        input.industry ?? null,
        input.employeeCount ?? null,
        input.annualRevenue ?? null,
        input.website ?? null,
        normDomain ? `domain:${normDomain}` : `name:${normName}`,
        JSON.stringify(input.customFields ?? {}),
      ]
    );

    await recordAuditLog({
      orgId: user.orgId,
      actorId: user.userId,
      actorRole: user.role,
      action: 'COMPANY_CREATED',
      entityType: 'company',
      entityId: id,
      requestId: req.requestId,
      afterState: inserted.rows[0],
    });

    res.status(201).json({ data: inserted.rows[0], meta: { requestId: req.requestId } });
  } catch (err) {
    next(err);
  }
});

companiesRouter.get('/:id', requirePermission('companies:read'), async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const access = await authorizeRecordAccess({
      user: req.user!,
      entityType: 'company',
      recordId: id,
      requiredAccess: 'read',
    });
    if (!access.allowed) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have access to this company');
    }

    const db = getDb();
    const compRes = await db.query(
      `SELECT c.*, u.full_name AS owner_name
       FROM companies c LEFT JOIN users u ON u.id = c.owner_id
       WHERE c.id = $1 AND c.org_id = $2`,
      [id, req.user!.orgId]
    );

    // M2M Contacts affiliated with this company
    const contactsRes = await db.query(
      `SELECT ct.id, ct.first_name, ct.last_name, ct.email, ct.phone,
              cc.role_title, cc.department, cc.is_primary, cc.start_date, cc.is_active, cc.relationship_notes
       FROM contact_companies cc
       JOIN contacts ct ON ct.id = cc.contact_id
       WHERE cc.org_id = $1 AND cc.company_id = $2
       ORDER BY cc.is_primary DESC, ct.last_name ASC`,
      [req.user!.orgId, id]
    );

    const oppsRes = await db.query(
      `SELECT o.id, o.title, o.amount, o.probability, o.forecast_category, o.expected_close_date,
              ps.name AS stage_name, u.full_name AS owner_name
       FROM opportunities o
       JOIN pipeline_stages ps ON ps.id = o.stage_id
       LEFT JOIN users u ON u.id = o.owner_id
       WHERE o.org_id = $1 AND o.primary_company_id = $2
       ORDER BY o.expected_close_date ASC`,
      [req.user!.orgId, id]
    );

    const actsRes = await db.query(
      `SELECT a.*, u.full_name AS actor_name
       FROM activities a LEFT JOIN users u ON u.id = a.actor_id
       WHERE a.org_id = $1 AND (a.company_id = $2 OR (a.entity_type = 'company' AND a.entity_id = $2))
       ORDER BY a.created_at DESC`,
      [req.user!.orgId, id]
    );

    res.json({
      data: {
        ...compRes.rows[0],
        affiliatedContacts: contactsRes.rows,
        opportunities: oppsRes.rows,
        activities: actsRes.rows,
      },
      meta: { requestId: req.requestId },
    });
  } catch (err) {
    next(err);
  }
});

companiesRouter.patch('/:id', requirePermission('companies:write'), async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const access = await authorizeRecordAccess({
      user: req.user!,
      entityType: 'company',
      recordId: id,
      requiredAccess: 'read_write',
    });
    if (!access.allowed) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have write access to this company');
    }

    const input = createCompanySchema.partial().parse(req.body);
    const db = getDb();
    const currRes = await db.query<any>(`SELECT * FROM companies WHERE id = $1 AND org_id = $2`, [
      id,
      req.user!.orgId,
    ]);
    const current = currRes.rows[0];
    const nextName = input.name ?? current.name;
    const nextDomain = input.domain !== undefined ? input.domain : current.domain;

    const updated = await db.query(
      `UPDATE companies
       SET name = $1, normalized_name = $2, domain = $3, normalized_domain = $4,
           industry = $5, employee_count = $6, annual_revenue = $7, website = $8,
           version = version + 1, updated_at = NOW()
       WHERE id = $9 AND org_id = $10
       RETURNING *`,
      [
        nextName,
        normalizeCompanyName(nextName),
        nextDomain,
        nextDomain ? nextDomain.trim().toLowerCase() : null,
        input.industry !== undefined ? input.industry : current.industry,
        input.employeeCount !== undefined ? input.employeeCount : current.employee_count,
        input.annualRevenue !== undefined ? input.annualRevenue : current.annual_revenue,
        input.website !== undefined ? input.website : current.website,
        id,
        req.user!.orgId,
      ]
    );

    await recordAuditLog({
      orgId: req.user!.orgId,
      actorId: req.user!.userId,
      actorRole: req.user!.role,
      action: 'COMPANY_UPDATED',
      entityType: 'company',
      entityId: id,
      requestId: req.requestId,
      beforeState: current,
      afterState: updated.rows[0],
    });

    res.json({ data: updated.rows[0], meta: { requestId: req.requestId } });
  } catch (err) {
    next(err);
  }
});
