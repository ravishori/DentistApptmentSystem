'use client';
import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { treatmentsApi } from '@/lib/api';
import { describeApiError } from '@/lib/api-error';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { inr, isTwoDecimalAmount } from './plan-helpers';

/** Clinic procedure catalog. Everyone with plans:read sees it; only `canManage` (catalog:manage) gets edit controls. */
export function CatalogPanel({ canManage }: { canManage: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['procedures', canManage ? 'all' : 'active'], queryFn: () => (canManage ? treatmentsApi.allProcedures() : treatmentsApi.procedures()) });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['procedures'] }); };
  const [name, setName] = useState(''); const [price, setPrice] = useState(''); const [formError, setFormError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; price: string } | null>(null); const [editError, setEditError] = useState<string | null>(null);

  const seed = useMutation({
    mutationFn: () => treatmentsApi.seedProcedures(),
    onSuccess: (r: any) => { toast.success(`Added ${r.added} standard procedures (set your prices)`); refresh(); },
    onError: (e) => toast.error(describeApiError(e, 'Could not load the standard catalog')),
  });
  const create = useMutation({
    mutationFn: () => treatmentsApi.createProcedure({ name: name.trim(), ...(price !== '' && { defaultPrice: Number(price) }) }),
    onSuccess: () => { setName(''); setPrice(''); toast.success('Procedure added'); refresh(); },
    onError: (e) => setFormError(describeApiError(e, 'Could not add the procedure')),
  });
  const save = useMutation({
    mutationFn: (v: { id: string; dto: any }) => treatmentsApi.updateProcedure(v.id, v.dto),
    onSuccess: () => { setEditing(null); refresh(); },
    onError: (e) => setEditError(describeApiError(e, 'Could not save')),
  });

  if (q.isLoading) return <div className="space-y-2" aria-busy="true">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-10 w-full" />)}</div>;
  if (q.isError) return <ErrorState error={q.error} title="Could not load the procedure catalog" onRetry={() => q.refetch()} retrying={q.isFetching} />;
  const rows: any[] = q.data ?? [];

  const addProcedure = () => {
    setFormError(null);
    if (!name.trim()) return setFormError('Enter a procedure name');
    if (price !== '' && !isTwoDecimalAmount(price)) return setFormError('Price must be a number with at most 2 decimals');
    create.mutate();
  };

  return (
    <div className="space-y-4">
      {canManage && (
        <div className="flex flex-wrap items-end gap-2">
          <div><label className="text-xs text-slate-500" htmlFor="cat-name">New procedure</label><Input id="cat-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={200} /></div>
          <div><label className="text-xs text-slate-500" htmlFor="cat-price">Price (₹)</label><Input id="cat-price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></div>
          <Button size="sm" onClick={addProcedure} disabled={create.isPending}>Add</Button>
          <Button size="sm" variant="outline" onClick={() => seed.mutate()} disabled={seed.isPending}>{seed.isPending ? 'Loading…' : 'Load standard catalog'}</Button>
          {formError && <p role="alert" className="w-full text-sm text-red-600">{formError}</p>}
        </div>
      )}
      {rows.length === 0 ? (
        <EmptyState title="No procedures yet" description={canManage ? 'Load the standard catalog, then set your prices.' : 'An administrator needs to set up the clinic catalog.'} />
      ) : (
        <ul className="divide-y rounded-lg border bg-card" data-testid="catalog-list">
          {rows.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
              <div className="min-w-0">
                <p className={p.isActive ? 'font-medium text-slate-800' : 'font-medium text-slate-400 line-through'}>{p.name}</p>
                <p className="text-xs text-slate-500">{[p.code, p.category].filter(Boolean).join(' · ')}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {editing && editing.id === p.id ? (
                  <>
                    <Input aria-label={`Price for ${p.name}`} className="h-8 w-28" inputMode="decimal" value={editing.price} onChange={(e) => setEditing({ id: p.id, price: e.target.value })} />
                    <Button size="sm" disabled={save.isPending} onClick={() => { setEditError(null); if (!isTwoDecimalAmount(editing.price)) return setEditError('Price must have at most 2 decimals'); save.mutate({ id: p.id, dto: { defaultPrice: Number(editing.price) } }); }}>Save</Button>
                    <Button size="sm" variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
                  </>
                ) : (
                  <>
                    <span className="font-semibold text-slate-800">{Number(p.defaultPrice) === 0 ? <span className="text-amber-600">Price not set</span> : inr(p.defaultPrice)}</span>
                    {canManage && <Button size="sm" variant="outline" onClick={() => setEditing({ id: p.id, price: Number(p.defaultPrice).toFixed(2) })}>Edit price</Button>}
                    {canManage && <Button size="sm" variant="outline" onClick={() => save.mutate({ id: p.id, dto: { isActive: !p.isActive } })}>{p.isActive ? 'Deactivate' : 'Activate'}</Button>}
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {editError && <p role="alert" className="text-sm text-red-600">{editError}</p>}
    </div>
  );
}
