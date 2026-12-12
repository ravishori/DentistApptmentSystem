/**
 * WP-BILL-2A/2B on a REAL PostgreSQL (disposable, port 55432, built from the migration folders): atomic invoice creation, per-clinic/per-year
 * numbering from invoice_counters, concurrency and rollback. Skipped unless TEST_DATABASE_URL is set; the shared guard refuses anything that is
 * not a local disposable database. Each test creates its own synthetic clinics and deletes them afterwards (FK cascade). Run with the DB harness:
 *   npm run test:api:db -- src/modules/billing/billing-invoice-create
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { PrismaClient } from '@prisma/client';
import { NotFoundException } from '@nestjs/common';
import { BillingLedgerService } from './billing-ledger.service';
import { BillingService } from './billing.service';
import { assertTarget, assertServerIdentity, describeTargetGuard } from '../../test-support/disposable-db';

jest.setTimeout(90_000);
const url = process.env.TEST_DATABASE_URL;
if (url) assertTarget(url);
describeTargetGuard();
const d = url ? describe : describe.skip;
const YEAR = new Date().getFullYear();
const inv = (n: number) => `INV-${YEAR}-${String(n).padStart(5, '0')}`;
const ITEMS = [{ description: 'Scaling', quantity: 1, unitPrice: 1000 }];   // 1000 + 18 % GST = 1180.00

d('invoice creation (real PostgreSQL)', () => {
  let prisma: PrismaClient; let billing: BillingService; let ledger: BillingLedgerService;
  const clinics: string[] = []; let seq = 0;

  const build = (p: any) => new BillingService(p, { get: () => undefined } as any, { emit: () => true } as any, new BillingLedgerService(p));

  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url } } });
    await assertServerIdentity(prisma);
    const t: any[] = await prisma.$queryRawUnsafe("select count(*)::int as n from pg_trigger where tgname='trg_payments_sync_invoice' and not tgisinternal");
    if (t[0].n > 0) throw new Error('database still has trg_payments_sync_invoice: not a fully migrated schema');
    ledger = new BillingLedgerService(prisma as any);
    billing = build(prisma);
  });
  afterAll(async () => {
    if (!prisma) return;
    for (const c of clinics) await prisma.clinic.deleteMany({ where: { id: c } });
    await prisma.$disconnect();
  });

  async function world() {
    const sfx = `${Date.now()}-${++seq}`;
    const clinic = await prisma.clinic.create({ data: { name: 'ic', slug: `ic-${sfx}`, email: `ic-${sfx}@ic.test` } as any });
    clinics.push(clinic.id);
    const patient = await prisma.patient.create({ data: { clinicId: clinic.id, patientCode: `IC-${sfx}`, fullName: 'Invoice Pt', phone: '+919800000008' } as any });
    const outstanding = async () => (await prisma.patient.findUniqueOrThrow({ where: { id: patient.id } })).outstandingBalance.toFixed(2);   // Decimal -> exact 2-dp string
    const create = (svc: BillingService = billing) => svc.create(clinic.id, { patientId: patient.id, items: ITEMS, taxPercent: 18 } as any);
    const counter = (c = clinic.id) => prisma.invoiceCounter.findUnique({ where: { clinicId_year: { clinicId: c, year: YEAR } } });
    /** Invariant: patient outstanding == sum(balance) of the patient's non-cancelled invoices. */
    const expectConsistent = async () => {
      const rows = await prisma.invoice.findMany({ where: { patientId: patient.id, status: { not: 'cancelled' } } });
      const sum = rows.reduce((s, r) => s + Math.round(Number(r.balanceAmount) * 100), 0);
      expect(Math.round(Number(await outstanding()) * 100)).toBe(sum);
    };
    return { clinic, patient, outstanding, create, counter, expectConsistent };
  }

  it('schema: invoice_counters exists with PK (clinic, year); patients_balance_nonneg and inv_clinic_number_unique are present', async () => {
    const r: any[] = await prisma.$queryRawUnsafe(`select conname from pg_constraint where conname in ('patients_balance_nonneg','inv_clinic_number_unique') or (conrelid='invoice_counters'::regclass and contype='p')`);
    expect(r.map((x) => x.conname).sort()).toEqual(['inv_clinic_number_unique', 'invoice_counters_pkey', 'patients_balance_nonneg']);
  });

  it('creates header + items + patient balance + number together; money is exact NUMERIC(12,2)', async () => {
    const w = await world();
    const i: any = await w.create();
    expect(i.invoiceNumber).toBe(inv(1));
    expect(i.totalAmount.toFixed(2)).toBe('1180.00'); expect(i.balanceAmount.toFixed(2)).toBe('1180.00'); expect(i.cgst.toFixed(2)).toBe('90.00'); expect(i.sgst.toFixed(2)).toBe('90.00');
    expect(i.items).toHaveLength(1); expect(i.items[0].lineTotal.toFixed(2)).toBe('1000.00');
    expect(await w.outstanding()).toBe('1180.00');
    expect((await w.counter())?.lastNumber).toBe(1);
    await w.expectConsistent();
  });

  it('two simultaneous creations in the same clinic get different, consecutive numbers (and 12 in parallel stay unique and gap-free)', async () => {
    const w = await world();
    const [a, b]: any[] = await Promise.all([w.create(), w.create()]);
    expect(new Set([a.invoiceNumber, b.invoiceNumber]).size).toBe(2);
    const rest: any[] = await Promise.all(Array.from({ length: 10 }, () => w.create()));
    const nums = [a, b, ...rest].map((x) => x.invoiceNumber).sort();
    expect(nums).toEqual(Array.from({ length: 12 }, (_, k) => inv(k + 1)));
    expect(await prisma.invoice.count({ where: { clinicId: w.clinic.id } })).toBe(12);
    expect(await prisma.invoiceItem.count({ where: { invoiceId: { in: nums.length ? (await prisma.invoice.findMany({ where: { clinicId: w.clinic.id }, select: { id: true } })).map((x) => x.id) : [] } } })).toBe(12);
    expect(await w.outstanding()).toBe((12 * 1180).toFixed(2));
    expect((await w.counter())?.lastNumber).toBe(12);
    await w.expectConsistent();
  });

  it('different clinics number independently, concurrently: each starts at 00001 and neither blocks the other', async () => {
    const a = await world(); const b = await world();
    const all: any[] = await Promise.all([a.create(), b.create(), a.create(), b.create(), a.create(), b.create()]);
    const byClinic = (c: string) => all.filter((x) => x.clinicId === c).map((x) => x.invoiceNumber).sort();
    expect(byClinic(a.clinic.id)).toEqual([inv(1), inv(2), inv(3)]);
    expect(byClinic(b.clinic.id)).toEqual([inv(1), inv(2), inv(3)]);
    expect((await a.counter())?.lastNumber).toBe(3); expect((await b.counter())?.lastNumber).toBe(3);
  });

  it('annual sequence: a different year has its own counter starting at 1 (rows are independent per (clinic, year))', async () => {
    const w = await world();
    await w.create();
    await prisma.invoiceCounter.create({ data: { clinicId: w.clinic.id, year: YEAR - 1, lastNumber: 41 } });
    expect((await w.counter())?.lastNumber).toBe(1);
    expect((await w.create() as any).invoiceNumber).toBe(inv(2));
    expect((await prisma.invoiceCounter.findUnique({ where: { clinicId_year: { clinicId: w.clinic.id, year: YEAR - 1 } } }))?.lastNumber).toBe(41);
  });

  it('migration seed: continues after the highest existing INV-YYYY-NNNNN per clinic/year, ignores other formats', async () => {
    const w = await world();
    for (const number of [inv(3), inv(7), 'LEGACY-9', `INV-${YEAR - 1}-00012`]) {
      await prisma.invoice.create({ data: { clinicId: w.clinic.id, patientId: w.patient.id, invoiceNumber: number, subtotal: 0, totalAmount: 0, balanceAmount: 0 } as any });
    }
    const sql = readFileSync(join(__dirname, '../../../../../database/migrations/20261212140000_invoice_counters/migration.sql'), 'utf8').replace(/\r/g, '');
    const seed = sql.slice(sql.indexOf('INSERT INTO invoice_counters')).replace(/;\s*$/, '');
    await prisma.$executeRawUnsafe(seed);
    expect((await w.counter())?.lastNumber).toBe(7);
    expect((await prisma.invoiceCounter.findUnique({ where: { clinicId_year: { clinicId: w.clinic.id, year: YEAR - 1 } } }))?.lastNumber).toBe(12);
    expect(((await w.create()) as any).invoiceNumber).toBe(inv(8));
    await prisma.$executeRawUnsafe(seed);   // idempotent: running it again changes nothing
    expect((await w.counter())?.lastNumber).toBe(8);
  });

  it('failure during creation (after number allocation, invoice insert and balance update): nothing persists and the number is NOT consumed', async () => {
    const w = await world();
    await w.create();                                           // number 1, balance 1180
    const failing: any = new Proxy(prisma, {
      get: (t: any, p: string) => p !== '$transaction' ? t[p]
        : (cb: any, o?: any) => t.$transaction((tx: any) => cb(new Proxy(tx, {
          get: (tt: any, pp: string) => pp !== 'patient' ? tt[pp]
            : new Proxy(tt.patient, { get: (x: any, m: string) => (m === 'updateMany' ? async () => { throw new Error('boom after invoice insert'); } : x[m]) }),
        })), o),
    });
    await expect(w.create(build(failing))).rejects.toThrow('boom after invoice insert');
    expect(await prisma.invoice.count({ where: { clinicId: w.clinic.id } })).toBe(1);
    expect(await prisma.invoiceItem.count({ where: { invoice: { clinicId: w.clinic.id } } })).toBe(1);
    expect(await w.outstanding()).toBe('1180.00');
    expect((await w.counter())?.lastNumber).toBe(1);            // counter increment rolled back with everything else
    expect(((await w.create()) as any).invoiceNumber).toBe(inv(2));   // no gap, no reuse
    await w.expectConsistent();
  });

  it('a DB-level failure (unique number clash) rolls back header, items, counter and balance', async () => {
    const w = await world();
    await prisma.invoice.create({ data: { clinicId: w.clinic.id, patientId: w.patient.id, invoiceNumber: inv(1), subtotal: 0, totalAmount: 0, balanceAmount: 0 } as any });
    await expect(w.create()).rejects.toThrow();                  // counter hands out 00001, which already exists: unique constraint, not a silent duplicate
    expect(await prisma.invoice.count({ where: { clinicId: w.clinic.id } })).toBe(1);
    expect((await w.counter())).toBeNull();
    expect(await w.outstanding()).toBe('0.00');
  });

  it('tenant isolation: a patient of another clinic cannot be invoiced; nothing is written and no number is consumed', async () => {
    const a = await world(); const b = await world();
    await expect(billing.create(a.clinic.id, { patientId: b.patient.id, items: ITEMS, taxPercent: 18 } as any)).rejects.toBeInstanceOf(NotFoundException);
    expect(await prisma.invoice.count({ where: { clinicId: a.clinic.id } })).toBe(0);
    expect(await prisma.invoice.count({ where: { patientId: b.patient.id } })).toBe(0);
    expect(await a.counter()).toBeNull(); expect(await b.counter()).toBeNull();
    expect(await b.outstanding()).toBe('0.00');
  });

  it('concurrent creations and payments on the same patient keep balance == sum of invoice balances (no deadlock)', async () => {
    const w = await world();
    const first: any[] = await Promise.all(Array.from({ length: 4 }, () => w.create()));
    await prisma.invoice.updateMany({ where: { clinicId: w.clinic.id }, data: { status: 'sent' } });   // drafts cannot be paid (ledger rule)
    const pays = first.map((i) => ledger.recordPayment({ clinicId: w.clinic.id, invoiceId: i.id, source: 'manual', amount: 500, method: 'cash' } as any));
    const creates = Array.from({ length: 4 }, () => w.create());
    await Promise.all([...pays, ...creates]);
    expect(await prisma.invoice.count({ where: { clinicId: w.clinic.id } })).toBe(8);
    expect(await w.outstanding()).toBe((8 * 1180 - 4 * 500).toFixed(2));
    await w.expectConsistent();
  });

  it('manual payment retry: the same transaction reference is recorded once (sequential and 6x concurrent); different references and refless cash are separate payments', async () => {
    const w = await world();
    const i: any = await w.create();
    await prisma.invoice.updateMany({ where: { id: i.id }, data: { status: 'sent' } });
    const pay = (ref?: string, amount = 100) => billing.recordManualPayment(w.clinic.id, i.id, { amount, method: 'upi', transactionRef: ref } as any);
    const first: any = await pay('UPI-1');
    expect(first.success).toBe(true); expect(first.duplicate).toBeUndefined();
    const again: any = await pay('UPI-1');
    expect(again.duplicate).toBe(true);
    await Promise.all(Array.from({ length: 6 }, () => pay('UPI-1')));
    expect(await prisma.payment.count({ where: { invoiceId: i.id } })).toBe(1);
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: i.id } })).paidAmount.toFixed(2)).toBe('100.00');
    await pay('UPI-2'); await pay(undefined); await pay(undefined);       // a new reference and two reference-less payments are all genuine
    expect(await prisma.payment.count({ where: { invoiceId: i.id } })).toBe(4);
    expect(await w.outstanding()).toBe((1180 - 400).toFixed(2));
    await w.expectConsistent();
  });

  it('manual payment retry with the same reference on ANOTHER clinic or invoice is not treated as a duplicate (scoped to clinic + invoice)', async () => {
    const a = await world(); const b = await world();
    const ia: any = await a.create(); const ib: any = await b.create();
    await prisma.invoice.updateMany({ where: { id: { in: [ia.id, ib.id] } }, data: { status: 'sent' } });
    await billing.recordManualPayment(a.clinic.id, ia.id, { amount: 50, method: 'upi', transactionRef: 'SHARED' } as any);
    const r: any = await billing.recordManualPayment(b.clinic.id, ib.id, { amount: 50, method: 'upi', transactionRef: 'SHARED' } as any);
    expect(r.duplicate).toBeUndefined();
    expect(await prisma.payment.count({ where: { invoiceId: { in: [ia.id, ib.id] } } })).toBe(2);
  });

  it('failure during payment processing: a failing insert after the lock leaves invoice, payment rows and patient balance unchanged', async () => {
    const w = await world();
    const i: any = await w.create();
    await prisma.invoice.updateMany({ where: { id: i.id }, data: { status: 'sent' } });
    const bad = new BillingLedgerService(new Proxy(prisma, {
      get: (t: any, p: string) => p !== '$transaction' ? t[p]
        : (cb: any, o?: any) => t.$transaction((tx: any) => cb(new Proxy(tx, {
          get: (tt: any, pp: string) => pp !== 'patient' ? tt[pp]
            : new Proxy(tt.patient, { get: (x: any, m: string) => (m === 'update' || m === 'updateMany' ? async () => { throw new Error('boom in payment'); } : x[m]) }),
        })), o),
    }) as any);
    await expect(bad.recordPayment({ clinicId: w.clinic.id, invoiceId: i.id, source: 'manual', amount: 300, method: 'cash' } as any)).rejects.toThrow('boom in payment');
    expect(await prisma.payment.count({ where: { invoiceId: i.id } })).toBe(0);
    const row = await prisma.invoice.findUniqueOrThrow({ where: { id: i.id } });
    expect(row.paidAmount.toFixed(2)).toBe('0.00'); expect(row.balanceAmount.toFixed(2)).toBe('1180.00');
    expect(await w.outstanding()).toBe('1180.00');
    await w.expectConsistent();
  });

  it('Idempotency-Key: 6 concurrent requests with one key record ONE cash payment; a replay returns the original', async () => {
    const w = await world();
    const i: any = await w.create();
    await prisma.invoice.updateMany({ where: { id: i.id }, data: { status: 'sent' } });
    const pay = (key?: string, amount = 100) => billing.recordManualPayment(w.clinic.id, i.id, { amount, method: 'cash' } as any, undefined, key);
    const rs: any[] = await Promise.all(Array.from({ length: 6 }, () => pay('key-same-0001')));
    expect(rs.filter((r) => r.duplicate).length).toBe(5);
    expect(await prisma.payment.count({ where: { invoiceId: i.id } })).toBe(1);
    expect((await prisma.payment.findFirstOrThrow({ where: { invoiceId: i.id } })).idempotencyKey).toBe('key-same-0001');
    expect((await pay('key-same-0001') as any).duplicate).toBe(true);
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: i.id } })).paidAmount.toFixed(2)).toBe('100.00');
    expect(await w.outstanding()).toBe((1180 - 100).toFixed(2));
    await w.expectConsistent();
  });

  it('Idempotency-Key: different keys (and no key) record genuine equal cash payments separately', async () => {
    const w = await world();
    const i: any = await w.create();
    await prisma.invoice.updateMany({ where: { id: i.id }, data: { status: 'sent' } });
    const pay = (key?: string) => billing.recordManualPayment(w.clinic.id, i.id, { amount: 100, method: 'cash' } as any, undefined, key);
    await Promise.all([pay('key-cash-0001'), pay('key-cash-0002'), pay('key-cash-0003'), pay(undefined), pay(undefined)]);
    expect(await prisma.payment.count({ where: { invoiceId: i.id } })).toBe(5);
    expect(await w.outstanding()).toBe((1180 - 500).toFixed(2));
    await w.expectConsistent();
  });

  it('Idempotency-Key reused for a different amount, method or invoice is rejected with 409 and records nothing; the same key in ANOTHER clinic is independent', async () => {
    const a = await world(); const b = await world();
    const i1: any = await a.create(); const i2: any = await a.create(); const ib: any = await b.create();
    await prisma.invoice.updateMany({ where: { id: { in: [i1.id, i2.id, ib.id] } }, data: { status: 'sent' } });
    await billing.recordManualPayment(a.clinic.id, i1.id, { amount: 100, method: 'cash' } as any, undefined, 'key-clash-001');
    for (const [inv, dto] of [[i1.id, { amount: 200, method: 'cash' }], [i1.id, { amount: 100, method: 'upi' }], [i2.id, { amount: 100, method: 'cash' }]] as any[]) {
      await expect(billing.recordManualPayment(a.clinic.id, inv, dto, undefined, 'key-clash-001')).rejects.toMatchObject({ status: 409 });
    }
    expect(await prisma.payment.count({ where: { invoiceId: { in: [i1.id, i2.id] } } })).toBe(1);
    const r: any = await billing.recordManualPayment(b.clinic.id, ib.id, { amount: 100, method: 'cash' } as any, undefined, 'key-clash-001');
    expect(r.duplicate).toBeUndefined();
    expect(await prisma.payment.count({ where: { invoiceId: ib.id } })).toBe(1);
  });

  it('Idempotency-Key racing on TWO invoices at once: exactly one payment is recorded, the loser is a 409 (never a 500), and balances stay consistent', async () => {
    const w = await world();
    const i1: any = await w.create(); const i2: any = await w.create();
    await prisma.invoice.updateMany({ where: { id: { in: [i1.id, i2.id] } }, data: { status: 'sent' } });
    const settled = await Promise.allSettled([i1, i2, i1, i2, i1, i2].map((i) => billing.recordManualPayment(w.clinic.id, i.id, { amount: 100, method: 'cash' } as any, undefined, 'key-race-0001')));
    const ok = settled.filter((r) => r.status === 'fulfilled');
    const bad = settled.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(ok.length).toBeGreaterThanOrEqual(1);
    for (const r of bad) expect(r.reason?.status).toBe(409);            // ConflictException only: no raw P2002, no 500
    expect(await prisma.payment.count({ where: { clinicId: w.clinic.id, idempotencyKey: 'key-race-0001' } })).toBe(1);
    await w.expectConsistent();
  });
});
