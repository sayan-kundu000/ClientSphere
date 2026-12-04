import { config } from '../config';
import { logWarn } from '../logger';
import { normalizeCompanyName, normalizeEmail, normalizePhone } from '../utils/crypto';

export interface LeadScoreFactor {
  factor: string;
  raw_value: string;
  weight: number;
  points: number;
  explanation: string;
}

export interface LeadScoreOutput {
  score: number;
  tier: 'hot' | 'warm' | 'cold';
  factors: LeadScoreFactor[];
}

const FREE_DOMAINS = new Set(['gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'aol.com', 'icloud.com']);

/**
 * Local deterministic fallback scoring matching apps/intelligence rules so the CRM API remains resilient
 * even if the Python FastAPI service is temporarily restarting.
 */
export function fallbackScoreLead(lead: {
  firstName: string;
  lastName: string;
  email: string;
  phone?: string | null;
  companyName: string;
  jobTitle?: string | null;
  source?: string;
  consentMarketing?: boolean;
}): LeadScoreOutput {
  const title = (lead.jobTitle || '').toLowerCase();
  let seniorityPts = 0;
  if (/(chief|ceo|cto|cfo|cro|vp|vice president|founder|svp|evp)/.test(title)) seniorityPts = 25;
  else if (/(director|head of|principal|lead)/.test(title)) seniorityPts = 20;
  else if (/(manager|architect|owner)/.test(title)) seniorityPts = 14;
  else if (title) seniorityPts = 6;

  const normEmail = normalizeEmail(lead.email);
  const domain = normEmail.split('@')[1] || '';
  const domainPts = !domain ? 0 : FREE_DOMAINS.has(domain) ? 5 : 20;

  const sourceMap: Record<string, number> = {
    demo_request: 25,
    referral: 24,
    web_lead_capture: 22,
    inbound_web: 20,
    partner: 21,
    webinar: 16,
    manual: 13,
    csv_import: 11,
    outbound: 10,
  };
  const sourcePts = sourceMap[(lead.source || 'manual').toLowerCase()] ?? 13;

  const populated = [
    lead.firstName,
    lead.lastName,
    normEmail,
    normalizePhone(lead.phone),
    lead.companyName,
    lead.jobTitle,
  ].filter(Boolean).length;
  const completePts = Math.round((populated / 6) * 15);
  const fitPts = (lead.consentMarketing !== false ? 9 : 0) + (lead.companyName ? 4 : 0);

  const score = Math.max(0, Math.min(100, seniorityPts + domainPts + sourcePts + completePts + fitPts));
  const tier = score >= 70 ? 'hot' : score >= 45 ? 'warm' : 'cold';
  return {
    score,
    tier,
    factors: [
      { factor: 'job_seniority', raw_value: lead.jobTitle || 'missing', weight: 25, points: seniorityPts, explanation: 'Title seniority evaluation' },
      { factor: 'domain_quality', raw_value: domain || 'invalid', weight: 20, points: domainPts, explanation: 'Corporate domain verification' },
      { factor: 'source_intent', raw_value: lead.source || 'manual', weight: 25, points: sourcePts, explanation: 'Channel intent strength' },
      { factor: 'profile_completeness', raw_value: `${populated}/6 fields`, weight: 15, points: completePts, explanation: 'Profile field completeness' },
      { factor: 'consent_and_fit', raw_value: `consent=${lead.consentMarketing !== false}`, weight: 15, points: fitPts, explanation: 'Opt-in consent and company fit' },
    ],
  };
}

export async function scoreLeadViaIntelligence(
  lead: {
    firstName: string;
    lastName: string;
    email: string;
    phone?: string | null;
    companyName: string;
    jobTitle?: string | null;
    source?: string;
    consentMarketing?: boolean;
  },
  requestId: string
): Promise<LeadScoreOutput> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(`${config.intelligenceUrl}/api/v1/leads/score`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Request-Id': requestId,
        'X-Service-Token': config.intelligenceServiceToken,
      },
      body: JSON.stringify({
        lead: {
          first_name: lead.firstName,
          last_name: lead.lastName,
          email: lead.email,
          phone: lead.phone ?? null,
          company_name: lead.companyName,
          job_title: lead.jobTitle ?? null,
          source: lead.source ?? 'manual',
          consent_marketing: lead.consentMarketing ?? true,
        },
      }),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`Intelligence HTTP ${res.status}`);
    const body = (await res.json()) as { data: LeadScoreOutput };
    return body.data;
  } catch (err) {
    logWarn('Intelligence score fallback engaged', { requestId, reason: String(err) });
    return fallbackScoreLead(lead);
  } finally {
    clearTimeout(timeout);
  }
}

export async function analyzeImportViaIntelligence(
  params: {
    csvContent: string;
    existingLeads: Array<{
      id: string;
      first_name: string;
      last_name: string;
      email: string;
      phone: string | null;
      company_name: string;
    }>;
  },
  requestId: string
): Promise<any> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(`${config.intelligenceUrl}/api/v1/leads/import/analyze`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Request-Id': requestId,
        'X-Service-Token': config.intelligenceServiceToken,
      },
      body: JSON.stringify({
        csv_content: params.csvContent,
        existing_leads: params.existingLeads,
      }),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`Intelligence import analyze HTTP ${res.status}`);
    const body = (await res.json()) as { data: any };
    return body.data;
  } catch (err) {
    logWarn('Intelligence CSV analyze fallback engaged', { requestId, reason: String(err) });
    return localCsvFallback(params.csvContent, params.existingLeads);
  } finally {
    clearTimeout(timeout);
  }
}

function localCsvFallback(
  csvContent: string,
  existingLeads: Array<{ id: string; email: string; phone: string | null }>
) {
  const lines = csvContent.trim().split(/\r?\n/);
  if (lines.length < 2) {
    return {
      total_rows: 0,
      valid_count: 0,
      invalid_count: 0,
      duplicate_candidate_count: 0,
      normalized_rows: [],
      invalid_rows: [],
      duplicate_candidates: [],
    };
  }
  const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const existingEmails = new Map(existingLeads.map((l) => [normalizeEmail(l.email), l.id]));
  const normalized_rows: any[] = [];
  const invalid_rows: any[] = [];
  const duplicate_candidates: any[] = [];
  const batchSeen = new Set<string>();

  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',').map((c) => c.trim());
    const row: Record<string, string> = {};
    headers.forEach((h, idx) => {
      row[h] = cols[idx] || '';
    });
    const first_name = row.first_name || row.firstname || '';
    const last_name = row.last_name || row.lastname || '';
    const email = row.email || '';
    const phone = row.phone || '';
    const company_name = row.company_name || row.company || '';
    const job_title = row.job_title || row.title || '';
    const source = row.source || 'csv_import';
    const normEmail = normalizeEmail(email);

    const errors: string[] = [];
    if (!first_name) errors.push('first_name is required');
    if (!last_name) errors.push('last_name is required');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normEmail)) errors.push(`invalid email: ${email}`);
    if (!company_name) errors.push('company_name is required');
    if (errors.length) {
      invalid_rows.push({ row_number: i, errors, raw: row });
      continue;
    }
    const scored = fallbackScoreLead({
      firstName: first_name,
      lastName: last_name,
      email: normEmail,
      phone,
      companyName: company_name,
      jobTitle: job_title,
      source,
    });
    const existingId = existingEmails.get(normEmail) || null;
    const isBatchDup = batchSeen.has(normEmail);
    batchSeen.add(normEmail);
    const isDup = Boolean(existingId || isBatchDup);
    if (isDup) {
      duplicate_candidates.push({
        row_number: i,
        email: normEmail,
        full_name: `${first_name} ${last_name}`,
        company_name,
        existing_lead_id: existingId,
        confidence_score: 0.98,
        match_reasons: [existingId ? 'Exact normalized email in CRM' : 'Duplicate email within CSV batch'],
      });
    }
    normalized_rows.push({
      row_number: i,
      first_name,
      last_name,
      email,
      normalized_email: normEmail,
      phone: phone || null,
      normalized_phone: normalizePhone(phone) || null,
      company_name,
      normalized_company: normalizeCompanyName(company_name),
      job_title: job_title || null,
      source,
      consent_marketing: row.consent_marketing !== 'false',
      dedup_key: `email:${normEmail}`,
      score: scored.score,
      score_tier: scored.tier,
      score_factors: scored.factors,
      warnings: [],
      is_duplicate_candidate: isDup,
    });
  }

  return {
    total_rows: lines.length - 1,
    valid_count: normalized_rows.length,
    invalid_count: invalid_rows.length,
    duplicate_candidate_count: duplicate_candidates.length,
    normalized_rows,
    invalid_rows,
    duplicate_candidates,
  };
}

export async function computeAnalyticsViaIntelligence(
  payload: { stages: any[]; opportunities: any[]; leads: any[] },
  requestId: string
): Promise<any> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`${config.intelligenceUrl}/api/v1/analytics/compute`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Request-Id': requestId,
        'X-Service-Token': config.intelligenceServiceToken,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`Intelligence analytics HTTP ${res.status}`);
    const body = (await res.json()) as { data: any };
    return body.data;
  } catch (err) {
    logWarn('Intelligence analytics fallback engaged', { requestId, reason: String(err) });
    return localAnalyticsFallback(payload.stages, payload.opportunities, payload.leads);
  } finally {
    clearTimeout(timeout);
  }
}

function localAnalyticsFallback(stages: any[], opportunities: any[], leads: any[]) {
  const uniqueOpps = Array.from(new Map(opportunities.map((o) => [o.id, o])).values());
  const stageMap = new Map(stages.map((s) => [s.id, s]));
  let closedWonCount = 0;
  let closedLostCount = 0;
  let closedWonAmount = 0;
  let weightedForecast = 0;
  let openPipelineRaw = 0;
  let commit = 0;
  let bestCase = 0;
  let pipelineEarly = 0;
  let openCount = 0;
  const openAmounts: number[] = [];

  for (const opp of uniqueOpps) {
    const st = stageMap.get(opp.stage_id);
    if (st?.is_closed_lost || opp.forecast_category === 'omitted') {
      closedLostCount += 1;
      continue;
    }
    if (st?.is_closed_won) {
      closedWonCount += 1;
      closedWonAmount += Number(opp.amount);
      weightedForecast += Number(opp.amount);
      continue;
    }
    openCount += 1;
    openAmounts.push(Number(opp.amount));
    openPipelineRaw += Number(opp.amount);
    weightedForecast += Number(opp.amount) * (Number(opp.probability) / 100);
    if (opp.forecast_category === 'commit') commit += Number(opp.amount);
    else if (opp.forecast_category === 'best_case') bestCase += Number(opp.amount);
    else pipelineEarly += Number(opp.amount);
  }

  const decided = closedWonCount + closedLostCount;
  const winRate = decided > 0 ? closedWonCount / decided : 0.25;
  const avgDeal = openCount > 0 ? openAmounts.reduce((a, b) => a + b, 0) / openCount : 0;
  const dailyVelocity = (openCount * avgDeal * winRate) / 30;

  return {
    pipeline_conversion: {
      total_opportunities: uniqueOpps.length,
      closed_won_count: closedWonCount,
      closed_lost_count: closedLostCount,
      closed_won_amount: Math.round(closedWonAmount * 100) / 100,
      win_rate: Math.round(winRate * 10000) / 10000,
      win_rate_pct: Math.round(winRate * 10000) / 100,
      funnel: stages.map((s) => {
        const matches = uniqueOpps.filter((o) => o.stage_id === s.id);
        return {
          stage_id: s.id,
          stage_name: s.name,
          position: s.position,
          current_count: matches.length,
          cumulative_reached: matches.length,
          conversion_from_previous_pct: 100,
          total_amount: matches.reduce((sum, o) => sum + Number(o.amount), 0),
          weighted_amount: matches.reduce((sum, o) => sum + Number(o.amount) * (Number(o.probability) / 100), 0),
          is_closed_won: s.is_closed_won,
          is_closed_lost: s.is_closed_lost,
        };
      }),
      assumptions: { mode: 'api_fallback' },
    },
    sales_velocity: {
      open_qualified_count: openCount,
      average_deal_value: Math.round(avgDeal * 100) / 100,
      win_rate: Math.round(winRate * 10000) / 10000,
      average_sales_cycle_days: 30,
      daily_velocity: Math.round(dailyVelocity * 100) / 100,
      monthly_velocity: Math.round(dailyVelocity * 30 * 100) / 100,
      quarterly_velocity: Math.round(dailyVelocity * 90 * 100) / 100,
      assumptions: { mode: 'api_fallback' },
    },
    forecast: {
      summary: {
        closed_won: Math.round(closedWonAmount * 100) / 100,
        commit: Math.round(commit * 100) / 100,
        best_case: Math.round(bestCase * 100) / 100,
        pipeline_early: Math.round(pipelineEarly * 100) / 100,
        omitted_or_lost: 0,
        open_pipeline_raw: Math.round(openPipelineRaw * 100) / 100,
        weighted_forecast: Math.round(weightedForecast * 100) / 100,
        commit_and_closed: Math.round((closedWonAmount + commit) * 100) / 100,
        best_case_upside: Math.round((closedWonAmount + commit + bestCase) * 100) / 100,
      },
      by_month: [],
      by_owner: [],
      assumptions: { mode: 'api_fallback' },
    },
    lead_priority: {
      total_actionable: leads.filter((l) => !['converted', 'disqualified'].includes(l.status)).length,
      prioritized_leads: leads
        .filter((l) => !['converted', 'disqualified'].includes(l.status))
        .sort((a, b) => b.score - a.score)
        .map((l) => ({
          lead_id: l.id,
          name: `${l.first_name} ${l.last_name}`,
          email: l.email,
          company_name: l.company_name,
          status: l.status,
          source: l.source,
          lead_score: l.score,
          score_tier: l.score_tier,
          priority_index: l.score,
          recommended_action: l.score >= 70 ? 'Immediate outreach (<2h SLA)' : 'Schedule discovery call',
        })),
      assumptions: { mode: 'api_fallback' },
    },
  };
}
