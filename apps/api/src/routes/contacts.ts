import { Router } from 'express';
import crypto from 'crypto';
import { createContactSchema, linkContactCompanySchema } from '@clientsphere/shared';
import { getDb } from '../db/pool';
import {
  authenticateJwt,
  authorizeRecordAccess,
  canViewSensitiveContactFields,
  requirePermission,
} from '../middleware/auth';
import { AppError } from '../middleware/requestContext';
import { recordAuditLog } from '../services/auditService';
import { normalizeEmail, normalizePhone } from '../utils/crypto';

export const contactsRouter = Router();
contactsRouter.use(authenticateJwt);

function sanitizeContactRow(row: any, revealSensitive: boolean) {
  if (revealSensitive) return row;
  return {
    ...row,
    personal_phone: row.personal_phone ? '***-***-' + String(row.personal_phone).slice(-4) : null,
    tax_id_last4: row.tax_id_last4 ? '****' : null,
    consent_ip: row.consent_ip ? '[REDACTED]' : null,
    sensitive_fields_masked: true,
  };
}

contactsRouter.get('/', requirePermission('contacts:read'), async (req, res, next) => {
  try {
    const db = getDb();
    const user = req.user!;
    const q = String(req.query.q || '').trim().toLowerCase();
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 25)));
    const offset = (page - 1) * limit;

    const params: unknown[] = [user.orgId];
    let filterSql = 'ct.org_id = $1';
    if (q) {
      params.push(`%${q}%`);
      filterSql += ` AND (LOWER(ct.first_name || ' ' || ct.last_name) LIKE $${params.length} OR LOWER(ct.email) LIKE $${params.length})`;
    }

    const countRes = await db.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM contacts ct WHERE ${filterSql}`, params);
    const total = Number(countRes.rows[0]?.cnt || 0);

    const rowsRes = await db.query(
      `SELECT ct.*, u.full_name AS owner_name,
              COALESCE(
                JSON_AGG(
                  DISTINCT JSONB_BUILD_OBJECT(
                    'companyId', comp.id,
                    'companyName', comp.name,
                    'roleTitle', cc.role_title,
                    'isPrimary', cc.is_primary,
                    'isActive', cc.is_active
                  )
                ) FILTER (WHERE comp.id IS NOT NULL),
                '[]'::json
              ) AS companies
       FROM contacts ct
       LEFT JOIN users u ON u.id = ct.owner_id
       LEFT JOIN contact_companies cc ON cc.contact_id = ct.id
       LEFT JOIN companies comp ON comp.id = cc.company_id
       WHERE ${filterSql}
       GROUP BY ct.id, u.full_name
       ORDER BY ct.last_name ASC, ct.first_name ASC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    );

    res.json({
      data: rowsRes.rows.map((r) => sanitizeContactRow(r, false)),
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

contactsRouter.post('/', requirePermission('contacts:write'), async (req, res, next) => {
  try {
    const input = createContactSchema.parse(req.body);
    const user = req.user!;
    const db = getDb();

    const contactId = crypto.randomUUID();
    const normEmail = normalizeEmail(input.email);
    const normPhone = normalizePhone(input.phone);

    const created = await db.withTransaction(async (tx) => {
      const ins = await tx.query(
        `INSERT INTO contacts (id, org_id, owner_id, team_id, first_name, last_name, email, normalized_email, phone, normalized_phone, personal_phone, tax_id_last4, consent_email, consent_phone, consent_ip, dedup_key, custom_fields)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
         RETURNING *`,
        [
          contactId,
          user.orgId,
          user.userId,
          user.teamId,
          input.firstName,
          input.lastName,
          input.email,
          normEmail,
          input.phone ?? null,
          normPhone || null,
          input.personalPhone ?? null,
          input.taxIdLast4 ?? null,
          input.consentEmail,
          input.consentPhone,
          req.ip || '127.0.0.1',
          `email:${normEmail}`,
          JSON.stringify(input.customFields ?? {}),
        ]
      );

      if (input.companyId) {
        await tx.query(
          `INSERT INTO contact_companies (org_id, contact_id, company_id, role_title, is_primary, start_date, is_active)
           VALUES ($1, $2, $3, $4, TRUE, CURRENT_DATE, TRUE)`,
          [user.orgId, contactId, input.companyId, input.roleTitle || 'Primary Contact']
        );
      }

      await recordAuditLog(
        {
          orgId: user.orgId,
          actorId: user.userId,
          actorRole: user.role,
          action: 'CONTACT_CREATED',
          entityType: 'contact',
          entityId: contactId,
          requestId: req.requestId,
          afterState: { email: input.email, companyId: input.companyId ?? null },
        },
        tx
      );

      return ins.rows[0];
    });

    res.status(201).json({
      data: sanitizeContactRow(created, canViewSensitiveContactFields(user.role)),
      meta: { requestId: req.requestId },
    });
  } catch (err) {
    next(err);
  }
});

contactsRouter.get('/:id', requirePermission('contacts:read'), async (req, res, next) => {
  try {
    const user = req.user!;
    const includeSensitive = req.query.includeSensitive === 'true';

    const contactId = String(req.params.id);
    const access = await authorizeRecordAccess({
      user,
      entityType: 'contact',
      recordId: contactId,
      requiredAccess: 'read',
    });
    if (!access.allowed) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have access to this contact');
    }

    if (includeSensitive && !canViewSensitiveContactFields(user.role)) {
      throw new AppError(
        403,
        'FIELD_ACCESS_DENIED',
        `Role '${user.role}' is restricted from viewing sensitive customer PII fields`
      );
    }

    const db = getDb();
    const ctRes = await db.query(
      `SELECT ct.*, u.full_name AS owner_name
       FROM contacts ct LEFT JOIN users u ON u.id = ct.owner_id
       WHERE ct.id = $1 AND ct.org_id = $2`,
      [contactId, user.orgId]
    );

    if (includeSensitive) {
      // Assessment 04: audit access to sensitive customer data
      await recordAuditLog({
        orgId: user.orgId,
        actorId: user.userId,
        actorRole: user.role,
        action: 'SENSITIVE_DATA_ACCESS',
        entityType: 'contact',
        entityId: contactId,
        requestId: req.requestId,
        ipAddress: req.ip,
        metadata: { fieldsAccessed: ['personal_phone', 'tax_id_last4', 'consent_ip'] },
      });
    }

    const companiesRes = await db.query(
      `SELECT cc.*, comp.name AS company_name, comp.domain AS company_domain, comp.industry
       FROM contact_companies cc
       JOIN companies comp ON comp.id = cc.company_id
       WHERE cc.org_id = $1 AND cc.contact_id = $2
       ORDER BY cc.is_primary DESC, comp.name ASC`,
      [user.orgId, contactId]
    );

    const oppsRes = await db.query(
      `SELECT DISTINCT o.id, o.title, o.amount, o.probability, ps.name AS stage_name, oc.stakeholder_role
       FROM opportunities o
       JOIN pipeline_stages ps ON ps.id = o.stage_id
       LEFT JOIN opportunity_contacts oc ON oc.opportunity_id = o.id AND oc.contact_id = $2
       WHERE o.org_id = $1 AND (o.primary_contact_id = $2 OR oc.contact_id = $2)`,
      [user.orgId, contactId]
    );

    const actsRes = await db.query(
      `SELECT a.*, u.full_name AS actor_name
       FROM activities a LEFT JOIN users u ON u.id = a.actor_id
       WHERE a.org_id = $1 AND (a.contact_id = $2 OR (a.entity_type = 'contact' AND a.entity_id = $2))
       ORDER BY a.created_at DESC`,
      [user.orgId, contactId]
    );

    res.json({
      data: {
        ...sanitizeContactRow(ctRes.rows[0], includeSensitive),
        companies: companiesRes.rows,
        opportunities: oppsRes.rows,
        activities: actsRes.rows,
      },
      meta: { requestId: req.requestId },
    });
  } catch (err) {
    next(err);
  }
});

/**
 * M2M Relationship endpoint: Link or update a Contact <-> Company affiliation (Capstone Challenge)
 */
contactsRouter.post('/:id/companies', requirePermission('contacts:write'), async (req, res, next) => {
  try {
    const input = linkContactCompanySchema.parse(req.body);
    const user = req.user!;
    const contactId = String(req.params.id);
    const access = await authorizeRecordAccess({
      user,
      entityType: 'contact',
      recordId: contactId,
      requiredAccess: 'read_write',
    });
    if (!access.allowed) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have write access to this contact');
    }

    const db = getDb();
    const result = await db.withTransaction(async (tx) => {
      const compRes = await tx.query('SELECT id FROM companies WHERE id = $1 AND org_id = $2', [
        input.companyId,
        user.orgId,
      ]);
      if (compRes.rows.length === 0) {
        throw new AppError(404, 'COMPANY_NOT_FOUND', 'Target company does not exist in this organization');
      }

      if (input.isPrimary) {
        await tx.query(
          `UPDATE contact_companies SET is_primary = FALSE WHERE org_id = $1 AND contact_id = $2`,
          [user.orgId, contactId]
        );
      }

      const upserted = await tx.query(
        `INSERT INTO contact_companies (org_id, contact_id, company_id, role_title, department, is_primary, start_date, end_date, is_active, relationship_notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE, $9)
         ON CONFLICT (org_id, contact_id, company_id)
         DO UPDATE SET role_title = EXCLUDED.role_title,
                       department = EXCLUDED.department,
                       is_primary = EXCLUDED.is_primary,
                       relationship_notes = EXCLUDED.relationship_notes,
                       is_active = TRUE
         RETURNING *`,
        [
          user.orgId,
          contactId,
          input.companyId,
          input.roleTitle,
          input.department ?? null,
          input.isPrimary,
          input.startDate ?? null,
          input.endDate ?? null,
          input.relationshipNotes ?? null,
        ]
      );

      await recordAuditLog(
        {
          orgId: user.orgId,
          actorId: user.userId,
          actorRole: user.role,
          action: 'CONTACT_COMPANY_LINKED',
          entityType: 'contact',
          entityId: contactId,
          requestId: req.requestId,
          afterState: upserted.rows[0],
        },
        tx
      );
      return upserted.rows[0];
    });

    res.status(201).json({ data: result, meta: { requestId: req.requestId } });
  } catch (err) {
    next(err);
  }
});

contactsRouter.delete('/:id/companies/:companyId', requirePermission('contacts:write'), async (req, res, next) => {
  try {
    const user = req.user!;
    const contactId = String(req.params.id);
    const companyId = String(req.params.companyId);
    const access = await authorizeRecordAccess({
      user,
      entityType: 'contact',
      recordId: contactId,
      requiredAccess: 'read_write',
    });
    if (!access.allowed) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have write access to this contact');
    }

    const db = getDb();
    await db.withTransaction(async (tx) => {
      // Preserve relationship integrity: prevent unlinking if contact is primary contact on an active opportunity with this company
      const oppCheck = await tx.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt FROM opportunities
         WHERE org_id = $1 AND primary_contact_id = $2 AND primary_company_id = $3 AND closed_at IS NULL`,
        [user.orgId, contactId, companyId]
      );
      if (Number(oppCheck.rows[0]?.cnt || 0) > 0) {
        throw new AppError(
          409,
          'RELATIONSHIP_IN_USE',
          'Cannot unlink primary company while contact is primary stakeholder on an open opportunity at that company.'
        );
      }

      await tx.query(
        `DELETE FROM contact_companies WHERE org_id = $1 AND contact_id = $2 AND company_id = $3`,
        [user.orgId, contactId, companyId]
      );

      await recordAuditLog(
        {
          orgId: user.orgId,
          actorId: user.userId,
          actorRole: user.role,
          action: 'CONTACT_COMPANY_UNLINKED',
          entityType: 'contact',
          entityId: contactId,
          requestId: req.requestId,
          metadata: { companyId },
        },
        tx
      );
    });

    res.json({ data: { unlinked: true }, meta: { requestId: req.requestId } });
  } catch (err) {
    next(err);
  }
});
