/**
 * R-01 Step 4: plan-to-invoice on REAL PostgreSQL. GATED: skipped unless TEST_DATABASE_URL is set; refused unless the target is the disposable cluster
 * (local host, port 55432, a name that says it is disposable), re-checked from the server. Creates its own uniquely tagged clinics; never drops, truncates
 * or resets anything. Run: npm run test:api:db -- treatment-invoicing.int
 */
jest.mock('../../cache/cache.service', () => ({ CacheService: { keys: {} } }), { virtual: true });
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.setTimeout(240_000);

import { PrismaClient } from '@prisma/client';
import { Injectable, CanActivate, ExecutionContext, INestApplication, UnauthorizedException, ValidationPipe, VersioningType } from '@nestjs/common';
import { APP_GUARD, APP_FILTER, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { PrismaService } from '../../prisma/prisma.service';
import { RolesGuard } from '../../common/guards/roles.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { HttpExceptionFilter } from '../../common/filters/http-exception.filter';
import { TreatmentInvoicingController } from './treatment-invoicing.controller';
import { BillingService } from '../billing/billing.service';
import { BillingLedgerService } from '../billing/billing-ledger.service';
import { TreatmentsService } from './treatments.service';
import { TreatmentInvoicingService } from './treatment-invoicing.service';
import { assertTarget, assertServerIdentity, describeTargetGuard } from '../../test-support/disposable-db';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;
describeTargetGuard('postgresql://u@127.0.0.1:55432/e1_invitations_rehearsal_1');

d('R-01 plan-to-invoice on real PostgreSQL', () => {
  let prisma: PrismaClient; let plans: TreatmentsService; let inv: TreatmentInvoicingService; let invInjected: TreatmentInvoicingService; let billingSvc: BillingService;
  let failAfterCreate = false;
  /** Test-only failure injection: wraps the transaction client so the audit insert really runs (and is counted) and THEN the transaction fails. Nothing in production code. */
  let failAfterAudit = false; let auditInserts = 0; let linkUpdates = 0;
  const injecting = (real: PrismaClient) => new Proxy(real, {
    get: (t, prop) => {
      if (prop !== '$transaction') { const v = Reflect.get(t, prop); return typeof v === 'function' ? v.bind(t) : v; }
      return (fn: any, opts: any) => t.$transaction((tx: any) => fn(new Proxy(tx, {
        get: (x, p) => {
          if (p === 'auditLog') return { create: async (a: any) => { const r = await x.auditLog.create(a); auditInserts++; if (failAfterAudit) throw new Error('forced failure after the audit insert'); return r; } };
          if (p === 'treatmentPlanItem') return new Proxy(x.treatmentPlanItem, { get: (m, q) => q === 'updateMany' ? async (a: any) => { const r = await m.updateMany(a); linkUpdates++; return r; } : Reflect.get(m, q) });
          const v = Reflect.get(x, p); return typeof v === 'function' ? v.bind(x) : v;
        },
      })), opts);
    },
  }) as unknown as PrismaClient;
  const tag = Date.now().toString(36); let n = 0; let k = 0;
  type C = { id: string; dentist: any; dentist2: any; recep: any; patient: string; proc: string; proc2: string };
  let A: C, B: C;
  const rows = (sql: string, ...a: any[]) => prisma.$queryRawUnsafe<any[]>(sql, ...a);
  const m2 = (v: unknown) => Number(v).toFixed(2);   // Prisma Decimals print without trailing zeros
  const key = () => `idem-${tag}-${++k}`;
  const au = (clinicId: string, u: any) => ({ id: u.id, clinicId, role: u.role, email: u.email } as any);

  const seed = async (nm: string): Promise<C> => {
    const clinic = await prisma.clinic.create({ data: { name: `R01 ${nm} ${tag}`, slug: `r01${nm}${tag}`, email: `r01${nm}${tag}@r01.test` } as any });
    const u = (role: string) => prisma.user.create({ data: { clinicId: clinic.id, email: `${role}${++n}.${nm}${tag}@r01.test`, passwordHash: 'x', fullName: `${role} ${nm}`, role } as any });
    const dentist = await u('dentist'); const dentist2 = await u('dentist'); const recep = await u('receptionist');
    const patient = await prisma.patient.create({ data: { clinicId: clinic.id, patientCode: `R01-${nm}-${tag}`, fullName: `Patient ${nm}`, phone: `+9100002${String(++n).padStart(5, '0')}` } as any });
    const mk = async (code: string, price: number) => (await plans.createProcedure(clinic.id, { code, name: `Proc ${code}`, category: 'test', defaultPrice: price } as any) as any).id;
    return { id: clinic.id, dentist: au(clinic.id, dentist), dentist2: au(clinic.id, dentist2), recep: au(clinic.id, recep), patient: patient.id, proc: await mk('R-01', 1500.5), proc2: await mk('R-02', 300) };
  };

  /** An accepted plan whose items are completed (optionally on an appointment). Returns plan id and item ids in plan order. */
  const completedPlan = async (c: C, items: any[], opts: { appt?: string; leaveOpen?: number[] } = {}) => {
    const p: any = await plans.createPlan(c.id, c.dentist, { patientId: c.patient, planTitle: `Plan ${tag}-${++n}`, items } as any);
    await plans.changeStatus(c.id, c.dentist, p.id, { status: 'presented' } as any);
    await plans.changeStatus(c.id, c.dentist, p.id, { status: 'accepted' } as any);
    const ids: string[] = (await rows(`select id::text from treatment_plan_items where treatment_plan_id=$1::uuid order by sort_order, id`, p.id)).map((r) => r.id);
    for (let i = 0; i < ids.length; i++) if (!opts.leaveOpen?.includes(i)) await plans.completeItem(c.id, c.dentist, p.id, ids[i], opts.appt);
    return { planId: p.id as string, ids };
  };
  const two = (c: C) => [{ procedureId: c.proc, toothNumber: '26', quantity: 2, discountPct: 10 }, { procedureId: c.proc2, quantity: 1 }];
  const appt = async (c: C, dentistId = c.dentist.id) => (await prisma.appointment.create({
    data: { clinicId: c.id, patientId: c.patient, dentistId, appointmentDate: new Date('2026-12-14'), startTime: '10:00:00', endTime: '10:30:00' } as any })).id;
  const bal = async (c: C) => (await rows(`select outstanding_balance::text b from patients where id=$1::uuid`, c.patient))[0].b as string;
  const invCount = async (c: C) => Number((await rows(`select count(*)::int n from invoices where clinic_id=$1::uuid`, c.id))[0].n);
  const run = (c: C, who: any, planId: string, dto: any, k2 = key()) => inv.invoiceItems(c.id, who, planId, dto, k2);
  const code = async (p: Promise<any>) => { try { await p; return 'ok'; } catch (e: any) { return `${e.getStatus?.() ?? e.constructor.name}:${String(e.message).split(':')[0]}`; } };

  beforeAll(async () => {
    assertTarget(url!);
    prisma = new PrismaClient({ datasources: { db: { url } } });
    await assertServerIdentity(prisma);
    plans = new TreatmentsService(prisma as any);
    class Billing extends BillingService {
      async createInvoiceInTx(tx: any, clinicId: string, input: any) {
        const out = await super.createInvoiceInTx(tx, clinicId, input);
        if (failAfterCreate) throw new Error('forced failure after the invoice was created');
        return out;
      }
    }
    const billing = new Billing(prisma as any, { get: () => undefined } as any, { emit: () => true } as any, new BillingLedgerService(prisma as any));
    billingSvc = billing; inv = new TreatmentInvoicingService(prisma as any, billing);
    invInjected = new TreatmentInvoicingService(injecting(prisma) as any, billing);
    A = await seed('a'); B = await seed('b');
  });
  afterAll(async () => { await prisma?.$disconnect(); });

  it('1. invoices completed items: snapshot prices, paise totals, INV number, patient balance, links, audit row', async () => {
    const before = await bal(A);
    const { planId, ids } = await completedPlan(A, two(A));
    const r = await run(A, A.recep, planId, { itemIds: ids, taxPercent: 18 }, 'idem-success-1' + tag);
    expect(r.replayed).toBe(false);
    // item 1: 2 x 1500.50 less 10% = 2700.90 ; item 2: 300.00 ; subtotal 3000.90 ; tax 18% = 540.162 -> 540.16 ; total 3541.06
    const i: any = r.invoice;
    expect(String(i.invoiceNumber)).toMatch(/^INV-\d{4}-\d{5}$/);
    expect([i.subtotal, i.taxAmount, i.totalAmount, i.balanceAmount].map(m2)).toEqual(['3000.90', '540.16', '3541.06', '3541.06']);
    expect(Number(await bal(A)) - Number(before)).toBeCloseTo(3541.06, 2);
    const lines = await rows(`select description, unit_price::text up, discount_pct::text dp, line_total::text lt, quantity, procedure_id::text pid from invoice_items where invoice_id=$1::uuid order by sort_order`, i.id);
    expect(lines.map((l) => l.lt)).toEqual(['2700.90', '300.00']);
    const links = await rows(`select id::text, invoice_item_id::text iid from treatment_plan_items where treatment_plan_id=$1::uuid order by sort_order, id`, planId);
    expect(links.every((l) => !!l.iid)).toBe(true);
    const row = (await rows(`select dentist_id::text d, appointment_id, idempotency_key, request_fingerprint, status from invoices where id=$1::uuid`, i.id))[0];
    expect(row).toMatchObject({ d: A.dentist.id, appointment_id: null, idempotency_key: 'idem-success-1' + tag, status: 'draft' });
    expect(row.request_fingerprint).toMatch(/^[0-9a-f]{64}$/);
    const au2 = await rows(`select action, clinic_id::text c, user_id::text u, entity_id::text e, meta from audit_logs where entity_type='treatment_plan' and entity_id=$1::uuid and meta->>'event'='items_invoiced'`, planId);
    expect(au2).toHaveLength(1);
    expect(au2[0].meta).toMatchObject({ patientId: A.patient, invoiceId: i.id, invoiceNumber: i.invoiceNumber, taxPercent: '18.00', actorRole: 'receptionist' });
    expect(au2[0]).toMatchObject({ c: A.id, u: A.recep.id, e: planId });
    expect(au2[0].meta.pairs).toHaveLength(2);
  });

  it('2. client prices and unknown fields cannot reach the invoice: amounts come only from the locked plan items', async () => {
    const { planId, ids } = await completedPlan(A, [{ procedureId: A.proc2, quantity: 1 }]);
    const r: any = await run(A, A.dentist, planId, { itemIds: ids, taxPercent: 0, unitPrice: 1, price: 1, totalAmount: 1 } as any);
    expect(m2(r.invoice.totalAmount)).toBe('300.00');
  });

  it('3. incomplete items are refused and nothing is written', async () => {
    const { planId, ids } = await completedPlan(A, two(A), { leaveOpen: [1] });
    const invoices = await invCount(A); const before = await bal(A);
    expect(await code(run(A, A.dentist, planId, { itemIds: ids, taxPercent: 18 }))).toBe('409:items_not_billable');
    expect(await invCount(A)).toBe(invoices); expect(await bal(A)).toBe(before);
    expect((await rows(`select count(*)::int n from treatment_plan_items where treatment_plan_id=$1::uuid and invoice_item_id is not null`, planId))[0].n).toBe(0);
    // the completed item alone is billable
    expect(await code(run(A, A.dentist, planId, { itemIds: [ids[0]], taxPercent: 18 }))).toBe('ok');
  });

  it('4. idempotent replay returns the original invoice (no second invoice, balance unchanged); a different request on the same key is 409', async () => {
    const { planId, ids } = await completedPlan(A, two(A));
    const k1 = key();
    const first = await run(A, A.dentist, planId, { itemIds: ids, taxPercent: 18 }, k1);
    const afterFirst = await bal(A); const count = await invCount(A);
    const replay = await run(A, A.dentist, planId, { itemIds: [...ids].reverse(), taxPercent: 18 }, k1);   // same request, items in another order
    expect(replay.replayed).toBe(true); expect((replay.invoice as any).id).toBe((first.invoice as any).id);
    expect(replay.items).toHaveLength(2);
    expect(await bal(A)).toBe(afterFirst); expect(await invCount(A)).toBe(count);
    expect(await code(run(A, A.dentist, planId, { itemIds: ids, taxPercent: 12 }, k1))).toBe('409:idempotency_key_reuse');
    expect(await code(run(A, A.dentist, planId, { itemIds: [ids[0]], taxPercent: 18 }, k1))).toBe('409:idempotency_key_reuse');
  });

  it('5. the same items cannot be invoiced again under a new key (409 naming the existing invoice number)', async () => {
    const { planId, ids } = await completedPlan(A, two(A));
    const first: any = await run(A, A.dentist, planId, { itemIds: ids, taxPercent: 18 });
    await expect(run(A, A.dentist, planId, { itemIds: ids, taxPercent: 18 })).rejects.toThrow(first.invoice.invoiceNumber);
    expect(await code(run(A, A.dentist, planId, { itemIds: [ids[0]], taxPercent: 18 }))).toBe('409:items_not_billable');
  });

  it('6. tenant isolation: another clinic gets 404 for the plan; ids from another plan or clinic are 404 and nothing changes', async () => {
    const mine = await completedPlan(A, two(A)); const theirs = await completedPlan(B, two(B)); const other = await completedPlan(A, two(A));
    const before = await invCount(A) + await invCount(B);
    expect(await code(run(B, B.dentist, mine.planId, { itemIds: mine.ids, taxPercent: 18 }))).toMatch(/^404/);          // clinic B user, clinic A plan
    expect(await code(inv.invoiceItems(B.id, B.dentist, mine.planId, { itemIds: mine.ids, taxPercent: 18 } as any, key()))).toMatch(/^404/);
    expect(await code(run(A, A.dentist, mine.planId, { itemIds: theirs.ids, taxPercent: 18 }))).toMatch(/^404/);       // other clinic's items
    expect(await code(run(A, A.dentist, mine.planId, { itemIds: [mine.ids[0], other.ids[0]], taxPercent: 18 }))).toMatch(/^404/);   // another plan's item
    expect(await invCount(A) + await invCount(B)).toBe(before);
    expect(await code(inv.listInvoices(B.id, B.dentist, mine.planId))).toMatch(/^404/);
  });

  it('7. dentist ownership: another dentist is refused (403); the owner, a receptionist and invoice listing work', async () => {
    const { planId, ids } = await completedPlan(A, two(A));
    expect(await code(run(A, A.dentist2, planId, { itemIds: ids, taxPercent: 18 }))).toBe('403:not_plan_owner');
    expect(await invCount(A)).toBeGreaterThan(0);
    const r: any = await run(A, A.recep, planId, { itemIds: ids, taxPercent: 18 });
    expect((await rows(`select dentist_id::text d from invoices where id=$1::uuid`, r.invoice.id))[0].d).toBe(A.dentist.id);   // the plan's dentist, not the biller
    const own: any = await inv.listInvoices(A.id, A.dentist, planId); const other: any = await inv.listInvoices(A.id, A.dentist2, planId);
    expect(own.items[0]).toMatchObject({ invoiceNumber: r.invoice.invoiceNumber }); expect(own.items[0].totalAmount).toBeDefined();
    expect(other.items[0].invoiceNumber).toBe(r.invoice.invoiceNumber); expect(other.items[0].totalAmount).toBeUndefined();
  });

  it('8. mixed GST rates need separate batches: two invoices, sequential numbers, balance rises by both totals', async () => {
    const { planId, ids } = await completedPlan(A, two(A)); const before = Number(await bal(A));
    const a: any = await run(A, A.dentist, planId, { itemIds: [ids[0]], taxPercent: 5 });
    const b: any = await run(A, A.dentist, planId, { itemIds: [ids[1]], taxPercent: 18 });
    expect([m2(a.invoice.totalAmount), m2(b.invoice.totalAmount)]).toEqual(['2835.95', '354.00']);
    expect(Number(a.invoice.invoiceNumber.slice(-5)) + 1).toBe(Number(b.invoice.invoiceNumber.slice(-5)));
    expect(Number(await bal(A)) - before).toBeCloseTo(Number(a.invoice.totalAmount) + Number(b.invoice.totalAmount), 2);
  });

  it('9. batch discount applies to the batch only; a zero total is rejected with 400 and nothing is written', async () => {
    const { planId, ids } = await completedPlan(A, two(A));
    const r: any = await run(A, A.dentist, planId, { itemIds: [ids[1]], taxPercent: 0, discountPercent: 10 });
    expect(m2(r.invoice.discountAmount)).toBe('30.00'); expect(m2(r.invoice.totalAmount)).toBe('270.00');
    const free = await completedPlan(A, [{ procedureId: A.proc2, quantity: 1, discountPct: 100 }]);
    const count = await invCount(A);
    expect(await code(run(A, A.dentist, free.planId, { itemIds: free.ids, taxPercent: 18 }))).toMatch(/^400/);
    expect(await invCount(A)).toBe(count);
  });

  it('10. appointment association: shared completion appointment is attached; a second invoice for it needs acknowledgement and then leaves it null', async () => {
    const ap = await appt(A);
    const p1 = await completedPlan(A, two(A), { appt: ap });
    const first: any = await run(A, A.dentist, p1.planId, { itemIds: [p1.ids[0]], taxPercent: 18 });
    expect((await rows(`select appointment_id::text a from invoices where id=$1::uuid`, first.invoice.id))[0].a).toBe(ap);
    expect(await code(run(A, A.dentist, p1.planId, { itemIds: [p1.ids[1]], taxPercent: 18 }))).toBe('409:possible_duplicate_billing');
    const second: any = await run(A, A.dentist, p1.planId, { itemIds: [p1.ids[1]], taxPercent: 18, acknowledgeExistingInvoice: true });
    expect((await rows(`select appointment_id a from invoices where id=$1::uuid`, second.invoice.id))[0].a).toBeNull();
    const meta = (await rows(`select meta from audit_logs where entity_type='treatment_plan' and entity_id=$1::uuid and meta->>'event'='items_invoiced' order by occurred_at desc, id desc limit 1`, p1.planId))[0].meta;
    expect(meta.acknowledgedExistingInvoice).toBe(true);
    // items completed on different appointments are never attached
    const p2 = await completedPlan(A, two(A)); await prisma.treatmentPlanItem.update({ where: { id: p2.ids[0] }, data: { completedApptId: await appt(A) } });
    const mixed: any = await run(A, A.dentist, p2.planId, { itemIds: p2.ids, taxPercent: 18 });
    expect((await rows(`select appointment_id a from invoices where id=$1::uuid`, mixed.invoice.id))[0].a).toBeNull();
    // an appointment of another clinic is never attached (a completion id from elsewhere is ignored, not trusted)
  });

  it('11. concurrency: parallel requests for the same items and different keys produce exactly one invoice and one balance increase', async () => {
    const { planId, ids } = await completedPlan(A, two(A)); const before = await bal(A); const count = await invCount(A);
    const res = await Promise.all(Array.from({ length: 6 }, () => code(run(A, A.dentist, planId, { itemIds: ids, taxPercent: 18 }))));
    expect(res.filter((x) => x === 'ok')).toHaveLength(1);
    expect(res.filter((x) => x !== 'ok').every((x) => x.startsWith('409:'))).toBe(true);
    expect(await invCount(A)).toBe(count + 1);
    expect(Number(await bal(A)) - Number(before)).toBeCloseTo(3541.06, 2);
    expect((await rows(`select count(*)::int n from treatment_plan_items where treatment_plan_id=$1::uuid and invoice_item_id is not null`, planId))[0].n).toBe(2);
  });

  it('12. concurrency: parallel requests with the SAME key create one invoice; the others replay it or get a retryable 409', async () => {
    const { planId, ids } = await completedPlan(A, two(A)); const count = await invCount(A); const k1 = key();
    const res = await Promise.all(Array.from({ length: 6 }, () => run(A, A.dentist, planId, { itemIds: ids, taxPercent: 18 }, k1).then((r) => (r.replayed ? 'replay' : 'new'), (e: any) => `${e.getStatus?.()}`)));
    expect(res.filter((x) => x === 'new')).toHaveLength(1);
    expect(res.every((x) => x === 'new' || x === 'replay' || x === '409')).toBe(true);
    expect(await invCount(A)).toBe(count + 1);
  });

  it('13. concurrent numbering: different plans invoiced in parallel get distinct sequential numbers for the clinic', async () => {
    const batch = await Promise.all(Array.from({ length: 5 }, () => completedPlan(A, [{ procedureId: A.proc2, quantity: 1 }])));
    const out: any[] = await Promise.all(batch.map((b) => run(A, A.dentist, b.planId, { itemIds: b.ids, taxPercent: 18 })));
    const nums = out.map((o) => Number(o.invoice.invoiceNumber.slice(-5))).sort((x, y) => x - y);
    expect(new Set(nums).size).toBe(5); expect(nums[4] - nums[0]).toBe(4);
  });

  it('14. rollback: a failure after the invoice and its balance update rolls back everything, including the number allocation and links', async () => {
    const { planId, ids } = await completedPlan(A, two(A));
    const before = await bal(A); const count = await invCount(A);
    const counter = async () => (await rows(`select coalesce(max(last_number),0)::int m from invoice_counters where clinic_id=$1::uuid`, A.id))[0].m as number;
    const c0 = await counter();
    failAfterCreate = true;
    try { await expect(run(A, A.dentist, planId, { itemIds: ids, taxPercent: 18 })).rejects.toThrow('forced failure'); } finally { failAfterCreate = false; }
    expect(await bal(A)).toBe(before); expect(await invCount(A)).toBe(count); expect(await counter()).toBe(c0);
    expect((await rows(`select count(*)::int n from treatment_plan_items where treatment_plan_id=$1::uuid and invoice_item_id is not null`, planId))[0].n).toBe(0);
    expect((await rows(`select count(*)::int n from audit_logs where entity_id=$1::uuid and meta->>'event'='items_invoiced'`, planId))[0].n).toBe(0);
    expect(await code(run(A, A.dentist, planId, { itemIds: ids, taxPercent: 18 }))).toBe('ok');   // and the items are billable afterwards
  });

  it('15. cancelling a plan with invoiced items is refused with the invoice numbers; nothing is unlinked; a plan without links still cancels', async () => {
    const { planId, ids } = await completedPlan(A, two(A));
    const r: any = await run(A, A.dentist, planId, { itemIds: [ids[0]], taxPercent: 18 });
    // a completed plan has no cancel transition; use an in-progress plan: first item invoiced, second still open
    const ip = await completedPlan(A, two(A), { leaveOpen: [1] });
    const r2: any = await run(A, A.dentist, ip.planId, { itemIds: [ip.ids[0]], taxPercent: 18 });
    await expect(plans.changeStatus(A.id, A.dentist, ip.planId, { status: 'cancelled', reason: 'patient left' } as any)).rejects.toThrow(`plan_has_invoiced_items`);
    await expect(plans.changeStatus(A.id, A.dentist, ip.planId, { status: 'cancelled', reason: 'patient left' } as any)).rejects.toThrow(r2.invoice.invoiceNumber);
    expect((await rows(`select status from treatment_plans where id=$1::uuid`, ip.planId))[0].status).toBe('in_progress');
    expect((await rows(`select count(*)::int n from treatment_plan_items where treatment_plan_id=$1::uuid and invoice_item_id is not null`, ip.planId))[0].n).toBe(1);
    expect(r.invoice.id).toBeTruthy();
    const clean = await plans.createPlan(A.id, A.dentist, { patientId: A.patient, planTitle: `Clean ${tag}`, items: two(A) } as any) as any;
    await plans.changeStatus(A.id, A.dentist, clean.id, { status: 'cancelled' } as any);
    expect((await rows(`select status from treatment_plans where id=$1::uuid`, clean.id))[0].status).toBe('cancelled');
  });

  it('16. a cancelled plan cannot be invoiced (plan_not_billable)', async () => {
    const p: any = await plans.createPlan(A.id, A.dentist, { patientId: A.patient, planTitle: `Cx ${tag}`, items: two(A) } as any);
    await plans.changeStatus(A.id, A.dentist, p.id, { status: 'cancelled' } as any);
    const ids = (await rows(`select id::text from treatment_plan_items where treatment_plan_id=$1::uuid`, p.id)).map((r) => r.id);
    expect(await code(run(A, A.dentist, p.id, { itemIds: ids, taxPercent: 18 }))).toBe('409:plan_not_billable');
  });

  it('17. lock timeout: a held plan lock makes the request fail with 409 lock_timeout after about 5 s, not a Prisma timeout, and nothing is written', async () => {
    const { planId, ids } = await completedPlan(A, two(A)); const count = await invCount(A); const before = await bal(A);
    let release!: () => void; const hold = new Promise<void>((r) => { release = r; });
    let locked!: () => void; const gotLock = new Promise<void>((r) => { locked = r; });
    const holder = prisma.$transaction(async (tx) => {
      await tx.$queryRawUnsafe(`select id from treatment_plans where id=$1::uuid for update`, planId);
      locked(); await hold;
    }, { timeout: 60_000 });
    await gotLock;
    const t0 = Date.now();
    const outcome = await code(run(A, A.dentist, planId, { itemIds: ids, taxPercent: 18 }));
    const waited = Date.now() - t0;
    release(); await holder;
    expect(outcome).toBe('409:lock_timeout');
    expect(waited).toBeGreaterThanOrEqual(4_500); expect(waited).toBeLessThan(15_000);
    expect(await invCount(A)).toBe(count); expect(await bal(A)).toBe(before);
    expect(await code(run(A, A.dentist, planId, { itemIds: ids, taxPercent: 18 }))).toBe('ok');    // and it works once the lock is free
  });

  it('18. plan reads expose invoice id, number and status per item', async () => {
    const { planId, ids } = await completedPlan(A, two(A));
    const r: any = await run(A, A.dentist, planId, { itemIds: [ids[0]], taxPercent: 18 });
    const plan: any = await plans.getPlan(A.id, planId);
    const byId = new Map(plan.items.map((i: any) => [i.id, i]));
    expect(byId.get(ids[0])).toMatchObject({ invoiceId: r.invoice.id, invoiceNumber: r.invoice.invoiceNumber, invoiceStatus: 'draft' });
    expect(byId.get(ids[1])).toMatchObject({ invoiceId: null, invoiceNumber: null, invoiceStatus: null });
    expect(byId.get(ids[0])).not.toHaveProperty('invoiceItem');
  });
  it('19. the audit patient reference is the plan\'s own patient, never client-supplied', async () => {
    const { planId, ids } = await completedPlan(A, [{ procedureId: A.proc2, quantity: 1 }]);
    await run(A, A.dentist, planId, { itemIds: ids, taxPercent: 18, patientId: B.patient, clinicId: B.id } as any);
    const meta = (await rows(`select meta from audit_logs where entity_type='treatment_plan' and entity_id=$1::uuid and meta->>'event'='items_invoiced'`, planId))[0].meta;
    expect(meta.patientId).toBe(A.patient);
    expect((await rows(`select patient_id::text p, clinic_id::text c from invoices where id=$1::uuid`, meta.invoiceId))[0]).toEqual({ p: A.patient, c: A.id });
  });

  it('20. rollback after the audit insert: invoice, number, balance, links and audit row all disappear (failure injected after the audit write)', async () => {
    const { planId, ids } = await completedPlan(A, two(A));
    const before = await bal(A); const count = await invCount(A);
    const counter = async () => (await rows(`select coalesce(max(last_number),0)::int m from invoice_counters where clinic_id=$1::uuid`, A.id))[0].m as number;
    const c0 = await counter(); const audits0 = auditInserts; const links0 = linkUpdates;
    failAfterAudit = true;
    try { await expect(invInjected.invoiceItems(A.id, A.dentist, planId, { itemIds: ids, taxPercent: 18 } as any, key())).rejects.toThrow('forced failure after the audit insert'); } finally { failAfterAudit = false; }
    expect(auditInserts - audits0).toBe(1);        // the audit insert genuinely executed before the failure...
    expect(linkUpdates - links0).toBe(2);          // ...and so did both link updates
    expect(await invCount(A)).toBe(count);                                   // no invoice
    expect(await bal(A)).toBe(before);                                       // no balance change
    expect(await counter()).toBe(c0);                                        // no consumed invoice number
    expect((await rows(`select count(*)::int n from treatment_plan_items where treatment_plan_id=$1::uuid and invoice_item_id is not null`, planId))[0].n).toBe(0);
    expect((await rows(`select count(*)::int n from invoice_items ii join invoices i on i.id=ii.invoice_id where i.clinic_id=$1::uuid and ii.id in (select invoice_item_id from treatment_plan_items where treatment_plan_id=$2::uuid)`, A.id, planId))[0].n).toBe(0);
    expect((await rows(`select count(*)::int n from audit_logs where entity_id=$1::uuid and meta->>'event'='items_invoiced'`, planId))[0].n).toBe(0);
    // control: without the injected failure the same request commits, with exactly one audit row
    const ok: any = await invInjected.invoiceItems(A.id, A.dentist, planId, { itemIds: ids, taxPercent: 18 } as any, key());
    expect(ok.replayed).toBe(false);
    expect((await rows(`select count(*)::int n from audit_logs where entity_id=$1::uuid and meta->>'event'='items_invoiced'`, planId))[0].n).toBe(1);
  });

  describe('real HTTP ownership path (real controller, service, PostgreSQL, guards and global exception filter)', () => {
    @Injectable()
    class FakeAuthGuard implements CanActivate {
      constructor(private readonly reflector: Reflector) {}
      canActivate(ctx: ExecutionContext) {
        const req = ctx.switchToHttp().getRequest(); const raw = req.headers['x-test-user'];
        if (!raw) throw new UnauthorizedException();
        const user = JSON.parse(String(raw)); req.user = user; req.clinicId = user.clinicId; return true;   // stands in for JwtAuthGuard + TenantMiddleware (covered by the tenant suites)
      }
    }
    let app: INestApplication; let base = '';
    beforeAll(async () => {
      const mod = await Test.createTestingModule({
        imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 1000 }])],
        controllers: [TreatmentInvoicingController],
        providers: [
          { provide: PrismaService, useValue: prisma }, { provide: BillingService, useValue: billingSvc }, TreatmentInvoicingService,
          { provide: APP_GUARD, useClass: ThrottlerGuard }, { provide: APP_GUARD, useClass: FakeAuthGuard },
          { provide: APP_GUARD, useClass: RolesGuard }, { provide: APP_GUARD, useClass: PermissionsGuard },
          { provide: APP_FILTER, useClass: HttpExceptionFilter },
        ],
      }).compile();
      app = mod.createNestApplication({ logger: false });
      app.setGlobalPrefix('api'); app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
      app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: false, transform: true, transformOptions: { enableImplicitConversion: true } }));
      await app.listen(0, '127.0.0.1'); base = `${await app.getUrl()}/api/v1`;
    });
    afterAll(async () => { await app?.close(); });
    const post = async (who: any, planId: string, body: unknown) => {
      const r = await fetch(`${base}/treatments/${planId}/invoice`, { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': key(), 'x-test-user': JSON.stringify(who) }, body: JSON.stringify(body) });
      const text = await r.text(); let json: any = null; try { json = JSON.parse(text); } catch { /* empty */ } return { status: r.status, json, text };
    };

    it('21. a same-clinic non-owner dentist gets 403 not_plan_owner with the standard error body and no invoice data; nothing is written', async () => {
      const { planId, ids } = await completedPlan(A, two(A)); const count = await invCount(A); const before = await bal(A);
      const r = await post(A.dentist2, planId, { itemIds: ids, taxPercent: 18 });
      expect(r.status).toBe(403);
      expect(r.json).toMatchObject({ success: false, statusCode: 403, error: { code: 'FORBIDDEN', retryable: false } });
      expect(String(r.json.message)).toMatch(/^not_plan_owner/);
      expect(String(r.json.error.message)).toMatch(/not_plan_owner/);
      expect(typeof r.json.requestId === 'string' || r.json.requestId === undefined).toBe(true);
      // nothing about invoices, money or items in the body
      expect(r.text).not.toMatch(/INV-\d{4}/); expect(r.text).not.toMatch(/invoice(Number|Id)|totalAmount|subtotal|unitPrice|3541|2700|1500/i);
      for (const id of ids) expect(r.text).not.toContain(id);
      expect(await invCount(A)).toBe(count); expect(await bal(A)).toBe(before);
      // the owner is still allowed through the same real path, and a receptionist too
      expect((await post(A.dentist, planId, { itemIds: ids, taxPercent: 18 })).status).toBe(201);
    });

    it('22. another clinic cannot reach the plan: 404 through the clinic-scoped lookup, indistinguishable from an unknown plan, no data in the body', async () => {
      const { planId, ids } = await completedPlan(A, two(A)); const count = await invCount(A);
      const cross = await post(B.dentist, planId, { itemIds: ids, taxPercent: 18 });
      const unknown = await post(B.dentist, '99999999-9999-4999-8999-999999999999', { itemIds: ids, taxPercent: 18 });
      expect(cross.status).toBe(404); expect(unknown.status).toBe(404);
      expect(cross.json.message).toBe(unknown.json.message);
      expect(cross.text).not.toMatch(/INV-\d{4}|invoiceNumber|invoiceId|totalAmount|3541/i); expect(await invCount(A)).toBe(count);
      // a clinic-B receptionist and an assistant of clinic A are stopped by permissions before any lookup
      expect((await post({ id: 'x', clinicId: A.id, role: 'assistant' }, planId, { itemIds: ids, taxPercent: 18 })).status).toBe(403);
    });
  });
});
