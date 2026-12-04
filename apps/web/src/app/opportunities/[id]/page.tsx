'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Lock, Plus, Trash2, Users } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { ApiClientError, apiFetch, formatCurrency } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

export default function OpportunityDetailPage() {
  const params = useParams<{ id: string }>();
  const oppId = params.id;
  const { can } = useAuth();
  const qc = useQueryClient();

  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [teamUserId, setTeamUserId] = useState('');
  const [teamRole, setTeamRole] = useState('solutions_engineer');
  const [splitPct, setSplitPct] = useState('20');
  const [actSubject, setActSubject] = useState('');
  const [actType, setActType] = useState<'call' | 'email' | 'meeting' | 'note' | 'task'>('call');

  const oppQuery = useQuery({
    queryKey: ['opportunity-detail', oppId],
    queryFn: () => apiFetch(`/api/v1/opportunities/${oppId}`),
  });

  const pipesQuery = useQuery({
    queryKey: ['pipelines-detail'],
    queryFn: () => apiFetch('/api/v1/opportunities/pipelines'),
  });

  const usersQuery = useQuery({
    queryKey: ['org-users'],
    queryFn: () => apiFetch('/api/v1/admin/users'),
  });

  const stageMutation = useMutation({
    mutationFn: (stageId: string) =>
      apiFetch(`/api/v1/opportunities/${oppId}/transition`, {
        method: 'POST',
        body: JSON.stringify({ stageId, version: oppQuery.data?.data?.version }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['opportunity-detail', oppId] });
      qc.invalidateQueries({ queryKey: ['opportunities'] });
      setMsg({ type: 'ok', text: 'Stage updated and logged to timeline.' });
    },
    onError: (err) =>
      setMsg({ type: 'err', text: err instanceof ApiClientError ? err.message : 'Transition failed' }),
  });

  const addTeamMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/opportunities/${oppId}/team`, {
        method: 'POST',
        body: JSON.stringify({
          userId: teamUserId,
          teamRole,
          splitPct: Number(splitPct),
          accessLevel: 'read_write',
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['opportunity-detail', oppId] });
      setMsg({ type: 'ok', text: 'Collaborative team member updated.' });
    },
    onError: (err) =>
      setMsg({ type: 'err', text: err instanceof ApiClientError ? err.message : 'Failed updating deal team' }),
  });

  const removeTeamMutation = useMutation({
    mutationFn: (userId: string) =>
      apiFetch(`/api/v1/opportunities/${oppId}/team/${userId}`, { method: 'DELETE' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['opportunity-detail', oppId] });
      setMsg({ type: 'ok', text: 'Collaborator removed from opportunity.' });
    },
    onError: (err) =>
      setMsg({ type: 'err', text: err instanceof ApiClientError ? err.message : 'Unable to remove owner' }),
  });

  const activityMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/activities', {
        method: 'POST',
        body: JSON.stringify({
          entityType: 'opportunity',
          entityId: oppId,
          type: actType,
          subject: actSubject,
          status: actType === 'task' ? 'open' : 'completed',
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['opportunity-detail', oppId] });
      setActSubject('');
    },
  });

  const opp = oppQuery.data?.data;
  const stages = pipesQuery.data?.data?.[0]?.stages || [];

  return (
    <AppShell
      title={opp ? opp.title : 'Opportunity Workspace'}
      subtitle={opp ? `${opp.company_name} · Version ${opp.version}` : ''}
      actions={
        <Link
          href="/pipeline"
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Pipeline
        </Link>
      }
    >
      {msg && (
        <div
          className={`mb-4 rounded-xl border px-4 py-3 text-sm ${
            msg.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          {msg.text}
        </div>
      )}

      {oppQuery.error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800">
          {oppQuery.error instanceof ApiClientError ? oppQuery.error.message : 'Access denied or not found'}
        </div>
      )}

      {opp && (
        <div className="space-y-6">
          {/* Stage Progression Stepper */}
          <div className="card-surface p-4">
            <div className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">
              Pipeline Stage Stepper
            </div>
            <div className="flex flex-wrap gap-2">
              {stages.map((st: any) => {
                const active = st.id === opp.stage_id;
                return (
                  <button
                    key={st.id}
                    type="button"
                    disabled={!can('opportunities:write') || active}
                    onClick={() => stageMutation.mutate(st.id)}
                    className={`rounded-lg px-3 py-2 text-xs font-semibold transition ${
                      active
                        ? 'bg-indigo-600 text-white shadow-sm'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200 disabled:opacity-60'
                    }`}
                  >
                    {st.position}. {st.name} ({st.default_probability}%)
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-12">
            {/* Deal Summary + Restricted Financials + Deal Team */}
            <div className="space-y-6 lg:col-span-7">
              <div className="card-surface p-5">
                <h2 className="text-base font-bold text-slate-900">Deal Overview & Field Visibility</h2>
                <div className="mt-4 grid gap-3 sm:grid-cols-3">
                  <div className="rounded-lg bg-slate-50 p-3">
                    <div className="text-xs text-slate-500">Deal Value</div>
                    <div className="text-lg font-extrabold text-slate-900">{formatCurrency(opp.amount)}</div>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-3">
                    <div className="text-xs text-slate-500">Probability / Category</div>
                    <div className="text-sm font-bold text-indigo-700">
                      {opp.probability}% · {opp.forecast_category}
                    </div>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-3">
                    <div className="text-xs text-slate-500">Expected Close</div>
                    <div className="text-sm font-bold text-slate-900">
                      {String(opp.expected_close_date).slice(0, 10)}
                    </div>
                  </div>
                </div>

                {opp.sensitive_financials_redacted ? (
                  <div className="mt-4 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                    <Lock className="h-4 w-4 shrink-0" />
                    <span>
                      Confidential Deal Margins, Discount Floor, and Executive Notes are restricted to Sales Managers and CRM Admins.
                    </span>
                  </div>
                ) : (
                  <div className="mt-4 grid gap-3 rounded-xl border border-indigo-100 bg-indigo-50/50 p-4 sm:grid-cols-3 text-xs">
                    <div>
                      <div className="text-slate-500">Gross Margin %</div>
                      <div className="font-bold text-slate-900">{opp.margin_pct ?? '—'}%</div>
                    </div>
                    <div>
                      <div className="text-slate-500">Max Discount Floor</div>
                      <div className="font-bold text-slate-900">{opp.discount_floor ?? '—'}%</div>
                    </div>
                    <div>
                      <div className="text-slate-500">Executive Notes</div>
                      <div className="font-medium text-slate-800">{opp.executive_notes || '—'}</div>
                    </div>
                  </div>
                )}
              </div>

              {/* Collaborative Opportunity Team */}
              <div className="card-surface p-5">
                <div className="flex items-center gap-2">
                  <Users className="h-4 w-4 text-indigo-600" />
                  <h2 className="text-base font-bold text-slate-900">
                    Collaborative Opportunity Team (M2M Visibility & Split)
                  </h2>
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  Multiple reps collaborate on one opportunity with validated ≤100% revenue split.
                </p>

                <div className="mt-4 space-y-2">
                  {(opp.teamMembers || []).map((m: any) => (
                    <div
                      key={m.id}
                      className="flex items-center justify-between rounded-xl border border-slate-200 p-3"
                    >
                      <div>
                        <div className="text-sm font-semibold text-slate-900">{m.full_name}</div>
                        <div className="text-xs text-slate-500">
                          {m.team_role} · {m.access_level}
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-bold text-indigo-700">
                          {m.split_pct}% split
                        </span>
                        {can('opportunities:write') && (
                          <button
                            type="button"
                            onClick={() => removeTeamMutation.mutate(m.user_id)}
                            className="text-slate-400 hover:text-rose-600"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {can('opportunities:write') && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (teamUserId) addTeamMutation.mutate();
                    }}
                    className="mt-4 grid gap-2.5 rounded-xl bg-slate-50 p-3.5 sm:grid-cols-12"
                  >
                    <select
                      value={teamUserId}
                      onChange={(e) => setTeamUserId(e.target.value)}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs sm:col-span-5"
                      required
                    >
                      <option value="">Add collaborator...</option>
                      {(usersQuery.data?.data || []).map((u: any) => (
                        <option key={u.id} value={u.id}>
                          {u.full_name} ({u.role})
                        </option>
                      ))}
                    </select>
                    <select
                      value={teamRole}
                      onChange={(e) => setTeamRole(e.target.value)}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs sm:col-span-3"
                    >
                      <option value="solutions_engineer">Solutions Eng</option>
                      <option value="lead_ae">Lead AE</option>
                      <option value="executive_sponsor">Exec Sponsor</option>
                      <option value="deal_desk">Deal Desk</option>
                    </select>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      value={splitPct}
                      onChange={(e) => setSplitPct(e.target.value)}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs sm:col-span-2"
                      placeholder="Split %"
                    />
                    <button
                      type="submit"
                      className="inline-flex items-center justify-center gap-1 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white sm:col-span-2"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Save
                    </button>
                  </form>
                )}
              </div>
            </div>

            {/* Activity Timeline */}
            <div className="card-surface p-5 lg:col-span-5">
              <h2 className="text-base font-bold text-slate-900">Opportunity Activity Timeline</h2>
              {can('activities:write') && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (actSubject.trim()) activityMutation.mutate();
                  }}
                  className="mt-3 flex gap-2"
                >
                  <select
                    value={actType}
                    onChange={(e) => setActType(e.target.value as any)}
                    className="rounded-lg border border-slate-200 px-2 py-2 text-xs"
                  >
                    <option value="call">Call</option>
                    <option value="email">Email</option>
                    <option value="meeting">Meeting</option>
                    <option value="task">Task</option>
                    <option value="note">Note</option>
                  </select>
                  <input
                    placeholder="Log follow-up or call note..."
                    value={actSubject}
                    onChange={(e) => setActSubject(e.target.value)}
                    className="flex-1 rounded-lg border border-slate-200 px-3 py-2 text-xs"
                  />
                  <button
                    type="submit"
                    className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white"
                  >
                    Log
                  </button>
                </form>
              )}

              <div className="mt-4 space-y-3">
                {(opp.activities || []).map((a: any) => (
                  <div key={a.id} className="border-l-2 border-indigo-200 pl-3">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-bold uppercase text-slate-700">
                        {a.type}
                      </span>
                      <span className="font-semibold text-slate-900">{a.subject}</span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500">{a.body}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
