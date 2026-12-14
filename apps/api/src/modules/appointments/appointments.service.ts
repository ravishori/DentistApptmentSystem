import {
  Injectable, NotFoundException, BadRequestException, ConflictException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { PrismaService } from '../../prisma/prisma.service';
import { CacheService } from '../../cache/cache.service';
import { BookAppointmentDto } from './dto/book-appointment.dto';
import {
  UpdateAppointmentStatusDto,
  RescheduleAppointmentDto,
} from './dto/update-appointment.dto';
import { FilterAppointmentsDto } from './dto/filter-appointments.dto';
import { AppointmentStatus, Prisma } from '@prisma/client';
import dayjs from 'dayjs';
import { SchedulingActor, assertOwnsDentist, appointmentOwnerScope, bookingResponse } from '../clinic-management/scheduling-privacy';

// ── Prisma include shape reused across queries ─────────────────────────────
const APPOINTMENT_INCLUDE = {
  patient: {
    select: {
      id: true, fullName: true, phone: true, patientCode: true, waOptIn: true,
    },
  },
  dentist: { select: { id: true, fullName: true, specialization: true } },
  clinic:  { select: { id: true, name: true } },
  slot:    { select: { id: true, startTime: true, endTime: true } },
} satisfies Prisma.AppointmentInclude;

/** `HH:MM` -> `HH:MM:SS` (the canonical stored form); already-long values pass through. */
const hms = (t: string): string => (t.length === 5 ? `${t}:00` : t);
/** Both spellings, so a legacy slot stored as HH:MM is still found; the canonical form is HH:MM:SS. */
const timeIn = (t: string) => ({ in: [hms(t).slice(0, 5), hms(t)] });
/** `YYYY-MM-DD` that is a real calendar day, as a UTC-midnight Date (the `slot_date` column is a DATE). */
function parseDay(day: string): Date {
  const d = new Date(`${day}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(+d) || d.toISOString().slice(0, 10) !== day) {
    throw new BadRequestException('date must be a valid YYYY-MM-DD date');
  }
  return d;
}

@Injectable()
export class AppointmentsService {
  constructor(
    private readonly prisma:  PrismaService,
    private readonly cache:   CacheService,
    private readonly emitter: EventEmitter2,
  ) {}

  // ── List / filter ─────────────────────────────────────────────────────────

  async findAll(clinicId: string, filters: FilterAppointmentsDto, actor: SchedulingActor) {
    const ownerScope = appointmentOwnerScope(actor);   // fail closed; a dentist is confined to their own appointments in the query itself
    const {
      date, startDate, endDate, dentistId,
      patientId, status, type, page = 1, limit = 20,
    } = filters;

    const where: Prisma.AppointmentWhereInput = {
      clinicId,
      ...(date      && { appointmentDate: new Date(date) }),
      ...(startDate && { appointmentDate: { gte: new Date(startDate) } }),
      ...(endDate   && { appointmentDate: { lte: new Date(endDate) } }),
      ...(startDate && endDate && {
        appointmentDate: { gte: new Date(startDate), lte: new Date(endDate) },
      }),
      ...(dentistId && { dentistId }),
      ...(patientId && { patientId }),
      ...(status    && { status }),
      ...(type      && { type }),
      ...ownerScope,   // LAST: overrides any client-supplied dentistId for a dentist
    };

    const skip = (page - 1) * limit;

    const [items, total] = await Promise.all([
      this.prisma.appointment.findMany({
        where,
        include:  APPOINTMENT_INCLUDE,
        orderBy:  [{ appointmentDate: 'asc' }, { startTime: 'asc' }],
        skip,
        take: limit,
      }),
      this.prisma.appointment.count({ where }),
    ]);

    return {
      items,
      total,
      page,
      limit,
      pages: Math.ceil(total / limit),
    };
  }

  // ── Single appointment ────────────────────────────────────────────────────

  async findOne(clinicId: string, id: string, actor: SchedulingActor) {
    const appt = await this.prisma.appointment.findFirst({
      where:   { id, clinicId, ...appointmentOwnerScope(actor) },   // not the dentist's own -> 404, indistinguishable from absent
      include: {
        ...APPOINTMENT_INCLUDE,
        treatments: {
          include: { procedure: { select: { name: true, code: true } } },
        },
        invoice: {
          select: { id: true, invoiceNumber: true, status: true, totalAmount: true },
        },
      },
    });

    if (!appt) throw new NotFoundException('Appointment not found');
    return appt;
  }

  // ── Book ─────────────────────────────────────────────────────────────────

  async book(clinicId: string, actor: SchedulingActor, dto: BookAppointmentDto) {
    // R2-01b: a dentist books only into their own slots (403); checked before any database access.
    assertOwnsDentist(actor, dto.dentistId);
    const bookedByUserId = actor.id;
    // 1. Validate patient belongs to clinic
    const patient = await this.prisma.patient.findFirst({
      where: { id: dto.patientId, clinicId },
    });
    if (!patient) throw new NotFoundException('Patient not found');

    // 2. Validate dentist belongs to clinic
    const dentist = await this.prisma.user.findFirst({
      where: { id: dto.dentistId, clinicId, isActive: true },
    });
    if (!dentist) throw new NotFoundException('Dentist not found');

    // 3. Find and lock the slot
    const slotDate = parseDay(dto.date);
    const slot = await this.prisma.appointmentSlot.findFirst({
      where: {
        clinicId,
        dentistId: dto.dentistId,
        slotDate,
        startTime: timeIn(dto.startTime),  // HH:MM:SS (canonical) or a legacy HH:MM row
        isBooked:  false,
        isBlocked: false,
      },
    });

    if (!slot) {
      throw new BadRequestException(
        `No available slot for ${dto.startTime} on ${dto.date} with this dentist`,
      );
    }

    // 4. Conflict check — ensure no existing appointment for that slot
    const conflict = await this.prisma.appointment.findFirst({
      where: {
        clinicId,
        dentistId:       dto.dentistId,
        appointmentDate: slotDate,
        startTime:       timeIn(slot.startTime),
        status:          { notIn: ['cancelled', 'no_show'] },
      },
    });
    if (conflict) throw new ConflictException('Slot already booked');

    // 5. Create appointment + mark slot — in one transaction
    const appointment = await this.prisma.$transaction(async (tx) => {
      // Atomic claim: only one concurrent request can flip isBooked false -> true
      const claimed = await tx.appointmentSlot.updateMany({
        where: { id: slot.id, isBooked: false, isBlocked: false },
        data:  { isBooked: true },
      });
      if (claimed.count !== 1) throw new ConflictException('Slot already booked');

      const appt = await tx.appointment.create({
        data: {
          clinicId,
          patientId:       dto.patientId,
          dentistId:       dto.dentistId,
          slotId:          slot.id,
          appointmentDate: slotDate,
          startTime:       hms(slot.startTime),   // appointments always store HH:MM:SS (CHECK appt_start_time_fmt)
          endTime:         hms(slot.endTime),
          type:            dto.type,
          chiefComplaint:  dto.chiefComplaint,
          estimatedCost:   dto.estimatedCost,
          bookedVia:       dto.bookedVia ?? 'web',
          bookedByUserId,
        },
        include: APPOINTMENT_INCLUDE,
      });

      return appt;
    });

    // 6. Update patient last-visit and increment counter
    await this.prisma.patient.update({
      where: { id: dto.patientId },
      data:  {
        lastVisitDate: slotDate,
        totalVisits:   { increment: 1 },
      },
    });

    // 7. Invalidate slot cache
    await this.cache.del(CacheService.keys.slots(clinicId, dto.dentistId, dto.date));

    // 8. Emit event → WhatsApp confirmation, notification queue
    this.emitter.emit('appointment.booked', { appointment, clinicId });

    return bookingResponse(actor, appointment);   // a dentist's response carries the patient id and name only
  }

  // ── Update status ────────────────────────────────────────────────────────

  async updateStatus(
    clinicId: string,
    id: string,
    dto: UpdateAppointmentStatusDto,
    actor: SchedulingActor,
  ) {
    // R2-01b: ownership is enforced in the lookup, before any mutation; another dentist's appointment is a 404.
    const appt = await this.prisma.appointment.findFirst({
      where: { id, clinicId, ...appointmentOwnerScope(actor) },
    });
    if (!appt) throw new NotFoundException('Appointment not found');
    const actorId = actor.id;

    // Guard invalid transitions
    this.assertValidTransition(appt.status, dto.status);

    // Scalar fields only (updateMany cannot connect/disconnect relations): cancelledById / slotId are the FK columns.
    const data: Prisma.AppointmentUncheckedUpdateManyInput = {
      status: dto.status,
      ...(dto.clinicalNotes && { clinicalNotes: dto.clinicalNotes }),
    };

    if (dto.status === AppointmentStatus.cancelled) {
      data.cancelledAt   = new Date();
      data.cancelReason  = dto.reason;
      data.cancelledById = actorId;
      // appointments.slot_id is UNIQUE: detach so the freed slot can be booked again
      // (the appointment keeps its own date/time for history)
      data.slotId        = null;
    }

    // Compare-and-set: the write succeeds only if the appointment still has the status that was validated above, so two
    // competing transitions cannot both win (the loser gets 409 and releases nothing). The slot release is in the same
    // transaction and only runs after this update has matched exactly one row.
    const updated = await this.prisma.$transaction(async (tx) => {
      const won = await tx.appointment.updateMany({
        where: { id, clinicId, status: appt.status },
        data,
      });
      if (won.count !== 1) {
        throw new ConflictException('The appointment status changed while this request was being processed; reload and try again');
      }
      if (dto.status === AppointmentStatus.cancelled && appt.slotId) {
        await tx.appointmentSlot.updateMany({
          where: { id: appt.slotId, clinicId },
          data:  { isBooked: false },
        });
      }
      return tx.appointment.findFirstOrThrow({ where: { id, clinicId }, include: APPOINTMENT_INCLUDE });
    });

    // Post-commit side effects must never turn a committed change into a failed request.
    if (dto.status === AppointmentStatus.cancelled && appt.slotId) {
      const dateStr = dayjs(appt.appointmentDate).format('YYYY-MM-DD');
      try { await this.cache.del(CacheService.keys.slots(clinicId, appt.dentistId, dateStr)); } catch { /* the cache expires on its own */ }
    }

    // Emit event → automation
    try { this.emitter.emit(`appointment.${dto.status}`, { appointment: updated, clinicId }); } catch { /* listeners are best-effort (the committed change stands) */ }

    return updated;
  }

  // ── Reschedule ───────────────────────────────────────────────────────────

  async reschedule(
    clinicId: string,
    id: string,
    dto: RescheduleAppointmentDto,
    actor: SchedulingActor,
  ) {
    const original = await this.prisma.appointment.findFirst({
      where: { id, clinicId, ...appointmentOwnerScope(actor) },
    });
    if (!original) throw new NotFoundException('Appointment not found');
    const actorId = actor.id;
    if (!['scheduled', 'confirmed'].includes(original.status)) {
      throw new BadRequestException('Only scheduled or confirmed appointments can be rescheduled');
    }

    const newSlot = await this.prisma.appointmentSlot.findFirst({
      where: {
        clinicId,
        dentistId: original.dentistId,
        slotDate:  parseDay(dto.date),
        startTime: timeIn(dto.startTime),
        isBooked:  false,
        isBlocked: false,
      },
    });
    if (!newSlot) throw new BadRequestException('Requested slot is not available');
    if (newSlot.id === original.slotId) {
      throw new BadRequestException('Appointment is already in the requested slot');
    }

    const originalSlotId = original.slotId;
    const [cancelled, rescheduled] = await this.prisma.$transaction(async (tx) => {
      // Atomic claim of the new slot first; abort whole reschedule if lost the race
      const claimed = await tx.appointmentSlot.updateMany({
        where: { id: newSlot.id, isBooked: false, isBlocked: false },
        data:  { isBooked: true },
      });
      if (claimed.count !== 1) throw new ConflictException('Requested slot is no longer available');

      // Cancel original
      const c = await tx.appointment.update({
        where: { id },
        data:  {
          status:            AppointmentStatus.rescheduled,
          cancelledAt:       new Date(),
          cancelReason:      dto.reason ?? 'Rescheduled',
          cancelledById:     actorId,
          slotId:            null,   // slot_id is UNIQUE; release it for the new booking
        },
      });

      // Release original slot
      if (originalSlotId) {
        await tx.appointmentSlot.update({
          where: { id: originalSlotId },
          data:  { isBooked: false },
        });
      }

      // Create new appointment
      const r = await tx.appointment.create({
        data: {
          clinicId,
          patientId:          original.patientId,
          dentistId:          original.dentistId,
          slotId:             newSlot.id,
          appointmentDate:    new Date(dto.date),
          startTime:          hms(newSlot.startTime),
          endTime:            hms(newSlot.endTime),
          type:               original.type,
          chiefComplaint:     original.chiefComplaint,
          estimatedCost:      original.estimatedCost,
          bookedVia:          original.bookedVia,
          bookedByUserId:     actorId,
          rescheduledFromId:  original.id,
        },
        include: APPOINTMENT_INCLUDE,
      });

      return [c, r];
    });

    // Invalidate both dates' slot caches
    const origDate = dayjs(original.appointmentDate).format('YYYY-MM-DD');
    await Promise.all([
      this.cache.del(CacheService.keys.slots(clinicId, original.dentistId, origDate)),
      this.cache.del(CacheService.keys.slots(clinicId, original.dentistId, dto.date)),
    ]);

    this.emitter.emit('appointment.rescheduled', {
      original: cancelled, rescheduled, clinicId,
    });

    return rescheduled;
  }

  // ── Today's schedule ─────────────────────────────────────────────────────

  async todaySchedule(clinicId: string, dentistId: string | undefined, actor: SchedulingActor) {
    const ownerScope = appointmentOwnerScope(actor);
    const today = dayjs().format('YYYY-MM-DD');
    return this.prisma.appointment.findMany({
      where: {
        clinicId,
        appointmentDate: new Date(today),
        status: { notIn: [AppointmentStatus.cancelled] },
        ...(dentistId && { dentistId }),
        ...ownerScope,   // LAST: a dentist's own id always wins over a client-supplied dentistId
      },
      include: APPOINTMENT_INCLUDE,
      orderBy: { startTime: 'asc' },
    });
  }

  // ── Helpers ──────────────────────────────────────────────────────────────

  private assertValidTransition(
    from: AppointmentStatus,
    to:   AppointmentStatus,
  ) {
    const TRANSITIONS: Record<AppointmentStatus, AppointmentStatus[]> = {
      scheduled:   ['confirmed', 'cancelled', 'no_show', 'in_progress'],
      confirmed:   ['in_progress', 'cancelled', 'no_show'],
      in_progress: ['completed', 'cancelled'],
      completed:   [],
      cancelled:   [],
      no_show:     [],
      rescheduled: [],
    };

    if (!TRANSITIONS[from]?.includes(to)) {
      throw new BadRequestException(
        `Cannot transition from '${from}' to '${to}'`,
      );
    }
  }
}
