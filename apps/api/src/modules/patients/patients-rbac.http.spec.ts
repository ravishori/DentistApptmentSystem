/**
 * SEC-02 phase 1: patient routes and clinical-data separation, at HTTP level.
 * Real PatientsController + real PatientsService + real PermissionsGuard + the production ValidationPipe settings.
 * Persistence is an in-memory fake of two clinics (so clinic scoping is exercised); authentication is simulated with an
 * `x-test-user` header. NOT a database test and NOT a browser test.
 */
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.mock('../../cache/cache.service', () => ({ CacheService: class {} }), { virtual: true });
jest.setTimeout(30_000);

import { CanActivate, ExecutionContext, Injectable, INestApplication, UnauthorizedException, ValidationPipe, VersioningType } from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { PatientsController } from './patients.controller';
import { PatientsService } from './patients.service';
import { PrismaService } from '../../prisma/prisma.service';
import { CacheService } from '../../cache/cache.service';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const PA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';     // patient of clinic A
const PB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';     // patient of clinic B
const GHOST = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

@Injectable()
class FakeAuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  canActivate(ctx: ExecutionContext) {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest();
    const raw = req.headers['x-test-user'];
    if (!raw) throw new UnauthorizedException();
    const user = JSON.parse(String(raw)); req.user = user; req.clinicId = user.clinicId;
    return true;
  }
}

const seed = () => [
  { id: PA, clinicId: A, patientCode: 'PT-00001', fullName: 'Asha Rao', phone: '+919800000001', email: null, city: 'Pune', gender: 'female',
    waOptIn: true, lastVisitDate: null, totalVisits: 1, outstandingBalance: 500, createdAt: new Date('2026-01-01'),
    allergies: ['penicillin'], medicalConditions: ['diabetes'], currentMedications: ['metformin'], dentalNotes: 'anxious patient', bloodGroup: 'A_POS' },
  { id: PB, clinicId: B, patientCode: 'PT-00001', fullName: 'Other Clinic', phone: '+919800000009', email: null, city: 'Delhi', gender: 'male',
    waOptIn: false, lastVisitDate: null, totalVisits: 0, outstandingBalance: 0, createdAt: new Date('2026-01-01'),
    allergies: ['latex'], medicalConditions: [], currentMedications: [], dentalNotes: null, bloodGroup: 'unknown' },
];
let rows = seed();
let touched = 0;                                              // every prisma call, to prove a denied request reaches no data layer
const t = <T,>(v: T) => { touched++; return v; };
const matches = (r: any, w: any = {}) => Object.entries(w).every(([k, v]) => typeof v === 'object' && v !== null ? true : r[k] === v);
const prismaFake = {
  patient: {
    findFirst: async ({ where }: any) => { const r = rows.find((x) => matches(x, where)); return t(r ? { ...r, appointments: [{ id: 'ap1', clinicId: r.clinicId, clinicalNotes: 'SECRET NOTE', chiefComplaint: 'toothache', estimatedCost: 900, dentist: { fullName: 'Dr D' } }], invoices: [], familyMemberships: [] } : null); },
    findMany: async ({ where }: any) => t(rows.filter((x) => x.clinicId === where.clinicId)),
    count: async ({ where }: any) => t(rows.filter((x) => x.clinicId === where.clinicId).length),
    aggregate: async () => t({ _sum: { outstandingBalance: 500 } }),
    create: async ({ data }: any) => { const r = { id: 'new-1', ...data, outstandingBalance: 0, allergies: data.allergies ?? [], medicalConditions: data.medicalConditions ?? [] }; rows.push(r); return t(r); },
    update: async ({ where, data }: any) => { const r = rows.find((x) => x.id === where.id)!; Object.assign(r, Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined))); return t(r); },
  },
  appointment: { findMany: async () => t([{ id: 'ap1', clinicalNotes: 'SECRET NOTE', chiefComplaint: 'toothache', treatments: [{ procedure: { name: 'Root canal' } }], dentist: { fullName: 'Dr D' } }]) },
  invoice: { findMany: async () => t([]) },
  patientFamilyMember: { findFirst: async () => t(null), findMany: async () => t([]) },
};

let app: INestApplication; let base: string;
beforeAll(async () => {
  const mod = await Test.createTestingModule({
    controllers: [PatientsController],
    providers: [
      PatientsService,
      // O-8 D5: provide whatever tokens PatientsService was actually compiled against. Under a parallel run with a cold transform cache the spec's and the
      // service's copies of the virtually-mocked CacheService were intermittently different class objects, so `{ provide: CacheService }` did not match.
      ...(Reflect.getMetadata('design:paramtypes', PatientsService) as unknown[]).map((token, i) => ({ provide: token as never, useValue: i === 0 ? prismaFake : {} })),
      { provide: APP_GUARD, useClass: FakeAuthGuard }, { provide: APP_GUARD, useClass: RolesGuard }, { provide: APP_GUARD, useClass: PermissionsGuard },
    ],
  }).compile();
  app = mod.createNestApplication({ logger: ['error'] });
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: false, transform: true, transformOptions: { enableImplicitConversion: true } }));
  await app.listen(0, '127.0.0.1');
  base = `${await app.getUrl()}/api/v1`;
});
afterAll(async () => { await app.close(); });
beforeEach(() => { rows = seed(); touched = 0; });

const who = (role: string, clinicId = A) => JSON.stringify({ id: `u-${role}`, email: `${role}@x.test`, role, clinicId });
async function call(method: string, path: string, role?: string, body?: unknown, clinic = A) {
  const r = await fetch(`${base}${path}`, {
    method, headers: { 'content-type': 'application/json', ...(role ? { 'x-test-user': who(role, clinic) } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json: any = null; try { json = await r.json(); } catch { /* empty */ }
  return { status: r.status, json, data: json?.data ?? json, text: JSON.stringify(json) };
}
const CLINICAL = ['allergies', 'medicalConditions', 'currentMedications', 'dentalNotes', 'bloodGroup'];
const noClinicalLeak = (text: string) => { for (const s of ['penicillin', 'diabetes', 'metformin', 'anxious patient', 'SECRET NOTE', 'toothache', 'Root canal']) expect(text).not.toContain(s); };
const fam = { familyHeadId: PA, relationship: 'spouse' };

const EIGHT: [string, string, unknown][] = [
  ['GET', '/patients', null], ['GET', '/patients/stats', null], ['GET', `/patients/${PA}`, null], ['GET', `/patients/${PA}/family`, null], ['GET', `/patients/${PA}/timeline`, null],
  ['POST', '/patients', { fullName: 'N', phone: '+919811111111' }], ['PATCH', `/patients/${PA}`, { fullName: 'x' }], ['PATCH', `/patients/${PA}/family-link`, fam],
];

describe('assistant: no patient access of any kind', () => {
  it.each(EIGHT)('%s %s → 403 and the data layer is never touched', async (m, p, b) => {
    const r = await call(m, p, 'assistant', b ?? undefined);
    expect(r.status).toBe(403);
    expect(touched).toBe(0);
  });
  it('unauthenticated → 401 on all eight', async () => {
    for (const [m, p, b] of EIGHT) expect((await call(m, p, undefined, b ?? undefined)).status).toBe(401);
  });
  it('an unknown role holds nothing → 403', async () => {
    expect((await call('GET', '/patients', 'hacker')).status).toBe(403);
  });
});

describe('receptionist: demographics yes, clinical no', () => {
  it('may list, read detail (with contact details) and read the timeline, without any clinical field', async () => {
    const list = await call('GET', '/patients', 'receptionist');
    expect(list.status).toBe(200);
    expect(list.text).toContain('Asha Rao');
    const detail = await call('GET', `/patients/${PA}`, 'receptionist');
    expect(detail.status).toBe(200);
    expect(detail.data.phone).toBe('+919800000001');
    for (const k of CLINICAL) expect(detail.data).not.toHaveProperty(k);
    expect(detail.data.clinicalRestricted).toBe(true);
    expect(detail.data.appointments[0]).not.toHaveProperty('clinicalNotes');
    expect(detail.data.appointments[0]).not.toHaveProperty('chiefComplaint');
    noClinicalLeak(detail.text);
    const tl = await call('GET', `/patients/${PA}/timeline`, 'receptionist');
    expect(tl.status).toBe(200);
    expect(tl.data.clinicalRestricted).toBe(true);
    noClinicalLeak(tl.text);
  });
  it('may create a patient with demographics; the response carries no clinical keys', async () => {
    const r = await call('POST', '/patients', 'receptionist', { fullName: 'New Person', phone: '+919811111111', city: 'Pune' });
    expect(r.status).toBe(201);
    for (const k of CLINICAL) expect(r.data).not.toHaveProperty(k);
    expect(rows.find((x) => x.id === 'new-1')!.clinicId).toBe(A);
  });
  it('create with allergies or medical history is REJECTED (403), not silently dropped; nothing is stored', async () => {
    for (const extra of [{ allergies: 'penicillin' }, { medicalHistory: 'diabetes' }]) {
      const before = rows.length;
      const r = await call('POST', '/patients', 'receptionist', { fullName: 'N', phone: '+919811111111', ...extra });
      expect(r.status).toBe(403);
      expect(r.text).toMatch(/clinical permission/i);
      expect(rows.length).toBe(before);
    }
  });
  it('may update demographic fields', async () => {
    const r = await call('PATCH', `/patients/${PA}`, 'receptionist', { fullName: 'Asha R. Rao', city: 'Mumbai', waOptIn: false });
    expect(r.status).toBe(200);
    expect(rows[0].fullName).toBe('Asha R. Rao');
    for (const k of CLINICAL) expect(r.data).not.toHaveProperty(k);
  });
  it('update touching allergies or medical history is REJECTED (403) and nothing changes, even when mixed with demographics', async () => {
    for (const body of [{ allergies: 'none' }, { medicalHistory: 'none' }, { fullName: 'Changed', allergies: 'none' }]) {
      const r = await call('PATCH', `/patients/${PA}`, 'receptionist', body);
      expect(r.status).toBe(403);
      expect(rows[0].allergies).toEqual(['penicillin']);
      expect(rows[0].medicalConditions).toEqual(['diabetes']);
      expect(rows[0].fullName).toBe('Asha Rao');
    }
  });
  it('may link family (patients:write)', async () => {
    expect((await call('PATCH', `/patients/${GHOST}/family-link`, 'receptionist', fam)).status).toBe(404);   // reaches the service (unknown member)
  });
});

describe('dentist: demographics read plus clinical access, clinic-bound', () => {
  it('reads demographics AND clinical fields (patient and nested appointment notes)', async () => {
    const d = await call('GET', `/patients/${PA}`, 'dentist');
    expect(d.status).toBe(200);
    expect(d.data.allergies).toEqual(['penicillin']);
    expect(d.data.medicalConditions).toEqual(['diabetes']);
    expect(d.data.appointments[0].clinicalNotes).toBe('SECRET NOTE');
    expect(d.data).not.toHaveProperty('clinicalRestricted');
    const tl = await call('GET', `/patients/${PA}/timeline`, 'dentist');
    expect(tl.text).toContain('Root canal');
  });
  it('may perform a clinical update (allergies, medical history) and it is stored', async () => {
    const r = await call('PATCH', `/patients/${PA}`, 'dentist', { allergies: 'penicillin, latex', medicalHistory: 'diabetes, hypertension' });
    expect(r.status).toBe(200);
    expect(rows[0].allergies).toEqual(['penicillin', 'latex']);
    expect(rows[0].medicalConditions).toEqual(['diabetes', 'hypertension']);
  });
  it('may NOT create patients, change demographics or link family (no patients:write) → 403, nothing written', async () => {
    expect((await call('POST', '/patients', 'dentist', { fullName: 'N', phone: '+919811111111' })).status).toBe(403);
    expect((await call('PATCH', `/patients/${PA}`, 'dentist', { fullName: 'Hack' })).status).toBe(403);
    expect((await call('PATCH', `/patients/${PA}`, 'dentist', { fullName: 'Hack', allergies: 'x' })).status).toBe(403);
    expect((await call('PATCH', `/patients/${PA}/family-link`, 'dentist', fam)).status).toBe(403);
    expect(rows[0].fullName).toBe('Asha Rao');
    expect(rows.length).toBe(2);
  });
  it('CLINIC BOUNDARY: a clinic-A dentist cannot read or update a clinic-B patient (404, nothing changed)', async () => {
    for (const p of [`/patients/${PB}`, `/patients/${PB}/timeline`, `/patients/${PB}/family`]) expect((await call('GET', p, 'dentist')).status).toBe(404);
    expect((await call('PATCH', `/patients/${PB}`, 'dentist', { allergies: 'x' })).status).toBe(404);
    expect(rows[1].allergies).toEqual(['latex']);
    const list = await call('GET', '/patients', 'dentist');
    expect(list.text).not.toContain('Other Clinic');
  });
  it('the clinic comes from the token: a body clinicId is ignored', async () => {
    const r = await call('PATCH', `/patients/${PA}`, 'dentist', { allergies: 'x', clinicId: B });
    expect(r.status).toBe(200);
    expect(rows[0].clinicId).toBe(A);
  });
});

describe('administrators: administrative access, NO automatic clinical access', () => {
  it.each(['clinic_admin', 'super_admin'])('%s reads and writes demographics but sees no clinical field and cannot write one', async (role) => {
    const d = await call('GET', `/patients/${PA}`, role);
    expect(d.status).toBe(200);
    expect(d.data.phone).toBe('+919800000001');
    expect(d.data.outstandingBalance).toBe(500);                 // billing:read is still held
    for (const k of CLINICAL) expect(d.data).not.toHaveProperty(k);
    noClinicalLeak(d.text);
    expect((await call('PATCH', `/patients/${PA}`, role, { city: 'Nashik' })).status).toBe(200);
    expect((await call('POST', '/patients', role, { fullName: 'Adm', phone: '+919822222222' })).status).toBe(201);
    const w = await call('PATCH', `/patients/${PA}`, role, { allergies: 'x' });
    expect(w.status).toBe(403);
    expect(rows[0].allergies).toEqual(['penicillin']);
  });
  it('a super_admin is still bound to the clinic in the token (no cross-clinic read)', async () => {
    expect((await call('GET', `/patients/${PB}`, 'super_admin')).status).toBe(404);
  });
});

describe('owner decision: bloodGroup is clinical (treatments:read / treatments:write); dateOfBirth stays demographic', () => {
  it.each(['receptionist', 'clinic_admin', 'super_admin'])('%s: bloodGroup is absent from list, detail, timeline-less responses and create/update responses', async (role) => {
    const list = await call('GET', '/patients', role);
    expect(list.status).toBe(200);
    expect(list.text).not.toContain('A_POS');
    expect(list.text).not.toContain('bloodGroup');
    const detail = await call('GET', `/patients/${PA}`, role);
    expect(detail.status).toBe(200);
    expect(detail.data).not.toHaveProperty('bloodGroup');
    expect(detail.text).not.toContain('A_POS');
    const tl = await call('GET', `/patients/${PA}/timeline`, role);
    expect(tl.text).not.toContain('A_POS');
  });
  it.each(['receptionist', 'clinic_admin', 'super_admin'])('%s: writing bloodGroup is rejected with 403 on create and update, alone or mixed with demographics; nothing changes', async (role) => {
    const before = rows.length;
    const c = await call('POST', '/patients', role, { fullName: 'N', phone: '+919811111111', bloodGroup: 'O+' });
    expect(c.status).toBe(403);
    expect(rows.length).toBe(before);
    for (const body of [{ bloodGroup: 'O+' }, { fullName: 'Changed', bloodGroup: 'O+' }]) {
      const u = await call('PATCH', `/patients/${PA}`, role, body);
      expect(u.status).toBe(403);
      expect(rows[0].bloodGroup).toBe('A_POS');
      expect(rows[0].fullName).toBe('Asha Rao');
    }
  });
  it('assistant: no patient route is reachable, so bloodGroup is neither readable nor writable (403)', async () => {
    expect((await call('GET', `/patients/${PA}`, 'assistant')).status).toBe(403);
    expect((await call('PATCH', `/patients/${PA}`, 'assistant', { bloodGroup: 'O+' })).status).toBe(403);
    expect(rows[0].bloodGroup).toBe('A_POS');
  });
  it('dentist: reads bloodGroup (detail) and may update it (treatments:write); stored', async () => {
    const d = await call('GET', `/patients/${PA}`, 'dentist');
    expect(d.status).toBe(200);
    expect(d.data.bloodGroup).toBe('A_POS');
    const u = await call('PATCH', `/patients/${PA}`, 'dentist', { bloodGroup: 'O+' });
    expect(u.status).toBe(200);
    expect(rows[0].bloodGroup).not.toBe('A_POS');
  });
  it('dentist: a bloodGroup write cannot smuggle a demographic change (403, nothing changed)', async () => {
    expect((await call('PATCH', `/patients/${PA}`, 'dentist', { bloodGroup: 'O+', fullName: 'Hack' })).status).toBe(403);
    expect(rows[0].fullName).toBe('Asha Rao');
    expect(rows[0].bloodGroup).toBe('A_POS');
  });
  it('dateOfBirth stays demographic: receptionist and administrators can read it and update it; it is not redacted', async () => {
    for (const role of ['receptionist', 'clinic_admin', 'super_admin']) {
      const u = await call('PATCH', `/patients/${PA}`, role, { dateOfBirth: '1990-05-01' });
      expect(u.status).toBe(200);
      expect(String((rows[0] as any).dateOfBirth ?? '')).toContain('1990');
    }
  });
  it('cross-clinic: a clinic-A dentist cannot read or write clinic-B bloodGroup (404, unchanged)', async () => {
    expect((await call('GET', `/patients/${PB}`, 'dentist')).status).toBe(404);
    expect((await call('PATCH', `/patients/${PB}`, 'dentist', { bloodGroup: 'O+' })).status).toBe(404);
    expect(rows[1].bloodGroup).toBe('unknown');
  });
});
