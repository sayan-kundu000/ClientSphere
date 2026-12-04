'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Plus, Search, X } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { apiFetch, formatCurrency } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

export default function CompaniesPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ name: '', domain: '', industry: '', employeeCount: '250', annualRevenue: '25000000' });

  const companiesQuery = useQuery({
    queryKey: ['companies', search],
    queryFn: () => apiFetch(`/api/v1/companies${search ? `?q=${encodeURIComponent(search)}` : ''}`),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/companies', {
        method: 'POST',
        body: JSON.stringify({
          name: form.name,
          domain: form.domain || null,
          industry: form.industry || null,
          employeeCount: form.employeeCount ? Number(form.employeeCount) : null,
          annualRevenue: form.annualRevenue ? Number(form.annualRevenue) : null,
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['companies'] });
      setShowCreate(false);
      setForm({ name: '', domain: '', industry: '', employeeCount: '250', annualRevenue: '25000000' });
    },
  });

  const companies = companiesQuery.data?.data || [];

  return (
    <AppShell
      title="Companies & Accounts"
      subtitle="Enterprise accounts with deduplicated domains, M2M stakeholder graphs, and pipeline rollups"
      actions={
        can('companies:write') && (
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
          >
            <Plus className="h-4 w-4" />
            New Company
          </button>
        )
      }
    >
      <div className="card-surface mb-5 p-4">
        <div className="relative max-w-md">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            placeholder="Search companies by name, domain, or industry..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-lg border border-slate-200 py-2 pl-9 pr-3 text-sm outline-none focus:border-indigo-500"
          />
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {companies.map((c: any) => (
          <Link
            key={c.id}
            href={`/companies/${c.id}`}
            className="card-surface p-5 transition hover:border-indigo-300 hover:shadow-md"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
                  <Building2 className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-900">{c.name}</h3>
                  <div className="text-xs text-slate-500">{c.domain || 'No domain'}</div>
                </div>
              </div>
              <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                {c.industry || 'Enterprise'}
              </span>
            </div>

            <div className="mt-4 grid grid-cols-3 gap-2 border-t border-slate-100 pt-3 text-center">
              <div>
                <div className="text-xs text-slate-500">Contacts</div>
                <div className="text-sm font-bold text-slate-900">{c.contact_count}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Deals</div>
                <div className="text-sm font-bold text-slate-900">{c.opportunity_count}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Pipeline</div>
                <div className="text-sm font-bold text-indigo-600">{formatCurrency(c.pipeline_value)}</div>
              </div>
            </div>
          </Link>
        ))}
      </div>

      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">Create Company</h3>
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
                placeholder="Company Name *"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                required
              />
              <input
                placeholder="Domain (e.g. acmecloud.io)"
                value={form.domain}
                onChange={(e) => setForm({ ...form, domain: e.target.value })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              />
              <input
                placeholder="Industry"
                value={form.industry}
                onChange={(e) => setForm({ ...form, industry: e.target.value })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              />
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="number"
                  placeholder="Employees"
                  value={form.employeeCount}
                  onChange={(e) => setForm({ ...form, employeeCount: e.target.value })}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
                />
                <input
                  type="number"
                  placeholder="Annual Revenue"
                  value={form.annualRevenue}
                  onChange={(e) => setForm({ ...form, annualRevenue: e.target.value })}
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
                  Save Company
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AppShell>
  );
}
