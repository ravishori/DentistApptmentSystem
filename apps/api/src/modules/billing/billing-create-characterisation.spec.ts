/**
 * R-01 Step 1: characterisation of the MANUAL invoice path, `BillingService.create`, captured BEFORE `createInvoiceInTx` was extracted (DE-R01-TDS-001 v1.6
 * section 14.2) and re-run unchanged AFTER. It pins the exact order and arguments of every database call, the numbering query, the patient lock, the
 * balance update, the stored amounts, ownership resolution and the failure and rollback behaviour. A recording fake Prisma stands in for the database
 * (no DB, no network); real concurrency and rollback against PostgreSQL stay with `billing-invoice-create.int.spec.ts`.
 */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { BillingService } from './billing.service';

const CLINIC = 'c0000000-0000-4000-8000-000000000001';
const PATIENT = 'a0000000-0000-4000-8000-000000000001';
const DENTIST = 'd0000000-0000-4000-8000-000000000001';
const OTHER_DENTIST = 'd0000000-0000-4000-8000-000000000002';
const APPT = 'b0000000-0000-4000-8000-000000000001';
const YEAR = new Date().getFullYear();

type Opts = { patientFound?: boolean; lockRows?: number; updateCount?: number; apptDentist?: string | null; dentistFound?: boolean; createFails?: boolean };

function setup(o: Opts = {}) {
  const log: string[] = [];
  const raw: { sql: string; values: any[] }[] = [];
  const state: any = { committed: false, txOpened: 0 };
  const sqlOf = (q: any) => String(q.sql ?? (q.strings || []).join('?'));
  const prisma: any = {
    patient: {
      findFirst: jest.fn(async (a: any) => { log.push('patient.findFirst'); state.found = a; return o.patientFound === false ? null : { id: PATIENT }; }),
      updateMany: jest.fn(async (a: any) => { log.push('patient.updateMany'); state.update = a; return { count: o.updateCount ?? 1 }; }),
    },
    appointment: { findFirst: jest.fn(async (a: any) => { log.push('appointment.findFirst'); state.appt = a; return o.apptDentist === undefined ? null : { dentistId: o.apptDentist }; }) },
    user: { findFirst: jest.fn(async (a: any) => { log.push('user.findFirst'); state.user = a; return o.dentistFound === false ? null : { id: DENTIST }; }) },
    $queryRaw: jest.fn(async (q: any) => {
      const s = sqlOf(q);
      raw.push({ sql: s.replace(/\s+/g, ' ').trim(), values: q.values ?? [] });
      if (s.includes('invoice_counters')) { log.push('counter.upsert'); return [{ last_number: 7 }]; }
      log.push('patient.lock');
      return Array.from({ length: o.lockRows ?? 1 }, () => ({ id: PATIENT }));
    }),
    invoice: { create: jest.fn(async (a: any) => { log.push('invoice.create'); if (o.createFails) throw new Error('boom'); state.created = a; return { id: 'inv-1', ...a.data }; }) },
  };
  // the fake transaction records open/commit/rollback so the characterisation can assert atomic boundaries
  prisma.$transaction = jest.fn(async (cb: any) => {
    state.txOpened++; log.push('tx.begin');
    try { const r = await cb(prisma); state.committed = true; log.push('tx.commit'); return r; } catch (e) { log.push('tx.rollback'); throw e; }
  });
  const svc = new BillingService(prisma, { get: () => undefined } as any, { emit: () => true } as any, {} as any);
  return { svc, prisma, log, raw, state: state as any };
}

const base = (extra: any = {}) => ({ patientId: PATIENT, items: [{ description: 'Filling', toothNumber: '16', quantity: 2, unitPrice: 500, discountPercent: 10 }], taxPercent: 18, ...extra });

describe('BillingService.create (manual invoice) characterisation', () => {
  it('runs patient check, then ONE transaction: patient lock, number allocation, invoice insert, balance bump, in this exact order', async () => {
    const { svc, log, state } = setup();
    await svc.create(CLINIC, base() as any);
    expect(log).toEqual(['patient.findFirst', 'tx.begin', 'patient.lock', 'counter.upsert', 'invoice.create', 'patient.updateMany', 'tx.commit']);
    expect(state.txOpened).toBe(1);
    expect(state.found).toEqual({ where: { id: PATIENT, clinicId: CLINIC } });
  });

  it('locks the patient row clinic-scoped FOR UPDATE and allocates the number with one clinic/year upsert', async () => {
    const { svc, raw } = setup();
    await svc.create(CLINIC, base() as any);
    expect(raw).toHaveLength(2);
    expect(raw[0].sql).toMatch(/^SELECT id FROM patients WHERE id = \?::uuid AND clinic_id = \?::uuid FOR UPDATE$/);
    expect(raw[0].values).toEqual([PATIENT, CLINIC]);
    expect(raw[1].sql).toMatch(/INSERT INTO invoice_counters \(clinic_id, year, last_number\) VALUES \(\?::uuid, \?::smallint, 1\) ON CONFLICT \(clinic_id, year\) DO UPDATE SET last_number = invoice_counters\.last_number \+ 1 RETURNING last_number/);
    expect(raw[1].values).toEqual([CLINIC, YEAR]);
  });

  it('stores the exact invoice header, lines and numbering, and returns the created invoice', async () => {
    const { svc, state } = setup();
    const out: any = await svc.create(CLINIC, base({ notes: 'n', dueDate: '2030-01-15' }) as any);
    const d = state.created.data;
    // line 2 x 500.00 less 10 % = 900.00; tax 18 % = 162.00; total 1062.00; CGST = SGST = 81.00
    expect(d).toMatchObject({
      clinicId: CLINIC, invoiceNumber: `INV-${YEAR}-00007`, patientId: PATIENT, appointmentId: undefined, dentistId: null,
      subtotal: '900.00', discountPercent: '0.00', discountAmount: '0.00', taxPercent: '18.00', taxAmount: '162.00', cgst: '81.00', sgst: '81.00', igst: '0.00',
      totalAmount: '1062.00', paidAmount: '0.00', balanceAmount: '1062.00', notes: 'n', status: 'draft',
    });
    expect(d.invoiceDate).toBeInstanceOf(Date);
    expect(d.dueDate).toEqual(new Date('2030-01-15'));
    expect(d.items.create).toEqual([{ description: 'Filling', toothNumber: '16', quantity: 2, unitPrice: '500.00', discountPercent: '10.00', lineTotal: '900.00' }]);
    expect(state.created.include).toEqual({ items: true, patient: { select: { id: true, fullName: true, phone: true } } });
    expect(out).toMatchObject({ id: 'inv-1', invoiceNumber: `INV-${YEAR}-00007`, totalAmount: '1062.00' });
  });

  it('leaves dueDate undefined when none is supplied', async () => {
    const { svc, state } = setup();
    await svc.create(CLINIC, base() as any);
    expect(state.created.data.dueDate).toBeUndefined();
  });

  it('reserves exactly the invoice total on the patient, clinic-scoped, as the same string', async () => {
    const { svc, state } = setup();
    await svc.create(CLINIC, base() as any);
    expect(state.update).toEqual({ where: { id: PATIENT, clinicId: CLINIC }, data: { outstandingBalance: { increment: '1062.00' } } });
  });

  describe('ownership (O-8 D1)', () => {
    it('manual with no dentist: owner null, no lookups', async () => {
      const { svc, prisma, state } = setup();
      await svc.create(CLINIC, base() as any);
      expect(state.created.data.dentistId).toBeNull();
      expect(prisma.appointment.findFirst).not.toHaveBeenCalled(); expect(prisma.user.findFirst).not.toHaveBeenCalled();
    });
    it('appointment-linked: same clinic AND patient, the appointment supplies the dentist, appointmentId is stored', async () => {
      const { svc, state } = setup({ apptDentist: DENTIST });
      await svc.create(CLINIC, base({ appointmentId: APPT }) as any);
      expect(state.appt).toEqual({ where: { id: APPT, clinicId: CLINIC, patientId: PATIENT }, select: { dentistId: true } });
      expect(state.created.data).toMatchObject({ appointmentId: APPT, dentistId: DENTIST });
    });
    it('appointment not found: 404 before any transaction', async () => {
      const { svc, prisma } = setup();
      await expect(svc.create(CLINIC, base({ appointmentId: APPT }) as any)).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
    it('appointment plus a different dentistId: 400 before any transaction', async () => {
      const { svc, prisma } = setup({ apptDentist: DENTIST });
      await expect(svc.create(CLINIC, base({ appointmentId: APPT, dentistId: OTHER_DENTIST }) as any)).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
    it('appointment plus the matching dentistId is accepted', async () => {
      const { svc, state } = setup({ apptDentist: DENTIST });
      await svc.create(CLINIC, base({ appointmentId: APPT, dentistId: DENTIST }) as any);
      expect(state.created.data.dentistId).toBe(DENTIST);
    });
    it('explicit dentistId: validated as an active dentist or clinic_admin of this clinic, then used as owner', async () => {
      const { svc, state } = setup();
      await svc.create(CLINIC, base({ dentistId: DENTIST }) as any);
      expect(state.user).toEqual({ where: { id: DENTIST, clinicId: CLINIC, isActive: true, role: { in: ['dentist', 'clinic_admin'] } }, select: { id: true } });
      expect(state.created.data.dentistId).toBe(DENTIST);
    });
    it('explicit dentistId not valid in this clinic: 404 before any transaction', async () => {
      const { svc, prisma } = setup({ dentistFound: false });
      await expect(svc.create(CLINIC, base({ dentistId: DENTIST }) as any)).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('failure and rollback', () => {
    it('unknown or other-clinic patient: 404 and no transaction, no numbering', async () => {
      const { svc, prisma, raw } = setup({ patientFound: false });
      await expect(svc.create(CLINIC, base() as any)).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.$transaction).not.toHaveBeenCalled(); expect(raw).toHaveLength(0);
    });
    it('patient vanished between check and lock: 404, rolled back, no number allocated, no invoice', async () => {
      const { svc, log, raw } = setup({ lockRows: 0 });
      await expect(svc.create(CLINIC, base() as any)).rejects.toBeInstanceOf(NotFoundException);
      expect(log).toEqual(['patient.findFirst', 'tx.begin', 'patient.lock', 'tx.rollback']);
      expect(raw).toHaveLength(1);
    });
    it('invoice insert failure rolls back the whole transaction after the number was drawn; no balance change', async () => {
      const { svc, log } = setup({ createFails: true });
      await expect(svc.create(CLINIC, base() as any)).rejects.toThrow('boom');
      expect(log).toEqual(['patient.findFirst', 'tx.begin', 'patient.lock', 'counter.upsert', 'invoice.create', 'tx.rollback']);
    });
    it('balance update touching no row: 404 and the whole transaction (invoice and number) rolls back', async () => {
      const { svc, log } = setup({ updateCount: 0 });
      await expect(svc.create(CLINIC, base() as any)).rejects.toBeInstanceOf(NotFoundException);
      expect(log).toEqual(['patient.findFirst', 'tx.begin', 'patient.lock', 'counter.upsert', 'invoice.create', 'patient.updateMany', 'tx.rollback']);
    });
    it('invalid money input: 400 before any database call except the patient check', async () => {
      const { svc, log } = setup();
      await expect(svc.create(CLINIC, base({ taxPercent: undefined }) as any)).rejects.toBeInstanceOf(BadRequestException);
      expect(log).toEqual(['patient.findFirst']);
    });
  });
});
