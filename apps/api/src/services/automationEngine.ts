import crypto from 'crypto';
import { Queue, Worker } from 'bullmq';
import IORedis from 'ioredis';
import { config } from '../config';
import { getDb } from '../db/pool';
import { logError, logInfo, logWarn } from '../logger';
import { recordAuditLog } from './auditService';

export const MAX_AUTOMATION_LOOP_DEPTH = 5;

export interface AutomationTriggerContext {
  orgId: string;
  event: string;
  entityType: 'lead' | 'contact' | 'company' | 'opportunity';
  entityId: string;
  payload: Record<string, unknown>;
  correlationId?: string;
  loopDepth?: number;
  executionChain?: string[];
  eventId?: string;
}

interface RuleRow {
  id: string;
  name: string;
  is_active: boolean;
  trigger_event: string;
  conditions: Array<{ field: string; operator: string; value: unknown }>;
  actions: Array<{ type: string; params: Record<string, unknown> }>;
  delay_seconds: number;
  max_retries: number;
  cooldown_seconds: number;
  max_executions_per_entity_hour: number;
}

let bullQueue: Queue | null = null;
let bullWorker: Worker | null = null;
let redisConn: IORedis | null = null;
let localPollTimer: NodeJS.Timeout | null = null;

function getFieldValue(obj: Record<string, unknown>, pathExpr: string): unknown {
  return pathExpr.split('.').reduce<unknown>((acc, part) => {
    if (acc && typeof acc === 'object' && part in (acc as Record<string, unknown>)) {
      return (acc as Record<string, unknown>)[part];
    }
    return undefined;
  }, obj);
}

export function evaluateConditions(
  conditions: Array<{ field: string; operator: string; value: unknown }>,
  payload: Record<string, unknown>
): boolean {
  for (const cond of conditions) {
    const actual = getFieldValue(payload, cond.field);
    switch (cond.operator) {
      case 'eq':
        if (actual !== cond.value) return false;
        break;
      case 'neq':
        if (actual === cond.value) return false;
        break;
      case 'gte':
        if (Number(actual) < Number(cond.value)) return false;
        break;
      case 'lte':
        if (Number(actual) > Number(cond.value)) return false;
        break;
      case 'contains':
        if (!String(actual ?? '').toLowerCase().includes(String(cond.value ?? '').toLowerCase())) {
          return false;
        }
        break;
      case 'in':
        if (!Array.isArray(cond.value) || !cond.value.includes(actual)) return false;
        break;
      default:
        return false;
    }
  }
  return true;
}

export async function dispatchAutomationEvent(ctx: AutomationTriggerContext): Promise<string[]> {
  const db = getDb();
  const loopDepth = ctx.loopDepth ?? 0;
  const correlationId = ctx.correlationId ?? crypto.randomUUID();
  const chain = ctx.executionChain ?? [];
  const eventId = ctx.eventId ?? crypto.randomUUID();

  const rulesRes = await db.query<RuleRow>(
    `SELECT id, name, is_active, trigger_event, conditions, actions, delay_seconds, max_retries, cooldown_seconds, max_executions_per_entity_hour
     FROM automation_rules
     WHERE org_id = $1 AND trigger_event = $2 AND is_active = TRUE`,
    [ctx.orgId, ctx.event]
  );

  const executionIds: string[] = [];

  for (const rule of rulesRes.rows) {
    const conditions = Array.isArray(rule.conditions) ? rule.conditions : [];
    if (!evaluateConditions(conditions, ctx.payload)) continue;

    const chainToken = `${rule.id}:${ctx.entityId}`;
    const idempotencyKey = `${rule.id}:${ctx.entityId}:${eventId}`;

    // Safeguard 1 & 2: Depth limit & Cycle detection
    if (loopDepth >= MAX_AUTOMATION_LOOP_DEPTH || chain.includes(chainToken)) {
      const blockedId = crypto.randomUUID();
      await db.query(
        `INSERT INTO automation_executions (id, org_id, rule_id, trigger_event, entity_type, entity_id, correlation_id, loop_depth, execution_chain, idempotency_key, status, attempt_count, max_attempts, last_error)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'loop_blocked', 0, $11, $12)
         ON CONFLICT (org_id, idempotency_key) DO NOTHING`,
        [
          blockedId,
          ctx.orgId,
          rule.id,
          ctx.event,
          ctx.entityType,
          ctx.entityId,
          correlationId,
          loopDepth,
          JSON.stringify([...chain, chainToken]),
          idempotencyKey,
          rule.max_retries,
          loopDepth >= MAX_AUTOMATION_LOOP_DEPTH
            ? `Loop depth limit exceeded (${loopDepth} >= ${MAX_AUTOMATION_LOOP_DEPTH})`
            : `Cycle detected for rule ${rule.id} on entity ${ctx.entityId}`,
        ]
      );
      logWarn('Automation loop blocked', { ruleId: rule.id, entityId: ctx.entityId, loopDepth });
      executionIds.push(blockedId);
      continue;
    }

    // Safeguard 3: Cooldown & hourly execution cap
    if (rule.cooldown_seconds > 0) {
      const recentRes = await db.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt FROM automation_executions
         WHERE org_id = $1 AND rule_id = $2 AND entity_id = $3
           AND status IN ('succeeded', 'running', 'queued', 'delayed')
           AND created_at > NOW() - ($4::int * INTERVAL '1 second')`,
        [ctx.orgId, rule.id, ctx.entityId, rule.cooldown_seconds]
      );
      if (Number(recentRes.rows[0]?.cnt || 0) > 0) {
        logInfo('Automation skipped due to cooldown window', { ruleId: rule.id, entityId: ctx.entityId });
        continue;
      }
    }

    const hourlyRes = await db.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM automation_executions
       WHERE org_id = $1 AND rule_id = $2 AND entity_id = $3
         AND created_at > NOW() - INTERVAL '1 hour'`,
      [ctx.orgId, rule.id, ctx.entityId]
    );
    if (Number(hourlyRes.rows[0]?.cnt || 0) >= rule.max_executions_per_entity_hour) {
      logWarn('Automation hourly entity cap reached', { ruleId: rule.id, entityId: ctx.entityId });
      continue;
    }

    const execId = crypto.randomUUID();
    const initialStatus = rule.delay_seconds > 0 ? 'delayed' : 'queued';
    const nextRunOffsetSec = Math.max(0, rule.delay_seconds);

    const inserted = await db.query<{ id: string }>(
      `INSERT INTO automation_executions (id, org_id, rule_id, trigger_event, entity_type, entity_id, correlation_id, loop_depth, execution_chain, idempotency_key, status, attempt_count, max_attempts, next_run_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 0, $12, NOW() + ($13::int * INTERVAL '1 second'))
       ON CONFLICT (org_id, idempotency_key) DO NOTHING
       RETURNING id`,
      [
        execId,
        ctx.orgId,
        rule.id,
        ctx.event,
        ctx.entityType,
        ctx.entityId,
        correlationId,
        loopDepth,
        JSON.stringify([...chain, chainToken]),
        idempotencyKey,
        initialStatus,
        Math.max(1, rule.max_retries),
        nextRunOffsetSec,
      ]
    );

    if (inserted.rows.length === 0) {
      // Idempotency prevented duplicate enqueue
      continue;
    }

    executionIds.push(execId);
    await enqueueExecutionJob(execId, ctx.orgId, ctx.payload, nextRunOffsetSec * 1000);
  }

  return executionIds;
}

async function enqueueExecutionJob(
  executionId: string,
  orgId: string,
  payload: Record<string, unknown>,
  delayMs: number
): Promise<void> {
  if (bullQueue && config.redisUrl) {
    await bullQueue.add(
      'run-automation',
      { executionId, orgId, payload },
      {
        jobId: executionId,
        delay: delayMs,
        removeOnComplete: 500,
        removeOnFail: 500,
      }
    );
    return;
  }

  const db = getDb();
  await db.query(
    `INSERT INTO automation_jobs (execution_id, org_id, payload, run_at, status)
     VALUES ($1, $2, $3, NOW() + ($4::int * INTERVAL '1 millisecond'), 'pending')`,
    [executionId, orgId, JSON.stringify(payload), delayMs]
  );

  // Execute zero-delay jobs immediately in background microtask for snappy UX and fast tests
  if (delayMs === 0 && config.enableEmbeddedWorker) {
    setImmediate(() => {
      processExecutionById(executionId, payload).catch((err) => {
        logError('Immediate automation execution failed', err, { executionId });
      });
    });
  }
}

export async function processExecutionById(
  executionId: string,
  triggerPayload: Record<string, unknown> = {}
): Promise<{ status: string; results: unknown[] }> {
  const db = getDb();
  const execRes = await db.query<any>(
    `SELECT e.*, r.actions, r.name AS rule_name
     FROM automation_executions e
     JOIN automation_rules r ON r.id = e.rule_id
     WHERE e.id = $1`,
    [executionId]
  );
  if (execRes.rows.length === 0) return { status: 'missing', results: [] };
  const exec = execRes.rows[0];

  if (exec.status === 'succeeded' || exec.status === 'loop_blocked') {
    return { status: exec.status, results: exec.action_results || [] };
  }

  const nextAttempt = Number(exec.attempt_count || 0) + 1;
  await db.query(
    `UPDATE automation_executions SET status = 'running', attempt_count = $1, updated_at = NOW() WHERE id = $2`,
    [nextAttempt, executionId]
  );

  const actions: Array<{ type: string; params: Record<string, unknown> }> = Array.isArray(exec.actions)
    ? exec.actions
    : [];
  const results: Array<Record<string, unknown>> = [];

  try {
    for (const action of actions) {
      if (triggerPayload.simulateFailure === true && nextAttempt <= Number(exec.max_attempts)) {
        throw new Error('Simulated downstream integration timeout (transient failure)');
      }

      if (action.type === 'create_task') {
        const subject = String(action.params?.subject || `Automated follow-up: ${exec.rule_name}`);
        const priority = String(action.params?.priority || 'medium');
        const dueHours = Number(action.params?.dueHours || 24);
        const taskId = crypto.randomUUID();
        const colMap: Record<string, string> = {
          lead: 'lead_id',
          contact: 'contact_id',
          company: 'company_id',
          opportunity: 'opportunity_id',
        };
        const fkCol = colMap[exec.entity_type];
        await db.query(
          `INSERT INTO activities (id, org_id, entity_type, entity_id, ${fkCol}, type, subject, body, due_at, priority, status, metadata)
           VALUES ($1, $2, $3, $4, $4, 'task', $5, $6, NOW() + ($7::int * INTERVAL '1 hour'), $8, 'open', $9)`,
          [
            taskId,
            exec.org_id,
            exec.entity_type,
            exec.entity_id,
            subject,
            `Generated by rule "${exec.rule_name}" (correlation ${exec.correlation_id})`,
            dueHours,
            ['low', 'medium', 'high', 'urgent'].includes(priority) ? priority : 'medium',
            JSON.stringify({ automationExecutionId: executionId }),
          ]
        );
        results.push({ type: 'create_task', taskId, subject });
      } else if (action.type === 'send_sandbox_email') {
        const template = String(action.params?.template || 'default_follow_up');
        const eventKey = `auto-email:${executionId}:${template}`;
        await db.query(
          `INSERT INTO integration_events (org_id, provider, external_event_id, direction, status, payload)
           VALUES ($1, 'email_sandbox', $2, 'outbound', 'processed', $3)
           ON CONFLICT (org_id, provider, external_event_id) DO NOTHING`,
          [
            exec.org_id,
            eventKey,
            JSON.stringify({
              template,
              entityType: exec.entity_type,
              entityId: exec.entity_id,
              to: triggerPayload.email || 'sandbox-recipient@clientsphere.demo',
            }),
          ]
        );
        results.push({ type: 'send_sandbox_email', template, externalEventId: eventKey });
      } else if (action.type === 'assign_owner_round_robin') {
        // Incident 02 Fix: strictly select ONLY active sales_rep users (never support_user/marketing_user!)
        const repRes = await db.query<{ id: string; full_name: string }>(
          `SELECT id, full_name FROM users
           WHERE org_id = $1 AND role = 'sales_rep' AND is_active = TRUE
           ORDER BY COALESCE(last_assigned_at, '1970-01-01'::timestamptz) ASC, created_at ASC
           LIMIT 1`,
          [exec.org_id]
        );
        if (repRes.rows.length > 0 && exec.entity_type === 'lead') {
          const rep = repRes.rows[0];
          await db.query('UPDATE leads SET owner_id = $1, updated_at = NOW() WHERE id = $2 AND org_id = $3', [
            rep.id,
            exec.entity_id,
            exec.org_id,
          ]);
          await db.query('UPDATE users SET last_assigned_at = NOW() WHERE id = $1', [rep.id]);
          results.push({ type: 'assign_owner_round_robin', assignedUserId: rep.id, fullName: rep.full_name });
        }
      } else if (action.type === 'update_lead_status' && exec.entity_type === 'lead') {
        const nextStatus = String(action.params?.status || 'contacted');
        await db.query('UPDATE leads SET status = $1, updated_at = NOW() WHERE id = $2 AND org_id = $3', [
          nextStatus,
          exec.entity_id,
          exec.org_id,
        ]);
        results.push({ type: 'update_lead_status', status: nextStatus });

        // Propagate chained trigger with incremented loopDepth and executionChain for Assessment 07 loop tests
        if (nextStatus === 'qualified') {
          await dispatchAutomationEvent({
            orgId: exec.org_id,
            event: 'lead.qualified',
            entityType: 'lead',
            entityId: exec.entity_id,
            payload: { ...triggerPayload, status: nextStatus },
            correlationId: exec.correlation_id,
            loopDepth: Number(exec.loop_depth || 0) + 1,
            executionChain: Array.isArray(exec.execution_chain) ? exec.execution_chain : [],
          });
        }
      } else if (action.type === 'notify_webhook') {
        const eventKey = `auto-wh:${executionId}`;
        await db.query(
          `INSERT INTO integration_events (org_id, provider, external_event_id, direction, status, payload)
           VALUES ($1, 'telephony_webhook', $2, 'outbound', 'processed', $3)
           ON CONFLICT (org_id, provider, external_event_id) DO NOTHING`,
          [exec.org_id, eventKey, JSON.stringify({ entityId: exec.entity_id, url: action.params?.url || 'sandbox://webhook' })]
        );
        results.push({ type: 'notify_webhook', externalEventId: eventKey });
      }
    }

    await db.query(
      `UPDATE automation_executions
       SET status = 'succeeded', action_results = $1, last_error = NULL, updated_at = NOW()
       WHERE id = $2`,
      [JSON.stringify(results), executionId]
    );
    await db.query(
      `UPDATE automation_jobs SET status = 'done', completed_at = NOW() WHERE execution_id = $1`,
      [executionId]
    );

    await recordAuditLog({
      orgId: exec.org_id,
      actorRole: 'system_automation',
      action: 'AUTOMATION_SUCCEEDED',
      entityType: exec.entity_type,
      entityId: exec.entity_id,
      requestId: exec.correlation_id,
      metadata: { ruleId: exec.rule_id, executionId, results },
    });

    return { status: 'succeeded', results };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    const maxAttempts = Number(exec.max_attempts || 3);
    if (nextAttempt < maxAttempts) {
      const backoffSec = Math.min(300, Math.pow(2, nextAttempt) * 2);
      await db.query(
        `UPDATE automation_executions
         SET status = 'retrying', last_error = $1, next_run_at = NOW() + ($2::int * INTERVAL '1 second'), updated_at = NOW()
         WHERE id = $3`,
        [errMsg, backoffSec, executionId]
      );
      await db.query(
        `UPDATE automation_jobs SET status = 'pending', run_at = NOW() + ($1::int * INTERVAL '1 second'), attempts = $2 WHERE execution_id = $3`,
        [backoffSec, nextAttempt, executionId]
      );
      logWarn('Automation execution scheduled for retry', { executionId, attempt: nextAttempt, backoffSec });
      return { status: 'retrying', results };
    } else {
      await db.query(
        `UPDATE automation_executions
         SET status = 'dlq', last_error = $1, updated_at = NOW()
         WHERE id = $2`,
        [errMsg, executionId]
      );
      await db.query(`UPDATE automation_jobs SET status = 'dlq', attempts = $1 WHERE execution_id = $2`, [
        nextAttempt,
        executionId,
      ]);
      logError('Automation moved to DLQ after exhausting retries', err, { executionId, attempts: nextAttempt });
      return { status: 'dlq', results };
    }
  }
}

export async function retryExecutionFromDlq(orgId: string, executionId: string): Promise<any> {
  const db = getDb();
  const res = await db.query<any>(
    `SELECT * FROM automation_executions WHERE id = $1 AND org_id = $2`,
    [executionId, orgId]
  );
  if (res.rows.length === 0) return null;
  await db.query(
    `UPDATE automation_executions
     SET status = 'queued', attempt_count = 0, next_run_at = NOW(), last_error = NULL, updated_at = NOW()
     WHERE id = $1`,
    [executionId]
  );
  const jobRes = await db.query<{ payload: Record<string, unknown> }>(
    `SELECT payload FROM automation_jobs WHERE execution_id = $1 LIMIT 1`,
    [executionId]
  );
  const payload = { ...(jobRes.rows[0]?.payload || {}), simulateFailure: false };
  return processExecutionById(executionId, payload);
}

export async function startAutomationWorker(startConsumer = true): Promise<void> {
  if (config.redisUrl && config.queueDriver !== 'postgres') {
    try {
      redisConn = new IORedis(config.redisUrl, { maxRetriesPerRequest: null, lazyConnect: true });
      await redisConn.connect();
      bullQueue = new Queue('clientsphere-automations', { connection: redisConn as any });
      if (startConsumer) {
        bullWorker = new Worker(
          'clientsphere-automations',
          async (job) => {
            await processExecutionById(job.data.executionId, job.data.payload || {});
          },
          { connection: redisConn as any, concurrency: 5 }
        );
      }
      logInfo('Automation queue connected to Redis/BullMQ');
      return;
    } catch (err) {
      logWarn('Redis connection failed; falling back to PostgreSQL durable job queue', { reason: String(err) });
      bullQueue = null;
      bullWorker = null;
    }
  }

  if (startConsumer && !localPollTimer) {
    localPollTimer = setInterval(async () => {
      try {
        const db = getDb();
        const due = await db.query<{ execution_id: string; payload: Record<string, unknown> }>(
          `SELECT execution_id, payload FROM automation_jobs
           WHERE status = 'pending' AND run_at <= NOW()
           ORDER BY run_at ASC LIMIT 5`
        );
        for (const job of due.rows) {
          await db.query(`UPDATE automation_jobs SET status = 'processing', locked_at = NOW() WHERE execution_id = $1`, [
            job.execution_id,
          ]);
          await processExecutionById(job.execution_id, job.payload || {});
        }
      } catch {
        // Ignore transient poll errors during shutdown
      }
    }, 2500);
  }
}

export async function stopAutomationWorker(): Promise<void> {
  if (localPollTimer) {
    clearInterval(localPollTimer);
    localPollTimer = null;
  }
  if (bullWorker) {
    await bullWorker.close();
    bullWorker = null;
  }
  if (bullQueue) {
    await bullQueue.close();
    bullQueue = null;
  }
  if (redisConn) {
    await redisConn.quit().catch(() => {});
    redisConn = null;
  }
}
