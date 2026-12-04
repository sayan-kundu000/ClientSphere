'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Building2, Lock, Plus, ShieldAlert, Trash2 } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { ApiClientError, apiFetch, formatCurrency } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

export default function ContactDetailPage() {
  const params = useParams<{ id: string }>();
  const contactId = params.id;
  const { can } = useAuth();
  const qc = useQueryClient();

  const [revealPii, setRevealPii] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [linkCompanyId, setLinkCompanyId] = useState('');
  const [linkRole, setLinkRole] = useState('Board Advisor');
  const [linkPrimary, setLinkPrimary] = useState(false);
  const [activitySubject, setActivitySubject] = useState('');
  const [activityType, setActivityType] = useState<'call' | 'email' | 'meeting' | 'note' | 'task'>('note');

  const contactQuery = useQuery({
    queryKey: ['contact-detail', contactId, revealPii],
    queryFn: () =>
      apiFetch(`/api/v1/contacts/${contactId}${revealPii ? '?includeSensitive=true' : ''}`),
  });

  const companiesQuery = useQuery({
    queryKey: ['companies-for-link'],
    queryFn: () => apiFetch('/api/v1/companies?limit=50'),
  });

  const linkMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/contacts/${contactId}/companies`, {
        method: 'POST',
        body: JSON.stringify({
          companyId: linkCompanyId,
          roleTitle: linkRole,
          isPrimary: linkPrimary,
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['contact-detail', contactId] });
      setFeedback({ type: 'ok', text: 'Company affiliation linked cleanly.' });
      setLinkCompanyId('');
    },
    onError: (err) => {
      setFeedback({
        type: 'err',
        text: err instanceof ApiClientError ? err.message : 'Unable to link company',
      });
    },
  });

  const unlinkMutation = useMutation({
    mutationFn: (companyId: string) =>
      apiFetch(`/api/v1/contacts/${contactId}/companies/${companyId}`, { method: 'DELETE' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['contact-detail', contactId] });
      setFeedback({ type: 'ok', text: 'Company affiliation removed.' });
    },
    onError: (err) => {
      setFeedback({
        type: 'err',
        text: err instanceof ApiClientError ? err.message : 'Unable to unlink company',
      });
    },
  });

  const consentMutation = useMutation({
    mutationFn: (granted: boolean) =>
      apiFetch('/api/v1/integrations/consent', {
        method: 'POST',
        body: JSON.stringify({ entityType: 'contact', entityId: contactId, channel: 'email', granted }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['contact-detail', contactId] });
      setFeedback({ type: 'ok', text: 'Consent record updated and persisted.' });
    },
  });

  const activityMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/activities', {
        method: 'POST',
        body: JSON.stringify({
          entityType: 'contact',
          entityId: contactId,
          type: activityType,
          subject: activitySubject,
          body: `Logged from Contact 360° profile`,
          status: activityType === 'task' ? 'open' : 'completed',
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['contact-detail', contactId] });
      setActivitySubject('');
    },
  });

  const contact = contactQuery.data?.data;

  return (
    <AppShell
      title={contact ? `${contact.first_name} ${contact.last_name}` : 'Contact Profile'}
      subtitle={contact ? `${contact.email} · Many-to-Many Relationship & PII Audit View` : ''}
      actions={
        <Link
          href="/contacts"
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Contacts
        </Link>
      }
    >
      {feedback && (
        <div
          className={`mb-4 rounded-xl border px-4 py-3 text-sm ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {contactQuery.error && (
        <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          {contactQuery.error instanceof ApiClientError
            ? contactQuery.error.message
            : 'Failed to load contact'}
          {revealPii && (
            <button
              type="button"
              onClick={() => setRevealPii(false)}
              className="ml-3 underline font-semibold"
            >
              Return to masked view
            </button>
          )}
        </div>
      )}

      {contact && (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Left column: PII + Consent + M2M Companies */}
          <div className="space-y-6 lg:col-span-7">
            <div className="card-surface p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-bold text-slate-900">Contact Details & Field-Level Security</h2>
                {!revealPii && (
                  <button
                    type="button"
                    onClick={() => setRevealPii(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100"
                  >
                    <Lock className="h-3.5 w-3.5" />
                    Reveal Sensitive PII (Audited)
                  </button>
                )}
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-2 text-sm">
                <div className="rounded-lg bg-slate-50 p-3">
                  <div className="text-xs text-slate-500">Work Phone</div>
                  <div className="font-semibold text-slate-900">{contact.phone || '—'}</div>
                </div>
                <div className="rounded-lg bg-slate-50 p-3">
                  <div className="text-xs text-slate-500">Personal Phone (Restricted)</div>
                  <div className="font-semibold text-slate-900">{contact.personal_phone || '—'}</div>
                </div>
                <div className="rounded-lg bg-slate-50 p-3">
                  <div className="text-xs text-slate-500">Tax ID Last 4 (Restricted)</div>
                  <div className="font-semibold text-slate-900">{contact.tax_id_last4 || '****'}</div>
                </div>
                <div className="rounded-lg bg-slate-50 p-3">
                  <div className="text-xs text-slate-500">Email Marketing Consent</div>
                  <div className="mt-0.5 flex items-center justify-between">
                    <span className="font-semibold text-slate-900">
                      {contact.consent_email ? 'Granted' : 'Opted Out'}
                    </span>
                    {can('contacts:write') && (
                      <button
                        type="button"
                        onClick={() => consentMutation.mutate(!contact.consent_email)}
                        className="text-xs font-semibold text-indigo-600 hover:underline"
                      >
                        Toggle
                      </button>
                    )}
                  </div>
                </div>
              </div>
              {revealPii && (
                <div className="mt-3 flex items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  <ShieldAlert className="h-4 w-4 shrink-0" />
                  <span>SENSITIVE_DATA_ACCESS logged to immutable audit trail for your session.</span>
                </div>
              )}
            </div>

            {/* M2M Companies Section */}
            <div className="card-surface p-5">
              <h2 className="text-base font-bold text-slate-900">
                Many-to-Many Company Affiliations ({(contact.companies || []).length})
              </h2>
              <p className="text-xs text-slate-500">
                Contacts can serve simultaneously across multiple organizations with distinct roles.
              </p>

              <div className="mt-4 space-y-2.5">
                {(contact.companies || []).map((cc: any) => (
                  <div
                    key={cc.id}
                    className="flex items-center justify-between rounded-xl border border-slate-200 p-3.5"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <Building2 className="h-4 w-4 text-indigo-600" />
                        <Link
                          href={`/companies/${cc.company_id}`}
                          className="font-semibold text-slate-900 hover:text-indigo-600"
                        >
                          {cc.company_name}
                        </Link>
                        {cc.is_primary && (
                          <span className="rounded bg-indigo-100 px-2 py-0.5 text-[10px] font-bold uppercase text-indigo-700">
                            Primary
                          </span>
                        )}
                      </div>
                      <div className="mt-1 text-xs text-slate-500">
                        Role: <span className="font-medium text-slate-700">{cc.role_title}</span>
                        {cc.department ? ` · ${cc.department}` : ''}
                      </div>
                    </div>
                    {can('contacts:write') && (
                      <button
                        type="button"
                        onClick={() => unlinkMutation.mutate(cc.company_id)}
                        className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:border-rose-300 hover:text-rose-600"
                        title="Unlink company"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              {can('contacts:write') && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (linkCompanyId) linkMutation.mutate();
                  }}
                  className="mt-4 grid gap-2.5 rounded-xl bg-slate-50 p-3.5 sm:grid-cols-12"
                >
                  <select
                    value={linkCompanyId}
                    onChange={(e) => setLinkCompanyId(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs sm:col-span-5"
                    required
                  >
                    <option value="">Attach additional company...</option>
                    {(companiesQuery.data?.data || []).map((c: any) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <input
                    placeholder="Role Title"
                    value={linkRole}
                    onChange={(e) => setLinkRole(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs sm:col-span-4"
                    required
                  />
                  <button
                    type="submit"
                    className="inline-flex items-center justify-center gap-1 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-500 sm:col-span-3"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Link
                  </button>
                  <label className="flex items-center gap-2 text-xs text-slate-600 sm:col-span-12">
                    <input
                      type="checkbox"
                      checked={linkPrimary}
                      onChange={(e) => setLinkPrimary(e.target.checked)}
                    />
                    Mark as Primary Company affiliation
                  </label>
                </form>
              )}
            </div>
          </div>

          {/* Right column: Linked Opportunities & Activity Timeline */}
          <div className="space-y-6 lg:col-span-5">
            <div className="card-surface p-5">
              <h2 className="text-base font-bold text-slate-900">
                Associated Opportunities ({(contact.opportunities || []).length})
              </h2>
              <div className="mt-3 space-y-2.5">
                {(contact.opportunities || []).map((op: any) => (
                  <Link
                    key={op.id}
                    href={`/opportunities/${op.id}`}
                    className="block rounded-xl border border-slate-200 p-3 hover:border-indigo-300"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-900">{op.title}</span>
                      <span className="font-bold text-indigo-600">{formatCurrency(op.amount)}</span>
                    </div>
                    <div className="mt-1 text-xs text-slate-500">
                      Stage: {op.stage_name} · {op.probability}%
                    </div>
                  </Link>
                ))}
              </div>
            </div>

            <div className="card-surface p-5">
              <h2 className="text-base font-bold text-slate-900">Activity Timeline</h2>
              {can('activities:write') && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (activitySubject.trim()) activityMutation.mutate();
                  }}
                  className="mt-3 flex gap-2"
                >
                  <select
                    value={activityType}
                    onChange={(e) => setActivityType(e.target.value as any)}
                    className="rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                  >
                    <option value="note">Note</option>
                    <option value="call">Call</option>
                    <option value="email">Email</option>
                    <option value="meeting">Meeting</option>
                    <option value="task">Task</option>
                  </select>
                  <input
                    placeholder="Quick log note, call, or task..."
                    value={activitySubject}
                    onChange={(e) => setActivitySubject(e.target.value)}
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
                {(contact.activities || []).map((a: any) => (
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
