'use client';
import { useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { treatmentsApi } from '@/lib/api';
import { GST_OPTIONS, INVOICE_NOTES_MAX, InvoiceSubmitter, buildInvoiceRequest, eligibleItems, inr, lineTotalsMinor, minorToRupees, type InvoiceFailure } from './plan-helpers';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { FormField } from '@/components/ui/form-field';

const selectCls = 'h-9 w-full rounded-lg border border-input bg-card px-2 text-sm';

type Done = { replayed: boolean; invoice: any; itemIds: string[] };

/**
 * R-01 invoice dialog (TDS v1.9 section 14.3). One InvoiceSubmitter per open dialog owns the Idempotency-Key lifecycle. Tax and discount are
 * calculated by the server; the browser shows only the sum of the server's line totals, labelled as an estimate before discount and GST.
 */
export function PlanInvoiceDialog({ plan, items, onClose }: { plan: any; items: any[]; onClose: (remainingIds?: string[]) => void }) {
  const qc = useQueryClient();
  const submitter = useRef<InvoiceSubmitter>(new InvoiceSubmitter((planId, body, key) => treatmentsApi.invoiceItems(planId, body as any, key)));
  const [tax, setTax] = useState<number | ''>('');                       // blank: the clinic must choose a rate
  const [discount, setDiscount] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [notes, setNotes] = useState('');
  const [acknowledge, setAcknowledge] = useState(false);
  const [pending, setPending] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<InvoiceFailure | null>(null);
  const [done, setDone] = useState<Done | null>(null);

  const subtotalMinor = useMemo(() => lineTotalsMinor(items), [items]);
  const remaining = done ? eligibleItems(plan).filter((i: any) => !done.itemIds.includes(i.id)) : [];
  const showAck = failure?.needsAcknowledgement === true;

  const refresh = () => { qc.invalidateQueries({ queryKey: ['treatments'] }); qc.invalidateQueries({ queryKey: ['plan-invoices', plan.id] }); };

  const submit = async () => {
    if (submitter.current.pending) return;
    setFieldErrors({});
    const built = buildInvoiceRequest({ itemIds: items.map((i) => i.id), tax, discount, dueDate, notes, acknowledge: showAck && acknowledge });
    if (!built.ok) { setFieldErrors(built.errors); return; }
    if (showAck && !acknowledge) { setFieldErrors({ acknowledge: 'Tick the box to confirm you want to invoice anyway.' }); return; }
    setPending(true);
    try {
      const out = await submitter.current.submit(plan.id, built.body);
      if (out.kind === 'busy') return;
      if (out.kind === 'success') {
        setFailure(null); setDone({ replayed: out.replayed, invoice: out.invoice, itemIds: built.body.itemIds });
        refresh();
        if (!out.replayed) toast.success('Invoice created');
      } else {
        setFailure(out.failure);
        if (out.failure.refetch) refresh();
      }
    } finally { setPending(false); }
  };

  const startNext = () => onClose(remaining.map((i: any) => i.id));   // the card reopens a NEW dialog (a new dialog means a new Idempotency-Key)

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !pending) onClose(); }}>
      <DialogContent className="max-w-2xl max-h-[calc(100dvh-2rem)] overflow-y-auto" data-testid="plan-invoice-dialog">
        <DialogHeader><DialogTitle>{done ? (done.replayed ? 'Invoice already created' : 'Invoice created') : 'Create invoice from plan'}</DialogTitle></DialogHeader>

        {done ? (
          <div className="space-y-3 text-sm" data-testid="invoice-result">
            {done.replayed && <p className="rounded-lg bg-blue-50 px-3 py-2 text-blue-800">This request was already processed. This is the original invoice; no second invoice was created.</p>}
            <dl className="grid grid-cols-2 gap-2">
              <dt className="text-slate-500">Invoice number</dt><dd className="font-medium" data-testid="result-number">{done.invoice.invoiceNumber}</dd>
              <dt className="text-slate-500">Status</dt><dd data-testid="result-status">{String(done.invoice.status ?? '').replace(/_/g, ' ')}</dd>
              <dt className="text-slate-500">Total (calculated by the server)</dt><dd className="font-semibold" data-testid="result-total">{inr(done.invoice.totalAmount)}</dd>
            </dl>
            {remaining.length > 0 && <p className="text-xs text-slate-600">{remaining.length} completed item{remaining.length === 1 ? '' : 's'} on this plan {remaining.length === 1 ? 'is' : 'are'} not invoiced yet.</p>}
          </div>
        ) : (
          <div className="space-y-4 text-sm">
            <div>
              <p className="mb-1 text-xs font-medium text-slate-600">Items ({items.length})</p>
              <ul className="divide-y rounded-lg border" data-testid="invoice-items">
                {items.map((i) => (
                  <li key={i.id} className="flex justify-between gap-2 px-3 py-1.5">
                    <span>{i.description}{i.toothNumber ? ` · T#${i.toothNumber}` : ''} <span className="text-xs text-slate-500">{i.quantity} × {inr(i.unitPrice)}{Number(i.discountPct) > 0 ? ` −${Number(i.discountPct)}%` : ''}</span></span>
                    <span className="font-medium">{inr(i.lineTotal)}</span>
                  </li>
                ))}
              </ul>
              {subtotalMinor !== null && (
                <p className="mt-1 text-xs text-slate-500" data-testid="invoice-estimate">Estimate: items subtotal ₹{minorToRupees(subtotalMinor)} before the invoice discount and GST. The invoice total is calculated by the server and shown after creation.</p>
              )}
              {fieldErrors.items && <p role="alert" className="mt-1 text-xs text-red-600">{fieldErrors.items}</p>}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="GST rate" required error={fieldErrors.tax}>
                <select className={selectCls} value={tax === '' ? '' : String(tax)} disabled={pending} onChange={(e) => setTax(e.target.value === '' ? '' : Number(e.target.value))} data-testid="invoice-gst">
                  <option value="">Select a rate…</option>
                  {GST_OPTIONS.map((r) => <option key={r} value={r}>{r}%</option>)}
                </select>
              </FormField>
              <FormField label="Discount % (optional)" hint="Applies to this invoice only" error={fieldErrors.discount}>
                <Input inputMode="decimal" value={discount} disabled={pending} onChange={(e) => setDiscount(e.target.value)} data-testid="invoice-discount" />
              </FormField>
              <FormField label="Due date (optional)" error={fieldErrors.dueDate}>
                <Input type="date" value={dueDate} disabled={pending} onChange={(e) => setDueDate(e.target.value)} />
              </FormField>
              <FormField label="Notes (optional)" hint={`${notes.length}/${INVOICE_NOTES_MAX}`} error={fieldErrors.notes}>
                <Input value={notes} maxLength={INVOICE_NOTES_MAX} disabled={pending} onChange={(e) => setNotes(e.target.value)} />
              </FormField>
            </div>

            {failure && (
              <div role="alert" className={failure.category === 'duplicate' ? 'rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900' : 'rounded-lg bg-red-50 px-3 py-2 text-red-700'} data-testid="invoice-error" data-category={failure.category}>
                <p>{failure.message}</p>
                {failure.retrySameKey && <p className="mt-1 text-xs">Use “Retry” to send the same request again.</p>}
              </div>
            )}
            {showAck && (
              <label className="flex items-start gap-2 text-sm" data-testid="invoice-ack">
                <input type="checkbox" className="mt-1" checked={acknowledge} disabled={pending} onChange={(e) => setAcknowledge(e.target.checked)} />
                <span>I understand an invoice already exists for this visit and I still want to create another one.</span>
              </label>
            )}
            {fieldErrors.acknowledge && <p role="alert" className="text-xs text-red-600">{fieldErrors.acknowledge}</p>}
          </div>
        )}

        <DialogFooter>
          {done ? (
            <>
              <Button variant="outline" onClick={() => onClose()}>Close</Button>
              {remaining.length > 0 && <Button onClick={startNext} data-testid="invoice-remaining">Invoice remaining items</Button>}
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => onClose()} disabled={pending}>Cancel</Button>
              <Button onClick={submit} disabled={pending} data-testid="invoice-submit">{pending ? 'Creating…' : failure?.retrySameKey ? 'Retry' : 'Create invoice'}</Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
