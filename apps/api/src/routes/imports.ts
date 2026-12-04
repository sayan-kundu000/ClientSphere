import { Router } from 'express';
import crypto from 'crypto';
import { getDb } from '../db/pool';
import { authenticateJwt, requirePermission } from '../middleware/auth';
import { AppError } from '../middleware/requestContext';
import { recordAuditLog } from '../services/auditService';
import { checkIdempotency, saveIdempotency } from '../services/idempotencyService';
import { analyzeImportViaIntelligence } from '../services/intelligenceClient';

export const importsRouter = Router();
importsRouter.use(authenticateJwt);

importsRouter.get('/', requirePermission('imports:read'), async (req, res, next) => {
  try {
    const db = getDb();
    const jobs = await db.query(
      `SELECT ij.*, u.full_name AS uploaded_by_name
       FROM import_jobs ij LEFT JOIN users u ON u.id = ij.uploaded_by
       WHERE ij.org_id = $1
       ORDER BY ij.created_at DESC
       LIMIT 30`,
      [req.user!.orgId]
    );
    res.json({ data: jobs.rows, meta: { requestId: req.requestId } });
  } catch (err) {
    next(err);
  }
});

importsRouter.post('/analyze', requirePermission('imports:write'), async (req, res, next) => {
  try {
    const csvContent = String(req.body?.csvContent || '');
    const filename = String(req.body?.filename || 'leads-import.csv');
    if (!csvContent.trim()) {
      throw new AppError(400, 'EMPTY_CSV', 'csvContent is required');
    }

    const db = getDb();
    const user = req.user!;
    const existingRes = await db.query<{
      id: string;
      first_name: string;
      last_name: string;
      email: string;
      phone: string | null;
      company_name: string;
    }>(`SELECT id, first_name, last_name, email, phone, company_name FROM leads WHERE org_id = $1`, [user.orgId]);

    const analysis = await analyzeImportViaIntelligence(
      { csvContent, existingLeads: existingRes.rows },
      req.requestId
    );

    const jobId = crypto.randomUUID();
    await db.query(
      `INSERT INTO import_jobs (id, org_id, uploaded_by, entity_type, filename, status, total_rows, duplicate_count, error_count, validation_report)
       VALUES ($1, $2, $3, 'lead', $4, 'analyzed', $5, $6, $7, $8)`,
      [
        jobId,
        user.orgId,
        user.userId,
        filename,
        analysis.total_rows,
        analysis.duplicate_candidate_count,
        analysis.invalid_count,
        JSON.stringify({ invalid_rows: analysis.invalid_rows, duplicate_candidates: analysis.duplicate_candidates }),
      ]
    );

    res.json({
      data: { jobId, filename, analysis },
      meta: { requestId: req.requestId },
    });
  } catch (err) {
    next(err);
  }
});

/**
 * Idempotent Transactional CSV Import Execution (Incident 01 + Assessment 05).
 */
importsRouter.post('/execute', requirePermission('imports:write'), async (req, res, next) => {
  try {
    const user = req.user!;
    const csvContent = String(req.body?.csvContent || '');
    const filename = String(req.body?.filename || 'leads-import.csv');
    const duplicateStrategy = (req.body?.duplicateStrategy || 'skip') as 'skip' | 'upsert' | 'flag_candidate';
    const idempKey = (req.headers['idempotency-key'] as string) || req.body?.idempotencyKey;

    if (!csvContent.trim()) {
      throw new AppError(400, 'EMPTY_CSV', 'csvContent is required');
    }

    const idempCheck = await checkIdempotency({
      orgId: user.orgId,
      key: idempKey,
      method: 'POST',
      path: '/api/v1/imports/execute',
      payload: { csvContent, duplicateStrategy, filename },
    });
    if (idempCheck.hit) {
      res.status(idempCheck.status || 200).json(idempCheck.body);
      return;
    }

    const db = getDb();
    const existingRes = await db.query<any>(
      `SELECT id, first_name, last_name, email, phone, company_name FROM leads WHERE org_id = $1`,
      [user.orgId]
    );
    const analysis = await analyzeImportViaIntelligence(
      { csvContent, existingLeads: existingRes.rows },
      req.requestId
    );

    const summary = await db.withTransaction(async (tx) => {
      // Eligible active sales reps for round-robin assignment (fixes Incident 02)
      const repsRes = await tx.query<{ id: string; team_id: string | null }>(
        `SELECT id, team_id FROM users WHERE org_id = $1 AND role = 'sales_rep' AND is_active = TRUE ORDER BY created_at ASC`,
        [user.orgId]
      );
      const reps = repsRes.rows;
      let repIdx = 0;

      let createdCount = 0;
      let updatedCount = 0;
      let skippedDuplicateCount = 0;
      const createdLeadIds: string[] = [];

      for (const row of analysis.normalized_rows as any[]) {
        const rep = reps.length > 0 ? reps[repIdx++ % reps.length] : { id: user.userId, team_id: user.teamId };

        if (duplicateStrategy === 'upsert') {
          const upRes = await tx.query<{ id: string; inserted: boolean }>(
            `INSERT INTO leads (org_id, owner_id, team_id, first_name, last_name, email, normalized_email, phone, normalized_phone, company_name, normalized_company, job_title, source, status, score, score_tier, score_factors, dedup_key, consent_marketing)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'new', $14, $15, $16, $17, $18)
             ON CONFLICT (org_id, normalized_email)
             DO UPDATE SET
               first_name = EXCLUDED.first_name,
               last_name = EXCLUDED.last_name,
               phone = COALESCE(EXCLUDED.phone, leads.phone),
               job_title = COALESCE(EXCLUDED.job_title, leads.job_title),
               score = GREATEST(leads.score, EXCLUDED.score),
               score_factors = EXCLUDED.score_factors,
               version = leads.version + 1,
               updated_at = NOW()
             RETURNING id, (xmax = 0) AS inserted`,
            [
              user.orgId,
              rep.id,
              rep.team_id,
              row.first_name,
              row.last_name,
              row.email,
              row.normalized_email,
              row.phone,
              row.normalized_phone,
              row.company_name,
              row.normalized_company,
              row.job_title,
              row.source,
              row.score,
              row.score_tier,
              JSON.stringify(row.score_factors),
              row.dedup_key,
              row.consent_marketing,
            ]
          );
          if (upRes.rows[0]?.inserted) createdCount += 1;
          else updatedCount += 1;
          createdLeadIds.push(upRes.rows[0].id);
        } else {
          // Safe idempotent insert on normalized_email unique constraint
          const insRes = await tx.query<{ id: string }>(
            `INSERT INTO leads (org_id, owner_id, team_id, first_name, last_name, email, normalized_email, phone, normalized_phone, company_name, normalized_company, job_title, source, status, score, score_tier, score_factors, dedup_key, consent_marketing)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'new', $14, $15, $16, $17, $18)
             ON CONFLICT (org_id, normalized_email) DO NOTHING
             RETURNING id`,
            [
              user.orgId,
              rep.id,
              rep.team_id,
              row.first_name,
              row.last_name,
              row.email,
              row.normalized_email,
              row.phone,
              row.normalized_phone,
              row.company_name,
              row.normalized_company,
              row.job_title,
              row.source,
              row.score,
              row.score_tier,
              JSON.stringify(row.score_factors),
              row.dedup_key,
              row.consent_marketing,
            ]
          );

          if (insRes.rows.length > 0) {
            createdCount += 1;
            createdLeadIds.push(insRes.rows[0].id);

            // If fuzzy/phone duplicate candidate was detected for a new email, persist candidate for review!
            const fuzzyDup = (analysis.duplicate_candidates as any[]).find(
              (d) => d.row_number === row.row_number && d.existing_lead_id
            );
            if (fuzzyDup && fuzzyDup.existing_lead_id) {
              await tx.query(
                `INSERT INTO deduplication_candidates (org_id, entity_type, primary_id, duplicate_id, confidence_score, match_reasons, status)
                 VALUES ($1, 'lead', $2, $3, $4, $5, 'pending')
                 ON CONFLICT (org_id, entity_type, primary_id, duplicate_id) DO NOTHING`,
                [
                  user.orgId,
                  fuzzyDup.existing_lead_id,
                  insRes.rows[0].id,
                  fuzzyDup.confidence_score,
                  JSON.stringify(fuzzyDup.match_reasons),
                ]
              );
            }
          } else {
            skippedDuplicateCount += 1;
          }
        }
      }

      const jobId = crypto.randomUUID();
      await tx.query(
        `INSERT INTO import_jobs (id, org_id, uploaded_by, entity_type, filename, idempotency_key, status, total_rows, created_count, updated_count, duplicate_count, error_count, validation_report, completed_at)
         VALUES ($1, $2, $3, 'lead', $4, $5, 'completed', $6, $7, $8, $9, $10, $11, NOW())`,
        [
          jobId,
          user.orgId,
          user.userId,
          filename,
          idempKey ?? null,
          analysis.total_rows,
          createdCount,
          updatedCount,
          skippedDuplicateCount + analysis.duplicate_candidate_count,
          analysis.invalid_count,
          JSON.stringify({ invalid_rows: analysis.invalid_rows, duplicate_candidates: analysis.duplicate_candidates }),
        ]
      );

      await recordAuditLog(
        {
          orgId: user.orgId,
          actorId: user.userId,
          actorRole: user.role,
          action: 'CSV_IMPORT_EXECUTED',
          entityType: 'import_job',
          entityId: jobId,
          requestId: req.requestId,
          afterState: { createdCount, updatedCount, skippedDuplicateCount, errorCount: analysis.invalid_count },
        },
        tx
      );

      return {
        jobId,
        totalRows: analysis.total_rows,
        createdCount,
        updatedCount,
        skippedDuplicateCount,
        errorCount: analysis.invalid_count,
        invalidRows: analysis.invalid_rows,
        duplicateCandidates: analysis.duplicate_candidates,
      };
    });

    const responseBody = { data: summary, meta: { requestId: req.requestId } };
    await saveIdempotency({
      orgId: user.orgId,
      key: idempKey,
      method: 'POST',
      path: '/api/v1/imports/execute',
      requestHash: idempCheck.requestHash,
      status: 201,
      body: responseBody,
    });

    res.status(201).json(responseBody);
  } catch (err) {
    next(err);
  }
});

importsRouter.get('/deduplication/candidates', requirePermission('dedup:manage'), async (req, res, next) => {
  try {
    const db = getDb();
    const resRows = await db.query(
      `SELECT dc.*,
              p.first_name || ' ' || p.last_name AS primary_name, p.email AS primary_email, p.company_name AS primary_company,
              d.first_name || ' ' || d.last_name AS duplicate_name, d.email AS duplicate_email, d.company_name AS duplicate_company
       FROM deduplication_candidates dc
       LEFT JOIN leads p ON p.id = dc.primary_id
       LEFT JOIN leads d ON d.id = dc.duplicate_id
       WHERE dc.org_id = $1
       ORDER BY CASE WHEN dc.status = 'pending' THEN 0 ELSE 1 END, dc.confidence_score DESC`,
      [req.user!.orgId]
    );
    res.json({ data: resRows.rows, meta: { requestId: req.requestId } });
  } catch (err) {
    next(err);
  }
});

importsRouter.post('/deduplication/candidates/:id/resolve', requirePermission('dedup:manage'), async (req, res, next) => {
  try {
    const action = req.body?.action as 'merge' | 'dismiss';
    if (!['merge', 'dismiss'].includes(action)) {
      throw new AppError(400, 'INVALID_ACTION', "Action must be 'merge' or 'dismiss'");
    }
    const user = req.user!;
    const db = getDb();

    const resolved = await db.withTransaction(async (tx) => {
      const candRes = await tx.query<any>(
        `SELECT * FROM deduplication_candidates WHERE id = $1 AND org_id = $2 FOR UPDATE`,
        [req.params.id, user.orgId]
      );
      const cand = candRes.rows[0];
      if (!cand) throw new AppError(404, 'NOT_FOUND', 'Deduplication candidate not found');

      if (action === 'merge' && cand.entity_type === 'lead') {
        await tx.query(
          `UPDATE activities SET entity_id = $1, lead_id = $1 WHERE org_id = $2 AND entity_type = 'lead' AND entity_id = $3`,
          [cand.primary_id, user.orgId, cand.duplicate_id]
        );
        await tx.query(
          `UPDATE leads SET status = 'disqualified', updated_at = NOW() WHERE id = $1 AND org_id = $2`,
          [cand.duplicate_id, user.orgId]
        );
      }

      const upd = await tx.query(
        `UPDATE deduplication_candidates
         SET status = $1, resolved_by = $2, resolved_at = NOW()
         WHERE id = $3
         RETURNING *`,
        [action === 'merge' ? 'merged' : 'dismissed', user.userId, cand.id]
      );

      await recordAuditLog(
        {
          orgId: user.orgId,
          actorId: user.userId,
          actorRole: user.role,
          action: action === 'merge' ? 'DEDUP_MERGED' : 'DEDUP_DISMISSED',
          entityType: 'deduplication_candidate',
          entityId: cand.id,
          requestId: req.requestId,
          afterState: upd.rows[0],
        },
        tx
      );
      return upd.rows[0];
    });

    res.json({ data: resolved, meta: { requestId: req.requestId } });
  } catch (err) {
    next(err);
  }
});
