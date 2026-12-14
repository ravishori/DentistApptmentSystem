'use client';
import { useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, ChevronDown, ChevronUp, History, Stethoscope } from 'lucide-react';
import { toast } from 'sonner';
import { treatmentsApi } from '@/lib/api';
import { describeApiError } from '@/lib/api-error';
import { Card, CardContent } from '@/components/ui/card';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { inr, isTwoDecimalAmount, previewLine, planActions, STATUS_LABEL, canInvoicePlan, eligibleItems, invoiceProgress, linkedInvoiceView, pruneSelection, selectionProblem, INVOICE_MAX_ITEMS, type InvoicingAccess } from './plan-helpers';
import { PlanInvoiceDialog } from './plan-invoice-dialog';

type Pending =
  | { kind: 'status'; to: string; label: string; needsReason: boolean }
  | { kind: 'remove'; itemId: string; needsReason: boolean }
  | null;

const EVENT_LABEL: Record<string, string> = {
  plan_created: 'Plan created', plan_updated: 'Plan edited', plan_presented: 'Presented to patient', plan_accepted: 'Patient acceptance recorded',
  plan_draft: 'Returned to draft', plan_cancelled: 'Plan cancelled', plan_in_progress: 'Treatment started', plan_completed: 'Plan completed',
  item_added: 'Item added', item_updated: 'Item edited', item_removed: 'Item removed', item_completed: 'Procedure completed',
  item_added_after_acceptance: 'Item added after acceptance', item_amended_after_acceptance: 'Price amended after acceptance',
  item_cancelled_after_acceptance: 'Item cancelled after acceptance',
};

function History_({ planId }: { planId: string }) {
  const q = useQuery({ queryKey: ['treatment-history', planId], queryFn: () => treatmentsApi.history(planId) });
  if (q.isLoading) return <p className="px-5 py-3 text-xs text-slate-500">Loading history…</p>;
  if (q.isError) return <p role="alert" className="px-5 py-3 text-xs text-red-600">History unavailable: {describeApiError(q.error)}</p>;
  const rows: any[] = q.data ?? [];
  if (!rows.length) return <p className="px-5 py-3 text-xs text-slate-500">No history recorded.</p>;
  return (
    <ul className="divide-y px-5 text-xs" data-testid="plan-history">
      {rows.map((h) => (
        <li key={h.id} className="py-2">
          <span className="font-medium text-slate-700">{EVENT_LABEL[h.event] ?? h.event}</span>
          <span className="text-slate-500"> · {h.userName ?? 'Unknown user'} · {new Date(h.occurredAt).toLocaleString('en-IN')}</span>
          {h.reason && <p className="text-slate-600">Reason: {h.reason}</p>}
          {h.event === 'item_amended_after_acceptance' && h.oldData && h.newData && (
            <p className="text-slate-500">Was {inr(h.oldData.unitPrice)} × {h.oldData.quantity} (−{h.oldData.discountPct}%) → now {inr(h.newData.unitPrice)} × {h.newData.quantity} (−{h.newData.discountPct}%)</p>
          )}
        </li>
      ))}
    </ul>
  );
}

function ItemEditor({ plan, item, onDone }: { plan: any; item: any; onDone: () => void }) {
  const qc = useQueryClient();
  const accepted = plan.status === 'accepted' || plan.status === 'in_progress';
  const [price, setPrice] = useState(Number(item.unitPrice).toFixed(2));
  const [qty, setQty] = useState(String(item.quantity));
  const [disc, setDisc] = useState(Number(item.discountPct).toFixed(2));
  const [reason, setReason] = useState(''); const [err, setErr] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => treatmentsApi.updateItem(plan.id, item.id, { unitPrice: Number(price), quantity: Number(qty), discountPct: Number(disc), ...(reason.trim() && { reason: reason.trim() }) }),
    onSuccess: () => { toast.success('Item updated'); qc.invalidateQueries({ queryKey: ['treatments'] }); qc.invalidateQueries({ queryKey: ['treatment-history', plan.id] }); onDone(); },
    onError: (e) => setErr(describeApiError(e, 'Could not update the item')),
  });
  const submit = () => {
    setErr(null);
    if (!isTwoDecimalAmount(price)) return setErr('Price must be a number with at most 2 decimals');
    if (!/^\d+$/.test(qty) || Number(qty) < 1 || Number(qty) > 1000) return setErr('Quantity must be 1 to 1000');
    if (previewLine(1, '1', disc) === null) return setErr('Discount must be 0 to 100 with at most 2 decimals');
    const changed = Number(price) !== Number(item.unitPrice) || Number(qty) !== item.quantity || Number(disc) !== Number(item.discountPct);
    if (accepted && changed && reason.trim().length < 3) return setErr('Enter a reason: this plan has already been accepted');
    save.mutate();
  };
  return (
    <div className="space-y-2 bg-amber-50/60 px-5 py-3 text-sm" data-testid="item-editor">
      {accepted && <p className="text-xs text-amber-800">Accepted plan: price changes need a reason and are kept in the history.</p>}
      <div className="flex flex-wrap items-end gap-2">
        <div><label className="text-xs" htmlFor={`ep-${item.id}`}>Unit price (₹)</label><Input id={`ep-${item.id}`} className="h-8 w-28" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></div>
        <div><label className="text-xs" htmlFor={`eq-${item.id}`}>Qty</label><Input id={`eq-${item.id}`} className="h-8 w-16" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value)} /></div>
        <div><label className="text-xs" htmlFor={`ed-${item.id}`}>Discount %</label><Input id={`ed-${item.id}`} className="h-8 w-20" inputMode="decimal" value={disc} onChange={(e) => setDisc(e.target.value)} /></div>
        {accepted && <div className="min-w-[12rem] flex-1"><label className="text-xs" htmlFor={`er-${item.id}`}>Reason</label><Input id={`er-${item.id}`} className="h-8" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /></div>}
        <Button size="sm" onClick={submit} disabled={save.isPending}>Save</Button>
        <Button size="sm" variant="outline" onClick={onDone}>Cancel</Button>
      </div>
      {err && <p role="alert" className="text-xs text-red-600">{err}</p>}
    </div>
  );
}

export function PlanCard({ plan, canWrite, defaultExpanded = false, invoicing }: { plan: any; canWrite: boolean; defaultExpanded?: boolean; invoicing?: InvoicingAccess }) {
  const qc = useQueryClient();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [showHistory, setShowHistory] = useState(false);
  const [pending, setPending] = useState<Pending>(null);
  const [reason, setReason] = useState('');
  const [editingItem, setEditingItem] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedRaw, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [invoiceDialog, setInvoiceDialog] = useState<{ key: number; ids: string[] } | null>(null);

  const items: any[] = plan.items ?? [];
  const canInvoice = canInvoicePlan(invoicing, plan);
  const eligible = canInvoice ? eligibleItems(plan) : [];
  const selected = pruneSelection(selectedRaw, plan);          // an item invoiced or changed meanwhile drops out of the selection
  const selectionError = selectionProblem(selected.size);
  const invProgress = invoiceProgress(plan);
  const hasLinked = items.some((i) => !!i.invoiceId);
  const invoices = useQuery({
    queryKey: ['plan-invoices', plan.id], enabled: expanded && hasLinked, queryFn: () => treatmentsApi.listInvoices(plan.id),
    // Keep only what the display needs: status and whether money was paid (the server omits the amounts a dentist may not see).
    select: (d: any) => Object.fromEntries((d?.items ?? []).map((inv: any) => [inv.id, { status: inv.status, paidAmount: inv.paidAmount }])) as Record<string, { status?: string; paidAmount?: string | number | null }>,
  });
  const toggle = (id: string) => setSelected((cur) => { const n = new Set(pruneSelection(cur, plan)); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  // DEF-01: every dialog session gets a never-reused key. It must NOT be derived from the previous dialog's state: closing and reopening in one
  // handler queues a null and then an updater that sees null, which would yield the same key and keep the finished dialog mounted.
  const dialogSeq = useRef(0);
  const openInvoice = (ids: string[]) => setInvoiceDialog({ key: ++dialogSeq.current, ids });
  const progress = plan.progress ?? { completed: 0, total: items.length };
  const pct = progress.total > 0 ? Math.round((progress.completed / progress.total) * 100) : 0;
  const accepted = plan.status === 'accepted' || plan.status === 'in_progress';
  const terminal = plan.status === 'completed' || plan.status === 'cancelled';
  const invalidate = () => { qc.invalidateQueries({ queryKey: ['treatments'] }); qc.invalidateQueries({ queryKey: ['treatment-history', plan.id] }); };
  const onError = (e: unknown) => setError(describeApiError(e, 'That action could not be completed'));

  const setStatus = useMutation({
    mutationFn: (v: { to: string; reason?: string }) => treatmentsApi.updateStatus(plan.id, v.to, v.reason),
    onSuccess: () => { setPending(null); setReason(''); setError(null); invalidate(); toast.success('Plan updated'); }, onError,
  });
  const complete = useMutation({
    mutationFn: (itemId: string) => treatmentsApi.completeItem(plan.id, itemId),
    onSuccess: () => { setError(null); invalidate(); toast.success('Procedure marked complete'); }, onError,
  });
  const remove = useMutation({
    mutationFn: (v: { itemId: string; reason?: string }) => treatmentsApi.removeItem(plan.id, v.itemId, v.reason),
    onSuccess: () => { setPending(null); setReason(''); setError(null); invalidate(); }, onError,
  });

  const confirmPending = () => {
    setError(null);
    if (!pending) return;
    if (pending.needsReason && reason.trim().length < 3) return setError('Enter a reason (at least 3 characters)');
    if (pending.kind === 'status') setStatus.mutate({ to: pending.to, ...(reason.trim() && { reason: reason.trim() }) });
    else remove.mutate({ itemId: pending.itemId, ...(reason.trim() && { reason: reason.trim() }) });
  };

  return (
    <Card className="overflow-hidden" data-testid="plan-card">
      <CardContent className="p-0">
        <div className="p-5">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-purple-100"><Stethoscope className="h-5 w-5 text-purple-600" /></div>
            <div className="min-w-0 flex-1">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-semibold text-slate-900">{plan.planTitle}</p>
                  <p className="mt-0.5 text-xs text-slate-500">{plan.patient?.fullName}{plan.dentist?.fullName ? ` · Dr ${plan.dentist.fullName.replace(/^Dr\.?\s*/i, '')}` : ''}</p>
                  {plan.diagnosis && <p className="mt-1 text-xs italic text-slate-400">{plan.diagnosis}</p>}
                  {plan.acceptedAt && <p className="mt-1 text-[11px] text-slate-400">Accepted {new Date(plan.acceptedAt).toLocaleDateString('en-IN')}</p>}
                </div>
                <div className="shrink-0 text-right">
                  <StatusBadge status={plan.status} className="mb-1.5" />
                  <p className="text-sm font-bold text-slate-800" data-testid="plan-net">{inr(plan.netCost ?? plan.totalCost)}</p>
                  {Number(plan.totalDiscount) > 0 && <p className="text-[11px] text-slate-400">after {inr(plan.totalDiscount)} discount</p>}
                </div>
              </div>
              {progress.total > 0 && (
                <div className="mt-3">
                  <div className="mb-1 flex items-center justify-between">
                    <span className="text-[11px] text-slate-400">{STATUS_LABEL[plan.status] ?? plan.status}</span>
                    <span className="text-[11px] font-medium text-slate-600">{progress.completed}/{progress.total} procedures · {pct}%</span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-100"><div className="h-1.5 rounded-full bg-emerald-500 transition-all" style={{ width: `${pct}%` }} /></div>
                </div>
              )}
              {invProgress.completed > 0 && (
                <p className="mt-1.5 text-[11px] text-slate-500" data-testid="invoice-progress">{invProgress.completed} completed · {invProgress.invoiced} invoiced</p>
              )}
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setExpanded(!expanded)} className="flex items-center gap-1 text-xs font-medium text-blue-600 hover:text-blue-700" aria-expanded={expanded}>
              {expanded ? <><ChevronUp className="h-3 w-3" /> Hide items</> : <><ChevronDown className="h-3 w-3" /> Show {items.length} items</>}
            </button>
            <button type="button" onClick={() => setShowHistory(!showHistory)} className="flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-700"><History className="h-3 w-3" /> {showHistory ? 'Hide history' : 'History'}</button>
            {canWrite && planActions(plan.status).map((a) => (
              <Button key={a.to} size="sm" variant={a.to === 'cancelled' ? 'outline' : 'default'} disabled={setStatus.isPending}
                onClick={() => { setError(null); setReason(''); if (a.to === 'presented' || a.to === 'draft') setStatus.mutate({ to: a.to }); else setPending({ kind: 'status', to: a.to, label: a.label, needsReason: !!a.needsReason }); }}>
                {a.label}
              </Button>
            ))}
          </div>

          {pending && (
            <div className="mt-3 space-y-2 rounded-lg border bg-slate-50 p-3" role="group" aria-label="Confirm action">
              <label className="text-xs text-slate-600" htmlFor={`pr-${plan.id}`}>
                {pending.kind === 'status' && pending.to === 'accepted' ? 'Note about the patient\'s acceptance (optional)' : pending.needsReason ? 'Reason (required, kept in the history)' : 'Reason (optional)'}
              </label>
              <Input id={`pr-${plan.id}`} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
              <div className="flex gap-2">
                <Button size="sm" onClick={confirmPending} disabled={setStatus.isPending || remove.isPending}>{pending.kind === 'status' ? pending.label : 'Confirm'}</Button>
                <Button size="sm" variant="outline" onClick={() => { setPending(null); setError(null); }}>Back</Button>
              </div>
            </div>
          )}
          {error && <p role="alert" className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          {canInvoice && eligible.length > 0 && expanded && (
            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/50 px-3 py-2" data-testid="invoice-bar">
              <Button size="sm" variant="outline" onClick={() => setSelected(selected.size === eligible.length ? new Set() : new Set(eligible.map((i: any) => i.id)))}>
                {selected.size === eligible.length ? 'Clear selection' : `Select all ${eligible.length} eligible`}
              </Button>
              <span className="text-xs text-slate-600" data-testid="invoice-selected">{selected.size} selected (max {INVOICE_MAX_ITEMS})</span>
              <Button size="sm" disabled={selected.size === 0 || !!selectionError} onClick={() => openInvoice(Array.from(selected))} data-testid="invoice-create">Create invoice ({selected.size})</Button>
              {selectionError && <p role="alert" className="w-full text-xs text-red-600" data-testid="invoice-selection-error">{selectionError}</p>}
            </div>
          )}
        </div>

        {expanded && (
          <div className="border-t border-slate-100 bg-slate-50/50">
            {items.map((item, idx) => (
              <div key={item.id} className={cn(idx !== items.length - 1 && 'border-b border-slate-100')} data-testid="plan-item">
                <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-sm">
                  <div className="flex items-center gap-2.5">
                    {canInvoice && eligible.some((e: any) => e.id === item.id) && (
                      <input type="checkbox" aria-label={`Select ${item.description} for invoicing`} checked={selected.has(item.id)} onChange={() => toggle(item.id)} data-testid="invoice-select" />
                    )}
                    {item.status === 'completed' ? <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" aria-label="Completed" /> : <div className="h-4 w-4 shrink-0 rounded-full border-2 border-slate-300" aria-label={item.status === 'cancelled' ? 'Cancelled' : 'Pending'} />}
                    <span className={cn('text-slate-700', item.status === 'completed' && 'text-slate-400 line-through', item.status === 'cancelled' && 'text-slate-400 line-through')}>{item.description}</span>
                    {item.toothNumber && <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">T#{item.toothNumber}{item.surfaces?.length ? ` ${item.surfaces.join('')}` : ''}</span>}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-slate-500">{item.quantity} × {inr(item.unitPrice)}{Number(item.discountPct) > 0 ? ` −${Number(item.discountPct)}%` : ''}</span>
                    <span className="font-medium text-slate-700">{inr(item.lineTotal)}</span>
                    {canWrite && !terminal && item.status === 'planned' && (
                      <>
                        {accepted && <Button size="sm" variant="outline" disabled={complete.isPending} onClick={() => complete.mutate(item.id)}>Mark done</Button>}
                        <Button size="sm" variant="outline" onClick={() => setEditingItem(editingItem === item.id ? null : item.id)}>Edit</Button>
                        <Button size="sm" variant="outline" onClick={() => { setError(null); setReason(''); if (accepted) setPending({ kind: 'remove', itemId: item.id, needsReason: true }); else remove.mutate({ itemId: item.id }); }}>{accepted ? 'Cancel item' : 'Remove'}</Button>
                      </>
                    )}
                  </div>
                </div>
                {item.status === 'completed' && item.completedAt && <p className="px-5 pb-2 text-[11px] text-slate-400">Completed {new Date(item.completedAt).toLocaleString('en-IN')}</p>}
                {(() => {
                  const v = linkedInvoiceView(item, invoices.data?.[item.invoiceId]);
                  return v && <p className={cn('px-5 pb-2 text-[11px]', v.held ? 'font-medium text-amber-700' : 'text-slate-500')} data-testid="linked-invoice">Invoice {v.label}</p>;
                })()}
                {editingItem === item.id && <ItemEditor plan={plan} item={item} onDone={() => setEditingItem(null)} />}
              </div>
            ))}
          </div>
        )}
        {showHistory && <div className="border-t border-slate-100 bg-white py-2"><History_ planId={plan.id} /></div>}
        {invoiceDialog && (
          <PlanInvoiceDialog key={invoiceDialog.key} plan={plan} items={items.filter((i) => invoiceDialog.ids.includes(i.id))}
            onClose={(remainingIds) => { setInvoiceDialog(null); setSelected(new Set(remainingIds ?? [])); if (remainingIds?.length) openInvoice(remainingIds); }} />
        )}
      </CardContent>
    </Card>
  );
}
