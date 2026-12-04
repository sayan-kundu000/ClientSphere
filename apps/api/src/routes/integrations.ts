import { Router } from 'express';
import crypto from 'crypto';
import { config } from '../config';
import { getDb } from '../db/pool';
import { authenticateJwt, requirePermission } from '../middleware/auth';
import { AppError } from '../middleware/requestContext';
import { recordAuditLog } from '../services/auditService';
import { dispatchAutomationEvent } from '../services/automationEngine';
import { scoreLeadViaIntelligence } from '../services/intelligenceClient';
import {
  computeHmacSignature,
  normalizeCompanyName,
  normalizeEmail,
  normalizePhone,
  verifyHmacSignature,
} from '../utils/crypto';
import { SEED_IDS } from '../db/seed';

export const integrationsRouter = Router();

/**
 * Public External Lead Capture Endpoint (Assessment 08)
 * Secured with X-Capture-Key header, enforces consent & deduplication.
 */
integrationsRouter.post('/lead-capture', async (req, res, next) => {
  try {
    const captureKey = req.headers['x-capture-key'] as string;
    if (!captureKey || captureKey !== config.externalLeadCaptureKey) {
      throw new AppError(401, 'INVALID_CAPTURE_KEY', 'Missing or invalid X-Capture-Key');
    }

    const firstName = String(req.body?.firstName || '').trim();
    const lastName = String(req.body?.lastName || '').trim();
    const email = String(req.body?.email || '').trim();
    const companyName = String(req.body?.companyName || '').trim();
    const phone = req.body?.phone ? String(req.body.phone).trim() : null;
    const jobTitle = req.body?.jobTitle ? String(req.body.jobTitle).trim() : null;
    const consentMarketing = req.body?.consentMarketing === true;

    if (!firstName || !lastName || !email || !companyName) {
      throw new AppError(400, 'VALIDATION_ERROR', 'firstName, lastName, email, and companyName are required');
    }
    if (!consentMarketing) {
      throw new AppError(422, 'CONSENT_REQUIRED', 'Explicit marketing consent (consentMarketing=true) is required');
    }

    const db = getDb();
    const orgId = String(req.body?.orgId || SEED_IDS.org);
    const normEmail = normalizeEmail(email);
    const externalEventId = String(req.body?.externalSubmissionId || `capture:${normEmail}:${Date.now()}`);

    const scored = await scoreLeadViaIntelligence(
      { firstName, lastName, email, phone, companyName, jobTitle, source: 'web_lead_capture', consentMarketing },
      req.requestId
    );

    const leadRes = await db.withTransaction(async (tx) => {
      const repRes = await tx.query<{ id: string; team_id: string | null }>(
        `SELECT id, team_id FROM users WHERE org_id = $1 AND role = 'sales_rep' AND is_active = TRUE
         ORDER BY COALESCE(last_assigned_at, '1970-01-01'::timestamptz) ASC LIMIT 1`,
        [orgId]
      );
      const rep = repRes.rows[0] || { id: null, team_id: null };

      const ins = await tx.query<any>(
        `INSERT INTO leads (org_id, owner_id, team_id, first_name, last_name, email, normalized_email, phone, normalized_phone, company_name, normalized_company, job_title, source, status, score, score_tier, score_factors, dedup_key, consent_marketing)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'web_lead_capture', 'new', $13, $14, $15, $16, TRUE)
         ON CONFLICT (org_id, normalized_email)
         DO UPDATE SET score = GREATEST(leads.score, EXCLUDED.score), updated_at = NOW()
         RETURNING *`,
        [
          orgId,
          rep.id,
          rep.team_id,
          firstName,
          lastName,
          email,
          normEmail,
          phone,
          normalizePhone(phone) || null,
          companyName,
          normalizeCompanyName(companyName),
          jobTitle,
          scored.score,
          scored.tier,
          JSON.stringify(scored.factors),
          `email:${normEmail}`,
        ]
      );
      const lead = ins.rows[0];

      await tx.query(
        `INSERT INTO consent_records (org_id, entity_type, entity_id, channel, granted, source, legal_basis)
         VALUES ($1, 'lead', $2, 'marketing', TRUE, 'web_lead_capture', 'explicit_opt_in')`,
        [orgId, lead.id]
      );

      await tx.query(
        `INSERT INTO integration_events (org_id, provider, external_event_id, direction, status, payload)
         VALUES ($1, 'web_lead_capture', $2, 'inbound', 'processed', $3)
         ON CONFLICT (org_id, provider, external_event_id) DO NOTHING`,
        [orgId, externalEventId, JSON.stringify({ email: normEmail, leadId: lead.id, score: scored.score })]
      );
      return lead;
    });

    await dispatchAutomationEvent({
      orgId,
      event: 'lead.created',
      entityType: 'lead',
      entityId: leadRes.id,
      payload: { id: leadRes.id, email: leadRes.email, score: leadRes.score, source: 'web_lead_capture' },
      correlationId: req.requestId,
    });

    res.status(201).json({ data: leadRes, meta: { requestId: req.requestId } });
  } catch (err) {
    next(err);
  }
});

/**
 * Telephony Mock/Webhook Endpoint (Assessment 08)
 * Verified via HMAC-SHA256 X-ClientSphere-Signature + X-ClientSphere-Timestamp replay window + idempotency.
 */
integrationsRouter.post('/telephony/webhook', async (req, res, next) => {
  try {
    const signature = req.headers['x-clientsphere-signature'] as string;
    const timestamp = req.headers['x-clientsphere-timestamp'] as string;
    if (!signature || !timestamp) {
      throw new AppError(401, 'MISSING_WEBHOOK_SIGNATURE', 'X-ClientSphere-Signature and X-ClientSphere-Timestamp headers are required');
    }

    const tsNum = Number(timestamp);
    if (Number.isNaN(tsNum) || Math.abs(Math.floor(Date.now() / 1000) - tsNum) > 300) {
      throw new AppError(401, 'WEBHOOK_TIMESTAMP_EXPIRED', 'Webhook timestamp outside 300s replay protection window');
    }

    const rawBody = JSON.stringify(req.body ?? {});
    if (!verifyHmacSignature(config.webhookSigningSecret, timestamp, rawBody, signature)) {
      throw new AppError(401, 'INVALID_WEBHOOK_SIGNATURE', 'HMAC signature verification failed');
    }

    const orgId = String(req.body?.orgId || SEED_IDS.org);
    const externalEventId = String(req.body?.callSid || req.body?.externalEventId || '');
    if (!externalEventId) {
      throw new AppError(400, 'MISSING_EVENT_ID', 'callSid or externalEventId is required for idempotency');
    }

    const db = getDb();
    const existingEv = await db.query(
      `SELECT id, status FROM integration_events WHERE org_id = $1 AND provider = 'telephony_webhook' AND external_event_id = $2`,
      [orgId, externalEventId]
    );
    if (existingEv.rows.length > 0) {
      res.status(200).json({
        data: { deduplicated: true, externalEventId, status: existingEv.rows[0].status },
        meta: { requestId: req.requestId },
      });
      return;
    }

    const contactId = req.body?.contactId ? String(req.body.contactId) : null;
    const durationSec = Number(req.body?.durationSeconds || 180);
    const summary = String(req.body?.summary || 'Inbound/Outbound call completed via CloudVoice webhook');

    await db.withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO integration_events (org_id, provider, external_event_id, direction, status, payload)
         VALUES ($1, 'telephony_webhook', $2, 'inbound', 'processed', $3)`,
        [orgId, externalEventId, JSON.stringify(req.body)]
      );

      if (contactId) {
        await tx.query(
          `INSERT INTO activities (org_id, entity_type, entity_id, contact_id, type, subject, body, status, completed_at, metadata)
           VALUES ($1, 'contact', $2, $2, 'call', $3, $4, 'completed', NOW(), $5)`,
          [
            orgId,
            contactId,
            `Telephony Call (${durationSec}s)`,
            summary,
            JSON.stringify({ callSid: externalEventId, durationSeconds: durationSec }),
          ]
        );
      }
    });

    res.status(201).json({
      data: { deduplicated: false, externalEventId, status: 'processed' },
      meta: { requestId: req.requestId },
    });
  } catch (err) {
    next(err);
  }
});

// Authenticated Integration management & sandbox testing endpoints
integrationsRouter.use(authenticateJwt);

integrationsRouter.get('/', async (req, res, next) => {
  try {
    const db = getDb();
    const orgId = req.user!.orgId;
    const [conns, events, consents] = await Promise.all([
      db.query(`SELECT * FROM integration_connections WHERE org_id = $1 ORDER BY provider ASC`, [orgId]),
      db.query(`SELECT * FROM integration_events WHERE org_id = $1 ORDER BY created_at DESC LIMIT 30`, [orgId]),
      db.query(`SELECT * FROM consent_records WHERE org_id = $1 ORDER BY recorded_at DESC LIMIT 30`, [orgId]),
    ]);
    res.json({
      data: { connections: conns.rows, recentEvents: events.rows, consentRecords: consents.rows },
      meta: { requestId: req.requestId },
    });
  } catch (err) {
    next(err);
  }
});

integrationsRouter.post('/email/send', requirePermission('activities:write'), async (req, res, next) => {
  try {
    const user = req.user!;
    const contactId = String(req.body?.contactId || '').trim();
    const subject = String(req.body?.subject || '').trim();
    const body = String(req.body?.body || '').trim();
    if (!contactId || !subject || !body) {
      throw new AppError(400, 'VALIDATION_ERROR', 'contactId, subject, and body are required');
    }

    const db = getDb();
    const ctRes = await db.query<any>(`SELECT * FROM contacts WHERE id = $1 AND org_id = $2`, [
      contactId,
      user.orgId,
    ]);
    if (ctRes.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Contact not found');
    const contact = ctRes.rows[0];

    const externalId = `email-${crypto.randomUUID()}`;
    if (!contact.consent_email) {
      await db.query(
        `INSERT INTO integration_events (org_id, provider, external_event_id, direction, status, payload, error_message)
         VALUES ($1, 'email_sandbox', $2, 'outbound', 'blocked_no_consent', $3, $4)`,
        [
          user.orgId,
          externalId,
          JSON.stringify({ contactId, email: contact.email, subject }),
          'Blocked outbound email: contact opted out of email consent',
        ]
      );
      throw new AppError(422, 'CONSENT_OPTED_OUT', 'Cannot send email: contact has not granted email consent');
    }

    await db.withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO integration_events (org_id, provider, external_event_id, direction, status, payload)
         VALUES ($1, 'email_sandbox', $2, 'outbound', 'processed', $3)`,
        [user.orgId, externalId, JSON.stringify({ contactId, to: contact.email, subject, bodyPreview: body.slice(0, 120) })]
      );
      await tx.query(
        `INSERT INTO activities (org_id, entity_type, entity_id, contact_id, actor_id, type, subject, body, status, completed_at)
         VALUES ($1, 'contact', $2, $2, $3, 'email', $4, $5, 'completed', NOW())`,
        [user.orgId, contactId, user.userId, `Email Sent: ${subject}`, body]
      );
    });

    res.status(201).json({
      data: { externalEventId: externalId, to: contact.email, status: 'processed' },
      meta: { requestId: req.requestId },
    });
  } catch (err) {
    next(err);
  }
});

integrationsRouter.post('/calendar/events', requirePermission('activities:write'), async (req, res, next) => {
  try {
    const user = req.user!;
    const contactId = String(req.body?.contactId || '').trim();
    const title = String(req.body?.title || '').trim();
    const scheduledAt = String(req.body?.scheduledAt || new Date(Date.now() + 86400000).toISOString());
    if (!contactId || !title) {
      throw new AppError(400, 'VALIDATION_ERROR', 'contactId and title are required');
    }

    const db = getDb();
    const externalId = `cal-${crypto.randomUUID()}`;
    await db.withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO integration_events (org_id, provider, external_event_id, direction, status, payload)
         VALUES ($1, 'calendar_sandbox', $2, 'outbound', 'processed', $3)`,
        [user.orgId, externalId, JSON.stringify({ contactId, title, scheduledAt })]
      );
      await tx.query(
        `INSERT INTO activities (org_id, entity_type, entity_id, contact_id, actor_id, type, subject, body, due_at, status)
         VALUES ($1, 'contact', $2, $2, $3, 'meeting', $4, $5, $6, 'open')`,
        [user.orgId, contactId, user.userId, title, `Calendar invite scheduled via sandbox (${externalId})`, scheduledAt]
      );
    });

    res.status(201).json({
      data: { externalEventId: externalId, title, scheduledAt, status: 'processed' },
      meta: { requestId: req.requestId },
    });
  } catch (err) {
    next(err);
  }
});

integrationsRouter.post('/consent', requirePermission('contacts:write'), async (req, res, next) => {
  try {
    const user = req.user!;
    const entityType = req.body?.entityType === 'lead' ? 'lead' : 'contact';
    const entityId = String(req.body?.entityId || '');
    const channel = String(req.body?.channel || 'email');
    const granted = Boolean(req.body?.granted);
    const db = getDb();

    await db.withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO consent_records (org_id, entity_type, entity_id, channel, granted, source, recorded_by)
         VALUES ($1, $2, $3, $4, $5, 'crm_ui', $6)`,
        [user.orgId, entityType, entityId, channel, granted, user.userId]
      );
      if (entityType === 'contact' && channel === 'email') {
        await tx.query(`UPDATE contacts SET consent_email = $1, updated_at = NOW() WHERE id = $2 AND org_id = $3`, [
          granted,
          entityId,
          user.orgId,
        ]);
      } else if (entityType === 'contact' && channel === 'phone') {
        await tx.query(`UPDATE contacts SET consent_phone = $1, updated_at = NOW() WHERE id = $2 AND org_id = $3`, [
          granted,
          entityId,
          user.orgId,
        ]);
      }
    });

    res.json({ data: { entityType, entityId, channel, granted }, meta: { requestId: req.requestId } });
  } catch (err) {
    next(err);
  }
});

/**
 * Helper endpoint for authenticated UI Sandbox Tester to generate valid signed telephony test payloads.
 */
integrationsRouter.post('/telephony/simulate-signed', requirePermission('activities:write'), async (req, res, next) => {
  try {
    const contactId = req.body?.contactId || null;
    const callSid = String(req.body?.callSid || `call-${Date.now()}`);
    const payload = {
      orgId: req.user!.orgId,
      callSid,
      contactId,
      durationSeconds: Number(req.body?.durationSeconds || 245),
      summary: String(req.body?.summary || 'Discovery recap call via CloudVoice webhook sandbox'),
    };
    const timestamp = String(Math.floor(Date.now() / 1000));
    const rawBody = JSON.stringify(payload);
    const signature = computeHmacSignature(config.webhookSigningSecret, timestamp, rawBody);
    res.json({
      data: { payload, headers: { 'X-ClientSphere-Timestamp': timestamp, 'X-ClientSphere-Signature': signature } },
      meta: { requestId: req.requestId },
    });
  } catch (err) {
    next(err);
  }
});
