/** ClinicService staff methods against a stubbed Prisma: clinic scoping, not-found handling and what is returned/selected. */
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.mock('../../cache/cache.service', () => ({ CacheService: class {} }), { virtual: true });

import { NotFoundException } from '@nestjs/common';
import { ClinicService } from './clinic.service';

const A = '11111111-1111-4111-8111-111111111111';
const U = '33333333-3333-4333-8333-333333333333';

function make() {
  const prisma = { user: { findFirst: jest.fn(), update: jest.fn(), create: jest.fn(), findMany: jest.fn() } };
  return { prisma, svc: new ClinicService(prisma as never, {} as never) };
}

describe('toggleStaff', () => {
  it('looks the user up within the caller\'s clinic, then updates only isActive', async () => {
    const { prisma, svc } = make();
    prisma.user.findFirst.mockResolvedValue({ id: U });
    prisma.user.update.mockResolvedValue({ id: U, fullName: 'N', isActive: false });
    await svc.toggleStaff(A, U, false);
    expect(prisma.user.findFirst).toHaveBeenCalledWith({ where: { id: U, clinicId: A } });
    expect(prisma.user.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: U }, data: { isActive: false } }));
  });

  it('a user that is not in this clinic → NotFoundException and nothing is updated (cross-clinic isolation)', async () => {
    const { prisma, svc } = make();
    prisma.user.findFirst.mockResolvedValue(null);
    await expect(svc.toggleStaff(A, U, true)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('never returns the password hash or other columns', async () => {
    const { prisma, svc } = make();
    prisma.user.findFirst.mockResolvedValue({ id: U });
    prisma.user.update.mockResolvedValue({});
    await svc.toggleStaff(A, U, true);
    expect(prisma.user.update.mock.calls[0][0].select).toEqual({ id: true, fullName: true, isActive: true });
  });
});

describe('addStaff', () => {
  it('creates the user in the caller\'s clinic, active, and returns only safe fields', async () => {
    const { prisma, svc } = make();
    prisma.user.create.mockResolvedValue({});
    await svc.addStaff(A, { fullName: 'N', email: 'n@x.test', phone: '1', role: 'receptionist' });
    const arg = prisma.user.create.mock.calls[0][0];
    expect(arg.data).toMatchObject({ clinicId: A, role: 'receptionist', isActive: true });
    expect(arg.select).toEqual({ id: true, fullName: true, role: true, email: true, specialization: true });
    expect(arg.select).not.toHaveProperty('passwordHash');
  });
});

describe('getDentists', () => {
  it('lists only active dentists/clinic admins of the caller\'s clinic and never selects secrets', async () => {
    const { prisma, svc } = make();
    prisma.user.findMany.mockResolvedValue([]);
    await svc.getDentists(A);
    const arg = prisma.user.findMany.mock.calls[0][0];
    expect(arg.where).toEqual({ clinicId: A, isActive: true, role: { in: ['dentist', 'clinic_admin'] } });
    expect(Object.keys(arg.select).sort()).toEqual(['fullName', 'id', 'role', 'specialization']);   // R2-01c: no staff phone/email
    expect(arg.select).not.toHaveProperty('passwordHash');
  });
});
