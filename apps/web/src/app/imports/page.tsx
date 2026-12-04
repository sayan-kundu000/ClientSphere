'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, FileSpreadsheet, GitMerge, Upload } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { ApiClientError, apiFetch } from '@/lib/api';

const SAMPLE_DIRTY_CSV = `first_name,last_name,email,phone,company_name,job_title,source,consent_marketing
Elena,Vance,elena.vance@northstar-robotics.com,(415) 555-0101,Northstar Robotics,VP Ops,demo_request,true
Liam,Thorne,l.thorne+web@vanguard-aero.com,4045550111,Vanguard Aerospace LLC,VP Global Sales,web_lead_capture,true
Clara,Oswald,clara.oswald@stellarcompute.ai,+1 (206) 555-0182,Stellar Compute Inc.,Chief Technology Officer,referral,true
Broken,Lead,not-an-email,555,Unknown Co,Analyst,manual,true
Liam,Thorne,l.thorne@vanguard-aero.com,404-555-0111,Vanguard Aerospace,VP Sales,csv_import,true`;

export default function ImportsPage() {
  const qc = useQueryClient();
  const [csvText, setCsvText] = useState(SAMPLE_DIRTY_CSV);
  const [filename, setFilename] = useState('q4-enterprise-leads.csv');
  const [strategy, setStrategy] = useState<'skip' | 'upsert'>('skip');
  const [idempKey, setIdempKey] = useState(() => `import-${Date.now()}`);
  const [analysis, setAnalysis] = useState<any | null>(null);
  const [execResult, setExecResult] = useState<any | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const jobsQuery = useQuery({
    queryKey: ['import-jobs'],
    queryFn: () => apiFetch('/api/v1/imports'),
  });

  const dedupQuery = useQuery({
    queryKey: ['dedup-candidates'],
    queryFn: () => apiFetch('/api/v1/imports/deduplication/candidates'),
  });

  const analyzeMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/imports/analyze', {
        method: 'POST',
        body: JSON.stringify({ csvContent: csvText, filename }),
      }),
    onSuccess: (res) => {
      setErrMsg(null);
      setAnalysis(res.data.analysis);
      setExecResult(null);
      qc.invalidateQueries({ queryKey: ['import-jobs'] });
    },
    onError: (err) => setErrMsg(err instanceof ApiClientError ? err.message : 'Analysis failed'),
  });

  const executeMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/v1/imports/execute', {
        method: 'POST',
        headers: { 'Idempotency-Key': idempKey },
        body: JSON.stringify({ csvContent: csvText, filename, duplicateStrategy: strategy }),
      }),
    onSuccess: (res) => {
      setErrMsg(null);
      setExecResult(res.data);
      qc.invalidateQueries({ queryKey: ['import-jobs'] });
      qc.invalidateQueries({ queryKey: ['dedup-candidates'] });
      qc.invalidateQueries({ queryKey: ['leads'] });
    },
    onError: (err) => setErrMsg(err instanceof ApiClientError ? err.message : 'Import failed'),
  });

  const resolveMutation = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'merge' | 'dismiss' }) =>
      apiFetch(`/api/v1/imports/deduplication/candidates/${id}/resolve`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['dedup-candidates'] });
      qc.invalidateQueries({ queryKey: ['leads'] });
    },
  });

  return (
    <AppShell
      title="CSV Lead Import & Deduplication Wizard"
      subtitle="Powered by Python FastAPI normalization, validation reporting, fuzzy duplicate detection, and idempotent PostgreSQL commits"
    >
      {errMsg && (
        <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          {errMsg}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Step 1 & 2 Input */}
        <div className="card-surface p-5 lg:col-span-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="h-5 w-5 text-indigo-600" />
              <h2 className="text-base font-bold text-slate-900">1. CSV Payload & Idempotency Key</h2>
            </div>
            <label className="cursor-pointer rounded-lg border border-slate-200 px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50">
              <Upload className="mr-1 inline h-3.5 w-3.5" />
              Load File
              <input
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  setFilename(f.name);
                  f.text().then(setCsvText);
                }}
              />
            </label>
          </div>

          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-600">Idempotency Key</label>
              <input
                value={idempKey}
                onChange={(e) => setIdempKey(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 font-mono text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600">Duplicate Strategy</label>
              <select
                value={strategy}
                onChange={(e) => setStrategy(e.target.value as any)}
                className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs"
              >
                <option value="skip">Skip exact duplicates & flag fuzzy</option>
                <option value="upsert">Upsert / Enrich matching email</option>
              </select>
            </div>
          </div>

          <textarea
            rows={9}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            className="mt-3 w-full rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-800 outline-none focus:border-indigo-500"
          />

          <div className="mt-4 flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={() => analyzeMutation.mutate()}
              disabled={analyzeMutation.isPending}
              className="rounded-lg border border-indigo-600 px-4 py-2 text-xs font-semibold text-indigo-600 hover:bg-indigo-50"
            >
              {analyzeMutation.isPending ? 'Analyzing via FastAPI...' : 'Step 1: Validate & Detect Duplicates'}
            </button>
            <button
              type="button"
              onClick={() => executeMutation.mutate()}
              disabled={executeMutation.isPending}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
            >
              {executeMutation.isPending ? 'Importing...' : 'Step 2: Execute Idempotent Import'}
            </button>
          </div>
        </div>

        {/* Validation & Execution Report */}
        <div className="card-surface p-5 lg:col-span-6">
          <h2 className="text-base font-bold text-slate-900">2. FastAPI Validation & Dedup Report</h2>

          {execResult && (
            <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
              <div className="flex items-center gap-2 font-bold">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                Import Completed (Job {String(execResult.jobId).slice(0, 8)}...)
              </div>
              <div className="mt-2 grid grid-cols-4 gap-2 text-center text-xs">
                <div className="rounded bg-white p-2">
                  <div className="text-slate-500">Created</div>
                  <div className="font-bold">{execResult.createdCount}</div>
                </div>
                <div className="rounded bg-white p-2">
                  <div className="text-slate-500">Updated</div>
                  <div className="font-bold">{execResult.updatedCount}</div>
                </div>
                <div className="rounded bg-white p-2">
                  <div className="text-slate-500">Dups Skipped</div>
                  <div className="font-bold">{execResult.skippedDuplicateCount}</div>
                </div>
                <div className="rounded bg-white p-2">
                  <div className="text-slate-500">Errors</div>
                  <div className="font-bold text-rose-600">{execResult.errorCount}</div>
                </div>
              </div>
            </div>
          )}

          {analysis ? (
            <div className="mt-4 space-y-4">
              <div className="grid grid-cols-4 gap-2 text-center text-xs">
                <div className="rounded-lg bg-slate-100 p-2.5">
                  <div className="text-slate-500">Total</div>
                  <div className="text-base font-bold">{analysis.total_rows}</div>
                </div>
                <div className="rounded-lg bg-emerald-50 p-2.5">
                  <div className="text-emerald-700">Valid</div>
                  <div className="text-base font-bold text-emerald-800">{analysis.valid_count}</div>
                </div>
                <div className="rounded-lg bg-amber-50 p-2.5">
                  <div className="text-amber-700">Dup Candidates</div>
                  <div className="text-base font-bold text-amber-800">
                    {analysis.duplicate_candidate_count}
                  </div>
                </div>
                <div className="rounded-lg bg-rose-50 p-2.5">
                  <div className="text-rose-700">Invalid</div>
                  <div className="text-base font-bold text-rose-800">{analysis.invalid_count}</div>
                </div>
              </div>

              {(analysis.invalid_rows || []).length > 0 && (
                <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-3">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-rose-800">
                    <AlertTriangle className="h-4 w-4" />
                    Validation Errors
                  </div>
                  {analysis.invalid_rows.map((r: any) => (
                    <div key={r.row_number} className="mt-1 text-xs text-rose-700">
                      Row {r.row_number}: {r.errors.join(', ')}
                    </div>
                  ))}
                </div>
              )}

              {(analysis.duplicate_candidates || []).length > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3">
                  <div className="text-xs font-bold text-amber-900">Duplicate Candidates Detected</div>
                  {analysis.duplicate_candidates.map((d: any) => (
                    <div key={`${d.row_number}-${d.email}`} className="mt-1.5 text-xs text-amber-800">
                      Row {d.row_number} ({d.full_name} · {d.email}) — {Math.round(d.confidence_score * 100)}% match:{' '}
                      {d.match_reasons.join('; ')}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <p className="mt-4 text-sm text-slate-500">
              Click <strong>Step 1: Validate & Detect Duplicates</strong> to preview FastAPI normalization, scoring, and duplicate detection before committing to PostgreSQL.
            </p>
          )}
        </div>
      </div>

      {/* Deduplication Resolution Queue */}
      <div className="card-surface mt-6 p-5">
        <div className="flex items-center gap-2">
          <GitMerge className="h-5 w-5 text-indigo-600" />
          <h2 className="text-base font-bold text-slate-900">Deduplication Candidate Queue</h2>
        </div>
        <div className="mt-4 space-y-2.5">
          {(dedupQuery.data?.data || []).length === 0 ? (
            <p className="text-sm text-slate-500">No pending duplicate candidates.</p>
          ) : (
            (dedupQuery.data?.data || []).map((dc: any) => (
              <div
                key={dc.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-3.5 text-xs"
              >
                <div>
                  <div className="font-semibold text-slate-900">
                    {dc.primary_name} ({dc.primary_email}) ↔ {dc.duplicate_name} ({dc.duplicate_email})
                  </div>
                  <div className="mt-0.5 text-slate-500">
                    Confidence: {Math.round(Number(dc.confidence_score) * 100)}% · Status: {dc.status}
                  </div>
                </div>
                {dc.status === 'pending' && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => resolveMutation.mutate({ id: dc.id, action: 'merge' })}
                      className="rounded-lg bg-indigo-600 px-3 py-1.5 font-semibold text-white"
                    >
                      Merge Records
                    </button>
                    <button
                      type="button"
                      onClick={() => resolveMutation.mutate({ id: dc.id, action: 'dismiss' })}
                      className="rounded-lg border border-slate-200 px-3 py-1.5 font-medium text-slate-700"
                    >
                      Dismiss
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>

        {/* Past Import Jobs */}
        <h3 className="mt-6 text-sm font-bold text-slate-800">Recent Import Audit History</h3>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-2">File</th>
                <th className="py-2">Status</th>
                <th className="py-2">Total</th>
                <th className="py-2">Created</th>
                <th className="py-2">Dups</th>
                <th className="py-2">Errors</th>
                <th className="py-2">Idempotency Key</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(jobsQuery.data?.data || []).map((j: any) => (
                <tr key={j.id}>
                  <td className="py-2 font-medium text-slate-800">{j.filename}</td>
                  <td className="py-2 capitalize">{j.status}</td>
                  <td className="py-2">{j.total_rows}</td>
                  <td className="py-2">{j.created_count}</td>
                  <td className="py-2">{j.duplicate_count}</td>
                  <td className="py-2">{j.error_count}</td>
                  <td className="py-2 font-mono text-slate-500">{j.idempotency_key || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </AppShell>
  );
}
