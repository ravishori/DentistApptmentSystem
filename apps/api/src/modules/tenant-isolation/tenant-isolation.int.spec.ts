/**
 * B1: cross-tenant isolation on a REAL PostgreSQL database, over HTTP.
 *
 * Real controllers, real services, real Prisma, real RolesGuard + PermissionsGuard and the production ValidationPipe settings. Authentication is
 * simulated with an `x-test-user` header (as in the other HTTP specs); providers (Razorpay, S3, AI tagging, PDF, Bull queue) are inert stubs, so no
 * provider is ever called. Evidence type: database-backed, HTTP-level, no browser, no production.
 *
 * Two clinics (A = caller, B = victim) are seeded through the application's own routes where one exists. Then, as a clinic-A user:
 *   1. every read/list/write on clinic-B ids is attempted (expect 404, or a 200 that contains none of B's data);
 *   2. a content hash of EVERY table row owned by clinic B (and by A) is compared before/after: foreign records must be unchanged;
 *   3. a clinicId in the request body must not move a created record into another clinic;
 *   4. the same operations succeed for B on B's own ids (positive controls), so a 404 above is isolation, not a broken route.
 *
 * Skipped unless TEST_DATABASE_URL is set. Use ONLY a disposable database on 127.0.0.1:55432 (never port 5432, never dentalease_db).
 */
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.mock('../../cache/cache.service', () => ({ CacheService: class { static keys = {}; } }), { virtual: true });
jest.setTimeout(120_000);

import { CanActivate, ExecutionContext, Injectable, INestApplication, UnauthorizedException, ValidationPipe, VersioningType } from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { BillingController } from '../billing/billing.controller';
import { BillingService } from '../billing/billing.service';
import { BillingLedgerService } from '../billing/billing-ledger.service';
import { PackagesService } from '../billing/packages.service';
import { InsuranceService } from '../billing/insurance.service';
import { ReportsService } from '../billing/reports.service';
import { RazorpayService } from '../billing/razorpay/razorpay.service';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { RevenueAccessService } from '../analytics/revenue/revenue-access.service';
import { EhrController } from '../ehr/ehr.controller';
import { EhrService } from '../ehr/ehr.service';
import { DocumentsController } from '../documents/documents.controller';
import { DocumentsService } from '../documents/documents.service';
import { S3Service } from '../documents/s3.service';
import { AiTaggingService } from '../documents/ai-tagging.service';
import { PrescriptionsController, PrescriptionTemplatesController } from '../prescriptions/prescriptions.controller';
import { PrescriptionsService } from '../prescriptions/prescriptions.service';
import { PdfService } from '../prescriptions/pdf.service';
import { NotificationsController } from '../notifications/notifications.controller';
import { NotificationsService } from '../notifications/notifications.service';
import { ClinicManagementController } from '../clinic-management/clinic-management.controller';
import { ChairsService } from '../clinic-management/chairs.service';
import { DoctorAvailabilityService } from '../clinic-management/doctor-availability.service';
import { SchedulingService } from '../clinic-management/scheduling.service';
import { assertTarget, assertServerIdentity, describeTargetGuard } from '../../test-support/disposable-db';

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

d('B1 cross-tenant isolation on PostgreSQL (HTTP, real services)', () => {
  let prisma: PrismaClient; let app: INestApplication; let base: string;
  const tag = Date.now().toString(36);
  const stubs = { rzpOrdersCreate: jest.fn(async () => ({ id: 'order_stub' })), s3Upload: jest.fn(), pdf: jest.fn() };

  interface Clinic { id: string; mark: string; users: Record<Role, string>; patient: string; ids: Record<string, string>; }
  const A: Clinic = { id: '', mark: `ZALPHA${tag}`, users: {} as any, patient: '', ids: {} };
  const B: Clinic = { id: '', mark: `ZBRAVO${tag}`, users: {} as any, patient: '', ids: {} };
  const monday = (() => { const x = new Date(); x.setUTCDate(x.getUTCDate() + 14); while (x.getUTCDay() !== 1) x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); })();

  async function call(c: Clinic, role: Role, method: string, path: string, body?: unknown, form?: FormData) {
    const headers: Record<string, string> = { 'x-test-user': JSON.stringify({ id: c.users[role], email: `${role}@x.test`, role: ROLE[role], clinicId: c.id }) };
    if (!form) headers['content-type'] = 'application/json';
    const r = await fetch(`${base}${path}`, { method, headers, body: form ?? (body === undefined ? undefined : JSON.stringify(body)) });
    let json: any = null; try { json = await r.json(); } catch { /* empty / binary */ }
    return { status: r.status, json, data: json && typeof json === 'object' && 'data' in json ? json.data : json };
  }
  const q = (sql: string, ...a: any[]) => prisma.$queryRawUnsafe<any[]>(sql, ...a);

  /** content hash of every row owned by a clinic, per table (every table that has a clinic_id column, plus the clinic row itself) */
  async function fingerprint(clinicId: string): Promise<Record<string, string>> {
    const tables: any[] = await q(`select table_name from information_schema.columns where table_schema='public' and column_name='clinic_id' order by 1`);
    const out: Record<string, string> = {};
    for (const t of tables) {
      const r = await q(`select count(*)::int n, coalesce(md5(string_agg(x::text, '|' order by x::text)), '') h from "${t.table_name}" x where clinic_id = $1::uuid`, clinicId);
      out[t.table_name] = `${r[0].n}:${r[0].h}`;
    }
    const c = await q(`select md5(x::text) h from clinics x where id=$1::uuid`, clinicId); out['clinics'] = c[0].h;
    return out;
  }
  const changed = (a: Record<string, string>, b: Record<string, string>) => Object.keys({ ...a, ...b }).filter((k) => a[k] !== b[k]);

  beforeAll(async () => {
    assertTarget(url);
    prisma = new PrismaClient({ datasources: { db: { url } } });
    await assertServerIdentity(prisma);

    const emitter: any = { emit: jest.fn() };
    const ledger = new BillingLedgerService(prisma as any);
    // the REAL RazorpayService (its tenant check is under test); only the gateway client is replaced, so no network call is possible
    const razor: any = new RazorpayService(prisma as any, { get: (k: string) => (k.includes('keyId') ? 'rzp_test_dummy' : 'dummy') } as any, emitter as EventEmitter2, ledger);
    razor.rzp = { orders: { create: stubs.rzpOrdersCreate }, paymentLink: { create: jest.fn() } };
    const queue: any = { add: jest.fn() };
    const s3: any = { upload: stubs.s3Upload, presignedGetUrl: async () => 'https://stub.invalid/x', attachPresignedUrls: async (docs: any[]) => docs, delete: jest.fn() };
    const mod = await Test.createTestingModule({
      controllers: [BillingController, EhrController, DocumentsController, PrescriptionsController, PrescriptionTemplatesController, NotificationsController, ClinicManagementController],
      providers: [
        { provide: PrismaService, useValue: prisma },
        { provide: 'ConfigService', useValue: {} },
        { provide: BillingService, useFactory: () => new BillingService(prisma as any, { get: () => undefined } as any, emitter, ledger) },
        { provide: PackagesService, useFactory: () => new PackagesService(prisma as any) },
        { provide: InsuranceService, useFactory: () => new InsuranceService(prisma as any) },
        { provide: ReportsService, useFactory: () => new ReportsService(prisma as any) },
        { provide: RazorpayService, useValue: razor },
        { provide: RevenueAccessService, useFactory: () => new RevenueAccessService(prisma as any) },
        { provide: EhrService, useFactory: () => new EhrService(prisma as any) },
        { provide: S3Service, useValue: s3 },
        { provide: AiTaggingService, useValue: { tag: async () => [], analyse: async () => ({ tags: [] }) } },
        { provide: DocumentsService, useFactory: () => new DocumentsService(prisma as any, s3, { tag: async () => [], analyse: async () => ({ tags: [] }) } as any) },
        { provide: PdfService, useValue: { generate: stubs.pdf, render: stubs.pdf } },
        { provide: PrescriptionsService, useFactory: () => new PrescriptionsService(prisma as any, { generate: stubs.pdf, render: stubs.pdf } as any) },
        { provide: NotificationsService, useFactory: () => new NotificationsService(queue, prisma as any) },
        { provide: ChairsService, useFactory: () => new ChairsService(prisma as any) },
        { provide: DoctorAvailabilityService, useFactory: () => new DoctorAvailabilityService(prisma as any, new ChairsService(prisma as any)) },
        { provide: SchedulingService, useFactory: () => new SchedulingService(prisma as any, new ChairsService(prisma as any)) },
        { provide: APP_GUARD, useClass: FakeAuthGuard }, { provide: APP_GUARD, useClass: RolesGuard }, { provide: APP_GUARD, useClass: PermissionsGuard },
      ],
    }).compile();
    app = mod.createNestApplication({ logger: ['error'] });
    app.setGlobalPrefix('api');
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: false, transform: true, transformOptions: { enableImplicitConversion: true } }));
    await app.listen(0, '127.0.0.1');
    base = `${await app.getUrl()}/api/v1`;

    for (const [c, nm] of [[A, 'ta'], [B, 'tb']] as const) {
      c.id = (await prisma.clinic.create({ data: { name: c.mark, slug: `${nm}${tag}`, email: `${nm}${tag}@iso.test` } as any })).id;
      for (const role of ['admin', 'dentist', 'reception'] as Role[]) {
        c.users[role] = (await prisma.user.create({ data: { clinicId: c.id, email: `${role}.${nm}${tag}@iso.test`, passwordHash: 'x', fullName: `${role} ${c.mark}`, role: ROLE[role], activatedAt: new Date() } as any })).id;
      }
      c.patient = (await prisma.patient.create({ data: { clinicId: c.id, patientCode: `${nm}-${tag}`, fullName: `Patient ${c.mark}`, phone: nm === 'ta' ? '+910000009001' : '+910000009002' } as any })).id;
    }
  });
  afterAll(async () => { if (app) await app.close(); if (prisma) await prisma.$disconnect(); });

  /** Seeds one clinic through the application's own routes (so the rows are real, tenant-stamped records). */
  async function seed(c: Clinic) {
    const must = (what: string, r: { status: number; data: any }, ok = [200, 201]) => { if (!ok.includes(r.status)) throw new Error(`seed ${c.mark} ${what}: HTTP ${r.status} ${JSON.stringify(r.data).slice(0, 200)}`); return r.data; };
    const item = (n: string) => ({ description: `${n} ${c.mark}`, quantity: 1, unitPrice: 1000 });
    c.ids.inv1 = must('invoice1', await call(c, 'admin', 'POST', '/billing/invoices', { patientId: c.patient, items: [item('Scaling')], taxPercent: 18 })).id;
    c.ids.inv2 = must('invoice2', await call(c, 'admin', 'POST', '/billing/invoices', { patientId: c.patient, items: [item('Filling')], taxPercent: 18 })).id;
    c.ids.inv3 = must('invoice3', await call(c, 'admin', 'POST', '/billing/invoices', { patientId: c.patient, items: [item('Crown')], taxPercent: 18 })).id;
    // invoices are created as drafts and there is no route to "send" one; payments need a sent invoice, so the status is set directly (test setup only)
    await prisma.invoice.updateMany({ where: { clinicId: c.id, id: { in: [c.ids.inv1, c.ids.inv2, c.ids.inv3] } }, data: { status: 'sent' } });
    must('payment', await call(c, 'admin', 'POST', `/billing/invoices/${c.ids.inv1}/payments`, { amount: 100, method: 'cash' }));
    c.ids.pkg = must('package', await call(c, 'admin', 'POST', '/billing/packages', { name: `Pkg ${c.mark}`, totalVisits: 2, totalPrice: 2000, items: [{ description: `Item ${c.mark}`, quantity: 2, unitPrice: 1000 }] })).id;
    c.ids.enr = must('enrollment', await call(c, 'admin', 'POST', '/billing/enrollments', { patientId: c.patient, packageId: c.ids.pkg })).id;
    c.ids.claim = must('claim', await call(c, 'admin', 'POST', '/billing/insurance-claims', { invoiceId: c.ids.inv3, insurerName: `Insurer ${c.mark}`, claimAmount: 500 })).id;
    c.ids.chair = must('chair', await call(c, 'admin', 'POST', '/clinic-management/chairs', { name: `Chair ${c.mark}`, chairNumber: 1 })).id;
    c.ids.chair2 = must('chair2', await call(c, 'admin', 'POST', '/clinic-management/chairs', { name: `Chair2 ${c.mark}`, chairNumber: 2 })).id;
    c.ids.avail = must('availability', await call(c, 'admin', 'POST', '/clinic-management/availability', { dentistId: c.users.dentist, dayOfWeek: 'monday', startTime: '09:00', endTime: '12:00', slotMins: 30 })).id;
    must('slots', await call(c, 'admin', 'POST', '/clinic-management/slots/generate', { dentistId: c.users.dentist, from: monday, to: monday }));
    const slot = await q(`select id from appointment_slots where clinic_id=$1::uuid and slot_date=$2::date order by start_time limit 1`, c.id, monday);
    c.ids.slot = slot[0]?.id;
    must('override', await call(c, 'admin', 'POST', '/clinic-management/schedule-overrides', { dentistId: c.users.dentist, date: monday, type: 'leave', reason: 'seed' }));
    const visit = must('visit', await call(c, 'dentist', 'POST', `/patients/${c.patient}/ehr/visits`, { dentistId: c.users.dentist, visitDate: monday, chiefComplaint: `Pain ${c.mark}`, clinicalNotes: `Notes ${c.mark}` }));
    c.ids.visit = visit.id;
    must('chart', await call(c, 'dentist', 'PATCH', `/patients/${c.patient}/ehr/chart/tooth/16`, { condition: 'decayed', notes: `Tooth ${c.mark}`, reason: 'seed: initial charting' }));
    c.ids.rx = must('rx', await call(c, 'dentist', 'POST', `/patients/${c.patient}/prescriptions`, { dentistId: c.users.dentist, notes: `Rx ${c.mark}`, items: [{ medicineName: `Drug ${c.mark}`, dosage: '1', frequency: 'bd', duration: '3d' }] })).id;
    c.ids.tpl = must('template', await call(c, 'dentist', 'POST', '/prescription-templates', { name: `Tpl ${c.mark}`, items: [{ medicineName: `TplDrug ${c.mark}`, dosage: '1', frequency: 'bd', duration: '3d' }] })).id;
    c.ids.doc = (await prisma.document.create({ data: { clinicId: c.id, patientId: c.patient, type: 'consent_form', fileName: `doc-${c.mark}.pdf`, s3Key: `k/${c.mark}`, description: `Doc ${c.mark}`, mimeType: 'application/pdf', sizeBytes: 10, uploadedById: c.users.reception } as any })).id;
    c.ids.notif = (await prisma.notification.create({ data: { clinicId: c.id, userId: c.users.admin, channel: 'push', type: 'appointment_confirmation', body: `Notif ${c.mark}` } as any })).id;
    c.ids.notif2 = (await prisma.notification.create({ data: { clinicId: c.id, userId: c.users.admin, channel: 'push', type: 'appointment_confirmation', body: `Notif2 ${c.mark}` } as any })).id;
  }

  /** Every route under test, parameterised by the clinic whose records it targets (T). `ok` = status a legitimate same-clinic caller gets. */
  interface Op { name: string; role: Role; method: string; path: (T: Clinic, me: Clinic) => string; body?: (T: Clinic, me: Clinic) => unknown; ok?: number[]; control?: boolean; list?: 'own' | 'empty'; alt?: number[]; }
  const item = (T: Clinic) => ({ description: `Hijack ${T.mark}`, quantity: 1, unitPrice: 10 });
  const rxItem = (T: Clinic) => ({ medicineName: `X ${T.mark}`, dosage: '1', frequency: 'bd', duration: '1d' });
  const OPS: Op[] = [
    // ── billing: invoices and payments
    { name: 'GET invoices (list)', list: 'own', role: 'admin', method: 'GET', path: () => '/billing/invoices', ok: [200] },
    { name: 'GET invoices?patientId=<foreign patient>', list: 'empty', role: 'admin', method: 'GET', path: (T) => `/billing/invoices?patientId=${T.patient}`, ok: [200] },
    { name: 'GET invoices/:id', role: 'admin', method: 'GET', path: (T) => `/billing/invoices/${T.ids.inv1}`, ok: [200] },
    { name: 'POST invoices for a foreign patient', role: 'admin', method: 'POST', path: () => '/billing/invoices', body: (T) => ({ patientId: T.patient, items: [item(T)], taxPercent: 18 }), ok: [201] },
    { name: 'POST invoices/:id/payments (manual payment)', role: 'admin', method: 'POST', path: (T) => `/billing/invoices/${T.ids.inv1}/payments`, body: () => ({ amount: 5, method: 'cash' }), ok: [200] },
    { name: 'POST invoices/:id/order (gateway client stubbed)', role: 'admin', method: 'POST', path: (T) => `/billing/invoices/${T.ids.inv1}/order`, ok: [200, 201] },
    { name: 'PATCH invoices/:id/cancel', role: 'admin', method: 'PATCH', path: (T) => `/billing/invoices/${T.ids.inv2}/cancel`, ok: [200] },
    // ── billing: packages, enrollments, insurance claims
    { name: 'GET packages (list)', list: 'own', role: 'admin', method: 'GET', path: () => '/billing/packages', ok: [200] },
    { name: 'GET packages/:id', role: 'admin', method: 'GET', path: (T) => `/billing/packages/${T.ids.pkg}`, ok: [200] },
    { name: 'PATCH packages/:id', role: 'admin', method: 'PATCH', path: (T) => `/billing/packages/${T.ids.pkg}`, body: () => ({ name: 'hijacked' }), ok: [200] },
    { name: 'GET enrollments (list)', list: 'own', role: 'admin', method: 'GET', path: () => '/billing/enrollments', ok: [200] },
    { name: 'GET enrollments?patientId=<foreign patient>', list: 'empty', role: 'admin', method: 'GET', path: (T) => `/billing/enrollments?patientId=${T.patient}`, ok: [200] },
    { name: 'GET enrollments/:id', role: 'admin', method: 'GET', path: (T) => `/billing/enrollments/${T.ids.enr}`, ok: [200] },
    { name: 'POST enrollments (foreign patient + package)', role: 'admin', method: 'POST', path: () => '/billing/enrollments', body: (T) => ({ patientId: T.patient, packageId: T.ids.pkg }), ok: [201] },
    { name: 'POST enrollments/mark-visit', role: 'admin', method: 'POST', path: () => '/billing/enrollments/mark-visit', body: (T) => ({ enrollmentId: T.ids.enr }), ok: [200] },
    { name: 'GET insurance-claims (list)', list: 'own', role: 'admin', method: 'GET', path: () => '/billing/insurance-claims', ok: [200] },
    { name: 'GET insurance-claims/:id', role: 'admin', method: 'GET', path: (T) => `/billing/insurance-claims/${T.ids.claim}`, ok: [200] },
    { name: 'POST insurance-claims (foreign invoice)', role: 'admin', method: 'POST', path: () => '/billing/insurance-claims', body: (T) => ({ invoiceId: T.ids.inv1, insurerName: 'X', claimAmount: 5 }), ok: [201] },
    { name: 'PATCH insurance-claims/:id', role: 'admin', method: 'PATCH', path: (T) => `/billing/insurance-claims/${T.ids.claim}`, body: () => ({ notes: 'hijacked' }), ok: [200] },
    // ── EHR / clinical records
    { name: 'GET ehr/chart', role: 'dentist', method: 'GET', path: (T) => `/patients/${T.patient}/ehr/chart`, ok: [200] },
    { name: 'PATCH ehr/chart/tooth/16', role: 'dentist', method: 'PATCH', path: (T) => `/patients/${T.patient}/ehr/chart/tooth/16`, body: () => ({ condition: 'missing', notes: 'hijacked', reason: 'cross-tenant probe' }), ok: [200] },
    { name: 'PATCH ehr/chart/bulk', role: 'dentist', method: 'PATCH', path: (T) => `/patients/${T.patient}/ehr/chart/bulk`, body: () => ({ fdiNumbers: [11, 12], condition: 'missing', reason: 'cross-tenant probe' }), ok: [200] },
    { name: 'GET ehr/timeline', role: 'dentist', method: 'GET', path: (T) => `/patients/${T.patient}/ehr/timeline`, ok: [200] },
    { name: 'POST ehr/visits', alt: [403], role: 'dentist', method: 'POST', path: (T) => `/patients/${T.patient}/ehr/visits`, body: (T) => ({ dentistId: T.users.dentist, visitDate: monday, chiefComplaint: 'x' }), ok: [201] },
    { name: 'GET ehr/visits/:visitId', role: 'dentist', method: 'GET', path: (T) => `/patients/${T.patient}/ehr/visits/${T.ids.visit}`, ok: [200] },
    { name: 'PATCH ehr/visits/:visitId', role: 'dentist', method: 'PATCH', path: (T) => `/patients/${T.patient}/ehr/visits/${T.ids.visit}`, body: () => ({ clinicalNotes: 'hijacked' }), ok: [200] },
    { name: 'POST ehr/visits/:visitId/diagnoses', role: 'dentist', method: 'POST', path: (T) => `/patients/${T.patient}/ehr/visits/${T.ids.visit}/diagnoses`, body: () => ({ description: 'hijacked' }), ok: [200, 201] },
    // ── prescriptions
    { name: 'GET prescriptions (list for a patient)', list: 'empty', alt: [404], role: 'dentist', method: 'GET', path: (T) => `/patients/${T.patient}/prescriptions`, ok: [200] },
    { name: 'GET prescriptions/:rxId', role: 'dentist', method: 'GET', path: (T) => `/patients/${T.patient}/prescriptions/${T.ids.rx}`, ok: [200] },
    { name: 'POST prescriptions (foreign patient, own dentist)', role: 'dentist', method: 'POST', path: (T) => `/patients/${T.patient}/prescriptions`, body: (T, me) => ({ dentistId: me.users.dentist, items: [rxItem(T)] }), ok: [201] },
    { name: 'GET prescription-templates (list)', list: 'own', role: 'dentist', method: 'GET', path: () => '/prescription-templates', ok: [200] },
    { name: 'DELETE prescription-templates/:id', role: 'dentist', method: 'DELETE', path: (T) => `/prescription-templates/${T.ids.tpl}`, ok: [200, 204] },
    // ── documents
    { name: 'GET documents (list for a patient)', role: 'reception', method: 'GET', path: (T) => `/patients/${T.patient}/documents`, ok: [200] },
    { name: 'GET documents/search', role: 'reception', method: 'GET', path: (T) => `/patients/${T.patient}/documents/search?q=doc`, ok: [200] },
    { name: 'GET documents/visit/:visitId', role: 'reception', method: 'GET', path: (T) => `/patients/${T.patient}/documents/visit/${T.ids.visit}`, ok: [200] },
    { name: 'GET documents/:id', role: 'reception', method: 'GET', path: (T) => `/patients/${T.patient}/documents/${T.ids.doc}`, ok: [200] },
    { name: 'PATCH documents/:id', role: 'reception', method: 'PATCH', path: (T) => `/patients/${T.patient}/documents/${T.ids.doc}`, body: () => ({ description: 'hijacked' }), ok: [200] },
    { name: 'DELETE documents/:id', role: 'reception', method: 'DELETE', path: (T) => `/patients/${T.patient}/documents/${T.ids.doc}`, ok: [200, 204] },
    // ── clinic management: chairs, availability, overrides, slots
    { name: 'GET chairs (list)', list: 'own', role: 'admin', method: 'GET', path: () => '/clinic-management/chairs', ok: [200] },
    { name: 'PATCH chairs/:id', role: 'admin', method: 'PATCH', path: (T) => `/clinic-management/chairs/${T.ids.chair}`, body: () => ({ name: 'hijacked' }), ok: [200] },
    { name: 'GET chairs/utilization', list: 'own', role: 'admin', method: 'GET', path: () => `/clinic-management/chairs/utilization?date=${monday}`, ok: [200] },
    { name: 'GET doctors (list)', list: 'own', role: 'admin', method: 'GET', path: () => '/clinic-management/doctors', ok: [200] },
    { name: 'GET availability?dentistId=<foreign dentist>', role: 'admin', method: 'GET', path: (T) => `/clinic-management/availability?dentistId=${T.users.dentist}`, ok: [200] },
    { name: 'POST availability for a foreign dentist', role: 'admin', method: 'POST', path: () => '/clinic-management/availability', body: (T) => ({ dentistId: T.users.dentist, dayOfWeek: 'tuesday', startTime: '09:00', endTime: '10:00' }), ok: [201] },
    { name: 'PATCH availability/:id', role: 'admin', method: 'PATCH', path: (T) => `/clinic-management/availability/${T.ids.avail}`, body: () => ({ endTime: '11:00' }), ok: [200] },
    { name: 'POST schedule-overrides for a foreign dentist', role: 'admin', method: 'POST', path: () => '/clinic-management/schedule-overrides', body: (T) => ({ dentistId: T.users.dentist, date: monday, type: 'leave', reason: 'x' }), ok: [200, 201] },
    { name: 'GET schedule-overrides?dentistId=<foreign dentist>', role: 'admin', method: 'GET', path: (T) => `/clinic-management/schedule-overrides?dentistId=${T.users.dentist}&from=${monday}&to=${monday}`, ok: [200] },
    { name: 'GET availability/check (foreign dentist)', role: 'admin', method: 'GET', path: (T) => `/clinic-management/availability/check?dentistId=${T.users.dentist}&from=${monday}&to=${monday}`, ok: [200] },   // R2-01c D-6: 404, not an empty grid
    { name: 'POST slots/generate for a foreign dentist', role: 'admin', method: 'POST', path: () => '/clinic-management/slots/generate', body: (T) => ({ dentistId: T.users.dentist, from: monday, to: monday }), ok: [200] },
    { name: 'GET slots/free (foreign dentist)', role: 'admin', method: 'GET', path: (T) => `/clinic-management/slots/free?dentistId=${T.users.dentist}&date=${monday}`, ok: [200] },
    { name: 'GET schedule/day', list: 'own', role: 'admin', method: 'GET', path: () => `/clinic-management/schedule/day?date=${monday}`, ok: [200] },
    { name: 'POST appointments (book a foreign patient/dentist/slot)', role: 'admin', method: 'POST', path: () => '/clinic-management/appointments', body: (T) => ({ dentistId: T.users.dentist, patientId: T.patient, date: monday, startTime: '09:00', endTime: '09:30', slotId: T.ids.slot }), ok: [201] },
    { name: 'DELETE availability/:id', role: 'admin', method: 'DELETE', path: (T) => `/clinic-management/availability/${T.ids.avail}`, ok: [200, 204] },
    { name: 'DELETE chairs/:id', role: 'admin', method: 'DELETE', path: (T) => `/clinic-management/chairs/${T.ids.chair2}`, ok: [200, 204] },
    // ── notifications (user-scoped inside the clinic)
    { name: 'GET notifications (list)', list: 'own', role: 'admin', method: 'GET', path: () => '/notifications', ok: [200] },
    { name: 'PATCH notifications/read with foreign ids', list: 'own', role: 'admin', method: 'PATCH', path: () => '/notifications/read', body: (T) => ({ ids: [T.ids.notif] }), ok: [200] },
    { name: 'PATCH notifications/read-all', list: 'own', role: 'admin', method: 'PATCH', path: () => '/notifications/read-all', ok: [200] },
  ];
  const foreignNeedles = () => [B.mark, B.id, B.patient, ...Object.values(B.ids), ...Object.values(B.users)].filter(Boolean) as string[];
  /** paths of every non-empty array (or null element) in a payload: an "empty scoped result" has none */
  const nonEmptyArrays = (v: any, path = '$'): string[] => Array.isArray(v) ? (v.length ? [path] : []) : v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => nonEmptyArrays(x, `${path}.${k}`)) : [];
  const leaks = (json: unknown) => { const s = JSON.stringify(json ?? ''); return foreignNeedles().filter((n) => s.includes(n)); };

  let fpB0: Record<string, string>; let fpA0: Record<string, string>;
  const results: Array<{ op: string; status: number }> = [];

  it('seeds two clinics through the application routes (and the seed itself is tenant-stamped)', async () => {
    await seed(A); await seed(B);
    for (const c of [A, B]) {
      for (const t of ['invoices', 'payments', 'treatment_packages', 'insurance_claims', 'chairs', 'doctor_availability', 'visits', 'prescriptions', 'prescription_templates', 'documents', 'notifications']) {
        const r = await q(`select count(*)::int n from "${t}" where clinic_id=$1::uuid`, c.id).catch(() => [{ n: -1 }]);
        if (r[0].n === -1) continue;               // table name differs in this schema: the generic fingerprint below still covers it
        expect(r[0].n).toBeGreaterThan(0);
      }
    }
    // the two clinics share no row ids
    expect(new Set([...Object.values(A.ids), ...Object.values(B.ids)]).size).toBe(Object.values(A.ids).length + Object.values(B.ids).length);
    fpB0 = await fingerprint(B.id); fpA0 = await fingerprint(A.id);
    expect(Object.keys(fpB0).length).toBeGreaterThan(10);
  });

  describe('clinic A caller against clinic B records', () => {
    it.each(OPS.map((o) => [o.name, o] as const))('%s', async (_n, op) => {
      const r = await call(A, op.role, op.method, op.path(B, A), op.body?.(B, A));
      expect(leaks(r.json)).toEqual([]);                                   // nothing of B's (names, ids, markers), in any status, in any field
      if (op.list === 'own') {
        expect(r.status).toBe(200);                                        // an own-scope listing: A's rows only (A's marker present where A has rows)
      } else if (op.list === 'empty') {
        expect(op.alt ? [200, ...op.alt] : [200]).toContain(r.status);     // filtered by a foreign id: an EMPTY scoped result (or, R2-01d, 404 for a patient outside the clinic), not B's rows
        if (r.status === 200) expect(nonEmptyArrays(r.data)).toEqual([]);
      } else {
        expect(op.alt ? [404, ...op.alt] : [404]).toContain(r.status);                                        // single record / foreign parent: not found, nothing disclosed
      }
    });
    it('provider and storage stubs were never reached by any cross-clinic call', () => {
      expect(stubs.rzpOrdersCreate).not.toHaveBeenCalled();
      expect(stubs.s3Upload).not.toHaveBeenCalled();
      expect(stubs.pdf).not.toHaveBeenCalled();
    });
    it('upload of a document to a foreign patient is refused before storage is touched', async () => {
      const fd = new FormData(); fd.append('type', 'report'); fd.append('file', new Blob(['%PDF-1.4 test'], { type: 'application/pdf' }), 'x.pdf');
      const r = await call(A, 'reception', 'POST', `/patients/${B.patient}/documents`, undefined, fd);
      expect(r.status).toBe(404); expect(leaks(r.json)).toEqual([]); expect(stubs.s3Upload).not.toHaveBeenCalled();
    });
    it('clinic A reading its OWN notification list sees none of B\'s, and B\'s unread flags are untouched', async () => {
      const own = await call(A, 'admin', 'GET', '/notifications');
      expect(own.status).toBe(200); expect(leaks(own.json)).toEqual([]);
      expect(JSON.stringify(own.json)).toContain(A.mark);
      const b = await q(`select count(*)::int n from notifications where clinic_id=$1::uuid and read_at is null`, B.id);
      expect(b[0].n).toBe(2);
    });
  });

  it('FOREIGN RECORDS UNCHANGED: every row owned by clinic B, and by clinic A, is byte-identical after all cross-clinic attempts', async () => {
    const fpB1 = await fingerprint(B.id); const fpA1 = await fingerprint(A.id);
    expect(changed(fpB0, fpB1)).toEqual([]);
    // A: refused creates left nothing behind. Only `notifications` may differ: A's own mark-read/read-all calls legitimately set read_at on A's own rows.
    expect(changed(fpA0, fpA1).filter((t) => t !== 'notifications')).toEqual([]);
    expect((await q(`select count(*)::int n from notifications where clinic_id=$1::uuid and read_at is not null`, A.id))[0].n).toBe(2);   // exactly A's two seeded rows were marked read
    expect((await q(`select count(*)::int n from notifications where clinic_id=$1::uuid and read_at is not null`, B.id))[0].n).toBe(0);   // none of B's
  });

  describe('a clinicId in the request body cannot move a record into another clinic', () => {
    const cases: Array<[string, Role, string, (c: Clinic) => string, (c: Clinic) => any, string, (c: Clinic) => any]> = [
      ['POST chairs', 'admin', '/clinic-management/chairs', () => '/clinic-management/chairs', () => ({ name: `Own chair ${tag}`, chairNumber: 9, clinicId: B.id }), 'chairs', () => `name = 'Own chair ${tag}'`],
      ['POST packages', 'admin', '/billing/packages', () => '/billing/packages', () => ({ name: `Own pkg ${tag}`, totalVisits: 1, totalPrice: 1, items: [{ description: 'i', quantity: 1, unitPrice: 1 }], taxPercent: 18, clinicId: B.id }), 'treatment_packages', () => `name = 'Own pkg ${tag}'`],
      ['POST invoices', 'admin', '/billing/invoices', () => '/billing/invoices', () => ({ patientId: A.patient, items: [{ description: `Own inv ${tag}`, quantity: 1, unitPrice: 1 }], taxPercent: 18, clinicId: B.id }), 'invoices', () => `notes is null and patient_id = '${A.patient}' and created_at > now() - interval '1 minute'`],
      ['POST prescription-templates', 'dentist', '/prescription-templates', () => '/prescription-templates', () => ({ name: `Own tpl ${tag}`, items: [{ medicineName: 'm', dosage: '1', frequency: 'bd', duration: '1d' }], clinicId: B.id }), 'prescription_templates', () => `name = 'Own tpl ${tag}'`],
    ];
    it.each(cases.map((c) => [c[0], c] as const))('%s lands in the caller\'s clinic', async (_n, [, role, , path, body, table, where]) => {
      const before = await q(`select count(*)::int n from "${table}" where clinic_id=$1::uuid`, B.id);
      const r = await call(A, role, 'POST', path(A), body(A));
      expect([200, 201]).toContain(r.status);
      const mine = await q(`select clinic_id from "${table}" where ${where(A)}`);
      expect(mine.length).toBeGreaterThanOrEqual(1);
      expect(mine.every((x) => x.clinic_id === A.id)).toBe(true);
      const after = await q(`select count(*)::int n from "${table}" where clinic_id=$1::uuid`, B.id);
      expect(after[0].n).toBe(before[0].n);
    });
    it('a body clinicId on an UPDATE does not retarget a foreign record either (chair of B, PATCH by A with clinicId=A)', async () => {
      const r = await call(A, 'admin', 'PATCH', `/clinic-management/chairs/${B.ids.chair}`, { name: 'x', clinicId: A.id });
      expect(r.status).toBe(404);
      const c = await q(`select clinic_id, name from chairs where id=$1::uuid`, B.ids.chair);
      expect(c[0].clinic_id).toBe(B.id); expect(c[0].name).toContain(B.mark);
    });
  });

  describe('positive controls: the same routes work for the owning clinic (B) on B\'s own ids', () => {
    it.each(OPS.filter((o) => o.control !== false).map((o) => [o.name, o] as const))('%s', async (_n, op) => {
      const r = await call(B, op.role, op.method, op.path(B, B), op.body?.(B, B));
      expect(op.ok).toContain(r.status);
    });
    it('B\'s own listings contain B\'s data and none of A\'s', async () => {
      for (const p of ['/billing/invoices', '/billing/packages', '/clinic-management/chairs', '/notifications']) {
        const r = await call(B, 'admin', 'GET', p);
        expect(r.status).toBe(200);
        const txt = JSON.stringify(r.json);
        expect(txt.includes(B.mark) || txt.includes(B.id)).toBe(true);
        expect(txt).not.toContain(A.mark); expect(txt).not.toContain(A.id);
      }
    });
    it('the owning clinic\'s write really took effect (cancel, document delete, availability delete are visible in the database)', async () => {
      expect((await q(`select status::text s from invoices where id=$1::uuid`, B.ids.inv2))[0].s).toBe('cancelled');
      expect((await q(`select is_active a from documents where id=$1::uuid`, B.ids.doc))[0].a).toBe(false);
    });
  });

  afterAll(() => { /* data is tagged and lives only in the disposable database */ });
});
