'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Calendar, Globe, Mail, PhoneCall, Plug } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { ApiClientError, apiFetch } from '@/lib/api';

export default function IntegrationsPage() {
  const qc = useQueryClient();
  const [resultMsg, setResultMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [contactId, setContactId] = useState('60000000-0000-4000-8000-000000000001');
  const [emailSubject, setEmailSubject] = useState('Q4 Architecture & Security Review');
  const [emailBody, setEmailBody] = useState('Sharing our SOC2 sandbox report and timeline.');
  const [meetingTitle, setMeetingTitle] = useState('Executive Alignment Sync');
  const [callSid, setCallSid] = useState(`call-${Date.now()}`);
  const [captureEmail, setCaptureEmail] = useState(`capture.${Date.now()}@hyperiontech.io`);

  const integrationsQuery = useQuery({
    queryKey: ['integrations'],
    queryFn: () => apiFetch('/api/v1/integrations'),
  });

  const contactsQuery = useQuery({
    queryKey: ['contacts-for-int'],
    queryFn: () => apiFetch('/api/v1/contacts?limit=25'),
  });

  const emailMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/integrations/email/send', {
        method: 'POST',
        body: JSON.stringify({ contactId, subject: emailSubject, body: emailBody }),
      }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['integrations'] });
      setResultMsg({ ok: true, text: `Sandbox email dispatched (${res.data.externalEventId})` });
    },
    onError: (err) =>
      setResultMsg({
        ok: false,
        text: err instanceof ApiClientError ? err.message : 'Email dispatch failed',
      }),
  });

  const calendarMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/integrations/calendar/events', {
        method: 'POST',
        body: JSON.stringify({ contactId, title: meetingTitle }),
      }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['integrations'] });
      setResultMsg({ ok: true, text: `Calendar invite logged (${res.data.externalEventId})` });
    },
    onError: (err) =>
      setResultMsg({
        ok: false,
        text: err instanceof ApiClientError ? err.message : 'Calendar scheduling failed',
      }),
  });

  const telephonyMutation = useMutation({
    mutationFn: async () => {
      const signed = await apiFetch('/api/v1/integrations/telephony/simulate-signed', {
        method: 'POST',
        body: JSON.stringify({ contactId, callSid, durationSeconds: 290 }),
      });
      return apiFetch('/api/v1/integrations/telephony/webhook', {
        method: 'POST',
        skipAuth: true,
        headers: signed.data.headers,
        body: JSON.stringify(signed.data.payload),
      });
    },
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['integrations'] });
      setResultMsg({
        ok: true,
        text: res.data.deduplicated
          ? `Idempotent Webhook Replay detected for ${callSid} (no duplicate call logged!)`
          : `Signed HMAC Telephony Webhook processed (${callSid})`,
      });
    },
    onError: (err) =>
      setResultMsg({
        ok: false,
        text: err instanceof ApiClientError ? err.message : 'Webhook verification failed',
      }),
  });

  const captureMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/integrations/lead-capture', {
        method: 'POST',
        skipAuth: true,
        headers: { 'X-Capture-Key': 'cs_live_demo_capture_key_change_me' },
        body: JSON.stringify({
          firstName: 'Kieran',
          lastName: 'Doyle',
          email: captureEmail,
          companyName: 'Hyperion Tech',
          jobTitle: 'VP Engineering',
          consentMarketing: true,
        }),
      }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['integrations'] });
      qc.invalidateQueries({ queryKey: ['leads'] });
      setResultMsg({
        ok: true,
        text: `Public Lead Capture succeeded! Lead scored ${res.data.score}/100 and consent recorded.`,
      });
    },
    onError: (err) =>
      setResultMsg({
        ok: false,
        text: err instanceof ApiClientError ? err.message : 'Capture failed',
      }),
  });

  const conns = integrationsQuery.data?.data?.connections || [];
  const events = integrationsQuery.data?.data?.recentEvents || [];

  return (
    <AppShell
      title="External Integrations & Consent Hub"
      subtitle="Email & Calendar sandboxes, HMAC-verified Telephony webhook, and authenticated Web Lead Capture"
    >
      {resultMsg && (
        <div
          className={`mb-5 rounded-xl border px-4 py-3 text-sm ${
            resultMsg.ok
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          {resultMsg.text}
        </div>
      )}

      {/* Connection Status Cards */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {conns.map((c: any) => (
          <div key={c.id} className="card-surface p-4">
            <div className="flex items-center justify-between">
              <Plug className="h-4 w-4 text-indigo-600" />
              <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-700">
                {c.status}
              </span>
            </div>
            <div className="mt-2 font-bold text-slate-900">{c.display_name}</div>
            <div className="mt-1 font-mono text-[11px] text-slate-500">{c.provider}</div>
          </div>
        ))}
      </div>

      {/* Interactive Testers */}
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <div className="card-surface p-5 space-y-4">
          <h2 className="text-base font-bold text-slate-900">1. Email & Calendar Sandboxes (Consent Enforced)</h2>
          <select
            value={contactId}
            onChange={(e) => setContactId(e.target.value)}
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
          >
            {(contactsQuery.data?.data || []).map((ct: any) => (
              <option key={ct.id} value={ct.id}>
                {ct.first_name} {ct.last_name} ({ct.email}) — Consent: {ct.consent_email ? 'Yes' : 'Opted Out'}
              </option>
            ))}
          </select>

          <div className="space-y-2 rounded-xl bg-slate-50 p-3.5">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-700">
              <Mail className="h-4 w-4 text-indigo-600" />
              Outbound Sandbox Email
            </div>
            <input
              value={emailSubject}
              onChange={(e) => setEmailSubject(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
            />
            <textarea
              rows={2}
              value={emailBody}
              onChange={(e) => setEmailBody(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
            />
            <button
              type="button"
              onClick={() => emailMutation.mutate()}
              className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white"
            >
              Send Sandbox Email
            </button>
          </div>

          <div className="flex gap-2 rounded-xl bg-slate-50 p-3.5">
            <Calendar className="mt-2 h-4 w-4 shrink-0 text-emerald-600" />
            <input
              value={meetingTitle}
              onChange={(e) => setMeetingTitle(e.target.value)}
              className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
            />
            <button
              type="button"
              onClick={() => calendarMutation.mutate()}
              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white"
            >
              Schedule Meeting
            </button>
          </div>
        </div>

        <div className="card-surface p-5 space-y-4">
          <h2 className="text-base font-bold text-slate-900">2. Telephony HMAC Webhook & Public Lead Capture</h2>

          <div className="space-y-2 rounded-xl bg-slate-50 p-3.5">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-700">
              <PhoneCall className="h-4 w-4 text-indigo-600" />
              Signed Telephony Webhook (Replay Same CallSID to Test Idempotency)
            </div>
            <div className="flex gap-2">
              <input
                value={callSid}
                onChange={(e) => setCallSid(e.target.value)}
                className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs"
              />
              <button
                type="button"
                onClick={() => telephonyMutation.mutate()}
                className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white"
              >
                Send Signed Webhook
              </button>
            </div>
          </div>

          <div className="space-y-2 rounded-xl bg-slate-50 p-3.5">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-700">
              <Globe className="h-4 w-4 text-indigo-600" />
              External Web Lead Capture Endpoint (X-Capture-Key)
            </div>
            <div className="flex gap-2">
              <input
                value={captureEmail}
                onChange={(e) => setCaptureEmail(e.target.value)}
                className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
              />
              <button
                type="button"
                onClick={() => captureMutation.mutate()}
                className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white"
              >
                Simulate Web Capture
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Event Stream */}
      <div className="card-surface mt-6 p-5">
        <h2 className="text-base font-bold text-slate-900">Recent Integration Event Log</h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-2">Provider</th>
                <th className="py-2">Direction</th>
                <th className="py-2">External Event ID</th>
                <th className="py-2">Status</th>
                <th className="py-2">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {events.map((ev: any) => (
                <tr key={ev.id}>
                  <td className="py-2 font-mono font-semibold text-slate-800">{ev.provider}</td>
                  <td className="py-2">{ev.direction}</td>
                  <td className="py-2 font-mono text-slate-500">{ev.external_event_id}</td>
                  <td className="py-2">
                    <span
                      className={`rounded-full px-2 py-0.5 font-bold ${
                        ev.status === 'processed'
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-rose-100 text-rose-700'
                      }`}
                    >
                      {ev.status}
                    </span>
                  </td>
                  <td className="py-2 text-slate-500">{String(ev.created_at).slice(0, 19).replace('T', ' ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </AppShell>
  );
}
