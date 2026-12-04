import { Router } from 'express';
import { getDb } from '../db/pool';
import { authenticateJwt, requirePermission } from '../middleware/auth';
import { computeAnalyticsViaIntelligence } from '../services/intelligenceClient';

export const analyticsRouter = Router();
analyticsRouter.use(authenticateJwt);

analyticsRouter.get('/overview', requirePermission('analytics:read'), async (req, res, next) => {
  try {
    const user = req.user!;
    const db = getDb();
    const teamFilter = req.query.teamId ? String(req.query.teamId) : null;

    const stagesRes = await db.query(
      `SELECT id::text, name, position, default_probability, is_closed_won, is_closed_lost
       FROM pipeline_stages WHERE org_id = $1 ORDER BY position ASC`,
      [user.orgId]
    );

    const oppParams: unknown[] = [user.orgId];
    let oppFilter = 'o.org_id = $1';
    if (user.role === 'sales_rep') {
      oppParams.push(user.userId);
      oppFilter += ` AND (o.owner_id = $${oppParams.length} OR EXISTS (SELECT 1 FROM opportunity_team_members otm WHERE otm.opportunity_id = o.id AND otm.user_id = $${oppParams.length}))`;
    } else if (teamFilter) {
      oppParams.push(teamFilter);
      oppFilter += ` AND o.team_id = $${oppParams.length}`;
    }

    const oppsRes = await db.query(
      `SELECT DISTINCT o.id::text, o.title, o.stage_id::text, o.amount::float AS amount,
              o.probability, o.forecast_category, o.expected_close_date::text,
              o.created_at::text, o.closed_at::text,
              u.full_name AS owner_name, t.name AS team_name
       FROM opportunities o
       LEFT JOIN users u ON u.id = o.owner_id
       LEFT JOIN teams t ON t.id = o.team_id
       WHERE ${oppFilter}`,
      oppParams
    );

    const leadParams: unknown[] = [user.orgId];
    let leadFilter = 'org_id = $1';
    if (user.role === 'sales_rep') {
      leadParams.push(user.userId);
      leadFilter += ` AND owner_id = $${leadParams.length}`;
    }
    const leadsRes = await db.query(
      `SELECT id::text, first_name, last_name, email, company_name, source, status, score, score_tier, created_at::text
       FROM leads WHERE ${leadFilter}`,
      leadParams
    );

    const intelligence = await computeAnalyticsViaIntelligence(
      {
        stages: stagesRes.rows,
        opportunities: oppsRes.rows,
        leads: leadsRes.rows,
      },
      req.requestId
    );

    const activityCounts = await db.query<{ status: string; cnt: string }>(
      `SELECT status, COUNT(*)::text AS cnt FROM activities WHERE org_id = $1 GROUP BY status`,
      [user.orgId]
    );

    res.json({
      data: {
        ...intelligence,
        activityCounts: activityCounts.rows.reduce<Record<string, number>>((acc, r) => {
          acc[r.status] = Number(r.cnt);
          return acc;
        }, {}),
      },
      meta: { requestId: req.requestId },
    });
  } catch (err) {
    next(err);
  }
});
