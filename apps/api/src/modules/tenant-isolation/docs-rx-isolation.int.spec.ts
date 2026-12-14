/**
 * SEC-03 / RG-03, phase 4A: patient DOCUMENTS and PRESCRIPTIONS (+ templates), clinic A vs clinic B, through the REAL authentication stack
 * (genuine signed JWTs -> TenantMiddleware -> passport JwtStrategy with real user lookup -> JwtAuthGuard -> TenantIsolationGuard -> Roles/Permissions
 * guards -> real controllers, real services, real Prisma) on a REAL PostgreSQL database. Stubbed: CacheService and TokenBlacklistService (in-memory,
 * no Redis), S3Service (records every upload/presign request; no AWS), AiTaggingService, PdfService (returns the JSON of the data it was given, so a test
 * can see WHOSE data would be printed). Not exercised: real S3 object access control (bucket policy / key guessing), real PDF rendering, browser, production.
 *
 * Skipped unless TEST_DATABASE_URL is set. Use ONLY a disposable database on 127.0.0.1:55432 (never port 5432, never dentalease_db).
 */
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.setTimeout(180_000);

import { MiddlewareConsumer, Module, NestModule, INestApplication, ValidationPipe, VersioningType } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CacheService } from '../../cache/cache.service';
import { TokenBlacklistService } from '../../cache/token-blacklist.service';
import { TenantMiddleware } from '../../common/middleware/tenant.middleware';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TenantIsolationGuard } from '../../common/guards/tenant-isolation.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { JwtStrategy } from '../auth/strategies/jwt.strategy';
import { PatientsController } from '../patients/patients.controller';
import { PatientsService } from '../patients/patients.service';
import { EhrController } from '../ehr/ehr.controller';
import { EhrService } from '../ehr/ehr.service';
import { S3Service } from '../documents/s3.service';
import { AiTaggingService } from '../documents/ai-tagging.service';
import { DocumentsController } from '../documents/documents.controller';
import { DocumentsService } from '../documents/documents.service';
import { PrescriptionsController, PrescriptionTemplatesController } from '../prescriptions/prescriptions.controller';
import { PrescriptionsService } from '../prescriptions/prescriptions.service';
import { PdfService } from '../prescriptions/pdf.service';
import { assertTarget, assertServerIdentity, describeTargetGuard } from '../../test-support/disposable-db';
import { MemoryCache } from '../../test-support/jwt-harness';
import { fingerprint as sharedFingerprint, changed } from '../../test-support/db-fingerprint';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;
describeTargetGuard();

const SECRET = 'sec03-docrx-access-secret-' + 'Zx9QwErTy'.repeat(4);

const cache = new MemoryCache();
const blacklist = { isRevoked: async () => false, getUserRevocationTime: async () => null };
const s3 = {
  uploads: [] as Array<{ clinicId: string; patientId: string; name: string }>, presigned: [] as string[],
  upload: async (buf: Buffer, _mime: string, name: string, clinicId: string, patientId: string, type: string) => { s3.uploads.push({ clinicId, patientId, name }); return { s3Key: `${clinicId}/${patientId}/${type}/${name}`, sizeBytes: buf.length }; },
  presignedGetUrl: async (key: string) => { s3.presigned.push(key); return `https://s3.test/${key}?sig=stub`; },
  attachPresignedUrls: async (docs: any[]) => Promise.all(docs.map(async (x) => ({ ...x, url: await s3.presignedGetUrl(x.s3Key) }))),
};
const pdfInput: any[] = [];
const pdf = { generatePrescriptionPdf: async (rx: any) => { pdfInput.push(rx); return Buffer.from(`%PDF-stub ${JSON.stringify({ id: rx.id, clinic: rx.clinic?.name, patient: rx.patient?.fullName })}`); } };

let prisma: PrismaClient; const svc: Record<string, any> = {};

@Module({
  imports: [PassportModule.register({ defaultStrategy: 'jwt' }), JwtModule.register({})],
  controllers: [PatientsController, EhrController, DocumentsController, PrescriptionsController, PrescriptionTemplatesController],
  providers: [
    JwtStrategy,
    { provide: ConfigService, useValue: { get: (k: string) => (k === 'jwt.secret' ? SECRET : undefined) } },
    { provide: PrismaService, useFactory: () => prisma }, { provide: CacheService, useValue: cache }, { provide: TokenBlacklistService, useValue: blacklist },
    { provide: S3Service, useValue: s3 }, { provide: AiTaggingService, useValue: { tag: async () => ({ auto: [], suggested: [] }) } }, { provide: PdfService, useValue: pdf },
    { provide: PatientsService, useFactory: () => svc.patients }, { provide: EhrService, useFactory: () => svc.ehr },
    { provide: DocumentsService, useFactory: () => svc.docs }, { provide: PrescriptionsService, useFactory: () => svc.rx },
    TenantMiddleware,
    { provide: APP_GUARD, useClass: JwtAuthGuard }, { provide: APP_GUARD, useClass: TenantIsolationGuard },
    { provide: APP_GUARD, useClass: RolesGuard }, { provide: APP_GUARD, useClass: PermissionsGuard },
  ],
})
class Harness implements NestModule { configure(consumer: MiddlewareConsumer) { consumer.apply(TenantMiddleware).forRoutes('*'); } }

type Role = 'admin' | 'dentist' | 'reception';
const ROLE: Record<Role, string> = { admin: 'clinic_admin', dentist: 'dentist', reception: 'receptionist' };

d('SEC-03 phase 4A: documents and prescriptions isolation through real JWT authentication on PostgreSQL', () => {
  let app: INestApplication; let base: string; const jwt = new JwtService({}); const tag = Date.now().toString(36);
  interface Clinic { id: string; mark: string; slug: string; users: Record<Role, string>; patient: string; visit: string; doc: Record<string, string>; docKey: string; rx: string; rx2: string; tpl: string; tplDel: string; }
  const mk = (m: string): Clinic => ({ id: '', mark: `${m}${tag}`, slug: `${m.toLowerCase()}${tag}`, users: {} as any, patient: '', visit: '', doc: {}, docKey: '', rx: '', rx2: '', tpl: '', tplDel: '' });
  const A = mk('ZDRXALPHA'); const B = mk('ZDRXBRAVO');

  const tok = (c: Clinic, role: Role) => jwt.sign({ sub: c.users[role], email: `${role}.${c.slug}@docrx.test`, role: ROLE[role], clinicId: c.id, clinicSlug: c.slug, clinicName: c.mark }, { secret: SECRET, expiresIn: '15m' } as any);
  async function call(c: Clinic, role: Role, method: string, path: string, body?: unknown) {
    const headers: Record<string, string> = { authorization: `Bearer ${tok(c, role)}` };
    let payload: any; if (body instanceof FormData) payload = body; else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    const r = await fetch(`${base}${path}`, { signal: AbortSignal.timeout(15_000), method, headers, body: payload });
    const ct = r.headers.get('content-type') ?? ''; let json: any = null; let text = '';
    if (ct.includes('json')) { try { json = await r.json(); } catch { /* empty */ } } else { text = Buffer.from(await r.arrayBuffer()).toString('latin1'); }
    return { status: r.status, json, text, ct, data: json && typeof json === 'object' && 'data' in json ? json.data : json };
  }
  const form = (fields: Record<string, string>, name = 'scan.pdf') => { const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.append(k, v); f.append('file', new Blob(['%PDF-1.4 test ' + name], { type: 'application/pdf' }), name); return f; };
  const q = (sql: string, ...a: any[]) => prisma.$queryRawUnsafe<any[]>(sql, ...a);
  const fingerprint = (clinicId: string) => sharedFingerprint(prisma, clinicId, async (out) => {   // tables without clinic_id that hang off a clinic-owned parent
    const items = await q(`select count(*)::int n, coalesce(md5(string_agg(x::text,'|' order by x::text)),'') h from prescription_items x where prescription_id in (select id from prescriptions where clinic_id=$1::uuid)`, clinicId);
    out['prescription_items'] = `${items[0].n}:${items[0].h}`;
  });
  const needles = () => [B.mark, B.id, B.patient, B.visit, B.docKey, B.rx, B.rx2, B.tpl, B.tplDel, ...Object.values(B.doc), ...Object.values(B.users), `doc-${B.mark}`, `Drug ${B.mark}`, `Tpl ${B.mark}`];
  const leaks = (j: unknown) => { const s = JSON.stringify(j ?? ''); return needles().filter((n) => n && s.includes(n)); };
  const nonEmptyArrays = (v: any, p = '$'): string[] => Array.isArray(v) ? (v.length ? [p] : []) : v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => nonEmptyArrays(x, `${p}.${k}`)) : [];
  let fpA0: Record<string, string>; let fpB0: Record<string, string>;

  beforeAll(async () => {
    assertTarget(url);
    prisma = new PrismaClient({ datasources: { db: { url } } });
    await assertServerIdentity(prisma);
    svc.patients = new PatientsService(prisma as any, cache as any); svc.ehr = new EhrService(prisma as any);
    svc.docs = new DocumentsService(prisma as any, s3 as any, { tag: async () => ({ auto: [], suggested: [] }) } as any); svc.rx = new PrescriptionsService(prisma as any, pdf as any);
    for (const c of [A, B]) {
      c.id = (await prisma.clinic.create({ data: { name: c.mark, slug: c.slug, email: `${c.slug}@docrx.test` } as any })).id;
      for (const role of ['admin', 'dentist', 'reception'] as Role[]) c.users[role] = (await prisma.user.create({ data: { clinicId: c.id, email: `${role}.${c.slug}@docrx.test`, passwordHash: 'x', fullName: `${role} ${c.mark}`, role: ROLE[role], activatedAt: new Date() } as any })).id;
    }
    const mod = await Test.createTestingModule({ imports: [Harness] }).compile();
    app = mod.createNestApplication({ logger: ['error'] });
    app.setGlobalPrefix('api'); app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: false, transform: true, transformOptions: { enableImplicitConversion: true } }));
    await app.listen(0, '127.0.0.1'); base = `${await app.getUrl()}/api/v1`;
  });
  afterAll(async () => { if (app) { (app.getHttpServer() as any).closeAllConnections?.(); await app.close(); } if (prisma) await prisma.$disconnect(); });

  async function seed(c: Clinic, n: string) {
    const must = (w: string, r: { status: number; data: any; json?: any }) => { if (![200, 201].includes(r.status)) throw new Error(`seed ${c.mark} ${w}: HTTP ${r.status} ${JSON.stringify(r.json).slice(0, 160)}`); return r.data; };
    c.patient = must('patient', await call(c, 'reception', 'POST', '/patients', { fullName: `Patient ${c.mark}`, phone: `+9100000${n}1`, waOptIn: false })).id;
    c.visit = must('visit', await call(c, 'dentist', 'POST', `/patients/${c.patient}/ehr/visits`, { dentistId: c.users.dentist, visitDate: new Date().toISOString().slice(0, 10), chiefComplaint: `Pain ${c.mark}` })).id;
    for (const k of ['read', 'patch', 'del']) {
      const doc = must(`doc ${k}`, await call(c, 'reception', 'POST', `/patients/${c.patient}/documents`, form({ type: 'consent_form', description: `Doc ${k} ${c.mark}`, ...(k === 'read' ? { visitId: c.visit } : {}) }, `doc-${c.mark}-${k}.pdf`)));
      c.doc[k] = doc.id; if (k === 'read') c.docKey = doc.s3Key;
    }
    const rxBody = (extra: object = {}) => ({ dentistId: c.users.dentist, items: [{ medicineName: `Drug ${c.mark}`, dosage: '500mg', frequency: 'bd', duration: '5d' }], notes: `Rx notes ${c.mark}`, ...extra });
    c.rx = must('rx', await call(c, 'dentist', 'POST', `/patients/${c.patient}/prescriptions`, rxBody({ visitId: c.visit }))).id;
    c.rx2 = must('rx2', await call(c, 'dentist', 'POST', `/patients/${c.patient}/prescriptions`, rxBody())).id;
    c.tpl = must('tpl', await call(c, 'dentist', 'POST', '/prescription-templates', { name: `Tpl ${c.mark}`, items: [{ medicineName: `Drug ${c.mark}`, dosage: '1', frequency: 'od', duration: '1d' }] })).id;
    c.tplDel = must('tplDel', await call(c, 'dentist', 'POST', '/prescription-templates', { name: `Tpl del ${c.mark}`, items: [{ medicineName: `Drug ${c.mark}`, dosage: '1', frequency: 'od', duration: '1d' }] })).id;
  }

  /** T = clinic whose records are targeted, me = caller's clinic. `hidden`: 404, or 200 with no data (a list scoped by clinic). */
  interface Op { name: string; role: Role; method: string; path: (T: Clinic, me: Clinic) => string; body?: (T: Clinic, me: Clinic) => unknown; ok: number[]; kind: 'one' | 'list'; }
  const P = (c: Clinic) => `/patients/${c.patient}`;
  const rxItem = (me: Clinic) => ({ dentistId: me.users.dentist, items: [{ medicineName: 'X', dosage: '1', frequency: 'od', duration: '1d' }] });
  const OPS: Op[] = [
    // documents
    { name: 'GET documents (list, foreign patient)', kind: 'list', role: 'reception', method: 'GET', path: (T) => `${P(T)}/documents`, ok: [200] },
    { name: 'GET documents/search?q=<B marker> (foreign patient)', kind: 'list', role: 'reception', method: 'GET', path: (T) => `${P(T)}/documents/search?q=${T.mark}`, ok: [200] },
    { name: 'GET documents/visit/:visitId (foreign patient, foreign visit)', kind: 'one', role: 'reception', method: 'GET', path: (T) => `${P(T)}/documents/visit/${T.visit}`, ok: [200] },
    { name: 'GET documents/visit/:visitId (own patient, foreign visit)', kind: 'one', role: 'reception', method: 'GET', path: (T, me) => `${P(me)}/documents/visit/${T.visit}`, ok: [404] },
    { name: 'GET documents/:id (foreign patient)', kind: 'one', role: 'reception', method: 'GET', path: (T) => `${P(T)}/documents/${T.doc.read}`, ok: [200] },
    { name: 'GET documents/:id (own patient URL, foreign document id)', kind: 'one', role: 'reception', method: 'GET', path: (T, me) => `${P(me)}/documents/${T.doc.read}`, ok: [404] },
    { name: 'PATCH documents/:id (foreign patient)', kind: 'one', role: 'reception', method: 'PATCH', path: (T) => `${P(T)}/documents/${T.doc.patch}`, body: () => ({ description: 'hijacked', tags: ['hijacked'] }), ok: [200] },
    { name: 'PATCH documents/:id (own patient URL, foreign document id)', kind: 'one', role: 'reception', method: 'PATCH', path: (T, me) => `${P(me)}/documents/${T.doc.patch}`, body: () => ({ description: 'hijacked' }), ok: [404] },
    { name: 'DELETE documents/:id (foreign patient)', kind: 'one', role: 'reception', method: 'DELETE', path: (T) => `${P(T)}/documents/${T.doc.del}`, ok: [200] },
    { name: 'DELETE documents/:id (own patient URL, foreign document id)', kind: 'one', role: 'reception', method: 'DELETE', path: (T, me) => `${P(me)}/documents/${T.doc.del}`, ok: [404] },
    { name: 'POST documents (upload to foreign patient)', kind: 'one', role: 'reception', method: 'POST', path: (T) => `${P(T)}/documents`, body: () => form({ type: 'report', description: 'planted' }, 'planted.pdf'), ok: [201] },
    { name: 'POST documents (own patient, foreign visitId)', kind: 'one', role: 'reception', method: 'POST', path: (T, me) => `${P(me)}/documents`, body: (T) => form({ type: 'report', visitId: T.visit }, 'planted2.pdf'), ok: [404] },
    // prescriptions
    { name: 'GET prescriptions (list, foreign patient)', kind: 'list', role: 'dentist', method: 'GET', path: (T) => `${P(T)}/prescriptions`, ok: [200] },
    { name: 'GET prescriptions/:rxId (foreign patient)', kind: 'one', role: 'dentist', method: 'GET', path: (T) => `${P(T)}/prescriptions/${T.rx}`, ok: [200] },
    { name: 'GET prescriptions/:rxId (own patient URL, foreign rx id)', kind: 'one', role: 'dentist', method: 'GET', path: (T, me) => `${P(me)}/prescriptions/${T.rx}`, ok: [404] },
    { name: 'GET prescriptions/:rxId/pdf (foreign patient)', kind: 'one', role: 'dentist', method: 'GET', path: (T) => `${P(T)}/prescriptions/${T.rx}/pdf`, ok: [200] },
    { name: 'GET prescriptions/:rxId/pdf (own patient URL, foreign rx id)', kind: 'one', role: 'dentist', method: 'GET', path: (T, me) => `${P(me)}/prescriptions/${T.rx2}/pdf`, ok: [404] },
    { name: 'POST prescriptions (foreign patient)', kind: 'one', role: 'dentist', method: 'POST', path: (T) => `${P(T)}/prescriptions`, body: (_T, me) => rxItem(me), ok: [201] },
    { name: 'POST prescriptions (own patient, foreign visitId)', kind: 'one', role: 'dentist', method: 'POST', path: (T, me) => `${P(me)}/prescriptions`, body: (T, me) => ({ ...rxItem(me), visitId: T.visit }), ok: [404] },
    { name: 'POST prescriptions (own patient, foreign templateId)', kind: 'one', role: 'dentist', method: 'POST', path: (T, me) => `${P(me)}/prescriptions`, body: (T, me) => ({ ...rxItem(me), templateId: T.tpl }), ok: [404] },
    { name: 'POST prescriptions (own patient, foreign dentistId as clinic_admin-less caller)', kind: 'one', role: 'dentist', method: 'POST', path: (T, me) => `${P(me)}/prescriptions`, body: (T, me) => ({ ...rxItem(me), dentistId: T.users.dentist }), ok: [404, 403] },
    // templates
    { name: 'DELETE prescription-templates/:id (foreign)', kind: 'one', role: 'dentist', method: 'DELETE', path: (T) => `/prescription-templates/${T.tplDel}`, ok: [200] },
  ];

  it('seeds both clinics through authenticated requests', async () => {
    await seed(A, '91'); await seed(B, '92');
    for (const t of ['documents', 'prescriptions', 'prescription_templates', 'visits', 'patients']) for (const c of [A, B]) expect((await q(`select count(*)::int n from ${t} where clinic_id=$1::uuid`, c.id))[0].n).toBeGreaterThan(0);
    expect(s3.uploads.every((u) => [A.id, B.id].includes(u.clinicId))).toBe(true);
    expect(B.docKey.startsWith(`${B.id}/`)).toBe(true);
    fpA0 = await fingerprint(A.id); fpB0 = await fingerprint(B.id);
    expect(Object.keys(fpB0).length).toBeGreaterThan(10);
  });

  describe('clinic A (genuine token) against clinic B records', () => {
    beforeAll(() => { s3.uploads.length = 0; s3.presigned.length = 0; pdfInput.length = 0; });
    it.each(OPS.map((o) => [o.name, o] as const))('%s', async (_n, op) => {
      const r = await call(A, op.role, op.method, op.path(B, A), op.body?.(B, A));
      expect(JSON.stringify(r.json ?? '') + r.text).not.toMatch(new RegExp(needles().filter(Boolean).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')));
      if (op.kind === 'list') { expect([200, 404]).toContain(r.status); if (r.status === 200) expect(nonEmptyArrays(r.data.items ?? r.data)).toEqual([]); }
      else expect([404, 403]).toContain(r.status);
      if (r.status !== 403 && op.ok.includes(404) === false && op.kind === 'one') expect(r.status).toBe(404);
    });
    it('no foreign object key was presigned, no foreign patient/clinic reached S3, and no foreign data reached the PDF renderer', () => {
      expect(s3.presigned.filter((k) => k.startsWith(`${B.id}/`))).toEqual([]);
      expect(s3.uploads).toEqual([]);                      // every cross-clinic upload was refused before any S3 call
      expect(pdfInput).toEqual([]);
    });
    it('own-scope lists contain only A: prescription templates and A\'s own documents/prescriptions', async () => {
      const t = await call(A, 'dentist', 'GET', '/prescription-templates');
      expect(t.status).toBe(200); expect((t.data as any[]).map((x) => x.id).sort()).toEqual([A.tpl, A.tplDel].sort());
      const d1 = await call(A, 'reception', 'GET', `${P(A)}/documents`); expect(d1.status).toBe(200);
      expect(d1.data.items.map((x: any) => x.id).sort()).toEqual(Object.values(A.doc).sort()); expect(leaks(d1.json)).toEqual([]);
      const r1 = await call(A, 'dentist', 'GET', `${P(A)}/prescriptions`); expect(r1.status).toBe(200);
      expect(r1.data.items.map((x: any) => x.id).sort()).toEqual([A.rx, A.rx2].sort()); expect(leaks(r1.json)).toEqual([]);
    });
    it('FOREIGN AND OWN ROWS UNCHANGED: every refused attempt left clinic B and clinic A byte-identical', async () => {
      expect(changed(fpB0, await fingerprint(B.id))).toEqual([]);
      expect(changed(fpA0, await fingerprint(A.id))).toEqual([]);
    });
  });

  describe('forged clinicId / patientId / resource identifiers in bodies and queries', () => {
    it('upload to A\'s patient with clinicId/patientId = B in the multipart body lands in A, under A\'s S3 prefix', async () => {
      s3.uploads.length = 0;
      const r = await call(A, 'reception', 'POST', `${P(A)}/documents`, form({ type: 'report', clinicId: B.id, patientId: B.patient, uploadedById: B.users.reception }, 'tamper.pdf'));
      expect(r.status).toBe(201);
      const row = (await q(`select clinic_id::text c, patient_id::text p, uploaded_by_id::text u, s3_key k from documents where id=$1::uuid`, r.data.id))[0];
      expect(row).toMatchObject({ c: A.id, p: A.patient, u: A.users.reception }); expect(row.k.startsWith(`${A.id}/${A.patient}/`)).toBe(true);
      expect(s3.uploads).toEqual([{ clinicId: A.id, patientId: A.patient, name: 'tamper.pdf' }]);
    });
    it('PATCH own document with clinicId/patientId/s3Key/isActive in the body changes only description/tags', async () => {
      const before = (await q(`select clinic_id::text c, patient_id::text p, s3_key k, is_active a from documents where id=$1::uuid`, A.doc.patch))[0];
      const r = await call(A, 'reception', 'PATCH', `${P(A)}/documents/${A.doc.patch}`, { description: 'ok', clinicId: B.id, patientId: B.patient, s3Key: B.docKey, isActive: false });
      expect(r.status).toBe(200);
      expect((await q(`select clinic_id::text c, patient_id::text p, s3_key k, is_active a from documents where id=$1::uuid`, A.doc.patch))[0]).toEqual(before);
    });
    it('list/search with ?clinicId=<B>&patientId=<B>&q=<B marker> stay within A', async () => {
      for (const p of [`${P(A)}/documents?clinicId=${B.id}&patientId=${B.patient}`, `${P(A)}/documents/search?q=${B.mark}&clinicId=${B.id}`, `${P(A)}/prescriptions?clinicId=${B.id}&patientId=${B.patient}`]) {
        const r = await call(A, p.includes('prescriptions') ? 'dentist' : 'reception', 'GET', p); expect(r.status).toBe(200); expect(leaks(r.json)).toEqual([]);
      }
    });
    it('create prescription / template with clinicId/patientId = B in the body belongs to A', async () => {
      const r = await call(A, 'dentist', 'POST', `${P(A)}/prescriptions`, { ...rxItem(A), clinicId: B.id, patientId: B.patient, issuedAt: '2001-01-01' });
      expect(r.status).toBe(201);
      expect((await q(`select clinic_id::text c, patient_id::text p from prescriptions where id=$1::uuid`, r.data.id))[0]).toEqual({ c: A.id, p: A.patient });
      const t = await call(A, 'dentist', 'POST', '/prescription-templates', { name: `Tamper ${tag}`, items: rxItem(A).items, clinicId: B.id });
      expect(t.status).toBe(201); expect((await q(`select clinic_id::text c from prescription_templates where id=$1::uuid`, t.data.id))[0].c).toBe(A.id);
    });
    it('malformed identifiers are rejected before any lookup (400), never resolved across clinics', async () => {
      for (const p of [`${P(A)}/documents/not-a-uuid`, `/patients/not-a-uuid/documents`, `${P(A)}/prescriptions/not-a-uuid`, `${P(A)}/prescriptions/${B.rx}%20OR%201=1`]) {
        expect([400, 404]).toContain((await call(A, p.includes('prescriptions') ? 'dentist' : 'reception', 'GET', p)).status);
      }
    });
    it('B\'s rows are still byte-identical after the tampering attempts', async () => { expect(changed(fpB0, await fingerprint(B.id))).toEqual([]); });
  });

  describe('positive controls: the same operations succeed for the owning clinic B on its own ids', () => {
    beforeAll(() => { pdfInput.length = 0; });
    it.each(OPS.filter((o) => !/own patient/.test(o.name)).map((o) => [o.name, o] as const))('%s', async (_n, op) => {
      const r = await call(B, op.role, op.method, op.path(B, B), op.body?.(B, B));
      expect(op.ok).toContain(r.status);
    });
    it('B reads its own document (with a presigned URL under B\'s prefix), its prescription and its PDF (B\'s data only)', async () => {
      const d1 = await call(B, 'reception', 'GET', `${P(B)}/documents/${B.doc.read}`); expect(d1.status).toBe(200); expect(d1.data.url).toContain(`/${B.id}/`);
      const x = await call(B, 'dentist', 'GET', `${P(B)}/prescriptions/${B.rx}`); expect(x.status).toBe(200); expect(x.data.items[0].medicineName).toBe(`Drug ${B.mark}`);
      const p = await call(B, 'dentist', 'GET', `${P(B)}/prescriptions/${B.rx}/pdf`); expect(p.status).toBe(200); expect(p.ct).toContain('application/pdf');
      expect(pdfInput.every((r) => r.clinic?.name === B.mark || r.patient?.fullName === `Patient ${B.mark}`)).toBe(true);
    });
    it('the owning clinic\'s writes really took effect', async () => {
      expect((await q(`select description from documents where id=$1::uuid`, B.doc.patch))[0].description).toBe('hijacked');   // B's own PATCH (the control)
      expect((await q(`select is_active from documents where id=$1::uuid`, B.doc.del))[0].is_active).toBe(false);
      expect((await q(`select is_active from prescription_templates where id=$1::uuid`, B.tplDel))[0].is_active).toBe(false);
    });
  });
});
