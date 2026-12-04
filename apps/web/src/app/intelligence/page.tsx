'use client';

import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { BarChart3, Calculator, TrendingUp } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { apiFetch, formatCurrency } from '@/lib/api';

export default function IntelligencePage() {
  const query = useQuery({
    queryKey: ['intelligence-overview'],
    queryFn: () => apiFetch('/api/v1/analytics/overview'),
  });

  const data = query.data?.data;
  const conv = data?.pipeline_conversion;
  const vel = data?.sales_velocity;
  const forecast = data?.forecast;
  const assumptions = conv?.assumptions || vel?.assumptions || {};

  return (
    <AppShell
      title="FastAPI Sales Intelligence & Forecasting"
      subtitle="Reproducible pipeline conversion, sales velocity, weighted/commit revenue forecasts, and documented assumptions"
    >
      {query.isLoading ? (
        <div className="card-surface p-8 text-center text-sm text-slate-500">
          Computing FastAPI sales intelligence...
        </div>
      ) : (
        <div className="space-y-6">
          {/* Sales Velocity Equation Card */}
          <div className="card-surface p-5">
            <div className="flex items-center gap-2">
              <Calculator className="h-5 w-5 text-indigo-600" />
              <h2 className="text-base font-bold text-slate-900">Sales Velocity Breakdown</h2>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-5">
              <div className="rounded-xl bg-slate-50 p-3.5">
                <div className="text-xs text-slate-500">Open Qualified Deals</div>
                <div className="mt-1 text-xl font-extrabold text-slate-900">
                  {vel?.open_qualified_count ?? 0}
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 p-3.5">
                <div className="text-xs text-slate-500">Average Deal Value</div>
                <div className="mt-1 text-xl font-extrabold text-slate-900">
                  {formatCurrency(vel?.average_deal_value ?? 0)}
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 p-3.5">
                <div className="text-xs text-slate-500">Win Rate</div>
                <div className="mt-1 text-xl font-extrabold text-slate-900">
                  {Math.round((vel?.win_rate ?? 0) * 100)}%
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 p-3.5">
                <div className="text-xs text-slate-500">Avg Sales Cycle</div>
                <div className="mt-1 text-xl font-extrabold text-slate-900">
                  {vel?.average_sales_cycle_days ?? 30} days
                </div>
              </div>
              <div className="rounded-xl bg-indigo-600 p-3.5 text-white">
                <div className="text-xs text-indigo-100">Daily / Monthly Velocity</div>
                <div className="mt-1 text-xl font-extrabold">
                  {formatCurrency(vel?.daily_velocity ?? 0)}/d
                </div>
                <div className="text-[11px] text-indigo-200">
                  {formatCurrency(vel?.monthly_velocity ?? 0)} / 30d
                </div>
              </div>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-12">
            {/* Forecast Summary & By Owner */}
            <div className="card-surface p-5 lg:col-span-6">
              <div className="flex items-center gap-2">
                <TrendingUp className="h-5 w-5 text-emerald-600" />
                <h2 className="text-base font-bold text-slate-900">Revenue Forecast Categories</h2>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
                <div className="rounded-lg bg-emerald-50 p-3">
                  <div className="text-xs text-emerald-700">Closed Won</div>
                  <div className="text-lg font-bold text-emerald-900">
                    {formatCurrency(forecast?.summary?.closed_won)}
                  </div>
                </div>
                <div className="rounded-lg bg-indigo-50 p-3">
                  <div className="text-xs text-indigo-700">Commit</div>
                  <div className="text-lg font-bold text-indigo-900">
                    {formatCurrency(forecast?.summary?.commit)}
                  </div>
                </div>
                <div className="rounded-lg bg-amber-50 p-3">
                  <div className="text-xs text-amber-700">Best Case Upside</div>
                  <div className="text-lg font-bold text-amber-900">
                    {formatCurrency(forecast?.summary?.best_case_upside)}
                  </div>
                </div>
                <div className="rounded-lg bg-slate-100 p-3">
                  <div className="text-xs text-slate-600">Weighted Forecast</div>
                  <div className="text-lg font-bold text-slate-900">
                    {formatCurrency(forecast?.summary?.weighted_forecast)}
                  </div>
                </div>
              </div>

              <h3 className="mt-5 text-xs font-bold uppercase tracking-wider text-slate-500">
                Forecast by Owner
              </h3>
              <div className="mt-2 divide-y divide-slate-100 text-xs">
                {(forecast?.by_owner || []).map((row: any) => (
                  <div key={row.owner} className="flex items-center justify-between py-2">
                    <span className="font-semibold text-slate-800">
                      {row.owner} ({row.count} deals)
                    </span>
                    <span className="font-bold text-indigo-600">
                      Weighted {formatCurrency(row.weighted)}{' '}
                      <span className="font-normal text-slate-400">
                        (Raw {formatCurrency(row.raw)})
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Funnel Table */}
            <div className="card-surface p-5 lg:col-span-6">
              <div className="flex items-center gap-2">
                <BarChart3 className="h-5 w-5 text-indigo-600" />
                <h2 className="text-base font-bold text-slate-900">Stage Conversion Funnel</h2>
              </div>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2">Stage</th>
                      <th className="py-2">Current</th>
                      <th className="py-2">Reached</th>
                      <th className="py-2">Step Conv.</th>
                      <th className="py-2 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(conv?.funnel || []).map((f: any) => (
                      <tr key={f.stage_id}>
                        <td className="py-2 font-semibold text-slate-900">{f.stage_name}</td>
                        <td className="py-2">{f.current_count}</td>
                        <td className="py-2">{f.cumulative_reached}</td>
                        <td className="py-2">
                          {f.conversion_from_previous_pct === null ? '—' : `${f.conversion_from_previous_pct}%`}
                        </td>
                        <td className="py-2 text-right font-semibold">{formatCurrency(f.total_amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Documented Assumptions */}
          <div className="card-surface p-5">
            <h2 className="text-base font-bold text-slate-900">Documented Calculation Assumptions</h2>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {Object.entries(assumptions).map(([k, v]) => (
                <div key={k} className="rounded-lg bg-slate-50 p-3 text-xs">
                  <div className="font-mono font-bold text-indigo-700">{k}</div>
                  <div className="mt-1 text-slate-700">{String(v)}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
