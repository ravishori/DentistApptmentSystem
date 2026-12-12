'use client';
import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { patientsApi, treatmentsApi } from '@/lib/api';
import { patientRows } from './plan-helpers';
import { describeApiError } from '@/lib/api-error';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { FormField } from '@/components/ui/form-field';
import { PERMANENT_TEETH, PRIMARY_TEETH, inr, isTwoDecimalAmount, previewLine, minorToRupees } from './plan-helpers';

interface Row { key: number; procedureId: string; description: string; toothNumber: string; quantity: string; unitPrice: string; discountPct: string }
let rowKey = 0;
const blankRow = (): Row => ({ key: ++rowKey, procedureId: '', description: '', toothNumber: '', quantity: '1', unitPrice: '', discountPct: '0' });
const selectCls = 'h-9 w-full rounded-lg border border-input bg-card px-2 text-sm';

export function validateRows(rows: Row[]): string | null {
  if (!rows.length) return 'Add at least one procedure';
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]; const n = i + 1;
    if (!r.procedureId && !r.description.trim()) return `Item ${n}: choose a procedure or type a description`;
    if (r.unitPrice !== '' && !isTwoDecimalAmount(r.unitPrice)) return `Item ${n}: price must be a number with at most 2 decimals`;
    if (!/^\d+$/.test(r.quantity) || Number(r.quantity) < 1 || Number(r.quantity) > 1000) return `Item ${n}: quantity must be 1 to 1000`;
    if (r.discountPct !== '' && previewLine(1, '1', r.discountPct) === null) return `Item ${n}: discount must be 0 to 100 with at most 2 decimals`;
  }
  return null;
}

export function NewPlanDialog({ open, onClose, initialPatient }: { open: boolean; onClose: () => void; initialPatient?: { id: string; fullName: string } }) {
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [patient, setPatient] = useState<{ id: string; fullName: string } | null>(initialPatient ?? null);
  const [title, setTitle] = useState('');
  const [diagnosis, setDiagnosis] = useState('');
  const [rows, setRows] = useState<Row[]>([blankRow()]);
  const [error, setError] = useState<string | null>(null);

  const patients = useQuery({
    queryKey: ['plan-patient-search', search], enabled: open && !patient && search.trim().length >= 2,
    queryFn: () => patientsApi.list({ search: search.trim(), limit: 8 }),
  });
  const catalog = useQuery({ queryKey: ['procedures'], queryFn: () => treatmentsApi.procedures(), enabled: open });
  const procs: any[] = catalog.data ?? [];

  const create = useMutation({
    mutationFn: () => treatmentsApi.create({
      patientId: patient!.id, planTitle: title.trim(), ...(diagnosis.trim() && { diagnosis: diagnosis.trim() }),
      items: rows.map((r) => ({
        ...(r.procedureId && { procedureId: r.procedureId }), ...(r.description.trim() && { description: r.description.trim() }),
        ...(r.toothNumber && { toothNumber: r.toothNumber }), quantity: Number(r.quantity),
        ...(r.unitPrice !== '' && { unitPrice: Number(r.unitPrice) }), discountPct: Number(r.discountPct || 0),
      })),
    }),
    onSuccess: () => { toast.success('Treatment plan created'); qc.invalidateQueries({ queryKey: ['treatments'] }); onClose(); },
    onError: (e) => setError(describeApiError(e, 'Could not create the plan')),
  });

  const submit = () => {
    setError(null);
    if (!patient) return setError('Choose a patient');
    if (!title.trim()) return setError('Enter a plan title');
    const problem = validateRows(rows);
    if (problem) return setError(problem);
    create.mutate();
  };
  const update = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const pick = (key: number, procedureId: string) => {
    const p = procs.find((x) => x.id === procedureId);
    update(key, { procedureId, description: '', unitPrice: p ? String(Number(p.defaultPrice).toFixed(2)) : '' });
  };

  let est = 0; let estOk = true;
  for (const r of rows) { const l = previewLine(Number(r.quantity), r.unitPrice || '0', r.discountPct || '0'); if (l === null) estOk = false; else est += l; }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-3xl max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader><DialogTitle>New treatment plan</DialogTitle></DialogHeader>

        <div className="space-y-4">
          <FormField label="Patient" htmlFor="tp-patient" required>
            {patient ? (
              <div className="flex items-center justify-between rounded-lg border px-3 py-2 text-sm">
                <span>{patient.fullName}</span>
                {!initialPatient && <button type="button" className="text-xs text-blue-600" onClick={() => setPatient(null)}>Change</button>}
              </div>
            ) : (
              <div>
                <Input id="tp-patient" placeholder="Search patient by name or phone" value={search} onChange={(e) => setSearch(e.target.value)} />
                {patients.isError && <p className="mt-1 text-xs text-red-600">{describeApiError(patients.error, 'Search failed')}</p>}
                {search.trim().length >= 2 && (patientRows(patients.data).length === 0 && patients.isSuccess) && <p className="mt-1 text-xs text-slate-500">No patients found</p>}
                <ul className="mt-1 divide-y rounded-lg border">
                  {patientRows(patients.data).map((p: any) => (
                    <li key={p.id}><button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-slate-50" onClick={() => setPatient({ id: p.id, fullName: p.fullName })}>{p.fullName}{p.phone ? ` · ${p.phone}` : ''}</button></li>
                  ))}
                </ul>
              </div>
            )}
          </FormField>

          <FormField label="Plan title" htmlFor="tp-title" required><Input id="tp-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></FormField>
          <FormField label="Diagnosis" htmlFor="tp-dx"><Input id="tp-dx" value={diagnosis} maxLength={2000} onChange={(e) => setDiagnosis(e.target.value)} /></FormField>

          {catalog.isError && <p role="alert" className="text-xs text-red-600">Could not load the procedure catalog: {describeApiError(catalog.error)}. You can still type a description.</p>}
          {catalog.isSuccess && procs.length === 0 && <p className="text-xs text-amber-700">This clinic's catalog is empty. Ask an administrator to load the standard catalog (Treatments → Catalog), or type descriptions below.</p>}

          <div className="space-y-3">
            {rows.map((r, idx) => (
              <div key={r.key} className="rounded-lg border p-3" data-testid="plan-row">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-6">
                  <div className="sm:col-span-3">
                    <label className="text-xs text-slate-500" htmlFor={`proc-${r.key}`}>Procedure</label>
                    <select id={`proc-${r.key}`} className={selectCls} value={r.procedureId} onChange={(e) => pick(r.key, e.target.value)}>
                      <option value="">Custom (type below)</option>
                      {procs.map((p) => <option key={p.id} value={p.id}>{p.name}{p.category ? ` (${p.category})` : ''}</option>)}
                    </select>
                  </div>
                  <div className="sm:col-span-3">
                    <label className="text-xs text-slate-500" htmlFor={`desc-${r.key}`}>Description {r.procedureId ? '(optional)' : ''}</label>
                    <Input id={`desc-${r.key}`} value={r.description} maxLength={500} onChange={(e) => update(r.key, { description: e.target.value })} />
                  </div>
                  <div>
                    <label className="text-xs text-slate-500" htmlFor={`tooth-${r.key}`}>Tooth (FDI)</label>
                    <select id={`tooth-${r.key}`} className={selectCls} value={r.toothNumber} onChange={(e) => update(r.key, { toothNumber: e.target.value })}>
                      <option value="">None</option>
                      <optgroup label="Permanent">{PERMANENT_TEETH.map((t) => <option key={t} value={t}>{t}</option>)}</optgroup>
                      <optgroup label="Primary">{PRIMARY_TEETH.map((t) => <option key={t} value={t}>{t}</option>)}</optgroup>
                    </select>
                  </div>
                  <div><label className="text-xs text-slate-500" htmlFor={`qty-${r.key}`}>Qty</label><Input id={`qty-${r.key}`} inputMode="numeric" value={r.quantity} onChange={(e) => update(r.key, { quantity: e.target.value })} /></div>
                  <div className="sm:col-span-2"><label className="text-xs text-slate-500" htmlFor={`price-${r.key}`}>Unit price (₹)</label><Input id={`price-${r.key}`} inputMode="decimal" value={r.unitPrice} onChange={(e) => update(r.key, { unitPrice: e.target.value })} /></div>
                  <div><label className="text-xs text-slate-500" htmlFor={`disc-${r.key}`}>Discount %</label><Input id={`disc-${r.key}`} inputMode="decimal" value={r.discountPct} onChange={(e) => update(r.key, { discountPct: e.target.value })} /></div>
                </div>
                {rows.length > 1 && <button type="button" aria-label={`Remove item ${idx + 1}`} className="mt-2 inline-flex items-center gap-1 text-xs text-red-600" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}><Trash2 className="h-3 w-3" /> Remove</button>}
              </div>
            ))}
            <Button type="button" variant="outline" size="sm" onClick={() => setRows((rs) => [...rs, blankRow()])}><Plus className="h-3.5 w-3.5" /> Add procedure</Button>
          </div>

          <p className="text-xs text-slate-500" data-testid="estimate">
            Estimate: {estOk ? inr(minorToRupees(est)) : '-'} (final totals are calculated by the server)
          </p>
          {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="button" onClick={submit} disabled={create.isPending}>{create.isPending ? 'Saving…' : 'Create plan'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
