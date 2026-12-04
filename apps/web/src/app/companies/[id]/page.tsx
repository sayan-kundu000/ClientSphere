'use client';

import React from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Briefcase, Users } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { apiFetch, formatCurrency } from '@/lib/api';

export default function CompanyDetailPage() {
  const params = useParams<{ id: string }>();
  const query = useQuery({
    queryKey: ['company-detail', params.id],
    queryFn: () => apiFetch(`/api/v1/companies/${params.id}`),
  });

  const company = query.data?.data;

  return (
    <AppShell
      title={company ? company.name : 'Company Account 360°'}
      subtitle={company ? `${company.industry || 'Enterprise'} · ${company.domain || ''}` : ''}
      actions={
        <Link
          href="/companies"
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Companies
        </Link>
      }
    >
      {company && (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="card-surface p-5 lg:col-span-6">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-indigo-600" />
              <h2 className="text-base font-bold text-slate-900">
                Affiliated Contacts (M2M Graph)
              </h2>
            </div>
            <div className="mt-4 space-y-2.5">
              {(company.affiliatedContacts || []).map((ct: any) => (
                <Link
                  key={ct.id}
                  href={`/contacts/${ct.id}`}
                  className="flex items-center justify-between rounded-xl border border-slate-200 p-3 hover:border-indigo-300"
                >
                  <div>
                    <div className="font-semibold text-slate-900">
                      {ct.first_name} {ct.last_name}
                    </div>
                    <div className="text-xs text-slate-500">
                      {ct.role_title} · {ct.email}
                    </div>
                  </div>
                  {ct.is_primary && (
                    <span className="rounded bg-indigo-100 px-2 py-0.5 text-[10px] font-bold uppercase text-indigo-700">
                      Primary
                    </span>
                  )}
                </Link>
              ))}
            </div>
          </div>

          <div className="card-surface p-5 lg:col-span-6">
            <div className="flex items-center gap-2">
              <Briefcase className="h-4 w-4 text-emerald-600" />
              <h2 className="text-base font-bold text-slate-900">Account Opportunities</h2>
            </div>
            <div className="mt-4 space-y-2.5">
              {(company.opportunities || []).map((op: any) => (
                <Link
                  key={op.id}
                  href={`/opportunities/${op.id}`}
                  className="flex items-center justify-between rounded-xl border border-slate-200 p-3 hover:border-indigo-300"
                >
                  <div>
                    <div className="font-semibold text-slate-900">{op.title}</div>
                    <div className="text-xs text-slate-500">
                      {op.stage_name} · Owner: {op.owner_name}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-bold text-indigo-600">{formatCurrency(op.amount)}</div>
                    <div className="text-xs text-slate-500">{op.probability}%</div>
                  </div>
                </Link>
              ))}
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
