/**
 * R2-01d: financial, analytics and clinical-record authorization on REAL PostgreSQL (real Prisma `where` clauses, real rows).
 * Skipped unless TEST_DATABASE_URL is set; run through `npm run test:api:db`, which creates a disposable database and replays
 * database/migrations. The suite creates its own uniquely tagged rows and never drops or truncates. S3 and the PDF renderer are
 * stubbed (no network); everything else is the real service against the real database.
 */
jest.mock('../../cache/cache.service', () => ({ CacheService: { keys: { slots: (...a: string[]) => a.join(':') } } }), { virtual: true });
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.mock('../documents/s3.service', () => ({ S3Service: class {} }), { virtual: true });
jest.mock('../documents/ai-tagging.service', () => ({ AiTaggingService: class {} }), { virtual: true });
jest.mock('../prescriptions/pdf.service', () => ({ PdfService: class {} }), { virtual: true });
jest.setTimeout(90_000);

import { PrismaClient } from '@prisma/client';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { BillingService } from '../billing/billing.service';
import { PackagesService } from '../billing/packages.service';
import { InsuranceService } from '../billing/insurance.service';
import { AnalyticsService } from '../analytics/analytics.service';
import { PatientsService } from './patients.service';
import { EhrService } from '../ehr/ehr.service';
import { PrescriptionsService } from '../prescriptions/prescriptions.service';
import { DocumentsService } from '../documents/documents.service';
import { assertTarget, assertServerIdentity, describeTargetGuard } from '../../test-support/disposable-db';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;
if (url) assertTarget(url);
describeTargetGuard();

d('R2-01d authorization on real PostgreSQL', () => {
  let prisma: PrismaClient;
  let billing: BillingService; let packages: PackagesService; let insurance: InsuranceService; let analytics: AnalyticsService;
  let patients: PatientsService; let ehr: EhrService; let rx: PrescriptionsService; let docs: DocumentsService;
  const pdfCalls: string[] = [];
  const presigned: string[] = [];
  const tag = Date.now().toString(36);
  const as = (id: string, role: string) => ({ id, role });
  let c1: string, c2: string, d1: string, d2: string, dC2: string, recId: string, admId: string, astId: string;
  let pOne: string, pTwo: string, pNew: string, pC2: string;
  let aOne: string, aTwo: string, invOne: string, invTwo: string, invManual: string, invC2: string, claimOne: string, claimTwo: string, enrOne: string;
  let visOne: string, visTwo: string, rxOne: string, rxTwo: string, docXrayOne: string, docConsentOne: string, docXrayTwoVisit: string, docXrayC2: string;
  const dent1 = () => as(d1, 'dentist'); const dent2 = () => as(d2, 'dentist');
  const rec = () => as(recId, 'receptionist'); const adm = () => as(admId, 'clinic_admin');
  const gone = async (p: Promise<unknown>, cls: any = NotFoundException) => { await expect(p).rejects.toBeInstanceOf(cls); };
  const ids = (r: any) => (r.items ?? r).map((x: any) => x.id);

  beforeAll(async () => {
    assertTarget(url);
    prisma = new PrismaClient({ datasources: { db: { url } } });
    await assertServerIdentity(prisma as any);
    billing = new BillingService(prisma as any, { get: () => undefined } as any, { emit: () => true } as any, {} as any);
    packages = new PackagesService(prisma as any);
    insurance = new InsuranceService(prisma as any);
    analytics = new AnalyticsService(prisma as any);
    patients = new PatientsService(prisma as any, {} as any);
    ehr = new EhrService(prisma as any);
    rx = new PrescriptionsService(prisma as any, { generate: async (data: any) => { pdfCalls.push(data?.id ?? 'pdf'); return Buffer.from('%PDF'); }, generatePrescriptionPdf: async (data: any) => { pdfCalls.push('pdf'); return Buffer.from('%PDF'); } } as any);
    const s3 = {
      attachPresignedUrls: async (list: any[]) => list.map((x) => { presigned.push(x.id); return { ...x, url: `https://signed/${x.id}` }; }),
      presignedGetUrl: async (k: string) => { presigned.push(k); return `https://signed/${k}`; },
      upload: async (_b: any, _m: string, name: string) => ({ s3Key: `k/${tag}/up-${name}`, sizeBytes: 4 }),
    };
    docs = new DocumentsService(prisma as any, s3 as any, { tag: async () => ({ auto: [], suggested: [] }) } as any);

    const mkClinic = (n: string) => prisma.clinic.create({ data: { name: n + tag, slug: n + tag, email: `${n}${tag}@r201d.test` } as any });
    c1 = (await mkClinic('ra')).id; c2 = (await mkClinic('rb')).id;
    const mkUser = async (clinicId: string, n: string, role: string) => (await prisma.user.create({ data: { clinicId, email: `${n}-${tag}@r201d.test`, phone: '+91666' + n.length + tag.length, passwordHash: 'x', fullName: `${role} ${n}`, role, registrationNumber: `REG-${n}-${tag}` } as any })).id;
    d1 = await mkUser(c1, 'dentone', 'dentist'); d2 = await mkUser(c1, 'denttwo', 'dentist'); dC2 = await mkUser(c2, 'dentthree', 'dentist');
    recId = await mkUser(c1, 'rec', 'receptionist'); admId = await mkUser(c1, 'adm', 'clinic_admin'); astId = await mkUser(c1, 'ast', 'assistant');
    let n = 0;
    const mkPat = async (clinicId: string, name: string) => (await prisma.patient.create({ data: { clinicId, patientCode: `R201D-${name}-${tag}`, fullName: `Yan ${name} ${tag}`, phone: `+9198300${String(++n).padStart(5, '0')}`, waOptIn: true } as any })).id;
    pOne = await mkPat(c1, 'One'); pTwo = await mkPat(c1, 'Two'); pNew = await mkPat(c1, 'New'); pC2 = await mkPat(c2, 'Other');

    const mkAppt = async (clinicId: string, patientId: string, dentistId: string, date: string, start: string, end: string, status = 'completed') =>
      (await prisma.appointment.create({ data: { clinicId, patientId, dentistId, appointmentDate: new Date(date), startTime: start, endTime: end, status } as any })).id;
    aOne = await mkAppt(c1, pOne, d1, '2031-03-03', '09:00:00', '09:30:00');
    aTwo = await mkAppt(c1, pTwo, d2, '2031-03-03', '09:00:00', '09:30:00');
    const aC2 = await mkAppt(c2, pC2, dC2, '2031-03-03', '09:00:00', '09:30:00');

    let k = 0;
    const mkInv = async (clinicId: string, patientId: string, appointmentId: string | null, total: number) =>
      (await prisma.invoice.create({ data: { clinicId, patientId, appointmentId, invoiceNumber: `R201D-${tag}-${++k}`, status: 'sent', subtotal: total, totalAmount: total, paidAmount: 0, balanceAmount: total } as any })).id;
    invOne = await mkInv(c1, pOne, aOne, 1000); invTwo = await mkInv(c1, pTwo, aTwo, 2000);
    invManual = await mkInv(c1, pOne, null, 300); invC2 = await mkInv(c2, pC2, aC2, 5000);
    const mkClaim = async (clinicId: string, invoiceId: string, patientId: string) =>
      (await prisma.insuranceClaim.create({ data: { clinicId, invoiceId, patientId, insurerName: 'Ins', claimAmount: 100 } as any })).id;
    claimOne = await mkClaim(c1, invOne, pOne); claimTwo = await mkClaim(c1, invTwo, pTwo);
    const pkg = await prisma.treatmentPackage.create({ data: { clinicId: c1, name: 'Pkg' + tag, totalPrice: 500 } as any });
    enrOne = (await prisma.packageEnrollment.create({ data: { clinicId: c1, patientId: pOne, packageId: pkg.id, visitsTotal: 3, totalAmount: 500 } as any })).id;

    const mkVisit = async (clinicId: string, patientId: string, dentistId: string, appointmentId?: string) =>
      (await prisma.visit.create({ data: { clinicId, patientId, dentistId, appointmentId, visitDate: new Date('2031-03-03'), chiefComplaint: `CC-${dentistId.slice(0, 4)}` } as any })).id;
    visOne = await mkVisit(c1, pOne, d1, aOne); visTwo = await mkVisit(c1, pTwo, d2, aTwo);
    const mkRx = async (clinicId: string, patientId: string, dentistId: string, visitId: string) =>
      (await prisma.prescription.create({ data: { clinicId, patientId, dentistId, visitId } as any })).id;
    rxOne = await mkRx(c1, pOne, d1, visOne); rxTwo = await mkRx(c1, pTwo, d2, visTwo);
    const mkDoc = async (clinicId: string, patientId: string, type: string, visitId: string | null, name: string) =>
      (await prisma.document.create({ data: { clinicId, patientId, visitId, type, fileName: name, s3Key: `k/${tag}/${name}` } as any })).id;
    docXrayOne = await mkDoc(c1, pOne, 'xray', visOne, 'x1.png');
    docConsentOne = await mkDoc(c1, pOne, 'consent_form', null, 'c1.pdf');
    docXrayTwoVisit = await mkDoc(c1, pTwo, 'xray', visTwo, 'x2.png');
    docXrayC2 = await mkDoc(c2, pC2, 'xray', null, 'xc2.png');
  });
  afterAll(async () => { if (prisma) await prisma.$disconnect(); });

  // ── Billing ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  describe('invoices and claims follow the appointment dentist', () => {
    it('a dentist lists only invoices of their own appointments (no colleague, no manual, no other clinic)', async () => {
      const a = ids(await billing.findAll(c1, { page: 1, limit: 50 } as any, dent1()));
      expect(a).toContain(invOne); expect(a).not.toContain(invTwo); expect(a).not.toContain(invManual); expect(a).not.toContain(invC2);
      const b = ids(await billing.findAll(c1, { page: 1, limit: 50 } as any, dent2()));
      expect(b).toContain(invTwo); expect(b).not.toContain(invOne);
    });
    it('direct reads of a colleague or manual invoice are 404; the own one succeeds', async () => {
      await gone(billing.findOne(c1, invTwo, dent1())); await gone(billing.findOne(c1, invManual, dent1())); await gone(billing.findOne(c2, invOne, dent1()));
      expect((await billing.findOne(c1, invOne, dent1())).id).toBe(invOne);
    });
    it('receptionist and administrator see every invoice of their own clinic only', async () => {
      for (const a of [rec(), adm()]) { const l = ids(await billing.findAll(c1, { page: 1, limit: 50 } as any, a)); expect(l).toEqual(expect.arrayContaining([invOne, invTwo, invManual])); expect(l).not.toContain(invC2); }
    });
    it('missing actor, assistant and unknown roles are refused', async () => {
      for (const a of [undefined, null, as(astId, 'assistant'), as('x', 'intern'), as('', 'dentist')]) await gone(billing.findAll(c1, { page: 1, limit: 5 } as any, a as any), ForbiddenException);
    });
    it('claims follow their invoice', async () => {
      expect(ids(await insurance.listClaims(c1, undefined, undefined, dent1()))).toEqual([claimOne]);
      await gone(insurance.getClaim(c1, claimTwo, dent1())); expect((await insurance.getClaim(c1, claimOne, dent1())).id).toBe(claimOne);
      expect(ids(await insurance.listClaims(c1, undefined, undefined, rec()))).toEqual(expect.arrayContaining([claimOne, claimTwo]));
    });
    it('patient package enrollments are hidden from dentists; receptionists still see them', async () => {
      expect(await packages.listEnrollments(c1, pOne, undefined, dent1())).toEqual([]);
      await gone(packages.getEnrollment(c1, enrOne, dent1()));
      expect(ids(await packages.listEnrollments(c1, pOne, undefined, rec()))).toContain(enrOne);
    });
  });

  // ── Patient financial history ───────────────────────────────────────────────────────────────────────────────────────
  describe('patient detail financials', () => {
    it('dentist patient detail has no outstanding balance and only own-appointment invoices; receptionist keeps both', async () => {
      const own: any = await patients.findOne(c1, pOne, dent1());
      expect(own).not.toHaveProperty('outstandingBalance');
      expect((own.invoices ?? []).map((i: any) => i.id)).toEqual([invOne]);
      const r: any = await patients.findOne(c1, pOne, rec());
      expect(r).toHaveProperty('outstandingBalance');
      expect((r.invoices ?? []).map((i: any) => i.id).sort()).toEqual([invOne, invManual].sort());
    });
    it('a colleague\'s patient is a 404 for a dentist (cross-patient, cross-dentist)', async () => { await gone(patients.findOne(c1, pTwo, dent1())); });
  });

  // ── Analytics ───────────────────────────────────────────────────────────────────────────────────────────────────────
  describe('analytics', () => {
    it('dentist performance and no-show are confined to the caller; administrators are clinic-wide', async () => {
      const mine: any[] = await analytics.getDentistPerformance(c1, 120, dent1());
      expect(mine.every((r) => (r.dentistId ?? r.dentist_id ?? r.id) === d1 || JSON.stringify(r).includes(d1))).toBe(true);
      expect(JSON.stringify(mine)).not.toContain(d2);
      const all = JSON.stringify(await analytics.getDentistPerformance(c1, 120, adm()));
      expect(all).toContain(d1); expect(all).toContain(d2); expect(all).not.toContain(dC2);
      expect(JSON.stringify(await analytics.getNoShowAnalysis(c1, 120, dent1()))).not.toContain(d2);
    });
    it('dentist LTV / high-value cover only their own patients, with no phone', async () => {
      const hv = JSON.stringify(await analytics.getHighValuePatients(c1, 50, dent1()));
      expect(hv).toContain(pOne); expect(hv).not.toContain(pTwo); expect(hv).not.toContain('+9198300');
    });
    it('unknown role is refused', async () => { await expect(analytics.getDentistPerformance(c1, 3, as('x', 'assistant'))).rejects.toBeInstanceOf(ForbiddenException); });
  });

  // ── EHR, visits, diagnoses ──────────────────────────────────────────────────────────────────────────────────────────
  describe('EHR relationship and visit ownership', () => {
    it('chart: related dentist ok; colleague\'s patient 404; unassigned new patient ok; other clinic 404; administrator refused? (no clinical grant by this package)', async () => {
      await ehr.getOrCreateChart(c1, pOne, dent1());
      await gone(ehr.getOrCreateChart(c1, pTwo, dent1()));
      await ehr.getOrCreateChart(c1, pNew, dent1());
      await gone(ehr.getOrCreateChart(c2, pC2, dent1()));
    });
    it('visits: own readable, colleague\'s 404, timeline contains only own visits', async () => {
      expect((await ehr.getVisit(c1, pOne, visOne, dent1())).id).toBe(visOne);
      await gone(ehr.getVisit(c1, pOne, visOne, dent2())); await gone(ehr.getVisit(c1, pTwo, visTwo, dent1()));
      expect(ids(await ehr.getPatientTimeline(c1, pOne, 1, 10, dent1()))).toContain(visOne);
    });
    it('visit creation under another dentist\'s id is 403 and writes nothing', async () => {
      const before = await prisma.visit.count({ where: { clinicId: c1 } });
      await gone(ehr.createVisit(c1, pNew, { dentistId: d2, visitDate: '2031-04-01' } as any, dent1()), ForbiddenException);
      expect(await prisma.visit.count({ where: { clinicId: c1 } })).toBe(before);
    });
    it('a colleague cannot add a diagnosis to my visit', async () => {
      await gone(ehr.addDiagnosis(c1, visOne, pOne, { description: 'x' } as any, dent2()));
      expect(await prisma.diagnosis.count({ where: { visitId: visOne } })).toBe(0);
    });
    it('unknown and missing actors fail closed', async () => {
      await gone(ehr.getVisit(c1, pOne, visOne, undefined as any), ForbiddenException);
      await gone(ehr.getVisit(c1, pOne, visOne, as('x', 'receptionist')), ForbiddenException);
    });
  });

  // ── Prescriptions ───────────────────────────────────────────────────────────────────────────────────────────────────
  describe('prescriptions', () => {
    it('list and read are own-only; a prescription id with the wrong path patient is 404', async () => {
      expect(ids(await rx.findAll(c1, pOne, 1, 20, dent1()))).toEqual([rxOne]);
      expect((await rx.findOne(c1, pOne, rxOne, dent1())).id).toBe(rxOne);
      await gone(rx.findOne(c1, pOne, rxTwo, dent1()));          // other dentist's prescription
      await gone(rx.findOne(c1, pTwo, rxOne, dent1()));          // id/path-patient mismatch + no relationship
      await gone(rx.findOne(c1, pTwo, rxOne, dent2()));          // id/path-patient mismatch even for a related dentist
    });
    it('PDF: unauthorised requests generate nothing; the owner gets a PDF', async () => {
      pdfCalls.length = 0;
      await gone(rx.generatePdf(c1, pTwo, rxTwo, dent1())); await gone(rx.generatePdf(c1, pOne, rxTwo, dent1())); await gone(rx.generatePdf(c2, pOne, rxOne, dent1()));
      expect(pdfCalls).toHaveLength(0);
      await rx.generatePdf(c1, pOne, rxOne, dent1());
      expect(pdfCalls.length).toBeGreaterThan(0);
    });
  });

  // ── Documents ───────────────────────────────────────────────────────────────────────────────────────────────────────
  describe('documents', () => {
    it('receptionist sees administrative documents but never clinical types (list, read, search)', async () => {
      const l = ids(await docs.findAll(c1, pOne, 1, 50, rec()));
      expect(l).toContain(docConsentOne); expect(l).not.toContain(docXrayOne);
      await gone(docs.findOne(c1, pOne, docXrayOne, rec()));
      expect(ids(await docs.search(c1, pOne, { page: 1, limit: 50 } as any, rec()))).not.toContain(docXrayOne);
    });
    it('administrator (no treatments:read) is likewise excluded from clinical types', async () => { await gone(docs.findOne(c1, pOne, docXrayOne, adm())); });
    it('dentist reads their own clinical documents, not a colleague\'s visit documents, not other clinics\'', async () => {
      expect((await docs.findOne(c1, pOne, docXrayOne, dent1())).id).toBe(docXrayOne);
      await gone(docs.findOne(c1, pTwo, docXrayTwoVisit, dent1()));
      await gone(docs.findOne(c1, pOne, docXrayOne, dent2()));
      await gone(docs.findOne(c1, pC2, docXrayC2, dent1()));
    });
    it('visit documents: ownership enforced', async () => {
      expect(ids(await docs.findByVisit(c1, pOne, visOne, dent1()))).toContain(docXrayOne);
      await gone(docs.findByVisit(c1, pTwo, visTwo, dent1()));
    });
    it('no presigned URL is created for an unauthorised request', async () => {
      presigned.length = 0;
      await gone(docs.findOne(c1, pOne, docXrayOne, rec())); await gone(docs.findOne(c1, pTwo, docXrayTwoVisit, dent1()));
      expect(presigned).toHaveLength(0);
    });
    it('missing actor fails closed', async () => { await gone(docs.findAll(c1, pOne, 1, 5, undefined), ForbiddenException); });
  });

  // ── O-8 D1: invoice ownership (dentist_id) ──────────────────────────────────────────────────────────────────────────
  describe('invoice dentist ownership', () => {
    const item = [{ description: 'Scaling', quantity: 1, unitPrice: 100 }];
    const mk = (dto: object) => billing.create(c1, { patientId: pOne, items: item, taxPercent: 18, ...dto } as any);
    it('appointment-linked: ownership comes from the appointment\'s dentist, never from the request', async () => {
      const apptX = (await prisma.appointment.create({ data: { clinicId: c1, patientId: pOne, dentistId: d1, appointmentDate: new Date('2031-05-05'), startTime: '09:00:00', endTime: '09:30:00', status: 'completed' } as any })).id;
      const inv = await mk({ appointmentId: apptX });
      expect((await prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } })).dentistId).toBe(d1);
      await expect(mk({ appointmentId: apptX, dentistId: d2 })).rejects.toThrow();                      // contradicts the appointment
      expect(ids(await billing.findAll(c1, { page: 1, limit: 100 } as any, dent1()))).toContain(inv.id);
      expect(ids(await billing.findAll(c1, { page: 1, limit: 100 } as any, dent2()))).not.toContain(inv.id);
    });
    it('appointment from another clinic or another patient is rejected', async () => {
      await gone(mk({ appointmentId: (await prisma.appointment.findFirstOrThrow({ where: { clinicId: c2 } })).id }));
      await gone(mk({ patientId: pTwo, appointmentId: aOne }));      // aOne belongs to pOne
    });
    it('manual invoice with an explicit, valid dentist is owned by that dentist only', async () => {
      const inv = await mk({ dentistId: d2 });
      expect((await prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } })).dentistId).toBe(d2);
      expect(ids(await billing.findAll(c1, { page: 1, limit: 100 } as any, dent2()))).toContain(inv.id);
      expect(ids(await billing.findAll(c1, { page: 1, limit: 100 } as any, dent1()))).not.toContain(inv.id);
      await gone(billing.findOne(c1, inv.id, dent1()));
      expect((await billing.findOne(c1, inv.id, dent2())).id).toBe(inv.id);
      expect(ids(await billing.findAll(c1, { page: 1, limit: 100 } as any, rec()))).toContain(inv.id);   // receptionist unaffected
      expect((await billing.findOne(c1, inv.id, adm())).id).toBe(inv.id);
    });
    it('cross-clinic, inactive, non-dentist and unknown dentists are rejected; nothing is created', async () => {
      const before = await prisma.invoice.count({ where: { clinicId: c1 } });
      for (const bad of [dC2, recId, astId, '00000000-0000-4000-8000-000000000000']) await gone(mk({ dentistId: bad }));
      await prisma.user.update({ where: { id: d2 }, data: { isActive: false } });
      try { await gone(mk({ dentistId: d2 })); } finally { await prisma.user.update({ where: { id: d2 }, data: { isActive: true } }); }
      expect(await prisma.invoice.count({ where: { clinicId: c1 } })).toBe(before);
    });
    it('no dentist given: the invoice has no owner and is hidden from every dentist (never inferred from patient or creator)', async () => {
      const inv = await mk({});
      expect((await prisma.invoice.findUniqueOrThrow({ where: { id: inv.id } })).dentistId).toBeNull();
      for (const a of [dent1(), dent2()]) { expect(ids(await billing.findAll(c1, { page: 1, limit: 100 } as any, a))).not.toContain(inv.id); await gone(billing.findOne(c1, inv.id, a)); }
      expect((await billing.findOne(c1, inv.id, rec())).id).toBe(inv.id);
    });
    it('historical rows: NULL dentist_id manual stays hidden; NULL dentist_id with an appointment follows the appointment; an explicit owner overrides the appointment', async () => {
      expect((await prisma.invoice.findUniqueOrThrow({ where: { id: invManual } })).dentistId).toBeNull();
      await gone(billing.findOne(c1, invManual, dent1()));
      expect((await billing.findOne(c1, invOne, dent1())).id).toBe(invOne);          // seeded without dentist_id, appointment of d1
      await prisma.invoice.update({ where: { id: invOne }, data: { dentistId: d2 } });
      try { await gone(billing.findOne(c1, invOne, dent1())); expect((await billing.findOne(c1, invOne, dent2())).id).toBe(invOne); }
      finally { await prisma.invoice.update({ where: { id: invOne }, data: { dentistId: null } }); }
    });
    it('claims and patient history follow the explicit owner', async () => {
      const inv = await mk({ dentistId: d1 });
      const claim = await prisma.insuranceClaim.create({ data: { clinicId: c1, invoiceId: inv.id, patientId: pOne, insurerName: 'I', claimAmount: 10 } as any });
      expect(ids(await insurance.listClaims(c1, undefined, undefined, dent1()))).toContain(claim.id);
      expect(ids(await insurance.listClaims(c1, undefined, undefined, dent2()))).not.toContain(claim.id);
      expect(((await patients.findOne(c1, pOne, dent1())) as any).invoices.map((i: any) => i.id)).toContain(inv.id);
    });
  });

  // ── O-8 D2: document upload permissions ─────────────────────────────────────────────────────────────────────────────
  describe('document upload by role and category', () => {
    const file = { originalname: 'f.pdf', mimetype: 'application/pdf', size: 4, buffer: Buffer.from('%PDF') } as any;
    const up = (type: string, actor: any, patientId = pOne) => docs.upload(c1, patientId, actor?.id, { type } as any, file, actor);
    it('receptionist: administrative upload ok, clinical upload ok (front-desk workflow) but the clinical document stays unreadable to them', async () => {
      const a = await up('consent_form', rec()); expect(a.id).toBeTruthy();
      const x = await up('xray', rec()); expect(x.id).toBeTruthy();
      await gone(docs.findOne(c1, pOne, x.id, rec()));                       // upload permission is not read permission
      expect(ids(await docs.findAll(c1, pOne, 1, 100, rec()))).not.toContain(x.id);
      expect((await docs.findOne(c1, pOne, x.id, dent1())).id).toBe(x.id);   // the treating dentist can read it
    });
    it('administrator: administrative upload ok; clinical upload refused (403) and nothing stored', async () => {
      expect((await up('other', adm())).id).toBeTruthy();
      const before = await prisma.document.count({ where: { clinicId: c1 } });
      for (const t of ['xray', 'report', 'lab_result', 'prescription', 'photo']) await gone(up(t, adm()), ForbiddenException);
      expect(await prisma.document.count({ where: { clinicId: c1 } })).toBe(before);
    });
    it('dentist: may upload both categories for a related patient, not for a colleague\'s patient, not cross-clinic', async () => {
      expect((await up('xray', dent1())).id).toBeTruthy(); expect((await up('consent_form', dent1())).id).toBeTruthy();
      await gone(up('xray', dent1(), pTwo)); await gone(up('xray', dent1(), pC2));
    });
    it('assistant and unknown roles are refused before anything is stored', async () => {
      for (const a of [as(astId, 'assistant'), as('x', 'intern'), undefined as any]) await gone(up('consent_form', a), ForbiddenException);
    });
  });

  // ── No information leakage ──────────────────────────────────────────────────────────────────────────────────────────
  it('nonexistent and unauthorised resources are indistinguishable (same 404 message)', async () => {
    const msg = async (p: Promise<unknown>) => { try { await p; return 'no-error'; } catch (e: any) { return `${e.status}:${e.message}`; } };
    const ghost = '00000000-0000-4000-8000-000000000000';
    expect(await msg(billing.findOne(c1, invTwo, dent1()))).toBe(await msg(billing.findOne(c1, ghost, dent1())));
    expect(await msg(ehr.getVisit(c1, pTwo, visTwo, dent1()))).toBe(await msg(ehr.getVisit(c1, ghost, visTwo, dent1())));
  });
});
