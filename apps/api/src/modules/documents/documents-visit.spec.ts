/**
 * GET /patients/:patientId/documents/visit/:visitId — the visit must belong to the patient in the path and the caller's
 * clinic. Stubbed Prisma/S3 (no database, no AWS). The stub models ownership: visit V1 belongs to patient P1 in clinic A.
 */
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.mock('./s3.service', () => ({ S3Service: class {} }), { virtual: true });
jest.mock('./ai-tagging.service', () => ({ AiTaggingService: class {} }), { virtual: true });

import { NotFoundException } from '@nestjs/common';
import { DocumentsService } from './documents.service';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const P1 = '44444444-4444-4444-8444-444444444444';
const P2 = '55555555-5555-4555-8555-555555555555';
const V1 = 'b5555555-5555-4555-8555-555555555555';
const ACT = { id: 'r1', role: 'receptionist' };
const MISSING = 'c6666666-6666-4666-8666-666666666666';

function make() {
  const patients = [{ id: P1, clinicId: A }, { id: P2, clinicId: A }];
  const visits = [{ id: V1, clinicId: A, patientId: P1 }];
  const docs = [{ id: 'd1', clinicId: A, patientId: P1, visitId: V1, s3Key: 'k1', isActive: true }];
  const match = (row: any, where: any) => Object.entries(where).every(([k, v]) => (v !== null && typeof v === 'object' ? true : row[k] === v));
  const prisma = {
    patient: { findFirst: jest.fn(async ({ where }: any) => patients.find((r) => match(r, where)) ?? null) },
    visit: { findFirst: jest.fn(async ({ where }: any) => visits.find((r) => match(r, where)) ?? null) },
    document: { findMany: jest.fn(async ({ where }: any) => docs.filter((r) => match(r, where))) },
  };
  const s3 = { attachPresignedUrls: jest.fn(async (d: any[]) => d.map((x) => ({ ...x, url: `https://signed/${x.s3Key}` }))) };
  return { prisma, s3, svc: new DocumentsService(prisma as never, s3 as never, {} as never) };
}

describe('findByVisit: patient-to-visit ownership', () => {
  it('the owning patient gets the visit\'s documents with fresh links', async () => {
    const { svc } = make();
    const r = await svc.findByVisit(A, P1, V1, ACT);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ id: 'd1', url: 'https://signed/k1' });
  });

  it('a DIFFERENT patient in the same clinic gets 404 — not the documents, not an empty list', async () => {
    const { svc, prisma, s3 } = make();
    await expect(svc.findByVisit(A, P2, V1, ACT)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.document.findMany).not.toHaveBeenCalled();
    expect(s3.attachPresignedUrls).not.toHaveBeenCalled();
  });

  it('a visit from another clinic is not reachable (404), even with that clinic\'s own patient id', async () => {
    const { svc, prisma } = make();
    await expect(svc.findByVisit(B, P1, V1, ACT)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.document.findMany).not.toHaveBeenCalled();
  });

  it('a nonexistent visit is 404 "Visit not found" (previously an empty 200)', async () => {
    const { svc } = make();
    await expect(svc.findByVisit(A, P1, MISSING, ACT)).rejects.toThrow('Visit not found');
  });

  it('a nonexistent patient is 404 "Patient not found"', async () => {
    const { svc } = make();
    await expect(svc.findByVisit(A, MISSING, V1, ACT)).rejects.toThrow('Patient not found');
  });

  it('the document query itself is scoped to clinic, patient, visit and active rows (defence in depth)', async () => {
    const { svc, prisma } = make();
    await svc.findByVisit(A, P1, V1, ACT);
    expect(prisma.document.findMany.mock.calls[0][0].where).toMatchObject({ clinicId: A, patientId: P1, visitId: V1, isActive: true });
    // a receptionist has no treatments:read, so clinical document types are excluded inside the query itself
    expect(JSON.stringify(prisma.document.findMany.mock.calls[0][0].where.AND)).toContain('"notIn":["xray","report","lab_result","prescription","photo"]');
  });
});
