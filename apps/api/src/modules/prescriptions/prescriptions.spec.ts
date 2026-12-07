/** PrescriptionsService.create: tenant isolation, prescriber authorship and what is persisted. Stubbed Prisma, no database. */
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.mock('./pdf.service', () => ({ PdfService: class {} }), { virtual: true });

import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrescriptionsService } from './prescriptions.service';

const A = '11111111-1111-4111-8111-111111111111';
const PAT = '44444444-4444-4444-8444-444444444444';
const D1 = 'd1111111-1111-4111-8111-111111111111';
const D2 = 'd2222222-2222-4222-8222-222222222222';
const TPL = 'a3333333-3333-4333-8333-333333333333';
const VIS = 'b5555555-5555-4555-8555-555555555555';

const dto = (over: Record<string, unknown> = {}) => ({
  dentistId: D1,
  items: [{ medicineName: 'Amoxicillin', dosage: '500mg', frequency: 'Twice daily', duration: '5 days' }],
  ...over,
}) as never;

function make() {
  const prisma = {
    patient: { findFirst: jest.fn().mockResolvedValue({ id: PAT }) },
    visit: { findFirst: jest.fn().mockResolvedValue({ id: VIS }) },
    user: { findFirst: jest.fn().mockResolvedValue({ id: D1 }) },
    prescriptionTemplate: { findFirst: jest.fn().mockResolvedValue({ id: TPL }) },
    appointment: { findFirst: jest.fn().mockResolvedValue({ id: 'ap1' }) },
    prescription: { create: jest.fn().mockResolvedValue({ id: 'rx1' }), findFirst: jest.fn().mockResolvedValue({ id: 'rx0' }) },
    clinic: { findUniqueOrThrow: jest.fn().mockResolvedValue({ name: 'C' }) },
  };
  return { prisma, svc: new PrescriptionsService(prisma as never, {} as never) };
}

describe('create: authorship', () => {
  it('a dentist cannot issue a prescription in another dentist\'s name → 403, nothing looked up or written', async () => {
    const { prisma, svc } = make();
    await expect(svc.create(A, PAT, dto({ dentistId: D2 }), { id: D1, role: 'dentist' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.prescription.create).not.toHaveBeenCalled();
  });

  it('a dentist prescribing in their own name succeeds', async () => {
    const { prisma, svc } = make();
    await svc.create(A, PAT, dto(), { id: D1, role: 'dentist' });
    expect(prisma.prescription.create).toHaveBeenCalledTimes(1);
    expect(prisma.prescription.create.mock.calls[0][0].data).toMatchObject({ clinicId: A, patientId: PAT, dentistId: D1 });
  });

  it('a clinic_admin (e.g. the owner-dentist of a one-dentist clinic) can prescribe in their own name', async () => {
    const { prisma, svc } = make();
    await svc.create(A, PAT, dto(), { id: D1, role: 'clinic_admin' });
    expect(prisma.prescription.create).toHaveBeenCalledTimes(1);
  });
});

describe('create: the prescriber must belong to this clinic and be an active dentist/clinic admin', () => {
  it('prescriber lookup is scoped to the caller\'s clinic, active, and to the clinical roles', async () => {
    const { prisma, svc } = make();
    await svc.create(A, PAT, dto(), { id: D1, role: 'dentist' });
    expect(prisma.user.findFirst).toHaveBeenCalledWith({
      where: { id: D1, clinicId: A, isActive: true, role: { in: ['dentist', 'clinic_admin'] } },
      select: { id: true },
    });
  });

  it('a dentistId from another clinic, an inactive user or a non-clinical role (lookup finds nothing) → 404, nothing written, nothing returned about that user', async () => {
    const { prisma, svc } = make();
    prisma.user.findFirst.mockResolvedValue(null);
    await expect(svc.create(A, PAT, dto({ dentistId: D2 }), { id: 'admin', role: 'clinic_admin' })).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.prescription.create).not.toHaveBeenCalled();
  });
});

describe('create: other references are clinic-scoped', () => {
  it('unknown patient (other clinic) → 404, nothing written', async () => {
    const { prisma, svc } = make();
    prisma.patient.findFirst.mockResolvedValue(null);
    await expect(svc.create(A, PAT, dto(), { id: D1, role: 'dentist' })).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.patient.findFirst).toHaveBeenCalledWith({ where: { id: PAT, clinicId: A }, select: { id: true } });
    expect(prisma.prescription.create).not.toHaveBeenCalled();
  });

  it('a visit must be this patient\'s visit in this clinic', async () => {
    const { prisma, svc } = make();
    await svc.create(A, PAT, dto({ visitId: VIS }), { id: D1, role: 'dentist' });
    expect(prisma.visit.findFirst).toHaveBeenCalledWith({ where: { id: VIS, clinicId: A, patientId: PAT, dentistId: D1 } });
    prisma.visit.findFirst.mockResolvedValue(null);
    await expect(svc.create(A, PAT, dto({ visitId: VIS }), { id: D1, role: 'dentist' })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('a template from another clinic → 404, nothing written; an own-clinic template is accepted', async () => {
    const { prisma, svc } = make();
    await svc.create(A, PAT, dto({ templateId: TPL }), { id: D1, role: 'dentist' });
    expect(prisma.prescriptionTemplate.findFirst).toHaveBeenCalledWith({ where: { id: TPL, clinicId: A } });
    prisma.prescription.create.mockClear();
    prisma.prescriptionTemplate.findFirst.mockResolvedValue(null);
    await expect(svc.create(A, PAT, dto({ templateId: TPL }), { id: D1, role: 'dentist' })).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.prescription.create).not.toHaveBeenCalled();
  });

  it('without a templateId no template lookup is made', async () => {
    const { prisma, svc } = make();
    await svc.create(A, PAT, dto(), { id: D1, role: 'dentist' });
    expect(prisma.prescriptionTemplate.findFirst).not.toHaveBeenCalled();
  });
});

describe('create: persisted data', () => {
  it('clinic and patient come from the token/path, items keep their order, only whitelisted item fields are written', async () => {
    const { prisma, svc } = make();
    await svc.create(A, PAT, dto({ items: [
      { medicineName: 'A', dosage: '1', frequency: 'f', duration: 'd', extra: 'x' },
      { medicineName: 'B', dosage: '2', frequency: 'f', duration: 'd', sortOrder: 5 },
    ] }), { id: D1, role: 'dentist' });
    const data = prisma.prescription.create.mock.calls[0][0].data;
    expect(data.items.createMany.data.map((i: any) => [i.medicineName, i.sortOrder])).toEqual([['A', 0], ['B', 5]]);
    expect(data.items.createMany.data[0]).not.toHaveProperty('extra');
  });
});
