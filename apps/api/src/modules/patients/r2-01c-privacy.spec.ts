/** R2-01c unit tests (mocked Prisma): exact `where`/`select` of the privacy-critical queries, and the pure policy helpers. NOT a database test. */
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.mock('../../cache/cache.service', () => ({ CacheService: class {} }), { virtual: true });

import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { PatientsService } from './patients.service';
import { assertPatientActor, canSeeDirectoryContact, ownAppointmentScope, patientAccessScope } from './patient-privacy';
import { redactBillingContact } from '../billing/billing-privacy';

const C = 'c1'; const D1 = 'd1';
const dentist = { id: D1, role: 'dentist' }; const rec = { id: 'r1', role: 'receptionist' };

describe('policy helpers fail closed', () => {
  it.each([undefined, null, { id: '', role: 'dentist' }, { id: 'x', role: 'assistant' }, { id: 'x', role: 'Dentist' }, { id: 'x', role: 'intern' }])('%j is denied', (a: any) => {
    expect(() => assertPatientActor(a)).toThrow(ForbiddenException);
    expect(() => patientAccessScope(C, a)).toThrow(ForbiddenException);
    expect(() => ownAppointmentScope(a)).toThrow(ForbiddenException);
    expect(() => canSeeDirectoryContact(a)).toThrow(ForbiddenException);
  });
  it('dentist is confined to their own appointments; clinic-wide roles are not', () => {
    expect(patientAccessScope(C, dentist)).toEqual({ appointments: { some: { clinicId: C, dentistId: D1 } } });
    expect(ownAppointmentScope(dentist)).toEqual({ dentistId: D1 });
    for (const role of ['receptionist', 'clinic_admin', 'super_admin']) {
      expect(patientAccessScope(C, { id: 'u', role })).toEqual({}); expect(ownAppointmentScope({ id: 'u', role })).toEqual({});
      expect(canSeeDirectoryContact({ id: 'u', role })).toBe(true);
    }
    expect(canSeeDirectoryContact(dentist)).toBe(false);
  });
});

describe('PatientsService queries carry the ownership constraint inside Prisma', () => {
  const make = () => {
    const prisma: any = {
      patient: { findFirst: jest.fn(), findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(0) },
      appointment: { findMany: jest.fn().mockResolvedValue([]) }, invoice: { findMany: jest.fn().mockResolvedValue([]) },
      patientFamilyMember: { findFirst: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    };
    return { prisma, svc: new PatientsService(prisma, {} as any) };
  };
  it('findOne: dentist scope and own-appointment filter are in the query; a miss is a 404', async () => {
    const { prisma, svc } = make();
    prisma.patient.findFirst.mockResolvedValue(null);
    await expect(svc.findOne(C, 'p1', dentist)).rejects.toThrow(NotFoundException);
    const arg = prisma.patient.findFirst.mock.calls[0][0];
    expect(arg.where).toEqual({ id: 'p1', clinicId: C, appointments: { some: { clinicId: C, dentistId: D1 } } });
    expect(arg.include.appointments.where).toEqual({ clinicId: C, dentistId: D1 });
    expect(arg.include.familyMemberships.select.group.select.members.where).toEqual({ patient: { appointments: { some: { clinicId: C, dentistId: D1 } } } });
    expect(arg.include.familyMemberships.select.group.select.members.select.patient.select).toEqual({ id: true, fullName: true });
  });
  it('findOne: receptionist is clinic-wide with the family phone', async () => {
    const { prisma, svc } = make();
    prisma.patient.findFirst.mockResolvedValue({ id: 'p1' });
    await svc.findOne(C, 'p1', rec);
    const arg = prisma.patient.findFirst.mock.calls[0][0];
    expect(arg.where).toEqual({ id: 'p1', clinicId: C });
    expect(arg.include.appointments.where).toEqual({ clinicId: C });
    expect(arg.include.familyMemberships.select.group.select.members).not.toHaveProperty('where');
    expect(arg.include.familyMemberships.select.group.select.members.select.patient.select.phone).toBe(true);
  });
  it('timeline: the patient lookup and the appointment query are both scoped for a dentist', async () => {
    const { prisma, svc } = make();
    prisma.patient.findFirst.mockResolvedValue({ id: 'p1' });
    await svc.getTimeline(C, 'p1', dentist);
    expect(prisma.patient.findFirst.mock.calls[0][0].where).toEqual({ id: 'p1', clinicId: C, appointments: { some: { clinicId: C, dentistId: D1 } } });
    expect(prisma.appointment.findMany.mock.calls[0][0].where).toEqual({ clinicId: C, patientId: 'p1', dentistId: D1 });
  });
  it('family: dentist gets id+name only and only members they treat', async () => {
    const { prisma, svc } = make();
    prisma.patient.findFirst.mockResolvedValue({ id: 'p1' }); prisma.patientFamilyMember.findFirst.mockResolvedValue({ groupId: 'g' });
    await svc.getFamily(C, 'p1', dentist);
    const arg = prisma.patientFamilyMember.findMany.mock.calls[0][0];
    expect(arg.where).toEqual({ clinicId: C, groupId: 'g', patient: { appointments: { some: { clinicId: C, dentistId: D1 } } } });
    expect(arg.select.patient.select).toEqual({ id: true, fullName: true });
  });
  it('search: dentist query matches full_name only and selects id + name + own last date', async () => {
    const { prisma, svc } = make();
    await svc.findAll(C, { search: '+9198', city: 'Pune', page: 1, limit: 20 } as any, dentist);
    const arg = prisma.patient.findMany.mock.calls[0][0];
    expect(arg.where).toEqual({ clinicId: C, fullName: { contains: '+9198', mode: 'insensitive' } });
    expect(Object.keys(arg.select).sort()).toEqual(['appointments', 'fullName', 'id']);
    expect(arg.select.appointments.where).toEqual({ clinicId: C, dentistId: D1 });
  });
  it('search: receptionist still matches phone, email and code', async () => {
    const { prisma, svc } = make();
    await svc.findAll(C, { search: 'x', page: 1, limit: 20 } as any, rec);
    expect(JSON.stringify(prisma.patient.findMany.mock.calls[0][0].where)).toMatch(/phone.*patientCode.*email/);
  });
});

describe('redactBillingContact', () => {
  class Decimalish { constructor(public v: string) {} toString() { return this.v; } }
  const when = new Date('2026-11-03');
  const value = { total: new Decimalish('10.50'), at: when, patient: { id: 'p', fullName: 'A', phone: '1', email: 'e', nested: { phone: 'keep-me-not-a-contact-key-here' } }, items: [{ patient: { phone: '2', fullName: 'B' } }] };
  it('removes phone/email from every nested patient for non-intake roles and leaves Dates and Decimals as they are', () => {
    const out: any = redactBillingContact('dentist', value);
    expect(out.patient).not.toHaveProperty('phone'); expect(out.patient).not.toHaveProperty('email');
    expect(out.items[0].patient).toEqual({ fullName: 'B' });
    expect(out.total).toBe(value.total); expect(out.at).toBe(when);
  });
  it('unknown or missing roles are treated as non-intake; intake roles get the value untouched', () => {
    expect(JSON.stringify(redactBillingContact(undefined, value))).not.toContain('"phone":"1"');
    expect(JSON.stringify(redactBillingContact('', value))).not.toContain('"phone":"1"');
    for (const r of ['receptionist', 'clinic_admin', 'super_admin']) expect(redactBillingContact(r, value)).toBe(value);
  });
});
