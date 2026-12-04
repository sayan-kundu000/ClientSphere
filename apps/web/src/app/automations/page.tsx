'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, RefreshCw, ShieldAlert, Workflow, X } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { ApiClientError, apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

export default function AutomationsPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [banner, setBanner] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({
    name: '',
    description: '',
    triggerEvent: 'lead.qualified',
    actionType: 'create_task',
    taskSubject: 'Schedule Executive Demo Follow-up',
    delaySeconds: '0',
    cooldownSeconds: '60',
  });

  const rulesQuery = useQuery({
    queryKey: ['automation-rules'],
    queryFn: () => apiFetch('/api/v1/automations/rules'),
  });

  const execsQuery = useQuery({
    queryKey: ['automation-executions'],
    queryFn: () => apiFetch('/api/v1/automations/executions'),
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) =>
      apiFetch(`/api/v1/automations/rules/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive }),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['automation-rules'] }),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/automations/rules', {
        method: 'POST',
        body: JSON.stringify({
          name: form.name,
          description: form.description,
          triggerEvent: form.triggerEvent,
          conditions: [],
          actions: [{ type: form.actionType, params: { subject: form.taskSubject, priority: 'high' } }],
          delaySeconds: Number(form.delaySeconds || 0),
          cooldownSeconds: Number(form.cooldownSeconds || 60),
          maxRetries: 3,
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['automation-rules'] });
      setShowCreate(false);
      setBanner('Workflow automation rule created.');
    },
  });

  const retryMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/api/v1/automations/executions/${id}/retry`, { method: 'POST' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['automation-executions'] });
      setBanner('Execution reprocessed from Dead-Letter Queue.');
    },
  });

  const loopSimMutation = useMutation({
    mutationFn: () => apiFetch('/api/v1/automations/simulate-loop', { method: 'POST', body: '{}' }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['automation-executions'] });
      setBanner(res.data.message);
    },
    onError: (err) => setBanner(err instanceof ApiClientError ? err.message : 'Simulation failed'),
  });

  return (
    <AppShell
      title="Workflow Automation Engine"
      subtitle="Configurable triggers, conditions, delayed actions, retries, DLQ recovery, and infinite loop safeguards"
      actions={
        can('automations:write') && (
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => loopSimMutation.mutate()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100"
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              Test Loop Safeguard
            </button>
            <button
              type="button"
              onClick={() => setShowCreate(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
            >
              <Plus className="h-4 w-4" />
              New Rule
            </button>
          </div>
        )
      }
    >
      {banner && (
        <div className="mb-4 flex items-center justify-between rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm text-indigo-900">
          <span>{banner}</span>
          <button type="button" onClick={() => setBanner(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Rules */}
        <div className="card-surface p-5 lg:col-span-5">
          <div className="flex items-center gap-2">
            <Workflow className="h-5 w-5 text-indigo-600" />
            <h2 className="text-base font-bold text-slate-900">Configured Rules</h2>
          </div>
          <div className="mt-4 space-y-3">
            {(rulesQuery.data?.data || []).map((r: any) => (
              <div key={r.id} className="rounded-xl border border-slate-200 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-900">{r.name}</div>
                    <p className="mt-0.5 text-xs text-slate-500">{r.description}</p>
                  </div>
                  {can('automations:write') && (
                    <button
                      type="button"
                      onClick={() => toggleMutation.mutate({ id: r.id, isActive: !r.is_active })}
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                        r.is_active ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      {r.is_active ? 'Active' : 'Paused'}
                    </button>
                  )}
                </div>
                <div className="mt-3 flex flex-wrap gap-2 text-[11px] text-slate-600">
                  <span className="rounded bg-indigo-50 px-2 py-0.5 font-mono text-indigo-700">
                    Trigger: {r.trigger_event}
                  </span>
                  <span className="rounded bg-slate-100 px-2 py-0.5">
                    Delay: {r.delay_seconds}s
                  </span>
                  <span className="rounded bg-slate-100 px-2 py-0.5">
                    Cooldown: {r.cooldown_seconds}s
                  </span>
                  <span className="rounded bg-slate-100 px-2 py-0.5">
                    Max Retries: {r.max_retries}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Execution History */}
        <div className="card-surface p-5 lg:col-span-7">
          <h2 className="text-base font-bold text-slate-900">Execution History & Dead-Letter Queue</h2>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="py-2">Rule & Trigger</th>
                  <th className="py-2">Status</th>
                  <th className="py-2">Depth</th>
                  <th className="py-2">Attempts</th>
                  <th className="py-2">Notes / Error</th>
                  <th className="py-2 text-right">Recovery</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(execsQuery.data?.data || []).length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-slate-500">
                      Create a hot lead or run the Loop Safeguard simulator to see live executions.
                    </td>
                  </tr>
                ) : (
                  (execsQuery.data?.data || []).map((ex: any) => (
                    <tr key={ex.id}>
                      <td className="py-2.5 pr-2">
                        <div className="font-semibold text-slate-900">{ex.rule_name}</div>
                        <div className="font-mono text-[11px] text-slate-500">{ex.trigger_event}</div>
                      </td>
                      <td className="py-2.5 pr-2">
                        <span
                          className={`rounded-full px-2 py-0.5 font-bold ${
                            ex.status === 'succeeded'
                              ? 'bg-emerald-100 text-emerald-700'
                              : ex.status === 'loop_blocked'
                              ? 'bg-amber-100 text-amber-800'
                              : ex.status === 'dlq'
                              ? 'bg-rose-100 text-rose-700'
                              : 'bg-indigo-100 text-indigo-700'
                          }`}
                        >
                          {ex.status}
                        </span>
                      </td>
                      <td className="py-2.5">{ex.loop_depth}</td>
                      <td className="py-2.5">
                        {ex.attempt_count}/{ex.max_attempts}
                      </td>
                      <td className="py-2.5 max-w-[200px] truncate text-slate-500">
                        {ex.last_error || `${(ex.action_results || []).length} actions run`}
                      </td>
                      <td className="py-2.5 text-right">
                        {can('automations:write') && (ex.status === 'dlq' || ex.status === 'failed') && (
                          <button
                            type="button"
                            onClick={() => retryMutation.mutate(ex.id)}
                            className="inline-flex items-center gap-1 rounded bg-indigo-600 px-2 py-1 font-semibold text-white"
                          >
                            <RefreshCw className="h-3 w-3" />
                            Retry
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <h3 className="text-lg font-bold text-slate-900">Create Automation Rule</h3>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                createMutation.mutate();
              }}
              className="mt-4 space-y-3"
            >
              <input
                placeholder="Rule Name *"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                required
              />
              <input
                placeholder="Description"
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              />
              <select
                value={form.triggerEvent}
                onChange={(e) => setForm({ ...form, triggerEvent: e.target.value })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              >
                <option value="lead.created">Trigger: Lead Created</option>
                <option value="lead.qualified">Trigger: Lead Qualified</option>
                <option value="opportunity.created">Trigger: Opportunity Created</option>
                <option value="opportunity.stage_changed">Trigger: Stage Changed</option>
              </select>
              <select
                value={form.actionType}
                onChange={(e) => setForm({ ...form, actionType: e.target.value })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              >
                <option value="create_task">Action: Create Follow-up Task</option>
                <option value="send_sandbox_email">Action: Send Sandbox Email</option>
                <option value="assign_owner_round_robin">Action: Round-Robin Sales Rep</option>
              </select>
              <input
                placeholder="Task / Action Subject"
                value={form.taskSubject}
                onChange={(e) => setForm({ ...form, taskSubject: e.target.value })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              />
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="number"
                  placeholder="Delay (sec)"
                  value={form.delaySeconds}
                  onChange={(e) => setForm({ ...form, delaySeconds: e.target.value })}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
                />
                <input
                  type="number"
                  placeholder="Cooldown (sec)"
                  value={form.cooldownSeconds}
                  onChange={(e) => setForm({ ...form, cooldownSeconds: e.target.value })}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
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
                  Create Rule
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AppShell>
  );
}
