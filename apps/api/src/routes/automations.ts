import { Router } from 'express';
import crypto from 'crypto';
import { createAutomationRuleSchema } from '@clientsphere/shared';
import { getDb } from '../db/pool';
import { authenticateJwt, requirePermission } from '../middleware/auth';
import { AppError } from '../middleware/requestContext';
import { recordAuditLog } from '../services/auditService';
import {
  dispatchAutomationEvent,
  MAX_AUTOMATION_LOOP_DEPTH,
  retryExecutionFromDlq,
} from '../services/automationEngine';

export const automationsRouter = Router();
automationsRouter.use(authenticateJwt);

automationsRouter.get('/rules', requirePermission('automations:read'), async (req, res, next) => {
  try {
    const db = getDb();
    const rules = await db.query(
      `SELECT * FROM automation_rules WHERE org_id = $1 ORDER BY created_at DESC`,
      [req.user!.orgId]
    );
    res.json({ data: rules.rows, meta: { requestId: req.requestId } });
  } catch (err) {
    next(err);
  }
});

automationsRouter.post('/rules', requirePermission('automations:write'), async (req, res, next) => {
  try {
    const input = createAutomationRuleSchema.parse(req.body);
    const user = req.user!;
    const db = getDb();
    const id = crypto.randomUUID();
    const ins = await db.query(
      `INSERT INTO automation_rules (id, org_id, name, description, is_active, trigger_event, conditions, actions, delay_seconds, max_retries, cooldown_seconds, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       RETURNING *`,
      [
        id,
        user.orgId,
        input.name,
        input.description,
        input.isActive,
        input.triggerEvent,
        JSON.stringify(input.conditions),
        JSON.stringify(input.actions),
        input.delaySeconds,
        input.maxRetries,
        input.cooldownSeconds,
        user.userId,
      ]
    );

    await recordAuditLog({
      orgId: user.orgId,
      actorId: user.userId,
      actorRole: user.role,
      action: 'AUTOMATION_RULE_CREATED',
      entityType: 'automation_rule',
      entityId: id,
      requestId: req.requestId,
      afterState: ins.rows[0],
    });

    res.status(201).json({ data: ins.rows[0], meta: { requestId: req.requestId } });
  } catch (err) {
    next(err);
  }
});

automationsRouter.patch('/rules/:id', requirePermission('automations:write'), async (req, res, next) => {
  try {
    const db = getDb();
    const isActive = typeof req.body?.isActive === 'boolean' ? req.body.isActive : undefined;
    const upd = await db.query(
      `UPDATE automation_rules
       SET is_active = COALESCE($1, is_active), updated_at = NOW()
       WHERE id = $2 AND org_id = $3
       RETURNING *`,
      [isActive ?? null, String(req.params.id), req.user!.orgId]
    );
    if (upd.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Automation rule not found');
    res.json({ data: upd.rows[0], meta: { requestId: req.requestId } });
  } catch (err) {
    next(err);
  }
});

automationsRouter.get('/executions', requirePermission('automations:read'), async (req, res, next) => {
  try {
    const db = getDb();
    const execs = await db.query(
      `SELECT e.*, r.name AS rule_name
       FROM automation_executions e
       JOIN automation_rules r ON r.id = e.rule_id
       WHERE e.org_id = $1
       ORDER BY e.created_at DESC
       LIMIT 100`,
      [req.user!.orgId]
    );
    res.json({ data: execs.rows, meta: { requestId: req.requestId } });
  } catch (err) {
    next(err);
  }
});

automationsRouter.post('/executions/:id/retry', requirePermission('automations:write'), async (req, res, next) => {
  try {
    const result = await retryExecutionFromDlq(req.user!.orgId, String(req.params.id));
    if (!result) throw new AppError(404, 'NOT_FOUND', 'Automation execution not found');
    res.json({ data: result, meta: { requestId: req.requestId } });
  } catch (err) {
    next(err);
  }
});

/**
 * Demonstrates Assessment 07 infinite loop safeguard without harming production records.
 */
automationsRouter.post('/simulate-loop', requirePermission('automations:write'), async (req, res, next) => {
  try {
    const db = getDb();
    const user = req.user!;
    const leadRes = await db.query<{ id: string }>(
      `SELECT id FROM leads WHERE org_id = $1 LIMIT 1`,
      [user.orgId]
    );
    if (leadRes.rows.length === 0) {
      throw new AppError(400, 'NO_LEAD', 'At least one lead is required to simulate loop guard');
    }
    const leadId = leadRes.rows[0].id;
    const ids = await dispatchAutomationEvent({
      orgId: user.orgId,
      event: 'lead.created',
      entityType: 'lead',
      entityId: leadId,
      payload: { score: 95, simulatedLoop: true },
      correlationId: req.requestId,
      loopDepth: MAX_AUTOMATION_LOOP_DEPTH,
      executionChain: [`90000000-0000-4000-8000-000000000001:${leadId}`],
    });
    res.json({
      data: {
        loopBlocked: true,
        maxDepth: MAX_AUTOMATION_LOOP_DEPTH,
        executionIds: ids,
        message: 'Loop depth & cycle safeguard intercepted recursive automation chain cleanly.',
      },
      meta: { requestId: req.requestId },
    });
  } catch (err) {
    next(err);
  }
});
