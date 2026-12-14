'use client';
import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { treatmentsApi } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { hasPermission } from '@/lib/permissions';
import { Header } from '@/components/layout/header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { Stethoscope, Plus, Search } from 'lucide-react';
import { PlanCard } from '@/components/treatments/plan-card';
import { NewPlanDialog } from '@/components/treatments/new-plan-dialog';
import { CatalogPanel } from '@/components/treatments/catalog-panel';

type View = 'plans' | 'catalog';

export default function TreatmentsPage() {
  const { user } = useAuth();
  const params = useSearchParams();
  const patientId = params?.get('patientId') ?? undefined;
  const canRead = hasPermission(user?.role, 'plans:read');
  const canWrite = hasPermission(user?.role, 'plans:write');
  const canInvoice = hasPermission(user?.role, 'plans:invoice');   // convenience only: the API enforces plans:invoice and plan ownership
  const canManageCatalog = hasPermission(user?.role, 'catalog:manage');
  const [view, setView] = useState<View>('plans');
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);

  const plans = useQuery({
    queryKey: ['treatments', patientId ?? 'all'],
    queryFn: () => treatmentsApi.list({ ...(patientId && { patientId }), limit: 100 }),
    enabled: canRead,
  });

  if (!canRead) {
    return (
      <div>
        <Header title="Treatment Plans" subtitle="Manage patient treatment plans" />
        <div className="page-content">
          <EmptyState icon={<Stethoscope />} title="You do not have access to treatment plans" description="Ask a clinic administrator if you need access." />
        </div>
      </div>
    );
  }

  const q = search.trim().toLowerCase();
  const rows: any[] = (plans.data ?? []).filter((p: any) => !q || p.planTitle?.toLowerCase().includes(q) || p.patient?.fullName?.toLowerCase().includes(q));

  return (
    <div>
      <Header
        title="Treatment Plans"
        subtitle={canWrite ? 'Plan, present and track patient treatment' : 'Treatment plans and prices (read only)'}
        actions={canWrite && view === 'plans' ? <Button size="sm" onClick={() => setCreating(true)}><Plus className="h-3.5 w-3.5" /> New Plan</Button> : undefined}
      />
      <div className="page-content space-y-4">
        <div role="tablist" aria-label="Treatment views" className="flex gap-2 border-b">
          {(['plans', 'catalog'] as View[]).map((v) => (
            <button key={v} role="tab" aria-selected={view === v} type="button" onClick={() => setView(v)}
              className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${view === v ? 'border-blue-600 text-blue-700' : 'border-transparent text-slate-500 hover:text-slate-700'}`}>
              {v === 'plans' ? 'Plans' : 'Procedure catalog'}
            </button>
          ))}
        </div>

        {view === 'catalog' && <CatalogPanel canManage={canManageCatalog} />}

        {view === 'plans' && (
          <>
            <div className="relative max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" aria-hidden="true" />
              <Input aria-label="Search plans" className="pl-9" placeholder="Search by plan or patient" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            {plans.isLoading && <div className="space-y-3" aria-busy="true" data-testid="plans-loading">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-28 w-full" />)}</div>}
            {plans.isError && <ErrorState error={plans.error} title="Could not load treatment plans" onRetry={() => plans.refetch()} retrying={plans.isFetching} />}
            {plans.isSuccess && rows.length === 0 && (
              <EmptyState
                icon={<Stethoscope />}
                title={q ? 'No plans match your search' : 'No treatment plans yet'}
                description={q ? undefined : canWrite ? 'Create the first plan from your clinic procedure catalog.' : 'Plans created by dentists will appear here.'}
                action={!q && canWrite ? <Button size="sm" onClick={() => setCreating(true)}><Plus className="h-3.5 w-3.5" /> New Plan</Button> : undefined}
              />
            )}
            {plans.isSuccess && rows.length > 0 && <div className="space-y-3">{rows.map((p) => <PlanCard key={p.id} plan={p} canWrite={canWrite} invoicing={{ allowed: canInvoice, role: user?.role, userId: user?.id }} />)}</div>}
          </>
        )}
      </div>
      {canWrite && <NewPlanDialog open={creating} onClose={() => setCreating(false)} />}
    </div>
  );
}
