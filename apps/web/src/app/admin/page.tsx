'use client';

import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Database, Lock, ShieldCheck, Users } from 'lucide-react';
import { ROLE_LABELS, UserRole } from '@clientsphere/shared';
import { AppShell } from '@/components/AppShell';
import { ApiClientError, apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

export default function AdminPage() {
  const { user, can } = useAuth();

  const usersQuery = useQuery({
    queryKey: ['admin-users'],
    queryFn: () => apiFetch('/api/v1/admin/users'),
  });

  const teamsQuery = useQuery({
    queryKey: ['admin-teams'],
    queryFn: () => apiFetch('/api/v1/admin/teams'),
  });

  const customFieldsQuery = useQuery({
    queryKey: ['admin-custom-fields'],
    queryFn: () => apiFetch('/api/v1/admin/custom-fields'),
  });

  const auditQuery = useQuery({
    queryKey: ['admin-audit-logs'],
    queryFn: () => apiFetch('/api/v1/admin/audit-logs'),
    enabled: user?.role === 'crm_admin' || user?.role === 'sales_manager',
  });

  const diagQuery = useQuery({
    queryKey: ['admin-diagnostics'],
    queryFn: () => apiFetch('/api/v1/admin/system-diagnostics'),
    enabled: can('*'),
  });

  return (
    <AppShell
      title="Administration, Access Control & Audit Trail"
      subtitle="Multi-tenant RBAC, team sharing policies, custom fields, sensitive-read audit logs, and database diagnostics"
    >
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Users & Teams */}
        <div className="card-surface p-5 lg:col-span-6">
          <div className="flex items-center gap-2">
            <Users className="h-5 w-5 text-indigo-600" />
            <h2 className="text-base font-bold text-slate-900">Organization Users & Roles</h2>
          </div>
          <div className="mt-4 space-y-2.5">
            {(usersQuery.data?.data || []).map((u: any) => (
              <div key={u.id} className="flex items-center justify-between rounded-xl border border-slate-200 p-3 text-xs">
                <div>
                  <div className="font-bold text-slate-900">{u.full_name}</div>
                  <div className="text-slate-500">
                    {u.email} · Team: {u.team_name || 'Global'}
                  </div>
                </div>
                <span className="rounded-md bg-indigo-50 px-2.5 py-1 font-semibold text-indigo-700">
                  {ROLE_LABELS[u.role as UserRole] || u.role}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Teams, Custom Fields & Diagnostics */}
        <div className="space-y-6 lg:col-span-6">
          <div className="card-surface p-5">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-emerald-600" />
              <h2 className="text-base font-bold text-slate-900">Teams & Custom Fields</h2>
            </div>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {(teamsQuery.data?.data || []).map((t: any) => (
                <div key={t.id} className="rounded-lg bg-slate-50 p-3 text-xs">
                  <div className="font-bold text-slate-900">{t.name}</div>
                  <div className="text-slate-500">Region: {t.region}</div>
                </div>
              ))}
            </div>
            <div className="mt-4 space-y-1.5">
              {(customFieldsQuery.data?.data || []).map((cf: any) => (
                <div key={cf.id} className="flex items-center justify-between rounded bg-slate-50 px-3 py-1.5 text-xs">
                  <span className="font-semibold text-slate-800">
                    {cf.entity_type}.{cf.field_key} ({cf.label})
                  </span>
                  <span className="font-mono text-slate-500">{cf.field_type}</span>
                </div>
              ))}
            </div>
          </div>

          {diagQuery.data?.data && (
            <div className="card-surface p-5">
              <div className="flex items-center gap-2">
                <Database className="h-5 w-5 text-indigo-600" />
                <h2 className="text-base font-bold text-slate-900">
                  Database Migrations & Diagnostics ({diagQuery.data.data.dbAdapter})
                </h2>
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
                {Object.entries(diagQuery.data.data.counts || {}).map(([k, v]) => (
                  <div key={k} className="rounded-lg bg-slate-50 p-2.5">
                    <div className="uppercase text-slate-500">{k}</div>
                    <div className="text-base font-bold text-slate-900">{String(v)}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Audit Logs */}
      <div className="card-surface mt-6 p-5">
        <div className="flex items-center gap-2">
          <Lock className="h-5 w-5 text-amber-600" />
          <h2 className="text-base font-bold text-slate-900">Immutable Security & Sensitive Access Audit Log</h2>
        </div>
        {user?.role !== 'crm_admin' && user?.role !== 'sales_manager' ? (
          <p className="mt-3 text-sm text-slate-500">
            Audit logs are restricted to CRM Administrators and Sales Managers.
          </p>
        ) : auditQuery.error ? (
          <p className="mt-3 text-sm text-rose-600">
            {auditQuery.error instanceof ApiClientError ? auditQuery.error.message : 'Unable to load audit logs'}
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="py-2">Action</th>
                  <th className="py-2">Actor</th>
                  <th className="py-2">Entity</th>
                  <th className="py-2">Request ID</th>
                  <th className="py-2">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(auditQuery.data?.data || []).slice(0, 25).map((al: any) => (
                  <tr key={al.id}>
                    <td className="py-2 font-mono font-bold text-indigo-700">{al.action}</td>
                    <td className="py-2">
                      {al.actor_name || 'System'} ({al.actor_role})
                    </td>
                    <td className="py-2 text-slate-600">
                      {al.entity_type} · {String(al.entity_id).slice(0, 8)}...
                    </td>
                    <td className="py-2 font-mono text-slate-400">{String(al.request_id).slice(0, 12)}</td>
                    <td className="py-2 text-slate-500">{String(al.created_at).slice(0, 19).replace('T', ' ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </AppShell>
  );
}
