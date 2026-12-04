'use client';

import React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, BarChart3, CheckCircle2, DollarSign, Flame, TrendingUp, Users } from 'lucide-react';
import { ROLE_LABELS } from '@clientsphere/shared';
import { AppShell } from '@/components/AppShell';
import { apiFetch, formatCurrency } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

export default function DashboardPage() {
  const { user, can } = useAuth();

  const analyticsQuery = useQuery({
    queryKey: ['analytics-overview', user?.userId],
    queryFn: () => apiFetch('/api/v1/analytics/overview'),
    enabled: Boolean(user && can('analytics:read')),
  });

  const activitiesQuery = useQuery({
    queryKey: ['recent-activities', user?.userId],
    queryFn: () => apiFetch('/api/v1/activities'),
    enabled: Boolean(user && can('activities:read')),
  });

  const analytics = analyticsQuery.data?.data;
  const forecastSummary = analytics?.forecast?.summary;
  const velocity = analytics?.sales_velocity;
  const funnel = analytics?.pipeline_conversion?.funnel || [];
  const hotLeads = (analytics?.lead_priority?.prioritized_leads || []).slice(0, 5);
  const recentActivities = (activitiesQuery.data?.data || []).slice(0, 6);

  const maxFunnelAmount = Math.max(1, ...funnel.map((s: any) => Number(s.total_amount || 0)));

  return (
    <AppShell
      title="Revenue Command Center"
      subtitle={`Signed in as ${user?.fullName} (${user ? ROLE_LABELS[user.role] : ''})`}
      actions={
        <Link
          href="/pipeline"
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
        >
          Open Pipeline Kanban
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      }
    >
      {/* Top KPI Grid */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wider">Open Pipeline</span>
            <DollarSign className="h-4 w-4 text-indigo-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">
            {analyticsQuery.isLoading ? '...' : formatCurrency(forecastSummary?.open_pipeline_raw ?? 0)}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Commit + Closed: {formatCurrency(forecastSummary?.commit_and_closed ?? 0)}
          </p>
        </div>

        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wider">Weighted Forecast</span>
            <TrendingUp className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">
            {analyticsQuery.isLoading ? '...' : formatCurrency(forecastSummary?.weighted_forecast ?? 0)}
          </div>
          <p className="mt-1 text-xs text-emerald-700">
            Best-case upside: {formatCurrency(forecastSummary?.best_case_upside ?? 0)}
          </p>
        </div>

        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wider">Sales Velocity / Day</span>
            <BarChart3 className="h-4 w-4 text-amber-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">
            {analyticsQuery.isLoading ? '...' : formatCurrency(velocity?.daily_velocity ?? 0)}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            30-day pace: {formatCurrency(velocity?.monthly_velocity ?? 0)} · Win rate{' '}
            {analytics?.pipeline_conversion?.win_rate_pct ?? 25}%
          </p>
        </div>

        <div className="card-surface p-5">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wider">Actionable Leads</span>
            <Flame className="h-4 w-4 text-rose-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">
            {analyticsQuery.isLoading ? '...' : analytics?.lead_priority?.total_actionable ?? 0}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Scored & ranked via FastAPI intelligence engine
          </p>
        </div>
      </div>

      {/* Middle Section: Funnel Bar Chart + Prioritized Hot Leads */}
      <div className="mt-6 grid gap-6 lg:grid-cols-12">
        <div className="card-surface p-5 lg:col-span-7">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-slate-900">Pipeline Stage Distribution</h2>
              <p className="text-xs text-slate-500">
                Distinct opportunity aggregation (no team-split double counting)
              </p>
            </div>
            <Link href="/intelligence" className="text-xs font-semibold text-indigo-600 hover:underline">
              Full Analytics
            </Link>
          </div>

          {!can('analytics:read') ? (
            <div className="mt-6 rounded-lg bg-slate-100 p-4 text-sm text-slate-600">
              Your current role ({user ? ROLE_LABELS[user.role] : ''}) does not include revenue forecasting analytics.
            </div>
          ) : (
            <div className="mt-5 space-y-3.5">
              {funnel.map((stage: any) => {
                const widthPct = Math.max(4, Math.round((Number(stage.total_amount || 0) / maxFunnelAmount) * 100));
                return (
                  <div key={stage.stage_id}>
                    <div className="flex items-center justify-between text-xs font-medium text-slate-700">
                      <span>
                        {stage.stage_name}{' '}
                        <span className="text-slate-400">({stage.current_count} deals)</span>
                      </span>
                      <span className="font-semibold text-slate-900">
                        {formatCurrency(stage.total_amount)}{' '}
                        <span className="font-normal text-slate-400">
                          (wtd {formatCurrency(stage.weighted_amount)})
                        </span>
                      </span>
                    </div>
                    <div className="mt-1.5 h-3 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className={`h-full rounded-full transition-all ${
                          stage.is_closed_won
                            ? 'bg-emerald-500'
                            : stage.is_closed_lost
                            ? 'bg-slate-400'
                            : 'bg-indigo-600'
                        }`}
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="card-surface p-5 lg:col-span-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-slate-900">Priority Lead Queue</h2>
              <p className="text-xs text-slate-500">Top leads ranked by score, recency & source lift</p>
            </div>
            <Link href="/leads" className="text-xs font-semibold text-indigo-600 hover:underline">
              View All Leads
            </Link>
          </div>

          <div className="mt-4 divide-y divide-slate-100">
            {hotLeads.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500">No prioritized leads available for current role.</p>
            ) : (
              hotLeads.map((ld: any) => (
                <div key={ld.lead_id} className="flex items-center justify-between py-3">
                  <div className="min-w-0 pr-3">
                    <div className="truncate text-sm font-semibold text-slate-900">{ld.name}</div>
                    <div className="truncate text-xs text-slate-500">
                      {ld.company_name} · {ld.recommended_action}
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <span
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-bold ${
                        ld.score_tier === 'hot'
                          ? 'bg-rose-100 text-rose-700'
                          : ld.score_tier === 'warm'
                          ? 'bg-amber-100 text-amber-700'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      Score {ld.lead_score}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Bottom: Recent Activities & Quick Modules */}
      <div className="mt-6 grid gap-6 lg:grid-cols-12">
        <div className="card-surface p-5 lg:col-span-7">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-slate-900">Recent Customer Activities</h2>
            <Link href="/activities" className="text-xs font-semibold text-indigo-600 hover:underline">
              Manage Tasks
            </Link>
          </div>
          <div className="mt-3 divide-y divide-slate-100">
            {recentActivities.map((act: any) => (
              <div key={act.id} className="flex items-start justify-between gap-3 py-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-slate-700">
                      {act.type}
                    </span>
                    <span className="truncate text-sm font-semibold text-slate-900">{act.subject}</span>
                  </div>
                  <p className="mt-1 truncate text-xs text-slate-500">{act.body}</p>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                    act.status === 'completed'
                      ? 'bg-emerald-100 text-emerald-700'
                      : 'bg-indigo-50 text-indigo-700'
                  }`}
                >
                  {act.status}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="card-surface p-5 lg:col-span-5">
          <h2 className="text-base font-bold text-slate-900">Enterprise Platform Capabilities</h2>
          <p className="mt-1 text-xs text-slate-500">Active modules enforced server-side</p>
          <ul className="mt-4 space-y-2.5 text-sm text-slate-700">
            <li className="flex items-center gap-2.5">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              <span>Many-to-Many Contact ↔ Company Affiliations</span>
            </li>
            <li className="flex items-center gap-2.5">
              <Users className="h-4 w-4 text-indigo-600" />
              <span>Collaborative Opportunity Teams & Revenue Splits</span>
            </li>
            <li className="flex items-center gap-2.5">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              <span>FastAPI Explainable Lead Scoring & CSV Deduplication</span>
            </li>
            <li className="flex items-center gap-2.5">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              <span>Workflow Automation Engine with Retries, DLQ & Loop Guard</span>
            </li>
            <li className="flex items-center gap-2.5">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              <span>Consent-Enforced Email, Calendar & HMAC Telephony Webhooks</span>
            </li>
          </ul>
        </div>
      </div>
    </AppShell>
  );
}
