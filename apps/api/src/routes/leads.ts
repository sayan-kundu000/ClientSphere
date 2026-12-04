import { Router } from 'express';
import crypto from 'crypto';
import { createLeadSchema, updateLeadSchema } from '@clientsphere/shared';
import { getDb } from '../db/pool';
import { authenticateJwt, authorizeRecordAccess, requirePermission } from '../middleware/auth';
import { AppError } from '../middleware/requestContext';
import { recordAuditLog } from '../services/auditService';
import { dispatchAutomationEvent } from '../services/automationEngine';
import { scoreLeadViaIntelligence } from '../services/intelligenceClient';
import { normalizeCompanyName, normalizeEmail, normalizePhone } from '../utils/crypto';

export const leadsRouter = Router();
leadsRouter.use(authenticateJwt);

leadsRouter.get('/', requirePermission('leads:read'), async (req, res, next) => {
  try {
    const db = getDb();
    const user = req.user!;
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 25)));
    const offset = (page - 1) * limit;
    const q = String(req.query.q || '').trim().toLowerCase();
    const status = String(req.query.status || '').trim();
    const tier = String(req.query.tier || '').trim();

    const conditions: string[] = ['l.org_id = $1'];
    const params: unknown[] = [user.orgId];

    // Row-level RBAC scoping
    if (user.role === 'sales_rep') {
      params.push(user.userId);
      conditions.push(`(l.owner_id = $${params.length} OR l.owner_id IS NULL)`);
    } else if (user.role === 'sales_manager' && user.teamId) {
      params.push(user.teamId);
      conditions.push(`(l.team_id = $${params.length} OR l.team_id IS NULL)`);
    }

    if (q) {
      params.push(`%${q}%`);
      conditions.push(
        `(LOWER(l.first_name || ' ' || l.last_name) LIKE $${params.length} OR LOWER(l.email) LIKE $${params.length} OR LOWER(l.company_name) LIKE $${params.length})`
      );
    }
    if (status) {
      params.push(status);
      conditions.push(`l.status = $${params.length}`);
    }
    if (tier) {
      params.push(tier);
      conditions.push(`l.score_tier = $${params.length}`);
    }

    const whereSql = conditions.join(' AND ');
    const countRes = await db.query<{ cnt: string }>(`SELECT COUNT(*)::text AS cnt FROM leads l WHERE ${whereSql}`, params);
    const total = Number(countRes.rows[0]?.cnt || 0);

    const listRes = await db.query(
      `SELECT l.*, u.full_name AS owner_name
       FROM leads l
       LEFT JOIN users u ON u.id = l.owner_id
       WHERE ${whereSql}
       ORDER BY l.score DESC, l.created_at DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    );

    res.json({
      data: listRes.rows,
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

leadsRouter.post('/', requirePermission('leads:write'), async (req, res, next) => {
  try {
    const input = createLeadSchema.parse(req.body);
    const user = req.user!;
    const db = getDb();

    const normEmail = normalizeEmail(input.email);
    const normPhone = normalizePhone(input.phone);
    const normComp = normalizeCompanyName(input.companyName);
    const dedupKey = `email:${normEmail}`;

    // Explicit owner selection or safe active sales_rep assignment (fixes Incident 02)
    let assignedOwnerId = input.ownerId ?? null;
    let assignedTeamId = user.teamId;
    if (!assignedOwnerId) {
      if (user.role === 'sales_rep') {
        assignedOwnerId = user.userId;
      } else {
        const repRes = await db.query<{ id: string; team_id: string | null }>(
          `SELECT id, team_id FROM users
           WHERE org_id = $1 AND role = 'sales_rep' AND is_active = TRUE
           ORDER BY COALESCE(last_assigned_at, '1970-01-01'::timestamptz) ASC, created_at ASC
           LIMIT 1`,
          [user.orgId]
        );
        if (repRes.rows.length > 0) {
          assignedOwnerId = repRes.rows[0].id;
          assignedTeamId = repRes.rows[0].team_id;
          await db.query('UPDATE users SET last_assigned_at = NOW() WHERE id = $1', [assignedOwnerId]);
        }
      }
    }

    const scored = await scoreLeadViaIntelligence(
      {
        firstName: input.firstName,
        lastName: input.lastName,
        email: input.email,
        phone: input.phone,
        companyName: input.companyName,
        jobTitle: input.jobTitle,
        source: input.source,
        consentMarketing: input.consentMarketing,
      },
      req.requestId
    );

    const leadId = crypto.randomUUID();
    const inserted = await db.query(
      `INSERT INTO leads (id, org_id, owner_id, team_id, first_name, last_name, email, normalized_email, phone, normalized_phone, company_name, normalized_company, job_title, source, status, score, score_tier, score_factors, dedup_key, consent_marketing, custom_fields)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21)
       RETURNING *`,
      [
        leadId,
        user.orgId,
        assignedOwnerId,
        assignedTeamId,
        input.firstName,
        input.lastName,
        input.email,
        normEmail,
        input.phone ?? null,
        normPhone || null,
        input.companyName,
        normComp,
        input.jobTitle ?? null,
        input.source,
        input.status,
        scored.score,
        scored.tier,
        JSON.stringify(scored.factors),
        dedupKey,
        input.consentMarketing,
        JSON.stringify(input.customFields ?? {}),
      ]
    );

    const createdLead = inserted.rows[0];
    await recordAuditLog({
      orgId: user.orgId,
      actorId: user.userId,
      actorRole: user.role,
      action: 'LEAD_CREATED',
      entityType: 'lead',
      entityId: leadId,
      requestId: req.requestId,
      afterState: createdLead,
    });

    // Trigger Workflow Automation Engine (Assessment 07)
    await dispatchAutomationEvent({
      orgId: user.orgId,
      event: 'lead.created',
      entityType: 'lead',
      entityId: leadId,
      payload: {
        id: leadId,
        email: input.email,
        score: scored.score,
        scoreTier: scored.tier,
        source: input.source,
        status: input.status,
      },
      correlationId: req.requestId,
    });

    res.status(201).json({ data: createdLead, meta: { requestId: req.requestId } });
  } catch (err) {
    next(err);
  }
});

leadsRouter.get('/:id', requirePermission('leads:read'), async (req, res, next) => {
  try {
    const leadId = String(req.params.id);
    const access = await authorizeRecordAccess({
      user: req.user!,
      entityType: 'lead',
      recordId: leadId,
      requiredAccess: 'read',
    });
    if (!access.allowed) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have access to this lead');
    }
    const db = getDb();
    const resLead = await db.query(
      `SELECT l.*, u.full_name AS owner_name
       FROM leads l LEFT JOIN users u ON u.id = l.owner_id
       WHERE l.id = $1 AND l.org_id = $2`,
      [leadId, req.user!.orgId]
    );
    const acts = await db.query(
      `SELECT * FROM activities WHERE org_id = $1 AND entity_type = 'lead' AND entity_id = $2 ORDER BY created_at DESC`,
      [req.user!.orgId, leadId]
    );
    res.json({ data: { ...resLead.rows[0], activities: acts.rows }, meta: { requestId: req.requestId } });
  } catch (err) {
    next(err);
  }
});

leadsRouter.patch('/:id', requirePermission('leads:write'), async (req, res, next) => {
  try {
    const leadId = String(req.params.id);
    const input = updateLeadSchema.parse(req.body);
    const user = req.user!;
    const access = await authorizeRecordAccess({
      user,
      entityType: 'lead',
      recordId: leadId,
      requiredAccess: 'read_write',
    });
    if (!access.allowed) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have write access to this lead');
    }

    const db = getDb();
    const currRes = await db.query<any>(`SELECT * FROM leads WHERE id = $1 AND org_id = $2`, [
      leadId,
      user.orgId,
    ]);
    const current = currRes.rows[0];
    if (input.version !== undefined && input.version !== current.version) {
      throw new AppError(409, 'CONCURRENT_MODIFICATION', 'Lead was modified by another request. Reload and retry.');
    }

    const nextFirst = input.firstName ?? current.first_name;
    const nextLast = input.lastName ?? current.last_name;
    const nextEmail = input.email ?? current.email;
    const nextPhone = input.phone !== undefined ? input.phone : current.phone;
    const nextComp = input.companyName ?? current.company_name;
    const nextTitle = input.jobTitle !== undefined ? input.jobTitle : current.job_title;
    const nextSource = input.source ?? current.source;
    const nextStatus = input.status ?? current.status;
    const nextConsent = input.consentMarketing ?? current.consent_marketing;

    const scored = await scoreLeadViaIntelligence(
      {
        firstName: nextFirst,
        lastName: nextLast,
        email: nextEmail,
        phone: nextPhone,
        companyName: nextComp,
        jobTitle: nextTitle,
        source: nextSource,
        consentMarketing: nextConsent,
      },
      req.requestId
    );

    const updated = await db.query(
      `UPDATE leads
       SET first_name = $1, last_name = $2, email = $3, normalized_email = $4,
           phone = $5, normalized_phone = $6, company_name = $7, normalized_company = $8,
           job_title = $9, source = $10, status = $11, consent_marketing = $12,
           score = $13, score_tier = $14, score_factors = $15,
           owner_id = COALESCE($16, owner_id),
           version = version + 1, updated_at = NOW()
       WHERE id = $17 AND org_id = $18
       RETURNING *`,
      [
        nextFirst,
        nextLast,
        nextEmail,
        normalizeEmail(nextEmail),
        nextPhone,
        normalizePhone(nextPhone) || null,
        nextComp,
        normalizeCompanyName(nextComp),
        nextTitle,
        nextSource,
        nextStatus,
        nextConsent,
        scored.score,
        scored.tier,
        JSON.stringify(scored.factors),
        input.ownerId ?? null,
        leadId,
        user.orgId,
      ]
    );

    await recordAuditLog({
      orgId: user.orgId,
      actorId: user.userId,
      actorRole: user.role,
      action: 'LEAD_UPDATED',
      entityType: 'lead',
      entityId: leadId,
      requestId: req.requestId,
      beforeState: current,
      afterState: updated.rows[0],
    });

    if (nextStatus === 'qualified' && current.status !== 'qualified') {
      await dispatchAutomationEvent({
        orgId: user.orgId,
        event: 'lead.qualified',
        entityType: 'lead',
        entityId: leadId,
        payload: { id: leadId, status: nextStatus, score: scored.score, email: nextEmail },
        correlationId: req.requestId,
      });
    }

    res.json({ data: updated.rows[0], meta: { requestId: req.requestId } });
  } catch (err) {
    next(err);
  }
});

/**
 * Transactional Lead Conversion -> Creates/matches Company + Contact + M2M contact_companies + optional Opportunity.
 */
leadsRouter.post('/:id/convert', requirePermission('leads:convert'), async (req, res, next) => {
  try {
    const user = req.user!;
    const createOpp = req.body?.createOpportunity !== false;
    const opportunityTitle = req.body?.opportunityTitle ? String(req.body.opportunityTitle).trim() : null;
    const amount = Number(req.body?.amount || 45000);
    const expectedCloseDate = String(req.body?.expectedCloseDate || new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10));

    const leadId = String(req.params.id);
    const access = await authorizeRecordAccess({
      user,
      entityType: 'lead',
      recordId: leadId,
      requiredAccess: 'read_write',
    });
    if (!access.allowed) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have access to convert this lead');
    }

    const db = getDb();
    const result = await db.withTransaction(async (tx) => {
      const leadRes = await tx.query<any>(
        `SELECT * FROM leads WHERE id = $1 AND org_id = $2 FOR UPDATE`,
        [leadId, user.orgId]
      );
      const lead = leadRes.rows[0];
      if (!lead) throw new AppError(404, 'NOT_FOUND', 'Lead not found');
      if (lead.status === 'converted') {
        throw new AppError(409, 'ALREADY_CONVERTED', 'Lead has already been converted');
      }

      // 1. Find or create Company
      const domain = lead.email.includes('@') ? lead.email.split('@')[1].toLowerCase() : null;
      const isFreeDomain = domain && ['gmail.com', 'yahoo.com', 'outlook.com', 'hotmail.com'].includes(domain);
      const normDomain = domain && !isFreeDomain ? domain : null;

      let companyId: string;
      const existingComp = await tx.query<{ id: string }>(
        `SELECT id FROM companies WHERE org_id = $1 AND (normalized_name = $2 OR ($3::text IS NOT NULL AND normalized_domain = $3)) LIMIT 1`,
        [user.orgId, lead.normalized_company, normDomain]
      );
      if (existingComp.rows.length > 0) {
        companyId = existingComp.rows[0].id;
      } else {
        companyId = crypto.randomUUID();
        await tx.query(
          `INSERT INTO companies (id, org_id, owner_id, team_id, name, normalized_name, domain, normalized_domain, dedup_key)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            companyId,
            user.orgId,
            lead.owner_id ?? user.userId,
            lead.team_id ?? user.teamId,
            lead.company_name,
            lead.normalized_company,
            normDomain,
            normDomain,
            normDomain ? `domain:${normDomain}` : `name:${lead.normalized_company}`,
          ]
        );
      }

      // 2. Find or create Contact
      let contactId: string;
      const existingContact = await tx.query<{ id: string }>(
        `SELECT id FROM contacts WHERE org_id = $1 AND normalized_email = $2 LIMIT 1`,
        [user.orgId, lead.normalized_email]
      );
      if (existingContact.rows.length > 0) {
        contactId = existingContact.rows[0].id;
      } else {
        contactId = crypto.randomUUID();
        await tx.query(
          `INSERT INTO contacts (id, org_id, owner_id, team_id, first_name, last_name, email, normalized_email, phone, normalized_phone, consent_email, dedup_key)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [
            contactId,
            user.orgId,
            lead.owner_id ?? user.userId,
            lead.team_id ?? user.teamId,
            lead.first_name,
            lead.last_name,
            lead.email,
            lead.normalized_email,
            lead.phone,
            lead.normalized_phone,
            lead.consent_marketing,
            lead.dedup_key,
          ]
        );
      }

      // 3. Link M2M contact_companies
      await tx.query(
        `INSERT INTO contact_companies (org_id, contact_id, company_id, role_title, is_primary, start_date, is_active)
         VALUES ($1, $2, $3, $4, TRUE, CURRENT_DATE, TRUE)
         ON CONFLICT (org_id, contact_id, company_id) DO NOTHING`,
        [user.orgId, contactId, companyId, lead.job_title || 'Key Stakeholder']
      );

      // 4. Optional Opportunity creation
      let opportunityId: string | null = null;
      if (createOpp) {
        const pipeRes = await tx.query<{ id: string; stage_id: string; default_probability: number; forecast_category: string }>(
          `SELECT p.id, s.id AS stage_id, s.default_probability, s.forecast_category
           FROM pipelines p
           JOIN pipeline_stages s ON s.pipeline_id = p.id
           WHERE p.org_id = $1
           ORDER BY p.is_default DESC, s.position ASC
           LIMIT 1`,
          [user.orgId]
        );
        if (pipeRes.rows.length > 0) {
          const st = pipeRes.rows[0];
          opportunityId = crypto.randomUUID();
          await tx.query(
            `INSERT INTO opportunities (id, org_id, pipeline_id, stage_id, primary_company_id, primary_contact_id, owner_id, team_id, title, amount, probability, forecast_category, expected_close_date)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
            [
              opportunityId,
              user.orgId,
              st.id,
              st.stage_id,
              companyId,
              contactId,
              lead.owner_id ?? user.userId,
              lead.team_id ?? user.teamId,
              opportunityTitle || `${lead.company_name} Expansion Opportunity`,
              amount,
              st.default_probability,
              st.forecast_category,
              expectedCloseDate,
            ]
          );
          await tx.query(
            `INSERT INTO opportunity_team_members (org_id, opportunity_id, user_id, team_role, split_pct, access_level)
             VALUES ($1, $2, $3, 'lead_ae', 100, 'read_write')
             ON CONFLICT (org_id, opportunity_id, user_id) DO NOTHING`,
            [user.orgId, opportunityId, lead.owner_id ?? user.userId]
          );
        }
      }

      const updatedLead = await tx.query(
        `UPDATE leads
         SET status = 'converted', converted_contact_id = $1, converted_company_id = $2, converted_opportunity_id = $3, converted_at = NOW(), version = version + 1, updated_at = NOW()
         WHERE id = $4
         RETURNING *`,
        [contactId, companyId, opportunityId, lead.id]
      );

      await recordAuditLog(
        {
          orgId: user.orgId,
          actorId: user.userId,
          actorRole: user.role,
          action: 'LEAD_CONVERTED',
          entityType: 'lead',
          entityId: lead.id,
          requestId: req.requestId,
          afterState: { contactId, companyId, opportunityId },
        },
        tx
      );

      return {
        lead: updatedLead.rows[0],
        companyId,
        contactId,
        opportunityId,
      };
    });

    res.json({ data: result, meta: { requestId: req.requestId } });
  } catch (err) {
    next(err);
  }
});

leadsRouter.delete('/:id', requirePermission('leads:write'), async (req, res, next) => {
  try {
    const leadId = String(req.params.id);
    const access = await authorizeRecordAccess({
      user: req.user!,
      entityType: 'lead',
      recordId: leadId,
      requiredAccess: 'read_write',
    });
    if (!access.allowed) {
      throw new AppError(403, 'FORBIDDEN', 'Cannot delete a lead you do not own');
    }
    const db = getDb();
    await db.query(`DELETE FROM leads WHERE id = $1 AND org_id = $2`, [leadId, req.user!.orgId]);
    await recordAuditLog({
      orgId: req.user!.orgId,
      actorId: req.user!.userId,
      actorRole: req.user!.role,
      action: 'LEAD_DELETED',
      entityType: 'lead',
      entityId: leadId,
      requestId: req.requestId,
    });
    res.json({ data: { deleted: true }, meta: { requestId: req.requestId } });
  } catch (err) {
    next(err);
  }
});
