'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Clock } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

export default function ActivitiesPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [typeFilter, setTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const actsQuery = useQuery({
    queryKey: ['activities', typeFilter, statusFilter],
    queryFn: () => {
      const p = new URLSearchParams();
      if (typeFilter) p.set('type', typeFilter);
      if (statusFilter) p.set('status', statusFilter);
      return apiFetch(`/api/v1/activities?${p.toString()}`);
    },
  });

  const completeMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) =>
      apiFetch(`/api/v1/activities/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['activities'] }),
  });

  const items = actsQuery.data?.data || [];

  return (
    <AppShell
      title="Activities, Calls & Follow-Up Tasks"
      subtitle="Unified timeline of calls, emails, meetings, notes, and automated tasks"
    >
      <div className="card-surface mb-5 flex flex-wrap gap-3 p-4">
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
        >
          <option value="">All Activity Types</option>
          <option value="task">Tasks</option>
          <option value="call">Calls</option>
          <option value="email">Emails</option>
          <option value="meeting">Meetings</option>
          <option value="note">Notes</option>
          <option value="status_change">Stage Transitions</option>
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
        >
          <option value="">All Statuses</option>
          <option value="open">Open</option>
          <option value="completed">Completed</option>
        </select>
      </div>

      <div className="card-surface divide-y divide-slate-100">
        {items.map((a: any) => (
          <div key={a.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="rounded bg-indigo-50 px-2 py-0.5 text-[11px] font-bold uppercase text-indigo-700">
                  {a.type}
                </span>
                <span className="font-semibold text-slate-900">{a.subject}</span>
                <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] uppercase text-slate-600">
                  {a.entity_type}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-600">{a.body}</p>
              <div className="mt-1 flex items-center gap-3 text-[11px] text-slate-400">
                <span>Actor: {a.actor_name || 'Automation System'}</span>
                {a.due_at && (
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3 w-3" />
                    Due: {String(a.due_at).slice(0, 10)}
                  </span>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                  a.status === 'completed'
                    ? 'bg-emerald-100 text-emerald-700'
                    : 'bg-amber-100 text-amber-800'
                }`}
              >
                {a.status}
              </span>
              {can('activities:write') && a.status !== 'completed' && (
                <button
                  type="button"
                  onClick={() => completeMutation.mutate({ id: a.id, status: 'completed' })}
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-100"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Complete
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </AppShell>
  );
}
