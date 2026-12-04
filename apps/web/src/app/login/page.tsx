'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { GitBranch, KeyRound, Shield, Sparkles } from 'lucide-react';
import { loginSchema, ROLE_LABELS, UserRole } from '@clientsphere/shared';
import { useAuth } from '@/lib/auth-context';
import { ApiClientError } from '@/lib/api';

const DEMO_USERS: Array<{
  email: string;
  name: string;
  role: UserRole;
  summary: string;
}> = [
  {
    email: 'admin@clientsphere.demo',
    name: 'Alex Rivera',
    role: 'crm_admin',
    summary: 'Full org control, custom fields, sharing rules, audit logs & system diagnostics',
  },
  {
    email: 'manager@clientsphere.demo',
    name: 'Sarah Chen',
    role: 'sales_manager',
    summary: 'Team forecast, PII reveal (audited), deal approvals, automations & CSV imports',
  },
  {
    email: 'rep@clientsphere.demo',
    name: 'Maya Lin (North)',
    role: 'sales_rep',
    summary: 'Owned & team-shared deals, leads, M2M contacts & pipeline Kanban',
  },
  {
    email: 'jordan@clientsphere.demo',
    name: 'Jordan Park (West)',
    role: 'sales_rep',
    summary: 'Collaborator visibility demo: sees only West deals + shared Northstar deal team',
  },
  {
    email: 'marketing@clientsphere.demo',
    name: 'Nadia Patel',
    role: 'marketing_user',
    summary: 'Lead capture, CSV import wizard, duplicate resolution & scoring rules',
  },
  {
    email: 'support@clientsphere.demo',
    name: 'Marcus Brooks',
    role: 'support_user',
    summary: 'Read-only contacts/accounts & activities; blocked from confidential deal margins',
  },
];

export default function LoginPage() {
  const { login } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState('admin@clientsphere.demo');
  const [password, setPassword] = useState('DemoPass123!');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message || 'Invalid credentials format');
      return;
    }
    setSubmitting(true);
    try {
      await login(parsed.data.email, parsed.data.password);
      router.push('/dashboard');
    } catch (err) {
      if (err instanceof ApiClientError) setError(err.message);
      else setError('Unable to reach ClientSphere authentication service.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleQuickLogin(demoEmail: string) {
    setEmail(demoEmail);
    setPassword('DemoPass123!');
    setError(null);
    setSubmitting(true);
    try {
      await login(demoEmail, 'DemoPass123!');
      router.push('/dashboard');
    } catch (err) {
      if (err instanceof ApiClientError) setError(err.message);
      else setError('Quick sign-in failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-950 px-4 py-10 text-slate-100">
      <div className="mx-auto grid max-w-6xl gap-8 lg:grid-cols-12">
        {/* Left Hero & Form */}
        <div className="lg:col-span-5">
          <div className="mb-8 flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-600 shadow-lg shadow-indigo-500/30">
              <GitBranch className="h-6 w-6 text-white" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-white">ClientSphere</h1>
              <p className="text-xs font-medium uppercase tracking-widest text-indigo-300">
                Enterprise CRM & Sales Intelligence
              </p>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-6 shadow-2xl">
            <h2 className="text-lg font-semibold text-white">Sign in to workspace</h2>
            <p className="mt-1 text-sm text-slate-400">
              JWT access + rotating refresh tokens with server-enforced RBAC.
            </p>

            {error && (
              <div
                role="alert"
                className="mt-4 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-sm text-rose-200"
              >
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-5 space-y-4">
              <div>
                <label htmlFor="email" className="block text-xs font-medium uppercase tracking-wider text-slate-300">
                  Work Email
                </label>
                <input
                  id="email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500"
                  required
                />
              </div>

              <div>
                <label htmlFor="password" className="block text-xs font-medium uppercase tracking-wider text-slate-300">
                  Password
                </label>
                <input
                  id="password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500"
                  required
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-60"
              >
                <KeyRound className="h-4 w-4" />
                {submitting ? 'Signing in...' : 'Sign In'}
              </button>
            </form>
          </div>
        </div>

        {/* Right Synthetic Role Switcher */}
        <div className="lg:col-span-7">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Shield className="h-5 w-5 text-indigo-400" />
                <h2 className="text-base font-semibold text-white">
                  Instant Synthetic Persona Login (All 5 Roles)
                </h2>
              </div>
              <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
                Synthetic Data Only
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Click any persona to authenticate via real JWT + PostgreSQL RBAC and test field restrictions, team visibility, and workflows.
            </p>

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {DEMO_USERS.map((d) => (
                <button
                  key={d.email}
                  type="button"
                  disabled={submitting}
                  onClick={() => handleQuickLogin(d.email)}
                  className="group rounded-xl border border-slate-800 bg-slate-950/80 p-4 text-left transition hover:border-indigo-500/60 hover:bg-slate-900"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-white group-hover:text-indigo-300">{d.name}</span>
                    <span className="rounded-md bg-indigo-500/20 px-2 py-0.5 text-[11px] font-medium text-indigo-300">
                      {ROLE_LABELS[d.role]}
                    </span>
                  </div>
                  <div className="mt-1 text-xs text-slate-400">{d.email}</div>
                  <p className="mt-2 text-xs leading-relaxed text-slate-300">{d.summary}</p>
                </button>
              ))}
            </div>

            <div className="mt-5 flex items-center gap-2 rounded-xl border border-indigo-500/20 bg-indigo-500/10 p-3.5 text-xs text-indigo-200">
              <Sparkles className="h-4 w-4 shrink-0 text-indigo-400" />
              <span>
                Demo credentials: all synthetic accounts use password <code className="font-mono text-white">DemoPass123!</code>
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
