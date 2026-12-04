'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Eye, Plus, Search, X } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { ApiClientError, apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

export default function ContactsPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [form, setForm] = useState({
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    companyId: '',
    roleTitle: 'Stakeholder',
    consentEmail: true,
  });

  const contactsQuery = useQuery({
    queryKey: ['contacts', search],
    queryFn: () => apiFetch(`/api/v1/contacts${search ? `?q=${encodeURIComponent(search)}` : ''}`),
  });

  const companiesQuery = useQuery({
    queryKey: ['companies-list-mini'],
    queryFn: () => apiFetch('/api/v1/companies?limit=50'),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/contacts', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          companyId: form.companyId || null,
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['contacts'] });
      setShowCreate(false);
      setForm({ firstName: '', lastName: '', email: '', phone: '', companyId: '', roleTitle: 'Stakeholder', consentEmail: true });
    },
    onError: (err) => setErrMsg(err instanceof ApiClientError ? err.message : 'Failed to create contact'),
  });

  const contacts = contactsQuery.data?.data || [];
  const companies = companiesQuery.data?.data || [];

  return (
    <AppShell
      title="Contacts & Many-to-Many Affiliations"
      subtitle="A single contact can hold roles across multiple companies while preserving consent & PII auditability"
      actions={
        can('contacts:write') && (
          <button
            type="button"
            onClick={() => {
              setErrMsg(null);
              setShowCreate(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
          >
            <Plus className="h-4 w-4" />
            New Contact
          </button>
        )
      }
    >
      <div className="card-surface mb-5 p-4">
        <div className="relative max-w-md">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            placeholder="Search contacts by name or email..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-lg border border-slate-200 py-2 pl-9 pr-3 text-sm outline-none focus:border-indigo-500"
          />
        </div>
      </div>

      <div className="card-surface overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">Contact</th>
                <th className="px-4 py-3">Company Affiliations (M2M)</th>
                <th className="px-4 py-3">Phone</th>
                <th className="px-4 py-3">Consent</th>
                <th className="px-4 py-3">PII Status</th>
                <th className="px-4 py-3 text-right">Profile</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {contacts.map((ct: any) => (
                <tr key={ct.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3">
                    <Link href={`/contacts/${ct.id}`} className="font-semibold text-indigo-700 hover:underline">
                      {ct.first_name} {ct.last_name}
                    </Link>
                    <div className="text-xs text-slate-500">{ct.email}</div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1.5">
                      {(ct.companies || []).map((c: any) => (
                        <Link
                          key={c.companyId}
                          href={`/companies/${c.companyId}`}
                          className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium ${
                            c.isPrimary
                              ? 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200'
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          <Building2 className="h-3 w-3" />
                          {c.companyName} · {c.roleTitle}
                        </Link>
                      ))}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600">{ct.phone || '—'}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        ct.consent_email ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'
                      }`}
                    >
                      {ct.consent_email ? 'Email Opt-In' : 'Opted Out'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-500">Tax Last4: {ct.tax_id_last4 || '****'}</td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      href={`/contacts/${ct.id}`}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      360° View
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">Create Contact</h3>
              <button type="button" onClick={() => setShowCreate(false)}>
                <X className="h-5 w-5 text-slate-400" />
              </button>
            </div>
            {errMsg && <div className="mt-3 rounded-lg bg-rose-50 p-3 text-xs text-rose-700">{errMsg}</div>}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                createMutation.mutate();
              }}
              className="mt-4 grid gap-3 sm:grid-cols-2"
            >
              <input
                placeholder="First Name *"
                value={form.firstName}
                onChange={(e) => setForm({ ...form, firstName: e.target.value })}
                className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
                required
              />
              <input
                placeholder="Last Name *"
                value={form.lastName}
                onChange={(e) => setForm({ ...form, lastName: e.target.value })}
                className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
                required
              />
              <input
                type="email"
                placeholder="Email *"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                className="rounded-lg border border-slate-200 px-3 py-2 text-sm sm:col-span-2"
                required
              />
              <input
                placeholder="Work Phone"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
              />
              <select
                value={form.companyId}
                onChange={(e) => setForm({ ...form, companyId: e.target.value })}
                className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
              >
                <option value="">Select Primary Company (optional)</option>
                {companies.map((c: any) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <input
                placeholder="Role Title at Company"
                value={form.roleTitle}
                onChange={(e) => setForm({ ...form, roleTitle: e.target.value })}
                className="rounded-lg border border-slate-200 px-3 py-2 text-sm sm:col-span-2"
              />
              <div className="mt-2 flex justify-end gap-2 sm:col-span-2">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500"
                >
                  Create Contact
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AppShell>
  );
}
