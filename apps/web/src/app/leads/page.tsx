'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRightCircle, Info, Plus, Search, Sparkles, X } from 'lucide-react';
import { createLeadSchema } from '@clientsphere/shared';
import { AppShell } from '@/components/AppShell';
import { ApiClientError, apiFetch } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

export default function LeadsPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [tierFilter, setTierFilter] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [selectedLead, setSelectedLead] = useState<any | null>(null);
  const [convertTarget, setConvertTarget] = useState<any | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const [form, setForm] = useState({
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    companyName: '',
    jobTitle: '',
    source: 'demo_request',
    consentMarketing: true,
  });

  const [convertAmount, setConvertAmount] = useState('65000');

  const leadsQuery = useQuery({
    queryKey: ['leads', search, tierFilter],
    queryFn: () => {
      const params = new URLSearchParams();
      if (search) params.set('q', search);
      if (tierFilter) params.set('tier', tierFilter);
      return apiFetch(`/api/v1/leads?${params.toString()}`);
    },
  });

  const createMutation = useMutation({
    mutationFn: (payload: typeof form) =>
      apiFetch('/api/v1/leads', { method: 'POST', body: JSON.stringify(payload) }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['leads'] });
      qc.invalidateQueries({ queryKey: ['analytics-overview'] });
      setShowCreate(false);
      setForm({
        firstName: '',
        lastName: '',
        email: '',
        phone: '',
        companyName: '',
        jobTitle: '',
        source: 'demo_request',
        consentMarketing: true,
      });
      setActionMsg(`Lead created and scored (${res.data.score}/100 - ${res.data.score_tier.toUpperCase()}).`);
    },
    onError: (err) => {
      setFormError(err instanceof ApiClientError ? err.message : 'Failed to create lead');
    },
  });

  const convertMutation = useMutation({
    mutationFn: ({ id, amount }: { id: string; amount: number }) =>
      apiFetch(`/api/v1/leads/${id}/convert`, {
        method: 'POST',
        body: JSON.stringify({ createOpportunity: true, amount }),
      }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['leads'] });
      qc.invalidateQueries({ queryKey: ['opportunities'] });
      setConvertTarget(null);
      setActionMsg(
        `Lead converted transactionally! Created Contact, Company, M2M affiliation, and Opportunity (${res.data.opportunityId?.slice(0, 8)}...).`
      );
    },
    onError: (err) => {
      setActionMsg(err instanceof ApiClientError ? err.message : 'Conversion failed');
    },
  });

  function submitCreate(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const parsed = createLeadSchema.safeParse(form);
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message || 'Validation failed');
      return;
    }
    createMutation.mutate(form);
  }

  const leads = leadsQuery.data?.data || [];

  return (
    <AppShell
      title="Leads & Explainable Scoring"
      subtitle="Normalized lead inbox scored by FastAPI with automated workflow triggers"
      actions={
        can('leads:write') && (
          <button
            type="button"
            onClick={() => {
              setFormError(null);
              setShowCreate(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
          >
            <Plus className="h-4 w-4" />
            New Lead
          </button>
        )
      }
    >
      {actionMsg && (
        <div className="mb-4 flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <span>{actionMsg}</span>
          <button type="button" onClick={() => setActionMsg(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Search & Filter */}
      <div className="card-surface mb-5 flex flex-wrap items-center gap-3 p-4">
        <div className="relative min-w-[240px] flex-1">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            placeholder="Search leads by name, email, or company..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-lg border border-slate-200 py-2 pl-9 pr-3 text-sm outline-none focus:border-indigo-500"
          />
        </div>
        <select
          value={tierFilter}
          onChange={(e) => setTierFilter(e.target.value)}
          className="rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700"
        >
          <option value="">All Score Tiers</option>
          <option value="hot">Hot (70+)</option>
          <option value="warm">Warm (45-69)</option>
          <option value="cold">Cold (&lt;45)</option>
        </select>
      </div>

      {/* Leads Table */}
      <div className="card-surface overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">Lead</th>
                <th className="px-4 py-3">Company & Title</th>
                <th className="px-4 py-3">Source</th>
                <th className="px-4 py-3">Score</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Owner</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {leadsQuery.isLoading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    Loading leads...
                  </td>
                </tr>
              ) : leads.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    No leads match your filter.
                  </td>
                </tr>
              ) : (
                leads.map((lead: any) => (
                  <tr key={lead.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">
                        {lead.first_name} {lead.last_name}
                      </div>
                      <div className="text-xs text-slate-500">{lead.email}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-800">{lead.company_name}</div>
                      <div className="text-xs text-slate-500">{lead.job_title || '—'}</div>
                    </td>
                    <td className="px-4 py-3 text-xs font-medium text-slate-600">{lead.source}</td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => setSelectedLead(lead)}
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold ${
                          lead.score_tier === 'hot'
                            ? 'bg-rose-100 text-rose-700'
                            : lead.score_tier === 'warm'
                            ? 'bg-amber-100 text-amber-700'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        <Sparkles className="h-3 w-3" />
                        {lead.score} ({lead.score_tier})
                      </button>
                    </td>
                    <td className="px-4 py-3">
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium capitalize text-slate-700">
                        {lead.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">{lead.owner_name || 'Unassigned'}</td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedLead(lead)}
                          className="rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                        >
                          <Info className="inline h-3.5 w-3.5 mr-1" />
                          Explain
                        </button>
                        {can('leads:convert') && lead.status !== 'converted' && (
                          <button
                            type="button"
                            onClick={() => setConvertTarget(lead)}
                            className="rounded-md bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-indigo-500"
                          >
                            <ArrowRightCircle className="inline h-3.5 w-3.5 mr-1" />
                            Convert
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create Lead Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">Create New Lead</h3>
              <button type="button" onClick={() => setShowCreate(false)}>
                <X className="h-5 w-5 text-slate-400" />
              </button>
            </div>
            {formError && (
              <div className="mt-3 rounded-lg bg-rose-50 p-3 text-xs text-rose-700">{formError}</div>
            )}
            <form onSubmit={submitCreate} className="mt-4 grid gap-3 sm:grid-cols-2">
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
                placeholder="Work Email *"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                className="rounded-lg border border-slate-200 px-3 py-2 text-sm sm:col-span-2"
                required
              />
              <input
                placeholder="Phone (e.g. +14155550199)"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
              />
              <input
                placeholder="Job Title (e.g. VP Engineering)"
                value={form.jobTitle}
                onChange={(e) => setForm({ ...form, jobTitle: e.target.value })}
                className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
              />
              <input
                placeholder="Company Name *"
                value={form.companyName}
                onChange={(e) => setForm({ ...form, companyName: e.target.value })}
                className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
                required
              />
              <select
                value={form.source}
                onChange={(e) => setForm({ ...form, source: e.target.value })}
                className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
              >
                <option value="demo_request">Demo Request</option>
                <option value="referral">Referral</option>
                <option value="web_lead_capture">Web Lead Capture</option>
                <option value="webinar">Webinar</option>
                <option value="manual">Manual</option>
              </select>
              <label className="flex items-center gap-2 text-xs text-slate-600 sm:col-span-2">
                <input
                  type="checkbox"
                  checked={form.consentMarketing}
                  onChange={(e) => setForm({ ...form, consentMarketing: e.target.checked })}
                />
                Marketing & outreach consent verified
              </label>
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
                  disabled={createMutation.isPending}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500"
                >
                  {createMutation.isPending ? 'Scoring & Saving...' : 'Save & Score Lead'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Explainable Score Modal */}
      {selectedLead && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  Explainable Lead Score: {selectedLead.first_name} {selectedLead.last_name}
                </h3>
                <p className="text-xs text-slate-500">{selectedLead.company_name}</p>
              </div>
              <button type="button" onClick={() => setSelectedLead(null)}>
                <X className="h-5 w-5 text-slate-400" />
              </button>
            </div>
            <div className="mt-4 flex items-center gap-3 rounded-xl bg-slate-50 p-4">
              <div className="text-3xl font-extrabold text-indigo-600">{selectedLead.score}/100</div>
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Tier: {selectedLead.score_tier}
                </div>
                <div className="text-xs text-slate-500">Dedup key: {selectedLead.dedup_key}</div>
              </div>
            </div>
            <div className="mt-4 space-y-2.5">
              {(selectedLead.score_factors || []).map((f: any) => (
                <div key={f.factor} className="rounded-lg border border-slate-200 p-3">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-800">
                    <span className="uppercase">{f.factor.replace(/_/g, ' ')}</span>
                    <span className="text-indigo-600">
                      +{f.points} / {f.weight} pts
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-600">{f.explanation}</p>
                  <div className="mt-1 text-[11px] text-slate-400">Input: {f.raw_value}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Transactional Convert Modal */}
      {convertTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <h3 className="text-lg font-bold text-slate-900">Convert Lead Transactionally</h3>
            <p className="mt-1 text-xs text-slate-600">
              Creates/matches Company ({convertTarget.company_name}), creates Contact ({convertTarget.email}), links M2M affiliation, and opens a Pipeline Opportunity inside one PostgreSQL transaction.
            </p>
            <div className="mt-4">
              <label className="block text-xs font-semibold text-slate-700">Initial Opportunity Value (USD)</label>
              <input
                type="number"
                value={convertAmount}
                onChange={(e) => setConvertAmount(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              />
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConvertTarget(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={convertMutation.isPending}
                onClick={() =>
                  convertMutation.mutate({ id: convertTarget.id, amount: Number(convertAmount || 45000) })
                }
                className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500"
              >
                {convertMutation.isPending ? 'Converting...' : 'Confirm Conversion'}
              </button>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
