import { Injectable, NotFoundException, BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthenticatedUser } from '../../common/types/request.types';
import {
  toPaiseStrict, toBasisPoints, mulDivHalfUp, paiseToDecimal, MAX_AMOUNT_PAISE, MoneyError,
} from '../../common/money';
import { TreatmentPlanStatus } from './treatment-plan.entity';
import { STANDARD_PROCEDURES } from './standard-procedures';
import {
  CreateTreatmentPlanDto, UpdateTreatmentPlanDto, UpdatePlanStatusDto, PlanItemFieldsDto, ListPlansQueryDto,
  CreateProcedureDto, UpdateProcedureDto,
} from './dto/treatment-plan.dto';

type Tx = Prisma.TransactionClient;
const S = TreatmentPlanStatus;

/**
 * Lifecycle (WP-TP-1). `in_progress` and `completed` are DERIVED from item completion and cannot be requested directly.
 * Completed and cancelled plans are final.
 */
export const PLAN_TRANSITIONS: Readonly<Record<TreatmentPlanStatus, readonly TreatmentPlanStatus[]>> = {
  [S.DRAFT]:       [S.PRESENTED, S.CANCELLED],
  [S.PRESENTED]:   [S.DRAFT, S.ACCEPTED, S.CANCELLED],
  [S.ACCEPTED]:    [S.CANCELLED],
  [S.IN_PROGRESS]: [S.CANCELLED],
  [S.COMPLETED]:   [],
  [S.CANCELLED]:   [],
};

const PERSON = { select: { id: true, fullName: true } } as const;                 // never include passwordHash etc.
const PATIENT = { select: { id: true, fullName: true, patientCode: true } } as const;
const isOpen = (s: string) => s === S.DRAFT || s === S.PRESENTED;               // prices freely editable
const isAccepted = (s: string) => s === S.ACCEPTED || s === S.IN_PROGRESS;       // prices protected, amendments need a reason

interface Line { quantity: number; unitPrice: unknown; discountPct: unknown; status?: string }

/** Exact line maths in integer paise: gross = qty x unit; NET = gross x (100 - pct)% rounded half-up (identical to the generated column
 *  treatment_plan_items.line_total, proven on PostgreSQL); discount = gross - net. */
export function lineAmounts(quantity: number, unitPrice: unknown, discountPct: unknown) {
  const unit = toPaiseStrict(unitPrice, 'unitPrice');
  const bp = toBasisPoints(discountPct ?? 0, 'discountPct', 100);
  const gross = unit * quantity;
  const net = mulDivHalfUp(gross, 10_000 - bp, 10_000);
  return { gross, discount: gross - net, net };
}

export function planTotals(items: readonly Line[]) {
  let gross = 0; let discount = 0;
  for (const i of items) {
    if (i.status === 'cancelled') continue;
    const l = lineAmounts(i.quantity, i.unitPrice, i.discountPct);
    gross += l.gross; discount += l.discount;
  }
  if (gross > MAX_AMOUNT_PAISE) throw new BadRequestException('Plan total is too large');
  return { gross, discount, net: gross - discount };
}

@Injectable()
export class TreatmentsService {
  constructor(private readonly prisma: PrismaService) {}

  // -- presentation --------------------------------------------------------------------------

  private present(plan: any) {
    const items = (plan.items ?? []).map((i: any) => {
      let lineTotal: string | undefined;
      try { lineTotal = paiseToDecimal(lineAmounts(i.quantity, i.unitPrice, i.discountPct).net); } catch { /* leave undefined */ }
      const { invoiceItem, ...rest } = i;   // R-01: expose only which invoice an item was billed on
      return { ...rest, lineTotal, invoiceId: invoiceItem?.invoice?.id ?? null, invoiceNumber: invoiceItem?.invoice?.invoiceNumber ?? null, invoiceStatus: invoiceItem?.invoice?.status ?? null };
    });
    const live = items.filter((i: any) => i.status !== 'cancelled');
    const done = live.filter((i: any) => i.status === 'completed').length;
    let netCost: string | undefined;
    try { netCost = paiseToDecimal(toPaiseStrict(plan.totalCost) - toPaiseStrict(plan.totalDiscount ?? 0)); } catch { /* ignore */ }
    return { ...plan, items, netCost, progress: { completed: done, total: live.length } };
  }

  // -- helpers -------------------------------------------------------------------------------

  private bad(e: unknown): never {
    if (e instanceof MoneyError) throw new BadRequestException(e.message);
    throw e;
  }

  /** Locks the plan row (clinic-scoped) for the rest of the transaction; 404 when it is not this clinic's. */
  private async lockPlan(tx: Tx, clinicId: string, id: string) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM treatment_plans WHERE id = ${id}::uuid AND clinic_id = ${clinicId}::uuid FOR UPDATE`;
    if (!rows?.length) throw new NotFoundException('Treatment plan not found');
    const plan = await tx.treatmentPlan.findFirst({ where: { id, clinicId } });
    if (!plan) throw new NotFoundException('Treatment plan not found');
    return plan;
  }

  private audit(
    tx: Tx, clinicId: string, userId: string, planId: string, event: string,
    meta: Record<string, unknown> = {}, oldData?: unknown, newData?: unknown, action: 'create' | 'update' = 'update',
  ) {
    return tx.auditLog.create({
      data: {
        clinicId, userId, action, entityType: 'treatment_plan', entityId: planId,
        ...(oldData !== undefined && { oldData: oldData as Prisma.InputJsonValue }),
        ...(newData !== undefined && { newData: newData as Prisma.InputJsonValue }),
        meta: { event, ...meta } as Prisma.InputJsonValue,
      },
    });
  }

  private async recompute(tx: Tx, planId: string) {
    const items = await tx.treatmentPlanItem.findMany({
      where: { treatmentPlanId: planId }, select: { quantity: true, unitPrice: true, discountPct: true, status: true },
    });
    let t: ReturnType<typeof planTotals>;
    try { t = planTotals(items); } catch (e) { return this.bad(e); }
    await tx.treatmentPlan.update({
      where: { id: planId }, data: { totalCost: paiseToDecimal(t.gross), totalDiscount: paiseToDecimal(t.discount) },
    });
    return t;
  }

  private async fullPlan(db: Tx | PrismaService, clinicId: string, id: string) {
    const plan = await db.treatmentPlan.findFirst({
      where: { id, clinicId },
      include: {
        items: { orderBy: { sortOrder: 'asc' }, include: { procedure: { select: { id: true, name: true, code: true, category: true } }, invoiceItem: { select: { invoice: { select: { id: true, invoiceNumber: true, status: true } } } } } },
        patient: PATIENT, dentist: PERSON,
      },
    });
    if (!plan) throw new NotFoundException('Treatment plan not found');
    return this.present(plan);
  }

  /** Resolves one submitted item against this clinic's catalog and validates it. Returns the row data. */
  private async resolveItem(
    tx: Tx, clinicId: string, dto: PlanItemFieldsDto,
    base?: { description: string; unitPrice: unknown; discountPct: unknown; quantity: number; toothNumber: string | null; surfaces: string[]; procedureId: string | null },
  ) {
    let procedure: { id: string; name: string; defaultPrice: unknown } | null = null;
    if (dto.procedureId) {
      procedure = await tx.procedure.findFirst({ where: { id: dto.procedureId, clinicId, isActive: true }, select: { id: true, name: true, defaultPrice: true } });
      if (!procedure) throw new NotFoundException("Procedure not found in this clinic's catalog");
    }
    const description = dto.description ?? (procedure ? procedure.name : base?.description);
    if (!description?.trim()) throw new BadRequestException('Choose a catalog procedure or enter a description');
    const toothNumber = dto.toothNumber ?? base?.toothNumber ?? null;
    const surfaces = dto.surfaces ?? base?.surfaces ?? [];
    if (surfaces.length && !toothNumber) throw new BadRequestException('Surfaces require a tooth number');
    const quantity = dto.quantity ?? base?.quantity ?? 1;
    const unitPrice = dto.unitPrice ?? (procedure ? procedure.defaultPrice : base?.unitPrice) ?? 0;
    const discountPct = dto.discountPct ?? base?.discountPct ?? 0;
    try { lineAmounts(quantity, unitPrice, discountPct); } catch (e) { this.bad(e); }
    return {
      procedureId: procedure?.id ?? base?.procedureId ?? null,
      description: description.trim(), toothNumber, surfaces, quantity,
      unitPrice: paiseToDecimal(toPaiseStrict(unitPrice, 'unitPrice')),
      discountPct: paiseToDecimal(toBasisPoints(discountPct, 'discountPct', 100)),
    };
  }

  private needReason(reason: string | undefined, what: string) {
    if (!reason?.trim()) throw new BadRequestException(`A reason is required to ${what} an accepted plan`);
    return reason.trim();
  }

  private editable(plan: { status: string }) {
    if (plan.status === S.COMPLETED || plan.status === S.CANCELLED) throw new BadRequestException(`A ${plan.status} plan cannot be changed`);
  }

  // -- plans ---------------------------------------------------------------------------------

  async listPlans(clinicId: string, q: ListPlansQueryDto) {
    const plans = await this.prisma.treatmentPlan.findMany({
      where: { clinicId, ...(q.patientId && { patientId: q.patientId }), ...(q.status && { status: q.status as any }) },
      include: { items: { orderBy: { sortOrder: 'asc' } }, patient: PATIENT, dentist: PERSON },
      orderBy: { createdAt: 'desc' }, take: q.limit ?? 50,
    });
    return plans.map((p) => this.present(p));
  }

  getPlan(clinicId: string, id: string) { return this.fullPlan(this.prisma, clinicId, id); }

  async createPlan(clinicId: string, user: AuthenticatedUser, dto: CreateTreatmentPlanDto) {
    const id = await this.prisma.$transaction(async (tx) => {
      const patient = await tx.patient.findFirst({ where: { id: dto.patientId, clinicId }, select: { id: true } });
      if (!patient) throw new NotFoundException('Patient not found');
      const rows: Array<Awaited<ReturnType<TreatmentsService['resolveItem']>> & { sortOrder: number }> = [];
      for (const [idx, item] of dto.items.entries()) rows.push({ ...(await this.resolveItem(tx, clinicId, item)), sortOrder: idx });
      let t: ReturnType<typeof planTotals>;
      try { t = planTotals(rows); } catch (e) { return this.bad(e); }
      const plan = await tx.treatmentPlan.create({
        data: {
          clinicId, patientId: patient.id, dentistId: user.id, planTitle: dto.planTitle.trim(),
          diagnosis: dto.diagnosis, notes: dto.notes,
          totalCost: paiseToDecimal(t.gross), totalDiscount: paiseToDecimal(t.discount),
          items: { create: rows },
        },
      });
      await this.audit(tx, clinicId, user.id, plan.id, 'plan_created', { itemCount: rows.length }, undefined,
        { planTitle: plan.planTitle, totalCost: paiseToDecimal(t.gross), totalDiscount: paiseToDecimal(t.discount) }, 'create');
      return plan.id;
    });
    return this.fullPlan(this.prisma, clinicId, id);
  }

  async updatePlan(clinicId: string, user: AuthenticatedUser, id: string, dto: UpdateTreatmentPlanDto) {
    await this.prisma.$transaction(async (tx) => {
      const plan = await this.lockPlan(tx, clinicId, id);
      this.editable(plan);
      const data: Record<string, unknown> = {};
      for (const k of ['planTitle', 'diagnosis', 'notes'] as const) if (dto[k] !== undefined) data[k] = dto[k];
      if (!Object.keys(data).length) throw new BadRequestException('Nothing to update');
      const oldData: Record<string, unknown> = {};
      for (const k of Object.keys(data)) oldData[k] = (plan as any)[k];
      await tx.treatmentPlan.update({ where: { id }, data });
      await this.audit(tx, clinicId, user.id, id, 'plan_updated', {}, oldData, data);
    });
    return this.fullPlan(this.prisma, clinicId, id);
  }

  async changeStatus(clinicId: string, user: AuthenticatedUser, id: string, dto: UpdatePlanStatusDto) {
    await this.prisma.$transaction(async (tx) => {
      const plan = await this.lockPlan(tx, clinicId, id);
      const from = plan.status as TreatmentPlanStatus;
      const to = dto.status;
      if (to === S.IN_PROGRESS || to === S.COMPLETED) {
        throw new BadRequestException(`Status "${to}" is set automatically as items are completed`);
      }
      if (!PLAN_TRANSITIONS[from]?.includes(to)) throw new BadRequestException(`Cannot change a ${from} plan to ${to}`);
      if (to === S.CANCELLED) {
        // R-01 (D-13, v1.6 section 14.4): a plan with invoiced items is never cancelled and nothing is unlinked or deleted.
        const linked = await tx.treatmentPlanItem.findMany({
          where: { treatmentPlanId: id, invoiceItemId: { not: null } },
          select: { invoiceItem: { select: { invoice: { select: { invoiceNumber: true } } } } },
        });
        if (linked.length) {
          const numbers = [...new Set(linked.map((l) => l.invoiceItem?.invoice?.invoiceNumber).filter((n): n is string => !!n))].sort();
          throw new ConflictException(`plan_has_invoiced_items: ${linked.length} item(s) are invoiced on ${numbers.slice(0, 5).join(', ')}${numbers.length > 5 ? ' and more' : ''}; cancel those invoices first`);
        }
      }
      const now = new Date();
      const data: Record<string, unknown> = { status: to };
      const meta: Record<string, unknown> = { from, to };
      if (to === S.PRESENTED) {
        const live = await tx.treatmentPlanItem.count({ where: { treatmentPlanId: id, status: { not: 'cancelled' } } });
        if (!live) throw new BadRequestException('Add at least one item before presenting the plan');
        data.presentedAt = now;
      }
      if (to === S.DRAFT) data.presentedAt = null;
      if (to === S.ACCEPTED) { data.acceptedAt = now; data.acceptedById = user.id; meta.acceptedByUserId = user.id; if (dto.reason) meta.note = dto.reason.trim(); }
      if (to === S.CANCELLED) {
        if (isAccepted(from)) meta.reason = this.needReason(dto.reason, 'cancel');
        else if (dto.reason) meta.reason = dto.reason.trim();
        data.cancelledAt = now;
      }
      await tx.treatmentPlan.update({ where: { id }, data });
      await this.audit(tx, clinicId, user.id, id, `plan_${to}`, meta, { status: from }, { status: to });
    });
    return this.fullPlan(this.prisma, clinicId, id);
  }

  // -- items ---------------------------------------------------------------------------------

  async addItem(clinicId: string, user: AuthenticatedUser, id: string, dto: PlanItemFieldsDto & { reason?: string }) {
    await this.prisma.$transaction(async (tx) => {
      const plan = await this.lockPlan(tx, clinicId, id);
      this.editable(plan);
      const reason = isAccepted(plan.status) ? this.needReason(dto.reason, 'add an item to') : undefined;
      const row = await this.resolveItem(tx, clinicId, dto);
      const last = await tx.treatmentPlanItem.findMany({ where: { treatmentPlanId: id }, select: { sortOrder: true }, orderBy: { sortOrder: 'desc' }, take: 1 });
      const item = await tx.treatmentPlanItem.create({ data: { ...row, treatmentPlanId: id, sortOrder: (last[0]?.sortOrder ?? -1) + 1 } });
      const t = await this.recompute(tx, id);
      await this.audit(tx, clinicId, user.id, id, isAccepted(plan.status) ? 'item_added_after_acceptance' : 'item_added',
        { itemId: item.id, ...(reason && { reason }), totalCost: paiseToDecimal(t.gross) }, undefined,
        { description: row.description, unitPrice: row.unitPrice, quantity: row.quantity, discountPct: row.discountPct });
    });
    return this.fullPlan(this.prisma, clinicId, id);
  }

  async updateItem(clinicId: string, user: AuthenticatedUser, id: string, itemId: string, dto: PlanItemFieldsDto & { reason?: string }) {
    await this.prisma.$transaction(async (tx) => {
      const plan = await this.lockPlan(tx, clinicId, id);
      this.editable(plan);
      const item = await tx.treatmentPlanItem.findFirst({ where: { id: itemId, treatmentPlanId: id } });
      if (!item) throw new NotFoundException('Plan item not found');
      if (item.status === 'completed') throw new BadRequestException('A completed item cannot be changed');
      if (item.status === 'cancelled') throw new BadRequestException('A cancelled item cannot be changed');
      const row = await this.resolveItem(tx, clinicId, dto, {
        description: item.description, unitPrice: item.unitPrice, discountPct: item.discountPct, quantity: item.quantity,
        toothNumber: item.toothNumber, surfaces: item.surfaces, procedureId: item.procedureId,
      });
      const priceChanged = toPaiseStrict(item.unitPrice) !== toPaiseStrict(row.unitPrice)
        || toBasisPoints(item.discountPct) !== toBasisPoints(row.discountPct) || item.quantity !== row.quantity;
      const amended = isAccepted(plan.status) && priceChanged;
      const reason = amended ? this.needReason(dto.reason, 'change the price, quantity or discount of an item on') : dto.reason?.trim();
      await tx.treatmentPlanItem.update({ where: { id: itemId }, data: row });
      const t = await this.recompute(tx, id);
      const snap = (r: any) => ({
        description: r.description, toothNumber: r.toothNumber, surfaces: r.surfaces, quantity: r.quantity,
        unitPrice: paiseToDecimal(toPaiseStrict(r.unitPrice)), discountPct: paiseToDecimal(toBasisPoints(r.discountPct)),
      });
      await this.audit(tx, clinicId, user.id, id, amended ? 'item_amended_after_acceptance' : 'item_updated',
        { itemId, ...(reason && { reason }), totalCost: paiseToDecimal(t.gross) }, snap(item), snap(row));
    });
    return this.fullPlan(this.prisma, clinicId, id);
  }

  async removeItem(clinicId: string, user: AuthenticatedUser, id: string, itemId: string, reasonIn?: string) {
    await this.prisma.$transaction(async (tx) => {
      // R-01 G-1 / D2: the status settle below updates the plan row a second time in this transaction, which makes PostgreSQL re-check the plan's foreign key to the patient and take a
      // key-share lock on that patient row AFTER the plan lock. Plan invoicing and invoice cancellation lock the patient first (section 7.2), so that order deadlocked. Take the same
      // patient lock FIRST here (FOR KEY SHARE: the weakest mode that conflicts with their FOR UPDATE, and it does not block other plan work). patient_id never changes, so the unlocked read is safe.
      const owner = await tx.treatmentPlan.findFirst({ where: { id, clinicId }, select: { patientId: true } });
      if (!owner) throw new NotFoundException('Treatment plan not found');
      await tx.$queryRaw`SELECT id FROM patients WHERE id = ${owner.patientId}::uuid AND clinic_id = ${clinicId}::uuid FOR KEY SHARE`;
      const plan = await this.lockPlan(tx, clinicId, id);
      this.editable(plan);
      const item = await tx.treatmentPlanItem.findFirst({ where: { id: itemId, treatmentPlanId: id } });
      if (!item) throw new NotFoundException('Plan item not found');
      if (item.status === 'completed') throw new BadRequestException('A completed item cannot be removed');
      if (item.status === 'cancelled') throw new BadRequestException('Item is already cancelled');
      const old = { description: item.description, unitPrice: paiseToDecimal(toPaiseStrict(item.unitPrice)), quantity: item.quantity };
      if (isOpen(plan.status)) {
        await tx.treatmentPlanItem.delete({ where: { id: itemId } });
        const t = await this.recompute(tx, id);
        await this.audit(tx, clinicId, user.id, id, 'item_removed', { itemId, totalCost: paiseToDecimal(t.gross) }, old);
      } else {
        const reason = this.needReason(reasonIn, 'remove an item from');
        await tx.treatmentPlanItem.update({ where: { id: itemId }, data: { status: 'cancelled' } });
        const t = await this.recompute(tx, id);
        await this.audit(tx, clinicId, user.id, id, 'item_cancelled_after_acceptance', { itemId, reason, totalCost: paiseToDecimal(t.gross) }, old);
        await this.settle(tx, clinicId, user.id, id, plan.status);
      }
    });
    return this.fullPlan(this.prisma, clinicId, id);
  }

  async completeItem(clinicId: string, user: AuthenticatedUser, id: string, itemId: string, appointmentId?: string) {
    await this.prisma.$transaction(async (tx) => {
      const plan = await this.lockPlan(tx, clinicId, id);
      if (!isAccepted(plan.status)) throw new BadRequestException('Items can only be completed on an accepted plan');
      const item = await tx.treatmentPlanItem.findFirst({ where: { id: itemId, treatmentPlanId: id } });
      if (!item) throw new NotFoundException('Plan item not found');
      if (item.status === 'completed') throw new BadRequestException('Item is already completed');
      if (item.status === 'cancelled') throw new BadRequestException('A cancelled item cannot be completed');
      if (appointmentId) {
        const appt = await tx.appointment.findFirst({ where: { id: appointmentId, clinicId, patientId: plan.patientId }, select: { id: true } });
        if (!appt) throw new NotFoundException('Appointment not found for this patient');
      }
      const now = new Date();
      await tx.treatmentPlanItem.update({
        where: { id: itemId }, data: { status: 'completed', completedAt: now, completedById: user.id, ...(appointmentId && { completedApptId: appointmentId }) },
      });
      await this.audit(tx, clinicId, user.id, id, 'item_completed',
        { itemId, completedByUserId: user.id, completedAt: now.toISOString(), ...(appointmentId && { appointmentId }) },
        { status: item.status }, { status: 'completed' });
      await this.settle(tx, clinicId, user.id, id, plan.status);
    });
    return this.fullPlan(this.prisma, clinicId, id);
  }

  /** Derives accepted -> in_progress -> completed from the items. */
  private async settle(tx: Tx, clinicId: string, userId: string, id: string, current: string) {
    const items = await tx.treatmentPlanItem.findMany({ where: { treatmentPlanId: id }, select: { status: true } });
    const live = items.filter((i) => i.status !== 'cancelled');
    const done = live.filter((i) => i.status === 'completed').length;
    let next = current;
    if (live.length && done === live.length) next = S.COMPLETED;
    else if (done > 0) next = S.IN_PROGRESS;
    if (next === current) return;
    await tx.treatmentPlan.update({ where: { id }, data: { status: next as any, ...(next === S.COMPLETED && { completedAt: new Date() }) } });
    await this.audit(tx, clinicId, userId, id, `plan_${next}`, { from: current, to: next, derived: true }, { status: current }, { status: next });
  }

  async history(clinicId: string, id: string) {
    const plan = await this.prisma.treatmentPlan.findFirst({ where: { id, clinicId }, select: { id: true } });
    if (!plan) throw new NotFoundException('Treatment plan not found');
    const rows = await this.prisma.auditLog.findMany({
      where: { clinicId, entityType: 'treatment_plan', entityId: id }, orderBy: { occurredAt: 'desc' }, take: 200,
    });
    const ids = Array.from(new Set(rows.map((r) => r.userId).filter((x): x is string => !!x)));
    const users = ids.length ? await this.prisma.user.findMany({ where: { id: { in: ids }, clinicId }, select: { id: true, fullName: true } }) : [];
    const names = new Map(users.map((u) => [u.id, u.fullName]));
    return rows.map((r) => ({
      id: String(r.id), event: (r.meta as any)?.event ?? r.action, occurredAt: r.occurredAt,
      userId: r.userId, userName: r.userId ? names.get(r.userId) ?? null : null,
      reason: (r.meta as any)?.reason ?? (r.meta as any)?.note ?? null, meta: r.meta, oldData: r.oldData, newData: r.newData,
    }));
  }

  // -- catalog -------------------------------------------------------------------------------

  listProcedures(clinicId: string, includeInactive = false) {
    return this.prisma.procedure.findMany({
      where: { clinicId, ...(includeInactive ? {} : { isActive: true }) },
      orderBy: [{ category: 'asc' }, { name: 'asc' }],
    });
  }

  private async codeTaken(db: Tx | PrismaService, clinicId: string, code: string, exceptId?: string) {
    const rows = await db.procedure.findMany({ where: { clinicId, code: { equals: code, mode: 'insensitive' } }, select: { id: true } });
    return rows.some((r) => r.id !== exceptId);
  }

  private price(v: unknown): string {
    try { return paiseToDecimal(toPaiseStrict(v, 'defaultPrice')); } catch (e) { return this.bad(e); }
  }

  async createProcedure(clinicId: string, dto: CreateProcedureDto) {
    if (dto.code && await this.codeTaken(this.prisma, clinicId, dto.code)) throw new ConflictException('A procedure with this code already exists');
    return this.prisma.procedure.create({
      data: {
        clinicId, name: dto.name.trim(), code: dto.code?.trim(), category: dto.category?.trim(), description: dto.description,
        defaultPrice: this.price(dto.defaultPrice ?? 0), durationMins: dto.durationMins ?? 30,
      },
    });
  }

  async updateProcedure(clinicId: string, id: string, dto: UpdateProcedureDto) {
    const existing = await this.prisma.procedure.findFirst({ where: { id, clinicId } });
    if (!existing) throw new NotFoundException('Procedure not found');
    if (dto.code && await this.codeTaken(this.prisma, clinicId, dto.code, id)) throw new ConflictException('A procedure with this code already exists');
    const data: Record<string, unknown> = {};
    for (const k of ['name', 'code', 'category', 'description', 'durationMins', 'isActive'] as const) if (dto[k] !== undefined) data[k] = dto[k];
    if (dto.defaultPrice !== undefined) data.defaultPrice = this.price(dto.defaultPrice);
    if (!Object.keys(data).length) throw new BadRequestException('Nothing to update');
    // Existing plan items keep the price they were created with: catalog edits never re-price a plan.
    return this.prisma.procedure.update({ where: { id }, data });
  }

  /** Idempotent: adds the standard procedures this clinic does not have yet (matched by code). Prices start at 0.00. */
  async seedDefaults(clinicId: string) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'tp-catalog:' + clinicId}))`;   // $executeRaw: the function returns void, which $queryRaw cannot deserialise (found in the browser run)
      const have = await tx.procedure.findMany({ where: { clinicId }, select: { code: true } });
      const codes = new Set(have.map((p) => (p.code ?? '').toLowerCase()));
      const fresh = STANDARD_PROCEDURES.filter((p) => !codes.has(p.code.toLowerCase()));
      if (fresh.length) {
        await tx.procedure.createMany({
          data: fresh.map((p, i) => ({ clinicId, code: p.code, name: p.name, category: p.category, durationMins: p.durationMins, defaultPrice: '0.00', sortOrder: i })),
        });
      }
      return { added: fresh.length, skipped: STANDARD_PROCEDURES.length - fresh.length };
    });
  }
}
