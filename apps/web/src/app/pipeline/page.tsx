'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Plus, Users, X } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { ApiClientError, apiFetch, formatCurrency } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

export default function PipelinePage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [draggedOpp, setDraggedOpp] = useState<any | null>(null);
  const [banner, setBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({
    title: '',
    primaryCompanyId: '',
    amount: '75000',
    expectedCloseDate: '2027-02-15',
  });

  const pipesQuery = useQuery({
    queryKey: ['pipelines'],
    queryFn: () => apiFetch('/api/v1/opportunities/pipelines'),
  });

  const oppsQuery = useQuery({
    queryKey: ['opportunities'],
    queryFn: () => apiFetch('/api/v1/opportunities?limit=100'),
  });

  const companiesQuery = useQuery({
    queryKey: ['companies-for-opp'],
    queryFn: () => apiFetch('/api/v1/companies?limit=50'),
  });

  const transitionMutation = useMutation({
    mutationFn: ({ id, stageId, version }: { id: string; stageId: string; version: number }) =>
      apiFetch(`/api/v1/opportunities/${id}/transition`, {
        method: 'POST',
        body: JSON.stringify({ stageId, version }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['opportunities'] });
      qc.invalidateQueries({ queryKey: ['analytics-overview'] });
      setBanner({ type: 'ok', text: 'Opportunity stage transitioned with optimistic lock check.' });
    },
    onError: (err) => {
      setBanner({
        type: 'err',
        text: err instanceof ApiClientError ? err.message : 'Failed to move opportunity',
      });
    },
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/opportunities', {
        method: 'POST',
        body: JSON.stringify({
          title: form.title,
          primaryCompanyId: form.primaryCompanyId,
          amount: Number(form.amount),
          expectedCloseDate: form.expectedCloseDate,
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['opportunities'] });
      setShowCreate(false);
      setForm({ title: '', primaryCompanyId: '', amount: '75000', expectedCloseDate: '2027-02-15' });
      setBanner({ type: 'ok', text: 'Opportunity created and added to pipeline.' });
    },
    onError: (err) => {
      setBanner({
        type: 'err',
        text: err instanceof ApiClientError ? err.message : 'Could not create opportunity',
      });
    },
  });

  const pipelines = pipesQuery.data?.data || [];
  const stages = pipelines[0]?.stages || [];
  const opportunities = oppsQuery.data?.data || [];

  return (
    <AppShell
      title="Sales Pipeline Kanban"
      subtitle="Drag cards or select next stage; optimistic concurrency prevents overwritten edits"
      actions={
        can('opportunities:write') && (
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
          >
            <Plus className="h-4 w-4" />
            New Opportunity
          </button>
        )
      }
    >
      {banner && (
        <div
          className={`mb-4 flex items-center justify-between rounded-xl border px-4 py-3 text-sm ${
            banner.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <div className="flex gap-4 overflow-x-auto pb-4">
        {stages.map((stage: any) => {
          const stageOpps = opportunities.filter((o: any) => o.stage_id === stage.id);
          const stageSum = stageOpps.reduce((sum: number, o: any) => sum + Number(o.amount || 0), 0);

          return (
            <div
              key={stage.id}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => {
                if (draggedOpp && draggedOpp.stage_id !== stage.id && can('opportunities:write')) {
                  transitionMutation.mutate({
                    id: draggedOpp.id,
                    stageId: stage.id,
                    version: draggedOpp.version,
                  });
                }
                setDraggedOpp(null);
              }}
              className="flex w-72 shrink-0 flex-col rounded-xl border border-slate-200 bg-slate-100/80 p-3"
            >
              <div className="mb-3 flex items-center justify-between border-b border-slate-200 pb-2">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                    {stage.name}
                  </h3>
                  <div className="text-[11px] text-slate-500">
                    {stage.default_probability}% prob · {stageOpps.length} deals
                  </div>
                </div>
                <div className="text-xs font-bold text-indigo-700">{formatCurrency(stageSum)}</div>
              </div>

              <div className="space-y-2.5">
                {stageOpps.map((opp: any) => {
                  const nextStage = stages.find((s: any) => s.position === stage.position + 1);
                  return (
                    <div
                      key={opp.id}
                      draggable={can('opportunities:write')}
                      onDragStart={() => setDraggedOpp(opp)}
                      className="rounded-xl border border-slate-200 bg-white p-3.5 shadow-sm transition hover:border-indigo-300"
                    >
                      <Link
                        href={`/opportunities/${opp.id}`}
                        className="block text-sm font-bold text-slate-900 hover:text-indigo-600"
                      >
                        {opp.title}
                      </Link>
                      <div className="mt-1 text-xs text-slate-500">{opp.company_name}</div>
                      <div className="mt-2.5 flex items-center justify-between">
                        <span className="text-sm font-extrabold text-slate-900">
                          {formatCurrency(opp.amount)}
                        </span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-600">
                          v{opp.version} · {opp.forecast_category}
                        </span>
                      </div>
                      <div className="mt-2.5 flex items-center justify-between border-t border-slate-100 pt-2 text-[11px] text-slate-500">
                        <span className="inline-flex items-center gap-1">
                          <Users className="h-3 w-3" />
                          {(opp.team_members || []).length} reps
                        </span>
                        {can('opportunities:write') && nextStage && !stage.is_closed_won && !stage.is_closed_lost && (
                          <button
                            type="button"
                            onClick={() =>
                              transitionMutation.mutate({
                                id: opp.id,
                                stageId: nextStage.id,
                                version: opp.version,
                              })
                            }
                            className="inline-flex items-center gap-1 font-semibold text-indigo-600 hover:underline"
                          >
                            Advance
                            <ArrowRight className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
                {stageOpps.length === 0 && (
                  <div className="rounded-lg border border-dashed border-slate-300 py-6 text-center text-xs text-slate-400">
                    Drop deal here
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">New Opportunity</h3>
              <button type="button" onClick={() => setShowCreate(false)}>
                <X className="h-5 w-5 text-slate-400" />
              </button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                createMutation.mutate();
              }}
              className="mt-4 space-y-3"
            >
              <input
                placeholder="Opportunity Title *"
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                required
              />
              <select
                value={form.primaryCompanyId}
                onChange={(e) => setForm({ ...form, primaryCompanyId: e.target.value })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                required
              >
                <option value="">Select Primary Company *</option>
                {(companiesQuery.data?.data || []).map((c: any) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="number"
                  placeholder="Amount (USD)"
                  value={form.amount}
                  onChange={(e) => setForm({ ...form, amount: e.target.value })}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  required
                />
                <input
                  type="date"
                  value={form.expectedCloseDate}
                  onChange={(e) => setForm({ ...form, expectedCloseDate: e.target.value })}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
                  required
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white"
                >
                  Create Deal
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AppShell>
  );
}
