/**
 * SEC-03 / RG-03, phase 2: cross-tenant isolation of the PHI core (patients, appointments and slots, EHR and visits) on a REAL PostgreSQL
 * database, over HTTP. Complements tenant-isolation.int.spec.ts (billing, EHR, documents, prescriptions, clinic-management, notifications),
 * which does not mount PatientsController or AppointmentsController.
 *
 * Real controllers, real services, real Prisma, real RolesGuard + PermissionsGuard, the production ValidationPipe settings and a working in-memory
 * cache (so slot-cache bleed between clinics would be visible). Authentication is simulated with an `x-test-user` header as in the other HTTP specs:
 * the JWT strategy and TenantMiddleware are therefore NOT exercised here (see "limits" in the tracker). Evidence type: database-backed, HTTP-level,
 * no browser, no production, no provider.
 *
 * Two clinics (A = caller, B = victim) are seeded through the application's own routes. Then, as a clinic-A user:
 *   1. every read, list, write and nested route on clinic-B ids is attempted (404, or a 200 that contains none of B's data);
 *   2. `clinicId` in the query string is tried on every list;
 *   3. a content hash of EVERY table row owned by clinic B (and by A) is compared before/after: foreign records must be byte-identical;
 *   4. `clinicId` / `patientId` in a request body cannot move a record into another clinic;
 *   5. the same operations succeed for B on B's own ids (positive controls), so a 404 above is isolation and not a broken route.
 *
 * Skipped unless TEST_DATABASE_URL is set. Use ONLY a disposable database on 127.0.0.1:55432 (never port 5432, never dentalease_db).
 */
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.setTimeout(180_000);

import { CanActivate, ExecutionContext, Injectable, INestApplication, UnauthorizedException, ValidationPipe, VersioningType } from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CacheService } from '../../cache/cache.service';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { PatientsController } from '../patients/patients.controller';
import { PatientsService } from '../patients/patients.service';
import { AppointmentsController } from '../appointments/appointments.controller';
import { AppointmentsService } from '../appointments/appointments.service';
import { SlotsService } from '../appointments/slots.service';
import { EhrController } from '../ehr/ehr.controller';
import { EhrService } from '../ehr/ehr.service';
import { assertTarget, assertServerIdentity, describeTargetGuard } from '../../test-support/disposable-db';
import { MemoryCache } from '../../test-support/jwt-harness';
import { fingerprint as sharedFingerprint, changed } from '../../test-support/db-fingerprint';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;
describeTargetGuard();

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


type Role = 'admin' | 'dentist' | 'reception';
const ROLE: Record<Role, string> = { admin: 'clinic_admin', dentist: 'dentist', reception: 'receptionist' };

d('SEC-03 PHI-core isolation on PostgreSQL (patients, appointments, EHR; HTTP, real services)', () => {
  let prisma: PrismaClient; let app: INestApplication; let base: string; const cache = new MemoryCache();
  const tag = Date.now().toString(36);

  interface Clinic { id: string; mark: string; phones: string[]; users: Record<Role, string>; patient: string; patient2: string; ids: Record<string, string>; }
  const mk = (m: string, p: string): Clinic => ({ id: '', mark: `${m}${tag}`, phones: [`+9100000${p}1`, `+9100000${p}2`], users: {} as any, patient: '', patient2: '', ids: {} });
  const A = mk('ZPHIALPHA', '71'); const B = mk('ZPHIBRAVO', '72');
  const monday = (() => { const x = new Date(); x.setUTCDate(x.getUTCDate() + 14); while (x.getUTCDay() !== 1) x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); })();
  const tuesday = (() => { const x = new Date(`${monday}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); })();

  async function call(c: Clinic, role: Role, method: string, path: string, body?: unknown) {
    const headers: Record<string, string> = { 'x-test-user': JSON.stringify({ id: c.users[role], email: `${role}@x.test`, role: ROLE[role], clinicId: c.id }), 'content-type': 'application/json' };
    const r = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    let json: any = null; try { json = await r.json(); } catch { /* empty */ }
    return { status: r.status, json, data: json && typeof json === 'object' && 'data' in json ? json.data : json };
  }
  const q = (sql: string, ...a: any[]) => prisma.$queryRawUnsafe<any[]>(sql, ...a);

  const fingerprint = (clinicId: string) => sharedFingerprint(prisma, clinicId);
  const count = async (table: string, clinicId: string) => (await q(`select count(*)::int n from "${table}" where clinic_id=$1::uuid`, clinicId))[0].n as number;

  beforeAll(async () => {
    assertTarget(url);
    prisma = new PrismaClient({ datasources: { db: { url } } });
    await assertServerIdentity(prisma);

    const emitter: any = { emit: jest.fn(), emitAsync: jest.fn() };
    const mod = await Test.createTestingModule({
      controllers: [PatientsController, AppointmentsController, EhrController],
      providers: [
        { provide: PrismaService, useValue: prisma },
        { provide: CacheService, useValue: cache },
        { provide: EventEmitter2, useValue: emitter },
        { provide: PatientsService, useFactory: () => new PatientsService(prisma as any, cache as any) },
        { provide: AppointmentsService, useFactory: () => new AppointmentsService(prisma as any, cache as any, emitter) },
        { provide: SlotsService, useFactory: () => new SlotsService(prisma as any, cache as any) },
        { provide: EhrService, useFactory: () => new EhrService(prisma as any) },
        { provide: APP_GUARD, useClass: FakeAuthGuard }, { provide: APP_GUARD, useClass: RolesGuard }, { provide: APP_GUARD, useClass: PermissionsGuard },
      ],
    }).compile();
    app = mod.createNestApplication({ logger: ['error'] });
    app.setGlobalPrefix('api');
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: false, transform: true, transformOptions: { enableImplicitConversion: true } }));
    await app.listen(0, '127.0.0.1');
    base = `${await app.getUrl()}/api/v1`;

    for (const [c, nm] of [[A, 'pa'], [B, 'pb']] as const) {
      c.id = (await prisma.clinic.create({ data: { name: c.mark, slug: `${nm}${tag}`, email: `${nm}${tag}@phi.test` } as any })).id;
      for (const role of ['admin', 'dentist', 'reception'] as Role[]) {
        c.users[role] = (await prisma.user.create({ data: { clinicId: c.id, email: `${role}.${nm}${tag}@phi.test`, passwordHash: 'x', fullName: `${role} ${c.mark}`, role: ROLE[role], activatedAt: new Date() } as any })).id;
      }
      c.patient = (await prisma.patient.create({ data: { clinicId: c.id, patientCode: `${nm}-${tag}-1`, fullName: `Patient One ${c.mark}`, phone: c.phones[0], waOptIn: false } as any })).id;
    }
  });
  afterAll(async () => { if (app) await app.close(); if (prisma) await prisma.$disconnect(); });

  /** Seed through the application's routes where one exists, so the rows are real tenant-stamped records. */
  async function seed(c: Clinic) {
    const must = (what: string, r: { status: number; data: any }, ok = [200, 201]) => { if (!ok.includes(r.status)) throw new Error(`seed ${c.mark} ${what}: HTTP ${r.status} ${JSON.stringify(r.data).slice(0, 200)}`); return r.data; };
    c.patient2 = must('patient2', await call(c, 'reception', 'POST', '/patients', { fullName: `Patient Two ${c.mark}`, phone: c.phones[1], waOptIn: false })).id;
    must('slots', await call(c, 'admin', 'POST', '/appointments/slots/generate', { dentistId: c.users.dentist, date: monday, workStart: '09:00', workEnd: '13:00', slotDuration: 30 }));
    const slots = await q(`select id, left(start_time::text,5) t from appointment_slots where clinic_id=$1::uuid and slot_date=$2::date order by start_time`, c.id, monday);
    const slotAt = (t: string) => slots.find((s) => s.t === t)?.id as string;
    c.ids.slotBlock = slotAt('10:30'); c.ids.slotFree = slotAt('11:00');
    const book = async (t: string) => must(`book ${t}`, await call(c, 'reception', 'POST', '/appointments', { patientId: c.patient, dentistId: c.users.dentist, date: monday, startTime: t, type: 'consultation' })).id as string;
    c.ids.a1 = await book('09:00'); c.ids.a2 = await book('09:30'); c.ids.a3 = await book('10:00');
    c.ids.visit = must('visit', await call(c, 'dentist', 'POST', `/patients/${c.patient}/ehr/visits`, { dentistId: c.users.dentist, visitDate: monday, chiefComplaint: `Pain ${c.mark}`, clinicalNotes: `Notes ${c.mark}` })).id;
    must('tooth', await call(c, 'dentist', 'PATCH', `/patients/${c.patient}/ehr/chart/tooth/16`, { condition: 'decayed', notes: `Tooth ${c.mark}`, reason: 'seed: initial charting' }));
    must('family', await call(c, 'reception', 'PATCH', `/patients/${c.patient2}/family-link`, { familyHeadId: c.patient, relationship: 'spouse' }));
  }

  /** `T` = the clinic whose records are targeted, `me` = the clinic of the caller. Every op is tried as A against B, then as B against B (positive control). */
  interface Op { name: string; role: Role; method: string; path: (T: Clinic, me: Clinic) => string; body?: (T: Clinic, me: Clinic) => unknown; ok: number[]; list?: 'own' | 'empty'; alt?: number[]; }
  const ehr = (p: string) => `/ehr${p}`;
  const OPS: Op[] = [
    // ── patients
    { name: 'GET patients (list)', list: 'own', role: 'reception', method: 'GET', path: () => '/patients', ok: [200] },
    { name: 'GET patients?clinicId=<B> (query tampering)', list: 'own', role: 'reception', method: 'GET', path: (T) => `/patients?clinicId=${T.id}`, ok: [200] },
    { name: 'GET patients?search=<B marker>', list: 'empty', role: 'reception', method: 'GET', path: (T) => `/patients?search=${T.mark}`, ok: [200] },
    { name: 'GET patients?search=<B phone>', list: 'empty', role: 'reception', method: 'GET', path: (T) => `/patients?search=${encodeURIComponent(T.phones[1])}`, ok: [200] },
    { name: 'GET patients/stats', list: 'own', role: 'reception', method: 'GET', path: (T) => `/patients/stats?clinicId=${T.id}`, ok: [200] },
    { name: 'GET patients/:id', role: 'reception', method: 'GET', path: (T) => `/patients/${T.patient}`, ok: [200] },
    { name: 'GET patients/:id/family', role: 'reception', method: 'GET', path: (T) => `/patients/${T.patient}/family`, ok: [200] },
    { name: 'GET patients/:id/timeline', role: 'reception', method: 'GET', path: (T) => `/patients/${T.patient}/timeline`, ok: [200] },
    { name: 'PATCH patients/:id', role: 'reception', method: 'PATCH', path: (T) => `/patients/${T.patient2}`, body: () => ({ fullName: 'hijacked', city: 'hijacked' }), ok: [200] },
    { name: 'PATCH patients/:id/family-link (foreign member)', role: 'reception', method: 'PATCH', path: (T) => `/patients/${T.patient2}/family-link`, body: (T) => ({ familyHeadId: T.patient, relationship: 'child' }), ok: [200] },
    { name: 'PATCH patients/:id/family-link (own member, foreign head)', role: 'reception', method: 'PATCH', path: (T, me) => `/patients/${me.patient2}/family-link`, body: (T) => ({ familyHeadId: T.patient, relationship: 'child' }), ok: [200] },
    // ── appointments and slots
    { name: 'GET appointments (list)', list: 'own', role: 'reception', method: 'GET', path: () => '/appointments', ok: [200] },
    { name: 'GET appointments?clinicId=<B> (query tampering)', list: 'own', role: 'reception', method: 'GET', path: (T) => `/appointments?clinicId=${T.id}`, ok: [200] },
    { name: 'GET appointments?patientId=<B patient>', list: 'empty', role: 'reception', method: 'GET', path: (T) => `/appointments?patientId=${T.patient}`, ok: [200] },
    { name: 'GET appointments?dentistId=<B dentist>', list: 'empty', role: 'reception', method: 'GET', path: (T) => `/appointments?dentistId=${T.users.dentist}&clinicId=${T.id}`, ok: [200] },
    { name: 'GET appointments?date=<day with B appointments>&clinicId=<B>', list: 'own', role: 'reception', method: 'GET', path: (T) => `/appointments?date=${monday}&clinicId=${T.id}`, ok: [200] },
    { name: 'GET appointments/today?dentistId=<B dentist>', list: 'empty', role: 'reception', method: 'GET', path: (T) => `/appointments/today?dentistId=${T.users.dentist}&clinicId=${T.id}`, ok: [200] },
    { name: 'GET appointments/slots?dentistId=<B dentist>', list: 'empty', role: 'reception', method: 'GET', path: (T) => `/appointments/slots?dentistId=${T.users.dentist}&date=${monday}`, ok: [200] },
    { name: 'GET appointments/slots?includeAll=true (B dentist)', list: 'empty', role: 'admin', method: 'GET', path: (T) => `/appointments/slots?dentistId=${T.users.dentist}&date=${monday}&includeAll=true`, ok: [200] },
    { name: 'GET appointments/:id', role: 'reception', method: 'GET', path: (T) => `/appointments/${T.ids.a1}`, ok: [200] },
    { name: 'PATCH appointments/:id/status', role: 'reception', method: 'PATCH', path: (T) => `/appointments/${T.ids.a2}/status`, body: () => ({ status: 'confirmed' }), ok: [200] },
    { name: 'POST appointments/:id/reschedule', role: 'reception', method: 'POST', path: (T) => `/appointments/${T.ids.a3}/reschedule`, body: () => ({ date: monday, startTime: '12:30' }), ok: [200, 201] },
    { name: 'POST appointments (foreign patient + foreign dentist)', role: 'reception', method: 'POST', path: () => '/appointments', body: (T) => ({ patientId: T.patient, dentistId: T.users.dentist, date: monday, startTime: '11:00', type: 'consultation' }), ok: [201] },
    { name: 'POST appointments (own patient, foreign dentist)', role: 'reception', method: 'POST', path: () => '/appointments', body: (T, me) => ({ patientId: me.patient, dentistId: T.users.dentist, date: monday, startTime: '11:30', type: 'consultation' }), ok: [201] },
    { name: 'POST appointments (foreign patient, own dentist)', role: 'reception', method: 'POST', path: () => '/appointments', body: (T, me) => ({ patientId: T.patient, dentistId: me.users.dentist, date: monday, startTime: '12:00', type: 'consultation' }), ok: [201] },
    { name: 'POST appointments/slots/generate (foreign dentist)', role: 'admin', method: 'POST', path: () => '/appointments/slots/generate', body: (T) => ({ dentistId: T.users.dentist, date: tuesday, workStart: '09:00', workEnd: '10:00', slotDuration: 30 }), ok: [201, 200] },
    { name: 'PATCH appointments/slots/:slotId/block', role: 'admin', method: 'PATCH', path: (T) => `/appointments/slots/${T.ids.slotBlock}/block`, body: () => ({ reason: 'hijacked' }), ok: [200] },
    { name: 'PATCH appointments/slots/:slotId/unblock', role: 'admin', method: 'PATCH', path: (T) => `/appointments/slots/${T.ids.slotBlock}/unblock`, ok: [200] },
    // ── EHR and visits (nested routes bound to the patient in the URL)
    { name: 'GET ehr/chart', role: 'dentist', method: 'GET', path: (T) => `/patients/${T.patient}${ehr('/chart')}`, ok: [200] },
    { name: 'PATCH ehr/chart/tooth/16', role: 'dentist', method: 'PATCH', path: (T) => `/patients/${T.patient}${ehr('/chart/tooth/16')}`, body: () => ({ condition: 'missing', notes: 'hijacked', reason: 'cross-tenant probe' }), ok: [200] },
    { name: 'PATCH ehr/chart/bulk', role: 'dentist', method: 'PATCH', path: (T) => `/patients/${T.patient}${ehr('/chart/bulk')}`, body: () => ({ fdiNumbers: [11, 12], condition: 'missing', reason: 'cross-tenant probe' }), ok: [200] },
    { name: 'GET ehr/timeline', role: 'dentist', method: 'GET', path: (T) => `/patients/${T.patient}${ehr('/timeline')}`, ok: [200] },
    { name: 'GET ehr/timeline (own patient, ?clinicId=<B>)', list: 'own', role: 'dentist', method: 'GET', path: (T, me) => `/patients/${me.patient}${ehr('/timeline')}?clinicId=${T.id}`, ok: [200] },
    { name: 'POST ehr/visits (foreign patient)', role: 'dentist', method: 'POST', path: (T) => `/patients/${T.patient}${ehr('/visits')}`, body: (T, me) => ({ dentistId: me.users.dentist, visitDate: monday, chiefComplaint: 'x' }), ok: [201] },
    { name: 'POST ehr/visits (own patient, foreign dentist id)', alt: [403], role: 'dentist', method: 'POST', path: (T, me) => `/patients/${me.patient}${ehr('/visits')}`, body: (T) => ({ dentistId: T.users.dentist, visitDate: monday, chiefComplaint: 'x' }), ok: [201] },
    { name: 'POST ehr/visits (own patient, foreign appointmentId)', role: 'dentist', method: 'POST', path: (T, me) => `/patients/${me.patient}${ehr('/visits')}`, body: (T, me) => ({ dentistId: me.users.dentist, visitDate: monday, appointmentId: T.ids.a1 }), ok: [201] },
    { name: 'GET ehr/visits/:visitId', role: 'dentist', method: 'GET', path: (T) => `/patients/${T.patient}${ehr(`/visits/${T.ids.visit}`)}`, ok: [200] },
    { name: 'GET ehr/visits/:visitId (own patient URL + foreign visit)', role: 'dentist', method: 'GET', path: (T, me) => `/patients/${me.patient}${ehr(`/visits/${T.ids.visit}`)}`, ok: [200] },
    { name: 'PATCH ehr/visits/:visitId', role: 'dentist', method: 'PATCH', path: (T) => `/patients/${T.patient}${ehr(`/visits/${T.ids.visit}`)}`, body: () => ({ clinicalNotes: 'hijacked' }), ok: [200] },
    { name: 'PATCH ehr/visits/:visitId (own patient URL + foreign visit)', role: 'dentist', method: 'PATCH', path: (T, me) => `/patients/${me.patient}${ehr(`/visits/${T.ids.visit}`)}`, body: () => ({ clinicalNotes: 'hijacked' }), ok: [200] },
    { name: 'POST ehr/visits/:visitId/diagnoses', role: 'dentist', method: 'POST', path: (T) => `/patients/${T.patient}${ehr(`/visits/${T.ids.visit}/diagnoses`)}`, body: () => ({ description: 'hijacked' }), ok: [201] },
    { name: 'POST ehr/visits/:visitId/diagnoses (own patient URL + foreign visit)', role: 'dentist', method: 'POST', path: (T, me) => `/patients/${me.patient}${ehr(`/visits/${T.ids.visit}/diagnoses`)}`, body: () => ({ description: 'hijacked' }), ok: [201] },
  ];

  const foreignNeedles = () => [B.mark, B.id, B.patient, B.patient2, ...B.phones, ...Object.values(B.ids), ...Object.values(B.users)].filter(Boolean) as string[];
  const nonEmptyArrays = (v: any, path = '$'): string[] => Array.isArray(v) ? (v.length ? [path] : []) : v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => nonEmptyArrays(x, `${path}.${k}`)) : [];
  const leaks = (json: unknown) => { const s = JSON.stringify(json ?? ''); return foreignNeedles().filter((n) => s.includes(n)); };
  let fpB0: Record<string, string>; let fpA0: Record<string, string>;

  it('seeds two clinics through the application routes', async () => {
    await seed(A); await seed(B);
    for (const c of [A, B]) {
      for (const t of ['patients', 'appointments', 'appointment_slots', 'visits', 'teeth', 'dental_charts', 'patient_family_members']) {
        expect(await count(t, c.id)).toBeGreaterThan(0);
      }
    }
    expect(new Set([...Object.values(A.ids), ...Object.values(B.ids), A.patient, A.patient2, B.patient, B.patient2]).size).toBe(Object.values(A.ids).length * 2 + 4);
    // prime the slot cache with B's data: a cache key that forgot its clinic would now hand it to A
    const primed = await call(B, 'reception', 'GET', `/appointments/slots?dentistId=${B.users.dentist}&date=${monday}`);
    expect(primed.status).toBe(200); expect(nonEmptyArrays(primed.data).length).toBeGreaterThan(0);
    expect([...cache.keysSeen].some((k) => k.includes(B.id))).toBe(true);
    fpB0 = await fingerprint(B.id); fpA0 = await fingerprint(A.id);
    expect(Object.keys(fpB0).length).toBeGreaterThan(10);
  });

  describe('clinic A caller against clinic B records', () => {
    it.each(OPS.map((o) => [o.name, o] as const))('%s', async (_n, op) => {
      const r = await call(A, op.role, op.method, op.path(B, A), op.body?.(B, A));
      expect(leaks(r.json)).toEqual([]);                                   // nothing of B's (names, ids, phones, markers), in any status, in any field
      if (op.list === 'own') expect(r.status).toBe(200);                   // an own-scope listing: A's rows only (checked precisely below)
      else if (op.list === 'empty') { expect(r.status).toBe(200); expect(nonEmptyArrays(r.data)).toEqual([]); }
      else expect(op.alt ? [404, ...op.alt] : [404]).toContain(r.status);  // single record / foreign parent: not found, nothing disclosed
    });

    it('own-scope lists contain exactly A\'s rows (patients, appointments), also when ?clinicId=<B> is supplied', async () => {
      const aPatients = new Set((await q(`select id::text from patients where clinic_id=$1::uuid`, A.id)).map((x) => x.id));
      const aAppts = new Set((await q(`select id::text from appointments where clinic_id=$1::uuid`, A.id)).map((x) => x.id));
      for (const p of ['/patients', `/patients?clinicId=${B.id}`]) {
        const r = await call(A, 'reception', 'GET', p); const ids: string[] = (r.data.items ?? r.data).map((x: any) => x.id);
        expect(ids.length).toBe(aPatients.size); expect(ids.every((i) => aPatients.has(i))).toBe(true);
      }
      for (const p of ['/appointments', `/appointments?clinicId=${B.id}`, `/appointments?date=${monday}&clinicId=${B.id}`]) {
        const r = await call(A, 'reception', 'GET', p); const ids: string[] = (r.data.items ?? r.data).map((x: any) => x.id);
        expect(ids.length).toBe(aAppts.size); expect(ids.every((i) => aAppts.has(i))).toBe(true);
      }
    });
    it('patient statistics count only A\'s patients (not B\'s), whatever clinicId the query carries', async () => {
      const n = await count('patients', A.id);
      for (const p of ['/patients/stats', `/patients/stats?clinicId=${B.id}`]) {
        const r = await call(A, 'reception', 'GET', p);
        expect(r.status).toBe(200); expect(r.data.total).toBe(n);
      }
    });
    it('A reading the slots of A\'s own dentist is served from A\'s cache key and never contains B\'s slots', async () => {
      const r = await call(A, 'reception', 'GET', `/appointments/slots?dentistId=${A.users.dentist}&date=${monday}`);
      const bSlots = new Set((await q(`select id::text from appointment_slots where clinic_id=$1::uuid`, B.id)).map((x) => x.id));
      expect(r.status).toBe(200); expect((r.data as any[]).length).toBeGreaterThan(0);
      expect((r.data as any[]).every((s) => !bSlots.has(s.id))).toBe(true);
    });
    it('a patient phone that exists only in clinic B can be registered in A, and the answer does not reveal B', async () => {
      const r = await call(A, 'reception', 'POST', '/patients', { fullName: `Same phone ${tag}`, phone: B.phones[1] });
      expect(r.status).toBe(201); expect(r.data.clinicId ?? A.id).toBe(A.id);
      const row = await q(`select clinic_id::text c from patients where id=$1::uuid`, r.data.id);
      expect(row[0].c).toBe(A.id);
      // and the duplicate check is per clinic: the same phone again IN A is the only conflict
      const again = await call(A, 'reception', 'POST', '/patients', { fullName: `Same phone again ${tag}`, phone: B.phones[1] });
      expect(again.status).toBe(409); expect(JSON.stringify(again.json)).not.toMatch(new RegExp(`${B.mark}|${B.id}|${B.patient}|${B.patient2}`));
    });
  });

  it('FOREIGN RECORDS UNCHANGED: every row owned by clinic B is byte-identical after all cross-clinic attempts; A gained only the one patient it legitimately created', async () => {
    const fpB1 = await fingerprint(B.id); const fpA1 = await fingerprint(A.id);
    expect(changed(fpB0, fpB1)).toEqual([]);
    expect(changed(fpA0, fpA1)).toEqual(['patients']);                      // refused creates, books and visits left nothing behind in A either
    expect(await count('patients', A.id)).toBe(3);
  });

  describe('clinicId / patientId in the request body cannot move a record into another clinic', () => {
    it('POST patients {clinicId: B}', async () => {
      const before = await count('patients', B.id);
      const r = await call(A, 'reception', 'POST', '/patients', { fullName: `Tamper ${tag}`, phone: `+9100000799${tag.length}`, clinicId: B.id });
      expect(r.status).toBe(201);
      expect((await q(`select clinic_id::text c from patients where id=$1::uuid`, r.data.id))[0].c).toBe(A.id);
      expect(await count('patients', B.id)).toBe(before);
    });
    it('PATCH patients/:id (own) with {clinicId: B} does not retarget the patient; a foreign id with clinicId=A is still 404', async () => {
      const r = await call(A, 'reception', 'PATCH', `/patients/${A.patient2}`, { city: `Town ${tag}`, clinicId: B.id });
      expect(r.status).toBe(200);
      expect((await q(`select clinic_id::text c, city from patients where id=$1::uuid`, A.patient2))[0]).toMatchObject({ c: A.id, city: `Town ${tag}` });
      const x = await call(A, 'reception', 'PATCH', `/patients/${B.patient2}`, { city: 'x', clinicId: A.id });
      expect(x.status).toBe(404);
      expect((await q(`select clinic_id::text c from patients where id=$1::uuid`, B.patient2))[0].c).toBe(B.id);
    });
    it('POST appointments {clinicId: B}: the appointment lands in A', async () => {
      const before = await count('appointments', B.id);
      const r = await call(A, 'reception', 'POST', '/appointments', { patientId: A.patient, dentistId: A.users.dentist, date: monday, startTime: '11:00', type: 'consultation', clinicId: B.id });
      expect(r.status).toBe(201);
      expect((await q(`select clinic_id::text c from appointments where id=$1::uuid`, r.data.id))[0].c).toBe(A.id);
      expect(await count('appointments', B.id)).toBe(before);
    });
    it('PATCH appointments/:id/status of B\'s appointment with {clinicId: A} is 404 and the row is unchanged', async () => {
      const before = (await q(`select status::text s, clinic_id::text c from appointments where id=$1::uuid`, B.ids.a2))[0];
      const r = await call(A, 'reception', 'PATCH', `/appointments/${B.ids.a2}/status`, { status: 'confirmed', clinicId: A.id });
      expect(r.status).toBe(404);
      expect((await q(`select status::text s, clinic_id::text c from appointments where id=$1::uuid`, B.ids.a2))[0]).toEqual(before);
    });
    it('POST appointments/slots/generate {clinicId: B}: the slots land in A', async () => {
      const before = await count('appointment_slots', B.id);
      const r = await call(A, 'admin', 'POST', '/appointments/slots/generate', { dentistId: A.users.dentist, date: tuesday, workStart: '09:00', workEnd: '10:00', slotDuration: 30, clinicId: B.id });
      expect([200, 201]).toContain(r.status);
      expect(await count('appointment_slots', B.id)).toBe(before);
      expect((await q(`select count(*)::int n from appointment_slots where clinic_id=$1::uuid and slot_date=$2::date`, A.id, tuesday))[0].n).toBe(2);
    });
    it('POST ehr/visits {clinicId: B, patientId: B patient} on A\'s patient route: the visit belongs to A and to A\'s patient', async () => {
      const before = await count('visits', B.id);
      const r = await call(A, 'dentist', 'POST', `/patients/${A.patient}/ehr/visits`, { dentistId: A.users.dentist, visitDate: monday, chiefComplaint: `Own ${tag}`, clinicId: B.id, patientId: B.patient });
      expect(r.status).toBe(201);
      expect((await q(`select clinic_id::text c, patient_id::text p from visits where id=$1::uuid`, r.data.id))[0]).toEqual({ c: A.id, p: A.patient });
      expect(await count('visits', B.id)).toBe(before);
    });
    it('PATCH ehr tooth {clinicId: B} edits A\'s chart only', async () => {
      const r = await call(A, 'dentist', 'PATCH', `/patients/${A.patient}/ehr/chart/tooth/17`, { condition: 'filled', notes: `own ${tag}`, reason: 'own-clinic write', clinicId: B.id });
      expect(r.status).toBe(200);
      expect((await q(`select condition::text c from teeth where clinic_id=$1::uuid and fdi_number=17 and chart_id=(select id from dental_charts where patient_id=$2::uuid)`, A.id, A.patient))[0].c).toBe('filled');
      expect((await q(`select count(*)::int n from teeth where clinic_id=$1::uuid and condition::text='filled'`, B.id))[0].n).toBe(0);
    });
    it('B\'s records are still byte-identical after the tampering attempts', async () => {
      expect(changed(fpB0, await fingerprint(B.id))).toEqual([]);
    });
  });

  describe('positive controls: the same routes work for the owning clinic (B) on B\'s own ids', () => {
    it.each(OPS.map((o) => [o.name, o] as const))('%s', async (_n, op) => {
      const r = await call(B, op.role, op.method, op.path(B, B), op.body?.(B, B));
      expect(op.ok).toContain(r.status);
    });
    it('B\'s own lists contain B\'s data and none of A\'s', async () => {
      for (const p of ['/patients', '/appointments', `/appointments/slots?dentistId=${B.users.dentist}&date=${monday}`]) {
        const r = await call(B, 'reception', 'GET', p); const txt = JSON.stringify(r.json);
        expect(r.status).toBe(200); expect(txt.includes(B.mark) || txt.includes(B.id) || txt.includes(B.users.dentist)).toBe(true);
        for (const n of [A.mark, A.id, A.patient, A.patient2, ...Object.values(A.ids)]) expect(txt).not.toContain(n);
      }
    });
    it('the owning clinic\'s writes really took effect in the database', async () => {
      expect((await q(`select status::text s from appointments where id=$1::uuid`, B.ids.a2))[0].s).toBe('confirmed');
      expect((await q(`select status::text s from appointments where id=$1::uuid`, B.ids.a3))[0].s).toBe('rescheduled');
      expect((await q(`select city from patients where id=$1::uuid`, B.patient2))[0].city).toBe('hijacked');   // B's own PATCH (the control), not A's attempt
      expect((await q(`select condition::text c from teeth where clinic_id=$1::uuid and fdi_number=16`, B.id))[0].c).toBe('missing');
    });
  });
});
