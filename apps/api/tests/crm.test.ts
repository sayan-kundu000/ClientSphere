import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { createDbAdapter, setDbForTesting } from '../src/db/pool';
import { runMigrations } from '../src/db/migrate';
import { seedDatabase, SEED_IDS } from '../src/db/seed';
import { computeHmacSignature } from '../src/utils/crypto';
import { config } from '../src/config';
import { processExecutionById } from '../src/services/automationEngine';

let app: ReturnType<typeof createApp>;
let db: ReturnType<typeof createDbAdapter>;

async function loginAs(email: string) {
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: 'DemoPass123!' });
  expect(res.status).toBe(200);
  return res.body.data as {
    accessToken: string;
    refreshToken: string;
    user: { userId: string; role: string };
  };
}

beforeAll(async () => {
  db = createDbAdapter('memory://');
  setDbForTesting(db);
  await runMigrations(db);
  await seedDatabase(db);
  app = createApp();
});

afterAll(async () => {
  await db.close();
});

describe('ClientSphere Core API, RBAC, Capstone & Incident Regression Suite', () => {
  it('exposes health, readiness, and metrics endpoints', async () => {
    const h = await request(app).get('/health');
    expect(h.status).toBe(200);
    expect(h.body.status).toBe('ok');

    const r = await request(app).get('/ready');
    expect(r.status).toBe(200);
    expect(r.body.database).toBe(true);

    const m = await request(app).get('/metrics');
    expect(m.status).toBe(200);
    expect(m.body.requestsTotal).toBeGreaterThan(0);
  });

  it('rotates refresh tokens and revokes entire family on reuse (Assessment 04)', async () => {
    const login = await loginAs('admin@clientsphere.demo');
    const rotated = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: login.refreshToken });
    expect(rotated.status).toBe(200);
    expect(rotated.body.data.refreshToken).not.toBe(login.refreshToken);

    // Replay old refresh token -> reuse detection revokes family
    const replay = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: login.refreshToken });
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe('REFRESH_TOKEN_REUSED');

    // Newly issued token in same family must also be revoked
    const afterRevoke = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: rotated.body.data.refreshToken });
    expect(afterRevoke.status).toBe(401);
  });

  it('enforces field-level PII restrictions and logs sensitive access audits', async () => {
    const rep = await loginAs('rep@clientsphere.demo');
    const manager = await loginAs('manager@clientsphere.demo');
    const contactId = '60000000-0000-4000-8000-000000000001';

    // Rep sees masked sensitive fields and is blocked from includeSensitive=true
    const repNormal = await request(app)
      .get(`/api/v1/contacts/${contactId}`)
      .set('Authorization', `Bearer ${rep.accessToken}`);
    expect(repNormal.status).toBe(200);
    expect(repNormal.body.data.tax_id_last4).toBe('****');
    expect(repNormal.body.data.sensitive_fields_masked).toBe(true);

    const repForbidden = await request(app)
      .get(`/api/v1/contacts/${contactId}?includeSensitive=true`)
      .set('Authorization', `Bearer ${rep.accessToken}`);
    expect(repForbidden.status).toBe(403);
    expect(repForbidden.body.error.code).toBe('FIELD_ACCESS_DENIED');

    // Manager can reveal sensitive fields and triggers audit log
    const mgrAllowed = await request(app)
      .get(`/api/v1/contacts/${contactId}?includeSensitive=true`)
      .set('Authorization', `Bearer ${manager.accessToken}`);
    expect(mgrAllowed.status).toBe(200);
    expect(mgrAllowed.body.data.tax_id_last4).toBe('4821');

    const audits = await request(app)
      .get('/api/v1/admin/audit-logs')
      .set('Authorization', `Bearer ${manager.accessToken}`);
    expect(audits.status).toBe(200);
    expect(
      audits.body.data.some((a: any) => a.action === 'SENSITIVE_DATA_ACCESS' && a.entity_id === contactId)
    ).toBe(true);
  });

  it('enforces M2M contact-company relationships and integrity protection (Capstone)', async () => {
    const admin = await loginAs('admin@clientsphere.demo');
    const contactId = '60000000-0000-4000-8000-000000000001'; // Elena Vance
    const northstarId = '50000000-0000-4000-8000-000000000001';
    const apexId = '50000000-0000-4000-8000-000000000003';

    // Link Elena to a third company
    const linkRes = await request(app)
      .post(`/api/v1/contacts/${contactId}/companies`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ companyId: apexId, roleTitle: 'External Consultant', isPrimary: false });
    expect(linkRes.status).toBe(201);

    // Attempting to unlink Northstar fails because she is primary contact on open opportunity at Northstar
    const unlinkBlocked = await request(app)
      .delete(`/api/v1/contacts/${contactId}/companies/${northstarId}`)
      .set('Authorization', `Bearer ${admin.accessToken}`);
    expect(unlinkBlocked.status).toBe(409);
    expect(unlinkBlocked.body.error.code).toBe('RELATIONSHIP_IN_USE');

    // Unlinking the non-referenced Apex affiliation succeeds cleanly
    const unlinkOk = await request(app)
      .delete(`/api/v1/contacts/${contactId}/companies/${apexId}`)
      .set('Authorization', `Bearer ${admin.accessToken}`);
    expect(unlinkOk.status).toBe(200);
  });

  it('enforces collaborative opportunity team visibility, split limits, and optimistic concurrency', async () => {
    const maya = await loginAs('rep@clientsphere.demo');
    const jordan = await loginAs('jordan@clientsphere.demo');
    const support = await loginAs('support@clientsphere.demo');

    // Support cannot create opportunities
    const supDenied = await request(app)
      .post('/api/v1/opportunities')
      .set('Authorization', `Bearer ${support.accessToken}`)
      .send({
        title: 'Blocked Support Deal',
        primaryCompanyId: '50000000-0000-4000-8000-000000000001',
        amount: 10000,
        expectedCloseDate: '2027-01-15',
      });
    expect(supDenied.status).toBe(403);

    // Maya creates a private opportunity
    const createOpp = await request(app)
      .post('/api/v1/opportunities')
      .set('Authorization', `Bearer ${maya.accessToken}`)
      .send({
        title: 'Confidential Northstar Phase 2',
        primaryCompanyId: '50000000-0000-4000-8000-000000000001',
        amount: 80000,
        expectedCloseDate: '2027-03-01',
      });
    expect(createOpp.status).toBe(201);
    const oppId = createOpp.body.data.id;

    // Jordan (different rep/team) cannot view Maya's private deal yet
    const jordanDenied = await request(app)
      .get(`/api/v1/opportunities/${oppId}`)
      .set('Authorization', `Bearer ${jordan.accessToken}`);
    expect(jordanDenied.status).toBe(403);

    // Exceeding 100% split fails validation
    const badSplit = await request(app)
      .post(`/api/v1/opportunities/${oppId}/team`)
      .set('Authorization', `Bearer ${maya.accessToken}`)
      .send({ userId: jordan.user.userId, teamRole: 'solutions_engineer', splitPct: 40 });
    expect(badSplit.status).toBe(400);
    expect(badSplit.body.error.code).toBe('SPLIT_PERCENTAGE_EXCEEDED');

    // Adjust Maya to 75%, add Jordan at 25%
    await request(app)
      .post(`/api/v1/opportunities/${oppId}/team`)
      .set('Authorization', `Bearer ${maya.accessToken}`)
      .send({ userId: maya.user.userId, teamRole: 'lead_ae', splitPct: 75 });
    const goodSplit = await request(app)
      .post(`/api/v1/opportunities/${oppId}/team`)
      .set('Authorization', `Bearer ${maya.accessToken}`)
      .send({ userId: jordan.user.userId, teamRole: 'solutions_engineer', splitPct: 25 });
    expect(goodSplit.status).toBe(201);

    // Now Jordan CAN view and collaborate on the deal!
    const jordanAllowed = await request(app)
      .get(`/api/v1/opportunities/${oppId}`)
      .set('Authorization', `Bearer ${jordan.accessToken}`);
    expect(jordanAllowed.status).toBe(200);

    // Optimistic concurrency conflict check on stage transition
    const moveOk = await request(app)
      .post(`/api/v1/opportunities/${oppId}/transition`)
      .set('Authorization', `Bearer ${maya.accessToken}`)
      .send({ stageId: SEED_IDS.stageProposal, version: 1, reason: 'Security review started' });
    expect(moveOk.status).toBe(200);
    expect(moveOk.body.data.version).toBe(2);

    const moveStale = await request(app)
      .post(`/api/v1/opportunities/${oppId}/transition`)
      .set('Authorization', `Bearer ${jordan.accessToken}`)
      .send({ stageId: SEED_IDS.stageNegotiation, version: 1 });
    expect(moveStale.status).toBe(409);
    expect(moveStale.body.error.code).toBe('CONCURRENT_MODIFICATION');
  });

  it('prevents duplicate imports via Idempotency-Key and assigns only active sales_reps (Incidents 01 & 02)', async () => {
    const marketing = await loginAs('marketing@clientsphere.demo');
    const csv = [
      'first_name,last_name,email,phone,company_name,job_title,source,consent_marketing',
      'Zara,Stone,zara.stone@photonlabs.ai,+14155550991,Photon Labs,CTO,demo_request,true',
      'Bad,Row,not-an-email,123,Broken Inc,Analyst,manual,true',
    ].join('\n');

    const key = 'import-batch-2026-12-04-01';
    const firstRun = await request(app)
      .post('/api/v1/imports/execute')
      .set('Authorization', `Bearer ${marketing.accessToken}`)
      .set('Idempotency-Key', key)
      .send({ csvContent: csv, filename: 'q4-leads.csv', duplicateStrategy: 'skip' });
    expect(firstRun.status).toBe(201);
    expect(firstRun.body.data.createdCount).toBe(1);
    expect(firstRun.body.data.errorCount).toBe(1);

    // Replay same request with same Idempotency-Key -> zero new rows created
    const replayRun = await request(app)
      .post('/api/v1/imports/execute')
      .set('Authorization', `Bearer ${marketing.accessToken}`)
      .set('Idempotency-Key', key)
      .send({ csvContent: csv, filename: 'q4-leads.csv', duplicateStrategy: 'skip' });
    expect(replayRun.status).toBe(201);
    expect(replayRun.body.data.jobId).toBe(firstRun.body.data.jobId);

    // Verify owner assigned is a sales_rep (never support_user / marketing_user)
    const leadRow = await db.query<{ role: string }>(
      `SELECT u.role FROM leads l JOIN users u ON u.id = l.owner_id WHERE l.normalized_email = 'zara.stone@photonlabs.ai'`
    );
    expect(leadRow.rows[0].role).toBe('sales_rep');
  });

  it('handles workflow automation retries, DLQ recovery, and infinite loop safeguards (Assessment 07 & Incident 03)', async () => {
    const admin = await loginAs('admin@clientsphere.demo');

    // Simulate loop safeguard
    const loopRes = await request(app)
      .post('/api/v1/automations/simulate-loop')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({});
    expect(loopRes.status).toBe(200);
    expect(loopRes.body.data.loopBlocked).toBe(true);

    // Insert a failing execution and test retry -> DLQ -> manual recovery
    const execId = '99000000-0000-4000-8000-000000000099';
    await db.query(
      `INSERT INTO automation_executions (id, org_id, rule_id, trigger_event, entity_type, entity_id, correlation_id, loop_depth, execution_chain, idempotency_key, status, attempt_count, max_attempts)
       VALUES ($1, $2, '90000000-0000-4000-8000-000000000001', 'lead.created', 'lead', '70000000-0000-4000-8000-000000000001', 'corr-dlq-test', 0, '[]', 'dlq-test-key-1', 'queued', 0, 2)`,
      [execId, SEED_IDS.org]
    );
    const attempt1 = await processExecutionById(execId, { simulateFailure: true });
    expect(attempt1.status).toBe('retrying');
    const attempt2 = await processExecutionById(execId, { simulateFailure: true });
    expect(attempt2.status).toBe('dlq');

    const recover = await request(app)
      .post(`/api/v1/automations/executions/${execId}/retry`)
      .set('Authorization', `Bearer ${admin.accessToken}`);
    expect(recover.status).toBe(200);
    expect(recover.body.data.status).toBe('succeeded');
  });

  it('enforces consent checks, HMAC webhook verification, and webhook idempotency (Assessment 08)', async () => {
    const rep = await loginAs('rep@clientsphere.demo');
    const contactId = '60000000-0000-4000-8000-000000000004';

    // Opt-out email consent -> outbound email sandbox blocks
    await request(app)
      .post('/api/v1/integrations/consent')
      .set('Authorization', `Bearer ${rep.accessToken}`)
      .send({ entityType: 'contact', entityId: contactId, channel: 'email', granted: false });

    const blockedEmail = await request(app)
      .post('/api/v1/integrations/email/send')
      .set('Authorization', `Bearer ${rep.accessToken}`)
      .send({ contactId, subject: 'Promo Offer', body: 'Hello!' });
    expect(blockedEmail.status).toBe(422);
    expect(blockedEmail.body.error.code).toBe('CONSENT_OPTED_OUT');

    // Telephony webhook signature rejection & idempotent replay
    const badWh = await request(app)
      .post('/api/v1/integrations/telephony/webhook')
      .set('X-ClientSphere-Timestamp', String(Math.floor(Date.now() / 1000)))
      .set('X-ClientSphere-Signature', '00'.repeat(32))
      .send({ callSid: 'call-bad-1' });
    expect(badWh.status).toBe(401);

    const payload = { orgId: SEED_IDS.org, callSid: 'call-valid-100', contactId, durationSeconds: 120, summary: 'Demo follow-up' };
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = computeHmacSignature(config.webhookSigningSecret, ts, JSON.stringify(payload));

    const okWh = await request(app)
      .post('/api/v1/integrations/telephony/webhook')
      .set('X-ClientSphere-Timestamp', ts)
      .set('X-ClientSphere-Signature', sig)
      .send(payload);
    expect(okWh.status).toBe(201);
    expect(okWh.body.data.deduplicated).toBe(false);

    const replayWh = await request(app)
      .post('/api/v1/integrations/telephony/webhook')
      .set('X-ClientSphere-Timestamp', ts)
      .set('X-ClientSphere-Signature', sig)
      .send(payload);
    expect(replayWh.status).toBe(200);
    expect(replayWh.body.data.deduplicated).toBe(true);
  });

  it('computes accurate non-double-counted forecast & analytics overview (Incident 04 & 05)', async () => {
    const manager = await loginAs('manager@clientsphere.demo');
    const res = await request(app)
      .get('/api/v1/analytics/overview')
      .set('Authorization', `Bearer ${manager.accessToken}`);
    expect(res.status).toBe(200);
    const summary = res.body.data.forecast.summary;
    // Closed won is Meridian $120,000 even though multiple team members collaborate on open deals
    expect(summary.closed_won).toBe(120000);
    expect(res.body.data.sales_velocity.daily_velocity).toBeGreaterThan(0);
  });
});
