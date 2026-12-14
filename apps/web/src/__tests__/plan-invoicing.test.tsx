/**
 * WP-R01-FE-1: treatment-plan invoicing UI. EVIDENCE TYPE: pure functions, an injected-API state machine (InvoiceSubmitter) and server-rendered
 * markup. No DOM events, no real browser, no network, no payment provider. The 409 envelope shapes below are the VERIFIED contract
 * (error-classifier.ts: envelope code is the generic CONFLICT; the business code leads the message as `code: text`).
 */
import * as React from 'react';
import { PlanCard } from '@/components/treatments/plan-card';
import {
  canInvoicePlan, eligibleItems, isItemInvoiceable, invoiceProgress, pruneSelection, selectionProblem, linkedInvoiceView, lineTotalsMinor,
  buildInvoiceRequest, requestFingerprint, classifyInvoiceError, InvoiceSubmitter, GST_OPTIONS, INVOICE_MAX_ITEMS,
} from '@/components/treatments/plan-helpers';
import { hasPermission } from '@/lib/permissions';
import { html, newClient, succeedQueries, httpError, networkDown, leaky500 } from './helpers';

const item = (o: any = {}) => ({ id: 'i1', description: 'Filling', quantity: 1, unitPrice: '1000.00', discountPct: '0.00', lineTotal: '1000.00', status: 'completed', invoiceId: null, invoiceNumber: null, invoiceStatus: null, ...o });
const plan = (o: any = {}) => ({ id: 'p1', planTitle: 'Plan A', status: 'accepted', dentistId: 'd1', totalCost: '1000.00', totalDiscount: '0.00', netCost: '1000.00', patient: { fullName: 'Asha' }, dentist: { fullName: 'Dr D' }, progress: { completed: 1, total: 1 }, items: [item()], ...o });
const conflict = (code: string, text = 'text') => httpError(409, { success: false, statusCode: 409, message: `${code}: ${text}`, error: { code: 'CONFLICT', message: `${code}: ${text}`, requestId: 'req-ref-12345', retryable: false } });
const body = (o: any = {}) => ({ itemIds: ['i1'], taxPercent: 18, ...o });
const ok = (o: any = {}) => ({ replayed: false, invoice: { id: 'inv1', invoiceNumber: 'INV-2026-00001', status: 'sent', totalAmount: '1180.00' }, items: [{ planItemId: 'i1', invoiceItemId: 'ii1' }], ...o });
let n = 0; const keys = () => `key-${++n}-abcdefgh`;

describe('eligibility', () => {
  it('only a completed, unlinked item is eligible', () => {
    expect(isItemInvoiceable(item())).toBe(true);
    for (const o of [{ status: 'planned' }, { status: 'cancelled' }, { invoiceId: 'inv1' }]) expect(isItemInvoiceable(item(o))).toBe(false);
    expect(eligibleItems(plan({ items: [item({ id: 'a' }), item({ id: 'b', status: 'planned' }), item({ id: 'c', invoiceId: 'x' })] })).map((i) => i.id)).toEqual(['a']);
  });
  it('plan status gates the action: accepted, in progress and completed only', () => {
    const acc = { allowed: true, role: 'receptionist', userId: 'r1' };
    for (const s of ['accepted', 'in_progress', 'completed']) expect(canInvoicePlan(acc, plan({ status: s }))).toBe(true);
    for (const s of ['draft', 'presented', 'cancelled']) expect(canInvoicePlan(acc, plan({ status: s }))).toBe(false);
  });
});

describe('roles and ownership', () => {
  const access = (role: string, userId = 'u') => ({ allowed: hasPermission(role, 'plans:invoice'), role, userId });
  it('the five roles: dentist, receptionist and clinic admin may; assistant and super admin may not', () => {
    expect(canInvoicePlan(access('dentist', 'd1'), plan())).toBe(true);
    expect(canInvoicePlan(access('receptionist'), plan())).toBe(true);
    expect(canInvoicePlan(access('clinic_admin'), plan())).toBe(true);
    expect(canInvoicePlan(access('assistant'), plan())).toBe(false);
    expect(canInvoicePlan(access('super_admin'), plan())).toBe(false);
    expect(canInvoicePlan(access('nobody'), plan())).toBe(false);
  });
  it('a dentist is offered the action only on their own plan', () => {
    expect(canInvoicePlan(access('dentist', 'd1'), plan({ dentistId: 'd1' }))).toBe(true);
    expect(canInvoicePlan(access('dentist', 'd2'), plan({ dentistId: 'd1' }))).toBe(false);
    expect(canInvoicePlan({ allowed: true, role: 'dentist', userId: null }, plan())).toBe(false);
  });
  it('a receptionist can invoice but holds no plan-edit permission', () => {
    expect(hasPermission('receptionist', 'plans:invoice')).toBe(true);
    expect(hasPermission('receptionist', 'plans:write')).toBe(false);
    const p = plan({ items: [item({ id: 'a' }), item({ id: 'b', status: 'planned' })] });
    const m = html(<PlanCard plan={p} canWrite={false} defaultExpanded invoicing={{ allowed: true, role: 'receptionist', userId: 'r1' }} />, newClient());
    expect(m).toContain('data-testid="invoice-bar"'); expect(m).toContain('data-testid="invoice-select"');
    expect(m).not.toContain('Mark done'); expect(m).not.toContain('>Edit<'); expect(m).not.toContain('Cancel plan');
  });
  it('markup: no invoice controls for another dentist, an assistant or a plan that is not billable', () => {
    const inv = (a: any, p = plan()) => html(<PlanCard plan={p} canWrite defaultExpanded invoicing={a} />, newClient());
    expect(inv({ allowed: true, role: 'dentist', userId: 'other' })).not.toContain('invoice-bar');
    expect(inv({ allowed: false, role: 'assistant', userId: 'a' })).not.toContain('invoice-bar');
    expect(inv({ allowed: true, role: 'receptionist', userId: 'r' }, plan({ status: 'draft' }))).not.toContain('invoice-bar');
    expect(html(<PlanCard plan={plan()} canWrite defaultExpanded />, newClient())).not.toContain('invoice-bar');   // no access prop: nothing offered
  });
});

describe('selection', () => {
  it('a selection survives only while the items stay eligible', () => {
    const p = plan({ items: [item({ id: 'a' }), item({ id: 'b' })] });
    expect(Array.from(pruneSelection(new Set(['a', 'b', 'gone']), p)).sort()).toEqual(['a', 'b']);
    const after = plan({ items: [item({ id: 'a', invoiceId: 'inv9' }), item({ id: 'b' })] });
    expect(Array.from(pruneSelection(new Set(['a', 'b']), after))).toEqual(['b']);
  });
  it('more than 50 is reported, never truncated', () => {
    expect(selectionProblem(INVOICE_MAX_ITEMS)).toBeNull();
    expect(selectionProblem(51)).toMatch(/at most 50/);
    const ids = Array.from({ length: 51 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    const r = buildInvoiceRequest({ itemIds: ids, tax: 18, discount: '', dueDate: '', notes: '', acknowledge: false });
    expect(r.ok).toBe(false); if (!r.ok) expect(r.errors.items).toMatch(/at most 50/);
    expect(buildInvoiceRequest({ itemIds: [], tax: 18, discount: '', dueDate: '', notes: '', acknowledge: false }).ok).toBe(false);
  });
});

describe('GST and discount', () => {
  const f = (o: any = {}) => ({ itemIds: ['i1'], tax: '' as number | '', discount: '', dueDate: '', notes: '', acknowledge: false, ...o });
  it('offers exactly 0, 5, 12, 18 and 28 percent and has no default: blank cannot be submitted', () => {
    expect(Array.from(GST_OPTIONS)).toEqual([0, 5, 12, 18, 28]);
    const r = buildInvoiceRequest(f()); expect(r.ok).toBe(false); if (!r.ok) expect(r.errors.tax).toMatch(/Choose a GST rate/);
  });
  it('0 percent is a valid explicit choice and is sent as 0; other values are rejected', () => {
    const z = buildInvoiceRequest(f({ tax: 0 })); expect(z.ok && z.body.taxPercent).toBe(0);
    for (const t of GST_OPTIONS) expect(buildInvoiceRequest(f({ tax: t })).ok).toBe(true);
    expect(buildInvoiceRequest(f({ tax: 17 })).ok).toBe(false);
  });
  it('discount: optional; 0-100 with at most two decimals; omitted when blank', () => {
    const blank = buildInvoiceRequest(f({ tax: 18 })); expect(blank.ok && 'discountPercent' in blank.body).toBe(false);
    for (const d of ['0', '10', '12.5', '99.99', '100']) expect(buildInvoiceRequest(f({ tax: 18, discount: d })).ok).toBe(true);
    for (const d of ['-1', '100.01', '101', '1.234', 'abc', '1e2', '5%']) expect(buildInvoiceRequest(f({ tax: 18, discount: d })).ok).toBe(false);
    const w = buildInvoiceRequest(f({ tax: 18, discount: '12.5' })); expect(w.ok && w.body.discountPercent).toBe(12.5);
  });
  it('notes are limited to 1000 characters and trimmed; acknowledgement is sent only when set', () => {
    expect(buildInvoiceRequest(f({ tax: 18, notes: 'x'.repeat(1001) })).ok).toBe(false);
    const w = buildInvoiceRequest(f({ tax: 18, notes: '  hello  ' })); expect(w.ok && w.body.notes).toBe('hello');
    expect(buildInvoiceRequest(f({ tax: 18 })).ok && (buildInvoiceRequest(f({ tax: 18 })) as any).body.acknowledgeExistingInvoice).toBeUndefined();
    const a = buildInvoiceRequest(f({ tax: 18, acknowledge: true })); expect(a.ok && a.body.acknowledgeExistingInvoice).toBe(true);
  });
  it('the request never carries a price, total, clinic, patient or dentist', () => {
    const r = buildInvoiceRequest(f({ tax: 18, discount: '5', dueDate: '2026-12-31', notes: 'n' }));
    expect(r.ok && Object.keys(r.body).sort()).toEqual(['discountPercent', 'dueDate', 'itemIds', 'notes', 'taxPercent']);
  });
});

describe('server-authoritative totals', () => {
  it('the estimate is the sum of the server line totals in paise and is not a payable amount', () => {
    expect(lineTotalsMinor([item({ lineTotal: '1000.50' }), item({ lineTotal: '0.25' })])).toBe(100075);
    expect(lineTotalsMinor([item({ lineTotal: undefined })])).toBeNull();
    expect(lineTotalsMinor([item({ lineTotal: '1e3' })])).toBeNull();
  });
  it('the displayed invoice total comes from the server response, whatever the browser could compute', async () => {
    const s = new InvoiceSubmitter(async () => ok({ invoice: { id: 'x', invoiceNumber: 'INV-2026-00007', status: 'sent', totalAmount: '1234.56' } }), keys);
    const out = await s.submit('p1', body({ discountPercent: 10 }));
    expect(out.kind === 'success' && out.invoice.totalAmount).toBe('1234.56');
  });
});

describe('linked invoices: cancelled and payment held (owner decision Q1)', () => {
  const linked = (o: any = {}) => item({ invoiceId: 'inv1', invoiceNumber: 'INV-2026-00001', invoiceStatus: 'sent', ...o });
  it('an active invoice shows its number and status', () => expect(linkedInvoiceView(linked())?.label).toBe('INV-2026-00001 · sent'));
  it('cancelled with paidAmount > 0: payment held', () => {
    const v = linkedInvoiceView(linked({ invoiceStatus: 'cancelled' }), { status: 'cancelled', paidAmount: '500.00' });
    expect(v).toEqual({ label: 'INV-2026-00001 · invoice cancelled, payment held', held: true });
  });
  it('cancelled with paidAmount 0, or with the amount hidden from a dentist, says cancelled only and never claims a held payment', () => {
    expect(linkedInvoiceView(linked({ invoiceStatus: 'cancelled' }), { status: 'cancelled', paidAmount: '0.00' })?.held).toBe(false);
    const hidden = linkedInvoiceView(linked({ invoiceStatus: 'cancelled' }), { status: 'cancelled' });
    expect(hidden).toEqual({ label: 'INV-2026-00001 · invoice cancelled', held: false });
    expect(linkedInvoiceView(linked({ invoiceStatus: 'cancelled' }))?.held).toBe(false);
  });
  it('an unlinked item shows nothing', () => expect(linkedInvoiceView(item())).toBeNull());
  it('markup: linked and held states render from the invoices query; progress shows counts only', () => {
    const p = plan({ items: [linked({ id: 'a', invoiceStatus: 'cancelled' }), item({ id: 'b' })] });
    const qc = newClient(); const el = <PlanCard plan={p} canWrite={false} defaultExpanded invoicing={{ allowed: true, role: 'receptionist', userId: 'r' }} />;
    html(el, qc);
    succeedQueries(qc, { items: [{ id: 'inv1', status: 'cancelled', paidAmount: '500.00' }] }, (k) => k[0] === 'plan-invoices');
    const m = html(el, qc);
    expect(m).toContain('invoice cancelled, payment held'); expect(m).toContain('2 completed · 1 invoiced');
    expect(invoiceProgress(p)).toEqual({ completed: 2, invoiced: 1 });
    const m2 = html(el, newClient());
    expect(m2).toContain('invoice cancelled'); expect(m2).not.toContain('payment held');
  });
});

describe('idempotency key lifecycle (Gate B)', () => {
  it('one key per payload: an identical retry reuses it, any change gets a new one', async () => {
    const seen: string[] = []; let fail = true;
    const s = new InvoiceSubmitter(async (_p, _b, k) => { seen.push(k); if (fail) throw networkDown(); return ok(); }, keys);
    await s.submit('p1', body()); fail = false;
    await s.submit('p1', body());                              // retry of the identical request
    expect(seen[0]).toBe(seen[1]);
    const s2 = new InvoiceSubmitter(async (_p, _b, k) => { seen.push(k); throw networkDown(); }, keys);
    seen.length = 0;
    await s2.submit('p1', body()); await s2.submit('p1', body({ taxPercent: 12 })); await s2.submit('p1', body({ itemIds: ['i2'] }));
    await s2.submit('p1', body({ discountPercent: 5 })); await s2.submit('p1', body({ notes: 'n' })); await s2.submit('p1', body({ dueDate: '2026-12-31' }));
    expect(new Set(seen).size).toBe(6);                       // six different payloads, six different keys
  });
  it('item order does not change the payload; a different plan does', () => {
    expect(requestFingerprint('p1', body({ itemIds: ['a', 'b'] }))).toBe(requestFingerprint('p1', body({ itemIds: ['b', 'a'] })));
    expect(requestFingerprint('p1', body())).not.toBe(requestFingerprint('p2', body()));
  });
  it('keys sent by the dialog satisfy the API format (8-128 of A-Za-z0-9._:-)', async () => {
    let k = ''; const s = new InvoiceSubmitter(async (_p, _b, key) => { k = key; return ok(); });   // default key generator
    await s.submit('p1', body()); expect(k).toMatch(/^[A-Za-z0-9._:-]{8,128}$/);
  });
  it('after a success the next request (invoice remaining items) uses a new key', async () => {
    const seen: string[] = []; const s = new InvoiceSubmitter(async (_p, _b, k) => { seen.push(k); return ok(); }, keys);
    await s.submit('p1', body()); await s.submit('p1', body());
    expect(seen[0]).not.toBe(seen[1]);
  });
});

describe('submission', () => {
  it('double submit: a second click while pending sends nothing', async () => {
    let calls = 0; let release: (v: any) => void = () => {};
    const s = new InvoiceSubmitter(() => { calls++; return new Promise((r) => { release = r; }); }, keys);
    const first = s.submit('p1', body()); expect(s.pending).toBe(true);
    expect((await s.submit('p1', body())).kind).toBe('busy');
    release(ok()); expect((await first).kind).toBe('success');
    expect(calls).toBe(1); expect(s.pending).toBe(false);
  });
  it('success only after a confirmed response with an invoice; an empty answer is not success', async () => {
    const out = await new InvoiceSubmitter(async () => ok(), keys).submit('p1', body());
    expect(out.kind === 'success' && out.invoice.invoiceNumber).toBe('INV-2026-00001');
    for (const bad of [undefined, null, {}, { replayed: false }]) {
      const r = await new InvoiceSubmitter(async () => bad, keys).submit('p1', body());
      expect(r.kind).toBe('failure'); expect(r.kind === 'failure' && r.failure.category).toBe('uncertain');
    }
  });
  it('replay: reported as the original invoice already processed', async () => {
    const out = await new InvoiceSubmitter(async () => ok({ replayed: true }), keys).submit('p1', body());
    expect(out.kind === 'success' && out.replayed).toBe(true);
    expect(out.kind === 'success' && out.invoice.invoiceNumber).toBe('INV-2026-00001');
  });
  it('a refused request keeps the same key for an identical retry, and a failure is never reported as success', async () => {
    const seen: string[] = []; const s = new InvoiceSubmitter(async (_p, _b, k) => { seen.push(k); throw conflict('lock_timeout'); }, keys);
    const a = await s.submit('p1', body()); const b = await s.submit('p1', body());
    expect(a.kind).toBe('failure'); expect(seen[0]).toBe(seen[1]);
  });
});

describe('possible duplicate billing (acknowledgement)', () => {
  const dup = () => conflict('possible_duplicate_billing', 'an appointment of these items already has invoice INV-2026-00003; repeat with acknowledgeExistingInvoice to continue');
  it('is its own state, shows the server text without the API hint, and is never acknowledged automatically', async () => {
    const sent: any[] = [];
    const s = new InvoiceSubmitter(async (_p, b) => { sent.push(b); throw dup(); }, keys);
    const out = await s.submit('p1', body());
    expect(out.kind === 'failure' && out.failure.category).toBe('duplicate');
    expect(out.kind === 'failure' && out.failure.needsAcknowledgement).toBe(true);
    expect(out.kind === 'failure' && out.failure.message).toBe('an appointment of these items already has invoice INV-2026-00003');
    expect(sent[0].acknowledgeExistingInvoice).toBeUndefined();
  });
  it('the acknowledged resubmission is a different request and uses a NEW key', async () => {
    const seen: string[] = []; const bodies: any[] = [];
    const s = new InvoiceSubmitter(async (_p, b, k) => { seen.push(k); bodies.push(b); if (!b.acknowledgeExistingInvoice) throw dup(); return ok(); }, keys);
    await s.submit('p1', body());
    const second = await s.submit('p1', body({ acknowledgeExistingInvoice: true }));
    expect(second.kind).toBe('success'); expect(seen[0]).not.toBe(seen[1]); expect(bodies[1].acknowledgeExistingInvoice).toBe(true);
  });
  it('the form sends the acknowledgement only after the user ticks it', () => {
    const f = { itemIds: ['i1'], tax: 18 as const, discount: '', dueDate: '', notes: '' };
    expect((buildInvoiceRequest({ ...f, acknowledge: false }) as any).body.acknowledgeExistingInvoice).toBeUndefined();
    expect((buildInvoiceRequest({ ...f, acknowledge: true }) as any).body.acknowledgeExistingInvoice).toBe(true);
  });
});

describe('error mapping (Gate A: verified 409 envelope)', () => {
  it('a 409 carries the generic CONFLICT envelope code; the business code is the message prefix', () => {
    const e = conflict('items_not_billable', 'x is planned, not completed');
    expect((e.response.data as any).error.code).toBe('CONFLICT');
    expect(classifyInvoiceError(e).code).toBe('items_not_billable');
  });
  it('400: validation text is shown; no retry', () => {
    const f = classifyInvoiceError(httpError(400, { success: false, statusCode: 400, message: 'taxPercent must not be greater than 28', error: { code: 'VALIDATION_FAILED', message: 'taxPercent must not be greater than 28', details: [] } }));
    expect(f.category).toBe('validation'); expect(f.message).toContain('taxPercent'); expect(f.retrySameKey).toBeUndefined();
  });
  it('403: ownership and permission are explained', () => {
    expect(classifyInvoiceError(httpError(403, { message: 'not_plan_owner: dentists can invoice only their own treatment plans', error: { code: 'FORBIDDEN', message: 'not_plan_owner: dentists can invoice only their own treatment plans' } })).message).toBe('Only the treating dentist can invoice this plan.');
    expect(classifyInvoiceError(httpError(403, { message: 'Forbidden', error: { code: 'FORBIDDEN', message: 'Forbidden' } })).category).toBe('forbidden');
  });
  it('404: reload and say it may have changed', () => {
    const f = classifyInvoiceError(httpError(404, { message: 'Plan item not found', error: { code: 'NOT_FOUND', message: 'Plan item not found' } }));
    expect(f.category).toBe('not_found'); expect(f.refetch).toBe(true);
  });
  it('409 stale-state codes: definite refusal, reload, no retry', () => {
    for (const c of ['items_not_billable', 'items_already_invoiced', 'plan_not_billable', 'plan_changed', 'appointment_already_invoiced']) {
      const f = classifyInvoiceError(conflict(c)); expect(f.category).toBe('stale'); expect(f.refetch).toBe(true); expect(f.retrySameKey).toBeUndefined(); expect(f.message).toMatch(/^No invoice was created/);
    }
  });
  it('409 busy codes: retry the SAME request; the outcome is not claimed to be nothing', () => {
    for (const c of ['lock_timeout', 'transaction_conflict', 'transaction_timeout']) {
      const f = classifyInvoiceError(conflict(c)); expect(f.category).toBe('busy'); expect(f.retrySameKey).toBe(true); expect(f.message).not.toMatch(/No invoice was created/);
    }
  });
  it('409 idempotency codes', () => {
    expect(classifyInvoiceError(conflict('idempotency_key_conflict')).retrySameKey).toBe(true);
    const reuse = classifyInvoiceError(conflict('idempotency_key_reuse')); expect(reuse.category).toBe('idempotency'); expect(reuse.retrySameKey).toBeUndefined();
  });
  it('an unknown 409 is an unresolved conflict that tells the user to check before retrying, never "nothing was created"', () => {
    const f = classifyInvoiceError(httpError(409, { message: 'A record with these values already exists.', error: { code: 'UNIQUE_VIOLATION', message: 'A record with these values already exists.' } }));
    expect(f.category).toBe('conflict'); expect(f.refetch).toBe(true); expect(f.message).toMatch(/check whether an invoice exists/);
  });
  it('network failure and timeout: uncertain, same-key retry offered, no success', async () => {
    for (const e of [networkDown(), { isAxiosError: true, code: 'ECONNABORTED', message: 'timeout of 20000ms exceeded', request: {} }]) {
      const f = classifyInvoiceError(e); expect(f.category).toBe('uncertain'); expect(f.retrySameKey).toBe(true); expect(f.message).toMatch(/could not confirm/);
    }
    const seen: string[] = []; let attempt = 0;
    const s = new InvoiceSubmitter(async (_p, _b, k) => { seen.push(k); if (attempt++ === 0) throw networkDown(); return ok({ replayed: true }); }, keys);
    const a = await s.submit('p1', body()); const b = await s.submit('p1', body());
    expect(a.kind).toBe('failure'); expect(b.kind === 'success' && b.replayed).toBe(true); expect(seen[0]).toBe(seen[1]);
  });
  it('5xx: uncertain with our own text; server internals are never shown', () => {
    const f = classifyInvoiceError(leaky500()); expect(f.category).toBe('uncertain'); expect(f.message).not.toMatch(/Prisma|SELECT|C:\\/);
  });
});

describe('refetch and remaining items', () => {
  it('after a batch only the still-eligible items remain selectable', () => {
    const before = plan({ items: [item({ id: 'a' }), item({ id: 'b' }), item({ id: 'c' })] });
    const after = plan({ items: [item({ id: 'a', invoiceId: 'inv1' }), item({ id: 'b' }), item({ id: 'c', status: 'cancelled' })] });
    expect(eligibleItems(before).length).toBe(3); expect(eligibleItems(after).map((i) => i.id)).toEqual(['b']);
    expect(invoiceProgress(after)).toEqual({ completed: 2, invoiced: 1 });
  });
});
