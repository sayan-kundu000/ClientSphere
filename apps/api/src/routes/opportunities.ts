import { Router } from 'express';
import crypto from 'crypto';
import {
  createOpportunitySchema,
  opportunityTeamMemberSchema,
  transitionStageSchema,
} from '@clientsphere/shared';
import { getDb } from '../db/pool';
import {
  authenticateJwt,
  authorizeRecordAccess,
  canViewSensitiveOpportunityFields,
  requirePermission,
} from '../middleware/auth';
import { AppError } from '../middleware/requestContext';
import { recordAuditLog } from '../services/auditService';
import { dispatchAutomationEvent } from '../services/automationEngine';

export const opportunitiesRouter = Router();
opportunitiesRouter.use(authenticateJwt);

function sanitizeOpportunityRow(row: any, canViewSensitive: boolean) {
  if (canViewSensitive) return row;
  const copy = { ...row };
  delete copy.margin_pct;
  delete copy.discount_floor;
  delete copy.executive_notes;
  copy.sensitive_financials_redacted = true;
  return copy;
}

opportunitiesRouter.get('/pipelines', requirePermission('opportunities:read'), async (req, res, next) => {
  try {
    const db = getDb();
    const pipes = await db.query(`SELECT * FROM pipelines WHERE org_id = $1 ORDER BY is_default DESC, name ASC`, [
      req.user!.orgId,
    ]);
    const stages = await db.query(
      `SELECT * FROM pipeline_stages WHERE org_id = $1 ORDER BY position ASC`,
      [req.user!.orgId]
    );
    res.json({
      data: pipes.rows.map((p) => ({
        ...p,
        stages: stages.rows.filter((s) => s.pipeline_id === p.id),
      })),
      meta: { requestId: req.requestId },
    });
  } catch (err) {
    next(err);
  }
});

opportunitiesRouter.get('/', requirePermission('opportunities:read'), async (req, res, next) => {
  try {
    const db = getDb();
    const user = req.user!;
    const stageId = String(req.query.stageId || '').trim();
    const q = String(req.query.q || '').trim().toLowerCase();
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 50)));
    const offset = (page - 1) * limit;

    const conditions: string[] = ['o.org_id = $1'];
    const params: unknown[] = [user.orgId];

    // Team visibility & collaborative access enforcement
    if (user.role === 'sales_rep') {
      params.push(user.userId);
      const uIdx = params.length;
      params.push(user.teamId);
      const tIdx = params.length;
      conditions.push(`(
        o.owner_id = $${uIdx}
        OR EXISTS (SELECT 1 FROM opportunity_team_members otm WHERE otm.opportunity_id = o.id AND otm.user_id = $${uIdx})
        OR EXISTS (
          SELECT 1 FROM sharing_rules sr
          WHERE sr.org_id = o.org_id AND sr.entity_type = 'opportunity'
            AND (sr.source_team_id IS NULL OR sr.source_team_id = o.team_id)
            AND (sr.target_team_id IS NULL OR sr.target_team_id = $${tIdx})
            AND (sr.target_role IS NULL OR sr.target_role = 'sales_rep')
        )
      )`);
    } else if (user.role === 'sales_manager' && user.teamId && req.query.scope === 'team') {
      params.push(user.teamId);
      conditions.push(`o.team_id = $${params.length}`);
    }

    if (stageId) {
      params.push(stageId);
      conditions.push(`o.stage_id = $${params.length}`);
    }
    if (q) {
      params.push(`%${q}%`);
      conditions.push(`(LOWER(o.title) LIKE $${params.length} OR LOWER(comp.name) LIKE $${params.length})`);
    }

    const whereSql = conditions.join(' AND ');
    const countRes = await db.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt
       FROM opportunities o
       LEFT JOIN companies comp ON comp.id = o.primary_company_id
       WHERE ${whereSql}`,
      params
    );
    const total = Number(countRes.rows[0]?.cnt || 0);

    // Single-query CTE/aggregation eliminating N+1 queries (Assessment 15 Fix)
    const listRes = await db.query(
      `SELECT o.*,
              ps.name AS stage_name, ps.slug AS stage_slug, ps.position AS stage_position,
              ps.is_closed_won, ps.is_closed_lost,
              comp.name AS company_name,
              ct.first_name || ' ' || ct.last_name AS primary_contact_name,
              u.full_name AS owner_name,
              t.name AS team_name,
              COALESCE(
                (SELECT JSON_AGG(
                   JSONB_BUILD_OBJECT(
                     'userId', tm.user_id,
                     'fullName', mu.full_name,
                     'teamRole', tm.team_role,
                     'splitPct', tm.split_pct,
                     'accessLevel', tm.access_level
                   ) ORDER BY tm.split_pct DESC
                 )
                 FROM opportunity_team_members tm
                 JOIN users mu ON mu.id = tm.user_id
                 WHERE tm.opportunity_id = o.id),
                '[]'::json
              ) AS team_members
       FROM opportunities o
       JOIN pipeline_stages ps ON ps.id = o.stage_id
       JOIN companies comp ON comp.id = o.primary_company_id
       LEFT JOIN contacts ct ON ct.id = o.primary_contact_id
       LEFT JOIN users u ON u.id = o.owner_id
       LEFT JOIN teams t ON t.id = o.team_id
       WHERE ${whereSql}
       ORDER BY ps.position ASC, o.amount DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    );

    const canSeeFinancials = canViewSensitiveOpportunityFields(user.role);
    res.json({
      data: listRes.rows.map((r) => sanitizeOpportunityRow(r, canSeeFinancials)),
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

opportunitiesRouter.post('/', requirePermission('opportunities:write'), async (req, res, next) => {
  try {
    const input = createOpportunitySchema.parse(req.body);
    const user = req.user!;
    const db = getDb();

    const created = await db.withTransaction(async (tx) => {
      // Resolve pipeline and initial stage
      let pipelineId = input.pipelineId;
      let stageId = input.stageId;
      let defaultProb = 20;
      let defaultCat = input.forecastCategory;

      if (!pipelineId || !stageId) {
        const stageRes = await tx.query<any>(
          `SELECT p.id AS pipeline_id, s.id AS stage_id, s.default_probability, s.forecast_category
           FROM pipelines p
           JOIN pipeline_stages s ON s.pipeline_id = p.id
           WHERE p.org_id = $1
             ${pipelineId ? 'AND p.id = $2' : ''}
           ORDER BY p.is_default DESC, s.position ASC
           LIMIT 1`,
          pipelineId ? [user.orgId, pipelineId] : [user.orgId]
        );
        if (stageRes.rows.length === 0) {
          throw new AppError(400, 'PIPELINE_MISSING', 'No pipeline stage configured');
        }
        pipelineId = stageRes.rows[0].pipeline_id;
        stageId = stageId ?? stageRes.rows[0].stage_id;
        defaultProb = stageRes.rows[0].default_probability;
        defaultCat = input.forecastCategory || stageRes.rows[0].forecast_category;
      } else {
        const stCheck = await tx.query<any>(
          `SELECT default_probability, forecast_category FROM pipeline_stages WHERE id = $1 AND pipeline_id = $2 AND org_id = $3`,
          [stageId, pipelineId, user.orgId]
        );
        if (stCheck.rows.length === 0) {
          throw new AppError(400, 'INVALID_STAGE', 'Stage does not belong to specified pipeline');
        }
        defaultProb = stCheck.rows[0].default_probability;
      }

      const compCheck = await tx.query('SELECT id FROM companies WHERE id = $1 AND org_id = $2', [
        input.primaryCompanyId,
        user.orgId,
      ]);
      if (compCheck.rows.length === 0) {
        throw new AppError(400, 'INVALID_COMPANY', 'Primary company does not exist in organization');
      }

      const oppId = crypto.randomUUID();
      const ins = await tx.query(
        `INSERT INTO opportunities (id, org_id, pipeline_id, stage_id, primary_company_id, primary_contact_id, owner_id, team_id, title, amount, currency, probability, forecast_category, expected_close_date, margin_pct, discount_floor, executive_notes, custom_fields)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
         RETURNING *`,
        [
          oppId,
          user.orgId,
          pipelineId,
          stageId,
          input.primaryCompanyId,
          input.primaryContactId ?? null,
          user.userId,
          user.teamId,
          input.title,
          input.amount,
          input.currency,
          input.probability ?? defaultProb,
          defaultCat,
          input.expectedCloseDate,
          input.marginPct ?? null,
          input.discountFloor ?? null,
          input.executiveNotes ?? null,
          JSON.stringify(input.customFields ?? {}),
        ]
      );

      await tx.query(
        `INSERT INTO opportunity_team_members (org_id, opportunity_id, user_id, team_role, split_pct, access_level)
         VALUES ($1, $2, $3, 'lead_ae', 100, 'read_write')`,
        [user.orgId, oppId, user.userId]
      );

      if (input.primaryContactId) {
        await tx.query(
          `INSERT INTO opportunity_contacts (org_id, opportunity_id, contact_id, stakeholder_role, is_primary)
           VALUES ($1, $2, $3, 'decision_maker', TRUE)
           ON CONFLICT (org_id, opportunity_id, contact_id) DO NOTHING`,
          [user.orgId, oppId, input.primaryContactId]
        );
      }

      await recordAuditLog(
        {
          orgId: user.orgId,
          actorId: user.userId,
          actorRole: user.role,
          action: 'OPPORTUNITY_CREATED',
          entityType: 'opportunity',
          entityId: oppId,
          requestId: req.requestId,
          afterState: ins.rows[0],
        },
        tx
      );

      return ins.rows[0];
    });

    await dispatchAutomationEvent({
      orgId: user.orgId,
      event: 'opportunity.created',
      entityType: 'opportunity',
      entityId: created.id,
      payload: { id: created.id, amount: Number(created.amount), title: created.title },
      correlationId: req.requestId,
    });

    res.status(201).json({
      data: sanitizeOpportunityRow(created, canViewSensitiveOpportunityFields(user.role)),
      meta: { requestId: req.requestId },
    });
  } catch (err) {
    next(err);
  }
});

opportunitiesRouter.get('/:id', requirePermission('opportunities:read'), async (req, res, next) => {
  try {
    const user = req.user!;
    const oppId = String(req.params.id);
    const access = await authorizeRecordAccess({
      user,
      entityType: 'opportunity',
      recordId: oppId,
      requiredAccess: 'read',
    });
    if (!access.allowed) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have visibility access to this opportunity');
    }

    const db = getDb();
    const oppRes = await db.query(
      `SELECT o.*, ps.name AS stage_name, ps.slug AS stage_slug, ps.position AS stage_position,
              ps.is_closed_won, ps.is_closed_lost,
              comp.name AS company_name, comp.domain AS company_domain,
              ct.first_name || ' ' || ct.last_name AS primary_contact_name,
              u.full_name AS owner_name, t.name AS team_name
       FROM opportunities o
       JOIN pipeline_stages ps ON ps.id = o.stage_id
       JOIN companies comp ON comp.id = o.primary_company_id
       LEFT JOIN contacts ct ON ct.id = o.primary_contact_id
       LEFT JOIN users u ON u.id = o.owner_id
       LEFT JOIN teams t ON t.id = o.team_id
       WHERE o.id = $1 AND o.org_id = $2`,
      [oppId, user.orgId]
    );

    const teamRes = await db.query(
      `SELECT otm.*, u.full_name, u.email, u.role
       FROM opportunity_team_members otm
       JOIN users u ON u.id = otm.user_id
       WHERE otm.org_id = $1 AND otm.opportunity_id = $2
       ORDER BY otm.split_pct DESC`,
      [user.orgId, oppId]
    );

    const contactsRes = await db.query(
      `SELECT oc.*, ct.first_name, ct.last_name, ct.email, ct.phone
       FROM opportunity_contacts oc
       JOIN contacts ct ON ct.id = oc.contact_id
       WHERE oc.org_id = $1 AND oc.opportunity_id = $2`,
      [user.orgId, oppId]
    );

    const actsRes = await db.query(
      `SELECT a.*, u.full_name AS actor_name
       FROM activities a LEFT JOIN users u ON u.id = a.actor_id
       WHERE a.org_id = $1 AND (a.opportunity_id = $2 OR (a.entity_type = 'opportunity' AND a.entity_id = $2))
       ORDER BY a.created_at DESC`,
      [user.orgId, oppId]
    );

    const canSeeFinancials = canViewSensitiveOpportunityFields(user.role);
    if (canSeeFinancials) {
      await recordAuditLog({
        orgId: user.orgId,
        actorId: user.userId,
        actorRole: user.role,
        action: 'SENSITIVE_DATA_ACCESS',
        entityType: 'opportunity',
        entityId: oppId,
        requestId: req.requestId,
        metadata: { fieldsAccessed: ['margin_pct', 'discount_floor', 'executive_notes'] },
      });
    }

    res.json({
      data: {
        ...sanitizeOpportunityRow(oppRes.rows[0], canSeeFinancials),
        teamMembers: teamRes.rows,
        stakeholders: contactsRes.rows,
        activities: actsRes.rows,
      },
      meta: { requestId: req.requestId },
    });
  } catch (err) {
    next(err);
  }
});

opportunitiesRouter.patch('/:id', requirePermission('opportunities:write'), async (req, res, next) => {
  try {
    const user = req.user!;
    const oppId = String(req.params.id);
    const access = await authorizeRecordAccess({
      user,
      entityType: 'opportunity',
      recordId: oppId,
      requiredAccess: 'read_write',
    });
    if (!access.allowed) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have write access to this opportunity');
    }

    const versionProvided = req.body?.version !== undefined ? Number(req.body.version) : undefined;
    const db = getDb();
    const updated = await db.withTransaction(async (tx) => {
      const currRes = await tx.query<any>(
        `SELECT * FROM opportunities WHERE id = $1 AND org_id = $2 FOR UPDATE`,
        [oppId, user.orgId]
      );
      const current = currRes.rows[0];
      if (!current) throw new AppError(404, 'NOT_FOUND', 'Opportunity not found');
      if (versionProvided !== undefined && versionProvided !== current.version) {
        throw new AppError(
          409,
          'CONCURRENT_MODIFICATION',
          `Optimistic lock conflict: expected version ${current.version}, received ${versionProvided}`
        );
      }

      const canSeeFinancials = canViewSensitiveOpportunityFields(user.role);
      const nextTitle = req.body.title ?? current.title;
      const nextAmount = req.body.amount !== undefined ? Number(req.body.amount) : Number(current.amount);
      if (Number.isNaN(nextAmount) || nextAmount < 0) {
        throw new AppError(400, 'INVALID_AMOUNT', 'Amount must be non-negative');
      }
      const nextProb =
        req.body.probability !== undefined ? Number(req.body.probability) : Number(current.probability);
      const nextForecast = req.body.forecastCategory ?? current.forecast_category;
      const nextCloseDate = req.body.expectedCloseDate ?? current.expected_close_date;

      const nextMargin = canSeeFinancials && req.body.marginPct !== undefined ? req.body.marginPct : current.margin_pct;
      const nextFloor =
        canSeeFinancials && req.body.discountFloor !== undefined ? req.body.discountFloor : current.discount_floor;
      const nextNotes =
        canSeeFinancials && req.body.executiveNotes !== undefined ? req.body.executiveNotes : current.executive_notes;

      const updRes = await tx.query(
        `UPDATE opportunities
         SET title = $1, amount = $2, probability = $3, forecast_category = $4, expected_close_date = $5,
             margin_pct = $6, discount_floor = $7, executive_notes = $8,
             version = version + 1, updated_at = NOW()
         WHERE id = $9 AND org_id = $10
         RETURNING *`,
        [
          nextTitle,
          nextAmount,
          nextProb,
          nextForecast,
          nextCloseDate,
          nextMargin,
          nextFloor,
          nextNotes,
          oppId,
          user.orgId,
        ]
      );

      await recordAuditLog(
        {
          orgId: user.orgId,
          actorId: user.userId,
          actorRole: user.role,
          action: 'OPPORTUNITY_UPDATED',
          entityType: 'opportunity',
          entityId: oppId,
          requestId: req.requestId,
          beforeState: current,
          afterState: updRes.rows[0],
        },
        tx
      );
      return updRes.rows[0];
    });

    res.json({
      data: sanitizeOpportunityRow(updated, canViewSensitiveOpportunityFields(user.role)),
      meta: { requestId: req.requestId },
    });
  } catch (err) {
    next(err);
  }
});

opportunitiesRouter.post('/:id/transition', requirePermission('opportunities:write'), async (req, res, next) => {
  try {
    const input = transitionStageSchema.parse(req.body);
    const user = req.user!;
    const oppId = String(req.params.id);
    const access = await authorizeRecordAccess({
      user,
      entityType: 'opportunity',
      recordId: oppId,
      requiredAccess: 'read_write',
    });
    if (!access.allowed) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have write access to transition this opportunity');
    }

    const db = getDb();
    const result = await db.withTransaction(async (tx) => {
      const oppRes = await tx.query<any>(
        `SELECT * FROM opportunities WHERE id = $1 AND org_id = $2 FOR UPDATE`,
        [oppId, user.orgId]
      );
      const opp = oppRes.rows[0];
      if (!opp) throw new AppError(404, 'NOT_FOUND', 'Opportunity not found');
      if (opp.version !== input.version) {
        throw new AppError(
          409,
          'CONCURRENT_MODIFICATION',
          `Opportunity was updated concurrently (server version ${opp.version}, your version ${input.version})`
        );
      }

      const stageRes = await tx.query<any>(
        `SELECT * FROM pipeline_stages WHERE id = $1 AND pipeline_id = $2 AND org_id = $3`,
        [input.stageId, opp.pipeline_id, user.orgId]
      );
      if (stageRes.rows.length === 0) {
        throw new AppError(400, 'INVALID_STAGE_TRANSITION', 'Target stage does not belong to this pipeline');
      }
      const targetStage = stageRes.rows[0];
      const closedAt = targetStage.is_closed_won || targetStage.is_closed_lost ? new Date().toISOString() : null;

      const upd = await tx.query(
        `UPDATE opportunities
         SET stage_id = $1, probability = $2, forecast_category = $3, closed_at = $4,
             version = version + 1, updated_at = NOW()
         WHERE id = $5 AND org_id = $6
         RETURNING *`,
        [
          targetStage.id,
          targetStage.default_probability,
          targetStage.forecast_category,
          closedAt,
          opp.id,
          user.orgId,
        ]
      );

      await tx.query(
        `INSERT INTO activities (org_id, entity_type, entity_id, opportunity_id, company_id, contact_id, actor_id, type, subject, body, status, completed_at)
         VALUES ($1, 'opportunity', $2, $2, $3, $4, $5, 'status_change', $6, $7, 'completed', NOW())`,
        [
          user.orgId,
          opp.id,
          opp.primary_company_id,
          opp.primary_contact_id,
          user.userId,
          `Stage moved to ${targetStage.name}`,
          input.reason || `Stage transitioned by ${user.fullName}`,
        ]
      );

      await recordAuditLog(
        {
          orgId: user.orgId,
          actorId: user.userId,
          actorRole: user.role,
          action: 'OPPORTUNITY_STAGE_CHANGED',
          entityType: 'opportunity',
          entityId: opp.id,
          requestId: req.requestId,
          beforeState: { stageId: opp.stage_id, probability: opp.probability },
          afterState: { stageId: targetStage.id, stageSlug: targetStage.slug, probability: targetStage.default_probability },
        },
        tx
      );

      return { updated: upd.rows[0], targetStage };
    });

    await dispatchAutomationEvent({
      orgId: user.orgId,
      event: 'opportunity.stage_changed',
      entityType: 'opportunity',
      entityId: oppId,
      payload: {
        id: oppId,
        stageId: result.targetStage.id,
        stageSlug: result.targetStage.slug,
        amount: Number(result.updated.amount),
      },
      correlationId: req.requestId,
    });

    res.json({
      data: sanitizeOpportunityRow(result.updated, canViewSensitiveOpportunityFields(user.role)),
      meta: { requestId: req.requestId },
    });
  } catch (err) {
    next(err);
  }
});

/**
 * M2M Collaborative Opportunity Team Management (Capstone Challenge)
 */
opportunitiesRouter.post('/:id/team', requirePermission('opportunities:write'), async (req, res, next) => {
  try {
    const input = opportunityTeamMemberSchema.parse(req.body);
    const user = req.user!;
    const oppId = String(req.params.id);
    const access = await authorizeRecordAccess({
      user,
      entityType: 'opportunity',
      recordId: oppId,
      requiredAccess: 'read_write',
    });
    if (!access.allowed) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have write access to manage this deal team');
    }

    const db = getDb();
    const member = await db.withTransaction(async (tx) => {
      const targetUser = await tx.query<{ id: string; full_name: string }>(
        `SELECT id, full_name FROM users WHERE id = $1 AND org_id = $2 AND is_active = TRUE`,
        [input.userId, user.orgId]
      );
      if (targetUser.rows.length === 0) {
        throw new AppError(404, 'USER_NOT_FOUND', 'Target team collaborator not found or inactive');
      }

      const existingRes = await tx.query<{ user_id: string; split_pct: string }>(
        `SELECT user_id, split_pct::text FROM opportunity_team_members WHERE org_id = $1 AND opportunity_id = $2 FOR UPDATE`,
        [user.orgId, oppId]
      );

      const otherSplitSum = existingRes.rows
        .filter((r) => r.user_id !== input.userId)
        .reduce((acc, r) => acc + Number(r.split_pct), 0);

      if (otherSplitSum + input.splitPct > 100.01) {
        throw new AppError(
          400,
          'SPLIT_PERCENTAGE_EXCEEDED',
          `Total revenue split across opportunity collaborators cannot exceed 100% (other members sum to ${otherSplitSum}%)`
        );
      }

      const upserted = await tx.query(
        `INSERT INTO opportunity_team_members (org_id, opportunity_id, user_id, team_role, split_pct, access_level)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (org_id, opportunity_id, user_id)
         DO UPDATE SET team_role = EXCLUDED.team_role, split_pct = EXCLUDED.split_pct, access_level = EXCLUDED.access_level
         RETURNING *`,
        [user.orgId, oppId, input.userId, input.teamRole, input.splitPct, input.accessLevel]
      );

      await recordAuditLog(
        {
          orgId: user.orgId,
          actorId: user.userId,
          actorRole: user.role,
          action: 'OPPORTUNITY_TEAM_UPDATED',
          entityType: 'opportunity',
          entityId: oppId,
          requestId: req.requestId,
          afterState: upserted.rows[0],
        },
        tx
      );
      return upserted.rows[0];
    });

    res.status(201).json({ data: member, meta: { requestId: req.requestId } });
  } catch (err) {
    next(err);
  }
});

opportunitiesRouter.delete('/:id/team/:userId', requirePermission('opportunities:write'), async (req, res, next) => {
  try {
    const user = req.user!;
    const oppId = String(req.params.id);
    const targetUserId = String(req.params.userId);
    const access = await authorizeRecordAccess({
      user,
      entityType: 'opportunity',
      recordId: oppId,
      requiredAccess: 'read_write',
    });
    if (!access.allowed) {
      throw new AppError(403, 'FORBIDDEN', 'You do not have write access to modify this deal team');
    }

    const db = getDb();
    const oppRes = await db.query<{ owner_id: string }>(
      `SELECT owner_id FROM opportunities WHERE id = $1 AND org_id = $2`,
      [oppId, user.orgId]
    );
    if (oppRes.rows[0]?.owner_id === targetUserId) {
      throw new AppError(409, 'CANNOT_REMOVE_OWNER', 'Primary opportunity owner cannot be removed from deal team');
    }

    await db.query(
      `DELETE FROM opportunity_team_members WHERE org_id = $1 AND opportunity_id = $2 AND user_id = $3`,
      [user.orgId, oppId, targetUserId]
    );

    res.json({ data: { removed: true }, meta: { requestId: req.requestId } });
  } catch (err) {
    next(err);
  }
});
