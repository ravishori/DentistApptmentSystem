/**
 * Unit tests for TreatmentsService (WP-TP-1) against an IN-MEMORY fake of the Prisma calls the service makes.
 * This proves the service's logic (totals, lifecycle, tenant scoping of every lookup, amendment rules, audit rows).
 * It does NOT prove behaviour on PostgreSQL: row locking, generated columns, transactions and rollback are not exercised.
 */
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { TreatmentsService, PLAN_TRANSITIONS, lineAmounts, planTotals } from './treatments.service';
import { STANDARD_PROCEDURES } from './standard-procedures';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const DENT = { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', email: 'd@x', role: 'dentist', clinicId: A, clinicSlug: 'a', clinicName: 'A' } as any;
const DENT2 = { ...DENT, id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' };
const DENT_B = { ...DENT, id: 'ffffffff-ffff-4fff-8fff-ffffffffffff', clinicId: B };

function match(row: any, where: any = {}): boolean {
  return Object.entries(where).every(([k, v]: [string, any]) => {
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      if ('not' in v) return row[k] !== v.not;
      if ('equals' in v) return String(row[k] ?? '').toLowerCase() === String(v.equals).toLowerCase();
      if ('in' in v) return v.in.includes(row[k]);
    }
    return row[k] === v;
  });
}

function makeFake() {
  let n = 0;
  const uid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
  const db: any = { plans: [], items: [], procedures: [], patients: [], appointments: [], audits: [], users: [] };
  const clone = (x: any) => (x ? JSON.parse(JSON.stringify(x)) : x);
  const shape = (p: any, args: any = {}) => {
    if (!p) return null;
    const out = clone(p);
    const inc = args.include ?? {};
    if (inc.items) {
      out.items = db.items.filter((i: any) => i.treatmentPlanId === p.id).sort((a: any, b: any) => a.sortOrder - b.sortOrder).map((i: any) => {
        const c = clone(i);
        if (inc.items.include?.procedure) c.procedure = clone(db.procedures.find((x: any) => x.id === i.procedureId)) ?? null;
        return c;
      });
    }
    if (inc.patient) out.patient = clone(db.patients.find((x: any) => x.id === p.patientId));
    const pick = (row: any, sel: any) => (row && sel ? Object.fromEntries(Object.keys(sel).filter((k) => sel[k]).map((k) => [k, row[k]])) : row);
    if (inc.dentist) out.dentist = pick(clone(db.users.find((x: any) => x.id === p.dentistId)), inc.dentist.select);
    return out;
  };
  const prisma: any = {
    db, uid,
    $transaction: async (fn: any) => fn(prisma),
    $executeRaw: async () => 0,
    $queryRaw: async (_s: any, ...vals: any[]) => {
      if (vals.length === 2) return db.plans.some((p: any) => p.id === vals[0] && p.clinicId === vals[1]) ? [{ id: vals[0] }] : [];
      return [];
    },
    treatmentPlan: {
      findFirst: async (a: any) => shape(db.plans.find((p: any) => match(p, a.where)), a),
      findMany: async (a: any) => db.plans.filter((p: any) => match(p, a.where)).map((p: any) => shape(p, a)),
      create: async ({ data }: any) => {
        const { items, ...rest } = data;
        const plan = { id: uid(), status: 'draft', presentedAt: null, acceptedAt: null, completedAt: null, cancelledAt: null, createdAt: new Date().toISOString(), ...rest };
        db.plans.push(plan);
        for (const i of items?.create ?? []) db.items.push({ id: uid(), treatmentPlanId: plan.id, status: 'planned', completedAt: null, completedApptId: null, invoiceItemId: null, ...i });
        return clone(plan);
      },
      update: async ({ where, data }: any) => { const p = db.plans.find((x: any) => x.id === where.id); Object.assign(p, data); return clone(p); },
    },
    treatmentPlanItem: {
      findMany: async (a: any) => {
        let r = db.items.filter((i: any) => match(i, a.where));
        if (a.orderBy?.sortOrder === 'desc') r = [...r].sort((x: any, y: any) => y.sortOrder - x.sortOrder);
        if (a.take) r = r.slice(0, a.take);
        return clone(r);
      },
      findFirst: async (a: any) => clone(db.items.find((i: any) => match(i, a.where))),
      count: async (a: any) => db.items.filter((i: any) => match(i, a.where)).length,
      create: async ({ data }: any) => { const i = { id: uid(), status: 'planned', completedAt: null, completedApptId: null, invoiceItemId: null, ...data }; db.items.push(i); return clone(i); },
      update: async ({ where, data }: any) => { const i = db.items.find((x: any) => x.id === where.id); Object.assign(i, data); return clone(i); },
      delete: async ({ where }: any) => { db.items.splice(db.items.findIndex((x: any) => x.id === where.id), 1); },
    },
    procedure: {
      findFirst: async (a: any) => clone(db.procedures.find((p: any) => match(p, a.where))),
      findMany: async (a: any) => clone(db.procedures.filter((p: any) => match(p, a.where))),
      create: async ({ data }: any) => { const p = { id: uid(), isActive: true, ...data }; db.procedures.push(p); return clone(p); },
      createMany: async ({ data }: any) => { for (const d of data) db.procedures.push({ id: uid(), isActive: true, ...d }); return { count: data.length }; },
      update: async ({ where, data }: any) => { const p = db.procedures.find((x: any) => x.id === where.id); Object.assign(p, data); return clone(p); },
    },
    patient: { findFirst: async (a: any) => clone(db.patients.find((p: any) => match(p, a.where))) },
    appointment: { findFirst: async (a: any) => clone(db.appointments.find((p: any) => match(p, a.where))) },
    user: { findMany: async (a: any) => clone(db.users.filter((u: any) => match(u, a.where))) },
    auditLog: {
      create: async ({ data }: any) => { const r = { id: BigInt(db.audits.length + 1), occurredAt: new Date(2026, 11, 12, 10, 0, db.audits.length), ...data }; db.audits.push(r); return r; },
      findMany: async (a: any) => db.audits.filter((r: any) => match(r, a.where)).sort((x: any, y: any) => +y.occurredAt - +x.occurredAt),
    },
  };
  // fixtures: one patient and two catalog procedures per clinic
  for (const [clinic, tag] of [[A, 'a'], [B, 'b']] as const) {
    db.patients.push({ id: `p-${tag}`, clinicId: clinic, fullName: `Patient ${tag}`, patientCode: `PT-${tag}` });
    db.procedures.push({ id: `proc-${tag}-1`, clinicId: clinic, code: 'RES-01', name: 'Composite filling', defaultPrice: '1500.50', isActive: true });
    db.procedures.push({ id: `proc-${tag}-2`, clinicId: clinic, code: 'DIA-01', name: 'Consultation', defaultPrice: '300.00', isActive: true });
    db.appointments.push({ id: `appt-${tag}`, clinicId: clinic, patientId: `p-${tag}` });
  }
  db.patients.push({ id: 'p-a2', clinicId: A, fullName: 'Other patient', patientCode: 'PT-a2' });
  db.appointments.push({ id: 'appt-a2', clinicId: A, patientId: 'p-a2' });
  for (const u of [DENT, DENT2, DENT_B]) db.users.push({ id: u.id, clinicId: u.clinicId, fullName: `Dr ${u.id.slice(0, 2)}` });
  return prisma;
}

let prisma: any; let svc: TreatmentsService;
beforeEach(() => { prisma = makeFake(); svc = new TreatmentsService(prisma); });

const newPlan = (items: any[] = [{ procedureId: 'proc-a-1', toothNumber: '26', quantity: 3, discountPct: 10 }], user = DENT) =>
  svc.createPlan(user.clinicId, user, { patientId: user.clinicId === A ? 'p-a' : 'p-b', planTitle: 'Plan', items } as any);
const status = (id: string, s: string, reason?: string, user = DENT) => svc.changeStatus(user.clinicId, user, id, { status: s, reason } as any);
const accepted = async (items?: any[]) => { const p = await newPlan(items); await status(p.id, 'presented'); return status(p.id, 'accepted'); };
const events = (planId: string) => prisma.db.audits.filter((a: any) => a.entityId === planId).map((a: any) => a.meta.event);

describe('money maths (integer paise, half-up)', () => {
  it('line: gross = qty x unit, discount half-up, net = gross - discount', () => {
    expect(lineAmounts(3, '1500.50', '10.00')).toEqual({ gross: 450150, discount: 45015, net: 405135 });
    expect(lineAmounts(1, '0.05', '50')).toEqual({ gross: 5, discount: 2, net: 3 });         // the 2.5-paise NET rounds half-up to 3 (matches the DB generated line_total)
    expect(lineAmounts(1, '0.01', '49.99')).toEqual({ gross: 1, discount: 0, net: 1 });       // 0.4999 rounds down
    expect(lineAmounts(2, '100.00', '0')).toEqual({ gross: 20000, discount: 0, net: 20000 });
  });
  it('plan totals skip cancelled items and reject totals above the column maximum', () => {
    expect(planTotals([{ quantity: 1, unitPrice: '100.00', discountPct: '0' }, { quantity: 1, unitPrice: '50.00', discountPct: '0', status: 'cancelled' }]).gross).toBe(10000);
    expect(() => planTotals(Array.from({ length: 11 }, () => ({ quantity: 1000, unitPrice: '99999999.99', discountPct: '0' })))).toThrow(BadRequestException);
  });
  it('rejects more than two decimals and exponent-form money at the service boundary too', async () => {
    await expect(newPlan([{ description: 'x', unitPrice: 10.005 }])).rejects.toBeInstanceOf(BadRequestException);
    await expect(newPlan([{ description: 'x', unitPrice: 1e-7 }])).rejects.toBeInstanceOf(BadRequestException);
    await expect(newPlan([{ description: 'x', unitPrice: 10, discountPct: 101 }])).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('create plan', () => {
  it('creates a draft from a clinic catalog procedure and recomputes totals on the server', async () => {
    const p = await newPlan();
    expect(p.status).toBe('draft');
    expect(p.dentistId).toBe(DENT.id);
    expect(p.items[0]).toMatchObject({ description: 'Composite filling', unitPrice: '1500.50', quantity: 3, toothNumber: '26', procedureId: 'proc-a-1', lineTotal: '4051.35', status: 'planned' });
    expect(p.totalCost).toBe('4501.50');
    expect(p.totalDiscount).toBe('450.15');
    expect(p.netCost).toBe('4051.35');
    expect(p.progress).toEqual({ completed: 0, total: 1 });
    expect(events(p.id)).toEqual(['plan_created']);
  });
  it('a manual price overrides the catalog default; a manual line needs a description', async () => {
    const p = await newPlan([{ procedureId: 'proc-a-1', unitPrice: 999 }, { description: 'Custom work', unitPrice: 10.5 }]);
    expect(p.items.map((i: any) => i.unitPrice)).toEqual(['999.00', '10.50']);
    await expect(newPlan([{ unitPrice: 10 }])).rejects.toBeInstanceOf(BadRequestException);
  });
  it('surfaces need a tooth', async () => {
    await expect(newPlan([{ procedureId: 'proc-a-1', surfaces: ['M'] }])).rejects.toBeInstanceOf(BadRequestException);
    expect((await newPlan([{ procedureId: 'proc-a-1', toothNumber: '55', surfaces: ['O'] }])).items[0].surfaces).toEqual(['O']);
  });
  it('rejects another clinic\'s patient and another clinic\'s procedure (404) and writes nothing', async () => {
    await expect(svc.createPlan(A, DENT, { patientId: 'p-b', planTitle: 'x', items: [{ description: 'x' }] } as any)).rejects.toBeInstanceOf(NotFoundException);
    await expect(newPlan([{ procedureId: 'proc-b-1' }])).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.db.plans).toHaveLength(0);
  });
  it('an inactive catalog procedure cannot be chosen', async () => {
    prisma.db.procedures.find((p: any) => p.id === 'proc-a-2').isActive = false;
    await expect(newPlan([{ procedureId: 'proc-a-2' }])).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('tenant isolation: every plan route, clinic B user on clinic A data', () => {
  it.each([
    ['getPlan', (p: any, i: any) => svc.getPlan(B, p)],
    ['history', (p: any) => svc.history(B, p)],
    ['updatePlan', (p: any) => svc.updatePlan(B, DENT_B, p, { notes: 'x' } as any)],
    ['changeStatus', (p: any) => svc.changeStatus(B, DENT_B, p, { status: 'presented' } as any)],
    ['addItem', (p: any) => svc.addItem(B, DENT_B, p, { description: 'x' } as any)],
    ['updateItem', (p: any, i: any) => svc.updateItem(B, DENT_B, p, i, { quantity: 2 } as any)],
    ['removeItem', (p: any, i: any) => svc.removeItem(B, DENT_B, p, i)],
    ['completeItem', (p: any, i: any) => svc.completeItem(B, DENT_B, p, i)],
  ])('%s -> 404 and nothing changes', async (_n, fn: any) => {
    const p = await accepted();
    const before = JSON.stringify([prisma.db.plans, prisma.db.items, prisma.db.audits.length]);
    await expect(fn(p.id, p.items[0].id)).rejects.toBeInstanceOf(NotFoundException);
    expect(JSON.stringify([prisma.db.plans, prisma.db.items, prisma.db.audits.length])).toBe(before);
  });
  it('list only returns the caller clinic and an unknown patient filter returns nothing', async () => {
    await newPlan(); await newPlan([{ procedureId: 'proc-b-1' }], DENT_B);
    expect((await svc.listPlans(A, {} as any)).map((p: any) => p.clinicId)).toEqual([A]);
    expect(await svc.listPlans(A, { patientId: 'p-b' } as any)).toEqual([]);
  });
  it('an item id from another plan of the same clinic is not found under this plan', async () => {
    const p1 = await accepted(); const p2 = await newPlan();
    await expect(svc.updateItem(A, DENT, p1.id, p2.items[0].id, { quantity: 2 } as any)).rejects.toBeInstanceOf(NotFoundException);
  });
  it('the plan view never exposes password hashes or other user columns', async () => {
    prisma.db.users[0].passwordHash = 'secret'; const p = await newPlan();
    expect(JSON.stringify(p)).not.toContain('secret');
  });
});

describe('lifecycle', () => {
  it('draft -> presented -> accepted records who accepted and when', async () => {
    const p = await newPlan();
    expect((await status(p.id, 'presented')).presentedAt).toBeTruthy();
    const acc = await status(p.id, 'accepted', 'Verbally agreed in chair');
    expect(acc.status).toBe('accepted'); expect(acc.acceptedAt).toBeTruthy();
    const a = prisma.db.audits.find((x: any) => x.meta.event === 'plan_accepted');
    expect(a).toMatchObject({ userId: DENT.id, clinicId: A, oldData: { status: 'presented' }, newData: { status: 'accepted' } });
    expect(a.meta).toMatchObject({ acceptedByUserId: DENT.id, note: 'Verbally agreed in chair' });
  });
  it('every transition in the table behaves; everything else is 400', async () => {
    const all = ['draft', 'presented', 'accepted', 'in_progress', 'completed', 'cancelled'];
    for (const [from, tos] of Object.entries(PLAN_TRANSITIONS)) {
      for (const to of all) {
        const p = await newPlan(); const row = prisma.db.plans.find((x: any) => x.id === p.id); row.status = from;
        const run = status(p.id, to, 'a valid reason');
        const derived = to === 'in_progress' || to === 'completed';
        if (tos.includes(to as any) && !derived) await expect(run).resolves.toMatchObject({ status: to });
        else await expect(run).rejects.toBeInstanceOf(BadRequestException);
      }
    }
  });
  it('in_progress and completed cannot be set directly', async () => {
    const p = await accepted();
    await expect(status(p.id, 'in_progress')).rejects.toThrow(/automatically/);
    await expect(status(p.id, 'completed')).rejects.toThrow(/automatically/);
  });
  it('cannot present a plan with no items; presented can go back to draft', async () => {
    const p = await newPlan();
    await svc.removeItem(A, DENT, p.id, p.items[0].id);
    await expect(status(p.id, 'presented')).rejects.toThrow(/at least one item/);
    const q = await newPlan(); await status(q.id, 'presented');
    expect((await status(q.id, 'draft')).presentedAt).toBeNull();
  });
  it('cancelling an accepted plan needs a reason; a draft does not', async () => {
    const p = await accepted();
    await expect(status(p.id, 'cancelled')).rejects.toThrow(/reason is required/);
    expect((await status(p.id, 'cancelled', 'Patient declined')).status).toBe('cancelled');
    const d = await newPlan(); expect((await status(d.id, 'cancelled')).cancelledAt).toBeTruthy();
  });
  it('completed and cancelled plans accept no further changes', async () => {
    const p = await accepted(); await svc.completeItem(A, DENT, p.id, p.items[0].id);
    await expect(svc.updatePlan(A, DENT, p.id, { notes: 'x' } as any)).rejects.toThrow(/completed plan cannot be changed/);
    await expect(svc.addItem(A, DENT, p.id, { description: 'x', reason: 'because' } as any)).rejects.toBeInstanceOf(BadRequestException);
    const c = await newPlan(); await status(c.id, 'cancelled');
    await expect(svc.addItem(A, DENT, c.id, { description: 'x' } as any)).rejects.toThrow(/cancelled plan cannot be changed/);
  });
});

describe('accepted-price protection and amendment history', () => {
  it('draft and presented prices change freely, with an audit row holding old and new values', async () => {
    const p = await newPlan();
    const u = await svc.updateItem(A, DENT, p.id, p.items[0].id, { unitPrice: 2000, discountPct: 0 } as any);
    expect(u.totalCost).toBe('6000.00'); expect(u.totalDiscount).toBe('0.00');
    const a = prisma.db.audits.find((x: any) => x.meta.event === 'item_updated');
    expect(a.oldData).toMatchObject({ unitPrice: '1500.50', discountPct: '10.00' });
    expect(a.newData).toMatchObject({ unitPrice: '2000.00', discountPct: '0.00' });
  });
  it.each([
    ['price', { unitPrice: 1400 }], ['discount', { discountPct: 20 }], ['quantity', { quantity: 5 }],
  ])('after acceptance a %s change without a reason is 400 and changes nothing', async (_n, patch) => {
    const p = await accepted(); const before = JSON.stringify(prisma.db.items);
    await expect(svc.updateItem(A, DENT, p.id, p.items[0].id, patch as any)).rejects.toThrow(/reason is required/);
    expect(JSON.stringify(prisma.db.items)).toBe(before);
    await expect(svc.updateItem(A, DENT, p.id, p.items[0].id, { ...patch, reason: '  ' } as any)).rejects.toBeInstanceOf(BadRequestException);
  });
  it('with a reason the amendment applies, totals follow, and the previous values are preserved in history', async () => {
    const p = await accepted();
    const u = await svc.updateItem(A, DENT, p.id, p.items[0].id, { unitPrice: 1400, reason: 'Price match agreed with patient' } as any);
    expect(u.totalCost).toBe('4200.00');
    const a = prisma.db.audits.find((x: any) => x.meta.event === 'item_amended_after_acceptance');
    expect(a).toMatchObject({ userId: DENT.id, oldData: { unitPrice: '1500.50', quantity: 3 }, newData: { unitPrice: '1400.00', quantity: 3 } });
    expect(a.meta.reason).toBe('Price match agreed with patient');
    const h = await svc.history(A, p.id);
    expect(h[0]).toMatchObject({ event: 'item_amended_after_acceptance', reason: 'Price match agreed with patient', userName: expect.stringContaining('Dr') });
    expect(h.map((x: any) => x.event)).toContain('plan_accepted');
  });
  it('a clinical-only edit after acceptance needs no reason; adding or removing items does', async () => {
    const p = await accepted();
    await expect(svc.updateItem(A, DENT, p.id, p.items[0].id, { toothNumber: '27' } as any)).resolves.toBeTruthy();
    await expect(svc.addItem(A, DENT, p.id, { procedureId: 'proc-a-2' } as any)).rejects.toThrow(/reason is required/);
    const added = await svc.addItem(A, DENT, p.id, { procedureId: 'proc-a-2', reason: 'Extra consultation' } as any);
    expect(added.items).toHaveLength(2);
    expect(events(p.id)).toContain('item_added_after_acceptance');
    await expect(svc.removeItem(A, DENT, p.id, added.items[1].id)).rejects.toThrow(/reason is required/);
    const rem = await svc.removeItem(A, DENT, p.id, added.items[1].id, 'Not needed');
    expect(rem.items[1].status).toBe('cancelled');                  // soft-cancelled, history kept
    expect(rem.totalCost).toBe('4501.50');                          // cancelled lines leave the total
    expect(events(p.id)).toContain('item_cancelled_after_acceptance');
  });
  it('changing the catalog price later never re-prices an existing plan', async () => {
    const p = await accepted();
    await svc.updateProcedure(A, 'proc-a-1', { defaultPrice: 9999 } as any);
    expect((await svc.getPlan(A, p.id)).items[0].unitPrice).toBe('1500.50');
  });
});

describe('procedure completion', () => {
  it('records who completed it and when, links the appointment, and derives in_progress then completed', async () => {
    const p = await accepted([{ procedureId: 'proc-a-1' }, { procedureId: 'proc-a-2' }]);
    const one = await svc.completeItem(A, DENT2, p.id, p.items[0].id, 'appt-a');
    expect(one.status).toBe('in_progress'); expect(one.progress).toEqual({ completed: 1, total: 2 });
    expect(one.items[0]).toMatchObject({ status: 'completed', completedApptId: 'appt-a' }); expect(one.items[0].completedAt).toBeTruthy();
    const a = prisma.db.audits.find((x: any) => x.meta.event === 'item_completed');
    expect(a).toMatchObject({ userId: DENT2.id }); expect(a.meta).toMatchObject({ completedByUserId: DENT2.id, itemId: p.items[0].id, appointmentId: 'appt-a' });
    expect(a.meta.completedAt).toBeTruthy();
    const two = await svc.completeItem(A, DENT, p.id, p.items[1].id);
    expect(two.status).toBe('completed'); expect(two.completedAt).toBeTruthy();
    expect(events(p.id).filter((e: string) => e.startsWith('plan_'))).toEqual(expect.arrayContaining(['plan_in_progress', 'plan_completed']));
  });
  it('only an accepted or in-progress plan can have items completed', async () => {
    const p = await newPlan();
    await expect(svc.completeItem(A, DENT, p.id, p.items[0].id)).rejects.toThrow(/accepted plan/);
    await status(p.id, 'presented');
    await expect(svc.completeItem(A, DENT, p.id, p.items[0].id)).rejects.toThrow(/accepted plan/);
  });
  it('a completed item is immutable: update, remove and re-complete are all 400', async () => {
    const p = await accepted([{ procedureId: 'proc-a-1' }, { procedureId: 'proc-a-2' }]);
    const itemId = p.items[0].id; await svc.completeItem(A, DENT, p.id, itemId);
    const before = JSON.stringify(prisma.db.items.find((i: any) => i.id === itemId));
    await expect(svc.updateItem(A, DENT, p.id, itemId, { unitPrice: 1, reason: 'oops' } as any)).rejects.toThrow(/completed item cannot be changed/);
    await expect(svc.removeItem(A, DENT, p.id, itemId, 'oops')).rejects.toThrow(/completed item cannot be removed/);
    await expect(svc.completeItem(A, DENT, p.id, itemId)).rejects.toThrow(/already completed/);
    expect(JSON.stringify(prisma.db.items.find((i: any) => i.id === itemId))).toBe(before);
  });
  it('an appointment of another patient or another clinic is rejected', async () => {
    const p = await accepted();
    await expect(svc.completeItem(A, DENT, p.id, p.items[0].id, 'appt-a2')).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.completeItem(A, DENT, p.id, p.items[0].id, 'appt-b')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.db.items[0].status).toBe('planned');
  });
  it('cancelling the only open item of a part-completed plan completes the plan', async () => {
    const p = await accepted([{ procedureId: 'proc-a-1' }, { procedureId: 'proc-a-2' }]);
    await svc.completeItem(A, DENT, p.id, p.items[0].id);
    const r = await svc.removeItem(A, DENT, p.id, p.items[1].id, 'Patient declined this item');
    expect(r.status).toBe('completed');
  });
});

describe('procedure catalog', () => {
  it('lists only this clinic\'s active procedures', async () => {
    prisma.db.procedures.find((p: any) => p.id === 'proc-a-2').isActive = false;
    expect((await svc.listProcedures(A)).map((p: any) => p.id)).toEqual(['proc-a-1']);
    expect((await svc.listProcedures(A, true)).map((p: any) => p.id).sort()).toEqual(['proc-a-1', 'proc-a-2']);
    expect((await svc.listProcedures(B)).every((p: any) => p.clinicId === B)).toBe(true);
  });
  it('create stores exact prices, and codes are unique per clinic (case-insensitive) but may repeat across clinics', async () => {
    const c = await svc.createProcedure(A, { name: 'Crown', code: 'CRN-1', defaultPrice: 5000.5 } as any);
    expect(c.defaultPrice).toBe('5000.50');
    await expect(svc.createProcedure(A, { name: 'Dup', code: 'crn-1' } as any)).rejects.toBeInstanceOf(ConflictException);
    await expect(svc.createProcedure(B, { name: 'Crown', code: 'CRN-1' } as any)).resolves.toBeTruthy();
    await expect(svc.createProcedure(A, { name: 'Bad', defaultPrice: 1.005 } as any)).rejects.toBeInstanceOf(BadRequestException);
  });
  it('another clinic cannot edit this clinic\'s procedure (404) and nothing changes', async () => {
    await expect(svc.updateProcedure(B, 'proc-a-1', { defaultPrice: 1 } as any)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.db.procedures.find((p: any) => p.id === 'proc-a-1').defaultPrice).toBe('1500.50');
  });
  it('update changes price, deactivates, and rejects an empty patch or a duplicate code', async () => {
    expect((await svc.updateProcedure(A, 'proc-a-1', { defaultPrice: 1600, isActive: false } as any))).toMatchObject({ defaultPrice: '1600.00', isActive: false });
    await expect(svc.updateProcedure(A, 'proc-a-1', {} as any)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.updateProcedure(A, 'proc-a-1', { code: 'DIA-01' } as any)).rejects.toBeInstanceOf(ConflictException);
  });
  it('seed-defaults adds the standard catalog once, skips codes the clinic already has, and never touches another clinic', async () => {
    const bBefore = prisma.db.procedures.filter((p: any) => p.clinicId === B).length;
    const first = await svc.seedDefaults(A);
    expect(first.added).toBe(STANDARD_PROCEDURES.length - 2);          // RES-01 and DIA-01 already existed
    expect(first.skipped).toBe(2);
    expect(await svc.seedDefaults(A)).toEqual({ added: 0, skipped: STANDARD_PROCEDURES.length });
    expect(prisma.db.procedures.filter((p: any) => p.clinicId === B)).toHaveLength(bBefore);
    expect(prisma.db.procedures.filter((p: any) => p.clinicId === A && p.defaultPrice === '0.00').length).toBe(first.added);
  });
  it('the standard catalog has unique codes and no prices of its own', () => {
    expect(new Set(STANDARD_PROCEDURES.map((p) => p.code)).size).toBe(STANDARD_PROCEDURES.length);
    expect(STANDARD_PROCEDURES.length).toBeGreaterThanOrEqual(20);
  });
});
