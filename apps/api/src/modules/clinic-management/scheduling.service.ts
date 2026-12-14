import {
  Injectable, NotFoundException, ConflictException, BadRequestException, Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { CacheService } from '../../cache/cache.service';
import { PrismaService } from '../../prisma/prisma.service';
import { ChairsService } from './chairs.service';
import { SchedulingActor, redactAppointments, assertOwnsDentist, bookingResponse } from './scheduling-privacy';

export interface BookSlotOptions {
  clinicId:        string;
  patientId:       string;
  dentistId:       string;
  appointmentDate: string;
  startTime:       string;
  endTime:         string;
  type?:           string;
  chiefComplaint?: string;
  /** The verified caller (token user). Required: a dentist books only into their own slots; the booker id is actor.id. */
  actor:           SchedulingActor;
  preferChairId?:  string;
}

@Injectable()
export class SchedulingService {
  constructor(
    private readonly prisma:  PrismaService,
    private readonly chairs:  ChairsService,
    @Optional() private readonly cache?:   CacheService,
    @Optional() private readonly emitter?: EventEmitter2,
  ) {}

  /**
   * Conflict-safe booking (F04 canonical sequence, same rules as AppointmentsService.book / D2):
   *  0. validate input; the patient and the dentist must belong to the caller's clinic (404 otherwise)
   *  1. the slot must already exist (generated from the doctor's availability rules), be unblocked and unbooked, and match the
   *     requested end time; NO ad-hoc slot is created here (that bypassed working hours and blocks)
   *  2. in ONE transaction: atomic conditional claim of the slot (`isBooked:false,isBlocked:false` -> true; exactly one
   *     concurrent caller wins), then the dentist / patient overlap checks, then the appointment INSERT carrying `slotId`.
   *     Any failure rolls the claim back.
   * Slot times may be stored as HH:MM or HH:MM:SS (the two generators differ), so both spellings are matched.
   * Returns the appointment with patient (id, name, phone), dentist, chair and slot only: no clinical information.
   */
  async bookAppointment(opts: BookSlotOptions) {
    const { clinicId, patientId, dentistId, actor } = opts;
    assertOwnsDentist(actor, dentistId);   // R2-01b: 403 for a dentist booking another dentist's slot, before any database access

    // 0. input
    const day = opts.appointmentDate;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day + 'T00:00:00Z')) || new Date(day + 'T00:00:00Z').toISOString().slice(0, 10) !== day) {
      throw new BadRequestException('date must be a valid YYYY-MM-DD date');
    }
    const timeRe = /^([01]\d|2[0-3]):[0-5]\d(:00)?$/;
    if (!timeRe.test(opts.startTime) || !timeRe.test(opts.endTime)) throw new BadRequestException('startTime and endTime must be HH:MM');
    const start = opts.startTime.slice(0, 5); const end = opts.endTime.slice(0, 5);
    if (end <= start) throw new BadRequestException('endTime must be after startTime');
    const date = new Date(day);

    const patient = await this.prisma.patient.findFirst({ where: { id: patientId, clinicId }, select: { id: true } });
    if (!patient) throw new NotFoundException('Patient not found');
    const dentist = await this.prisma.user.findFirst({ where: { id: dentistId, clinicId, isActive: true }, select: { id: true } });
    if (!dentist) throw new NotFoundException('Dentist not found');

    // 1. the slot must exist, be free, and match the requested duration
    const slot = await this.prisma.appointmentSlot.findFirst({
      where: { clinicId, dentistId, slotDate: date, startTime: { in: [start, start + ':00'] } },
    });
    if (!slot) throw new BadRequestException(`No slot exists for ${start} on ${day} with this dentist (outside the doctor's availability)`);
    if (slot.isBlocked) throw new BadRequestException('This slot is blocked and cannot be booked');
    if (slot.isBooked) throw new ConflictException('This slot is already booked');
    if (String(slot.endTime).slice(0, 5) !== end) {
      throw new BadRequestException(`The slot runs ${start}-${String(slot.endTime).slice(0, 5)}; the requested duration does not match`);
    }

    // chair: the requested chair if free, else the next free one (null if none; a chair is optional)
    let chairId: string | null = null;
    if (opts.preferChairId) {
      const chair = await this.prisma.chair.findFirst({ where: { id: opts.preferChairId, clinicId, isActive: true }, select: { id: true } });
      if (!chair) throw new NotFoundException('Chair not found');
      const busy = await this.prisma.appointment.findFirst({
        where: { clinicId, chairId: chair.id, appointmentDate: date, status: { notIn: ['cancelled', 'no_show'] }, AND: [{ startTime: { lt: slot.endTime } }, { endTime: { gt: slot.startTime } }] },
        select: { id: true },
      });
      chairId = busy ? null : chair.id;
    }
    if (!chairId) chairId = await this.chairs.nextFreeChair(clinicId, day, slot.startTime, slot.endTime);

    // 2. claim -> overlap checks -> INSERT, atomically
    const overlap = { appointmentDate: date, status: { notIn: ['cancelled', 'no_show'] as any }, AND: [{ startTime: { lt: slot.endTime } }, { endTime: { gt: slot.startTime } }] };
    const appointment = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.appointmentSlot.updateMany({
        where: { id: slot.id, clinicId, isBooked: false, isBlocked: false },
        data:  { isBooked: true, chairId: chairId ?? undefined },
      });
      if (claimed.count !== 1) throw new ConflictException('This slot is already booked');

      const dentistClash = await tx.appointment.findFirst({ where: { clinicId, dentistId, ...overlap }, select: { startTime: true, endTime: true } });
      if (dentistClash) throw new ConflictException(`Dentist already has an appointment from ${dentistClash.startTime} to ${dentistClash.endTime}`);
      const patientClash = await tx.appointment.findFirst({ where: { clinicId, patientId, ...overlap }, select: { id: true } });
      // R2-01c (D9): a dentist must not learn that the patient has an appointment with someone else
      if (patientClash) throw new ConflictException(actor.role === 'dentist' ? 'That time is not available.' : 'Patient already has an appointment at this time');

      return tx.appointment.create({
        data: {
          clinicId, patientId, dentistId,
          chairId:         chairId ?? undefined,
          slotId:          slot.id,
          appointmentDate: date,
          startTime:       slot.startTime,
          endTime:         slot.endTime,
          type:            (opts.type as any) ?? 'consultation',
          chiefComplaint:  opts.chiefComplaint,
          bookedByUserId:  actor.id,
          bookedVia:       'web',
          status:          'scheduled',
        },
        include: {
          patient: { select: { id: true, fullName: true, phone: true } },
          dentist: { select: { id: true, fullName: true } },
          chair:   { select: { id: true, name: true, chairNumber: true } },
          slot:    true,
        },
      });
    });

    await this.cache?.del(CacheService.keys.slots(clinicId, dentistId, day)).catch(() => undefined);
    this.emitter?.emit('appointment.booked', { appointment, clinicId });
    return bookingResponse(actor, appointment);   // a dentist's response carries the patient id and name only
  }

  /**
   * Returns all doctors with their schedule for a given date,
   * grouped by chair for the utilization view.
   */
  async getDaySchedule(clinicId: string, date: string, actor: SchedulingActor) {
    const d = new Date(date);

    const [rows, chairs] = await Promise.all([
      this.prisma.appointment.findMany({
        where: {
          clinicId,
          appointmentDate: d,
          status: { notIn: ['cancelled'] },
        },
        include: {
          patient: { select: { id: true, fullName: true } },   // no phone here (R2-01b); intake phone stays on GET /appointments
          dentist: { select: { id: true, fullName: true, avatarUrl: true } },
          chair:   true,
        },
        orderBy: { startTime: 'asc' },
      }),
      this.prisma.chair.findMany({
        where:   { clinicId, isActive: true },
        orderBy: { chairNumber: 'asc' },
      }),
    ]);

    // Dentists see patient details only on their own appointments (R2-01, O-8); others get occupancy only.
    const appointments = redactAppointments(actor, rows) as typeof rows;

    // By dentist
    const dentistMap = new Map<string, any>();
    for (const appt of appointments) {
      const key = appt.dentistId;
      if (!dentistMap.has(key)) {
        dentistMap.set(key, { dentist: appt.dentist, appointments: [] });
      }
      dentistMap.get(key).appointments.push(appt);
    }

    // By chair
    const chairMap = chairs.map(chair => ({
      chair,
      appointments: appointments.filter(a => a.chairId === chair.id),
    }));

    return {
      date,
      byDentist: Array.from(dentistMap.values()),
      byChair:   chairMap,
      totalAppointments: appointments.length,
    };
  }

  /** Get all available time slots for a dentist on a date (not yet booked) */
  async getFreeSlots(clinicId: string, dentistId: string, date: string) {
    // D-6 (R2-01c): a dentist id outside this clinic is a 404; a dentist in this clinic with no free slots is an empty 200
    const known = await this.prisma.user.findFirst({ where: { id: dentistId, clinicId }, select: { id: true } });
    if (!known) throw new NotFoundException('Dentist not found');
    const d = new Date(date);
    const slots = await this.prisma.appointmentSlot.findMany({
      where: {
        clinicId,
        dentistId,
        slotDate:  d,
        isBooked:  false,
        isBlocked: false,
      },
      include: {
        chair: { select: { id: true, name: true, chairNumber: true, color: true } },
      },
      orderBy: { startTime: 'asc' },
    });
    return slots;
  }
}
