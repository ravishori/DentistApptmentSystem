/**
 * HTTP-level contract tests for prescription routes: who may write/read, validation, clinic scoping and the PDF download
 * headers. Real controllers, PermissionsGuard/RolesGuard and the production ValidationPipe settings; the service is stubbed
 * and authentication is simulated with an `x-test-user` header.
 */
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.mock('./pdf.service', () => ({ PdfService: class {} }), { virtual: true });
jest.setTimeout(30_000);

import { CanActivate, ExecutionContext, Injectable, INestApplication, UnauthorizedException, ValidationPipe, VersioningType } from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { PrescriptionsController, PrescriptionTemplatesController } from './prescriptions.controller';
import { PrescriptionsService } from './prescriptions.service';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const PAT = '44444444-4444-4444-8444-444444444444';
const RX = '99999999-9999-4999-8999-999999999999';
const TPL = 'a3333333-3333-4333-8333-333333333333';
const DENT = 'd1111111-1111-4111-8111-111111111111';

@Injectable()
class FakeAuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  canActivate(ctx: ExecutionContext) {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()])) return true;
    const raw = ctx.switchToHttp().getRequest().headers['x-test-user'];
    if (!raw) throw new UnauthorizedException();
    const user = JSON.parse(String(raw));
    const req = ctx.switchToHttp().getRequest();
    req.user = user; req.clinicId = user.clinicId;
    return true;
  }
}

const svc = {
  create: jest.fn(), findAll: jest.fn(), findOne: jest.fn(), generatePdf: jest.fn(),
  listTemplates: jest.fn(), createTemplate: jest.fn(), deleteTemplate: jest.fn(),
};

let app: INestApplication; let base: string;
beforeAll(async () => {
  const mod = await Test.createTestingModule({
    controllers: [PrescriptionsController, PrescriptionTemplatesController],
    providers: [
      { provide: PrescriptionsService, useValue: svc },
      { provide: APP_GUARD, useClass: FakeAuthGuard },
      { provide: APP_GUARD, useClass: RolesGuard },
      { provide: APP_GUARD, useClass: PermissionsGuard },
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

const who = (role: string, clinicId = A, id?: string) => JSON.stringify({ id: id ?? `u-${role}`, email: `${role}@x.test`, role, clinicId });
async function call(method: string, path: string, opts: { role?: string; clinic?: string; id?: string; body?: unknown } = {}) {
  const r = await fetch(`${base}${path}`, {
    method, headers: { 'content-type': 'application/json', ...(opts.role ? { 'x-test-user': who(opts.role, opts.clinic, opts.id) } : {}) },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const buf = Buffer.from(await r.arrayBuffer());
  let json: any = null; try { json = JSON.parse(buf.toString()); } catch { /* not json */ }
  return { status: r.status, json, headers: r.headers, buf };
}
beforeEach(() => jest.clearAllMocks());

const item = { medicineName: 'Amoxicillin', dosage: '500mg', frequency: 'Twice daily', duration: '5 days' };
const rx = { dentistId: DENT, items: [item], notes: 'After meals' };
const URL_RX = `/patients/${PAT}/prescriptions`;

describe('create: POST /patients/:id/prescriptions', () => {
  it('dentist → 201; clinic from the token, patient from the path, and the caller (id + role) is passed for the authorship rule', async () => {
    svc.create.mockResolvedValue({ id: RX });
    const r = await call('POST', URL_RX, { role: 'dentist', id: DENT, body: rx });
    expect(r.status).toBe(201);
    expect(svc.create).toHaveBeenCalledWith(A, PAT, expect.objectContaining({ dentistId: DENT }), { id: DENT, role: 'dentist' });
  });

  it('SEC-02: administrators hold NO clinical permission → 403, nothing written (owner decision pending: an owner-dentist needs the dentist role or an explicit grant)', async () => {
    for (const role of ['clinic_admin', 'super_admin']) {
      expect((await call('POST', URL_RX, { role, id: DENT, body: rx })).status).toBe(403);
    }
    expect(svc.create).not.toHaveBeenCalled();
  });

  it.each(['receptionist', 'assistant'])('%s may NOT create a prescription → 403, nothing written', async (role) => {
    expect((await call('POST', URL_RX, { role, body: rx })).status).toBe(403);
    expect(svc.create).not.toHaveBeenCalled();
  });

  it('unauthenticated → 401', async () => {
    expect((await call('POST', URL_RX, { body: rx })).status).toBe(401);
    expect(svc.create).not.toHaveBeenCalled();
  });

  it('a different clinic in the token → the service receives that clinic (never one from the body)', async () => {
    svc.create.mockResolvedValue({ id: RX });
    await call('POST', URL_RX, { role: 'dentist', clinic: B, id: DENT, body: { ...rx, clinicId: A } });
    expect(svc.create.mock.calls[0][0]).toBe(B);
    expect(svc.create.mock.calls[0][2]).not.toHaveProperty('clinicId');
  });

  it.each([
    ['missing dentistId', { ...rx, dentistId: undefined }],
    ['non-UUID dentistId', { ...rx, dentistId: 'abc' }],
    ['items not an array', { ...rx, items: 'x' }],
    ['item without a medicine name', { ...rx, items: [{ ...item, medicineName: undefined }] }],
    ['item with a non-positive quantity', { ...rx, items: [{ ...item, quantity: 0 }] }],
    ['non-UUID visitId', { ...rx, visitId: 'abc' }],
    ['non-UUID templateId', { ...rx, templateId: 'abc' }],
  ])('invalid input (%s) → 400, nothing written', async (_n, body) => {
    expect((await call('POST', URL_RX, { role: 'dentist', id: DENT, body })).status).toBe(400);
    expect(svc.create).not.toHaveBeenCalled();
  });

  it('non-UUID patient id → 400', async () => {
    expect((await call('POST', '/patients/abc/prescriptions', { role: 'dentist', id: DENT, body: rx })).status).toBe(400);
    expect(svc.create).not.toHaveBeenCalled();
  });
});

describe('read routes', () => {
  it('list: scoped to the token clinic and the path patient; default paging 1/20', async () => {
    svc.findAll.mockResolvedValue({ items: [], total: 0, page: 1, limit: 20 });
    expect((await call('GET', URL_RX, { role: 'dentist', clinic: B })).status).toBe(200);
    expect(svc.findAll).toHaveBeenCalledWith(B, PAT, 1, 20, expect.objectContaining({ role: expect.any(String) }));
  });
  it('single: scoped to the token clinic; non-UUID id → 400; anonymous → 401', async () => {
    svc.findOne.mockResolvedValue({ id: RX });
    expect((await call('GET', `${URL_RX}/${RX}`, { role: 'dentist', clinic: B })).status).toBe(200);
    expect(svc.findOne).toHaveBeenCalledWith(B, PAT, RX, expect.objectContaining({ role: expect.any(String) }));
    expect((await call('GET', `${URL_RX}/abc`, { role: 'dentist' })).status).toBe(400);
    expect((await call('GET', `${URL_RX}/${RX}`)).status).toBe(401);
  });
  it('the assistant role (no permissions in the matrix) cannot read prescriptions → 403', async () => {
    expect((await call('GET', URL_RX, { role: 'assistant' })).status).toBe(403);
    expect(svc.findAll).not.toHaveBeenCalled();
  });
  it('SEC-02: a receptionist and the administrators cannot read prescriptions (no treatments:read) → 403', async () => {
    for (const role of ['receptionist', 'clinic_admin', 'super_admin']) {
      expect((await call('GET', URL_RX, { role })).status).toBe(403);
      expect((await call('GET', `${URL_RX}/${RX}`, { role })).status).toBe(403);
      expect((await call('GET', `${URL_RX}/${RX}/pdf`, { role })).status).toBe(403);
    }
    expect(svc.findAll).not.toHaveBeenCalled();
  });
});

describe('PDF download', () => {
  it('returns application/pdf with an attachment filename and the clinic-scoped document', async () => {
    svc.generatePdf.mockResolvedValue(Buffer.from('%PDF-1.4 test'));
    svc.findOne.mockResolvedValue({ id: RX });
    const r = await call('GET', `${URL_RX}/${RX}/pdf`, { role: 'dentist', clinic: B });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toContain('application/pdf');
    expect(r.headers.get('content-disposition')).toBe(`attachment; filename="rx-${RX.slice(-8)}.pdf"`);
    expect(r.buf.toString()).toBe('%PDF-1.4 test');
    expect(svc.generatePdf).toHaveBeenCalledWith(B, PAT, RX, expect.objectContaining({ role: expect.any(String) }));
  });
  it('anonymous → 401, assistant → 403, non-UUID → 400; nothing generated', async () => {
    expect((await call('GET', `${URL_RX}/${RX}/pdf`)).status).toBe(401);
    expect((await call('GET', `${URL_RX}/${RX}/pdf`, { role: 'assistant' })).status).toBe(403);
    expect((await call('GET', `${URL_RX}/abc/pdf`, { role: 'dentist' })).status).toBe(400);
    expect(svc.generatePdf).not.toHaveBeenCalled();
  });
});

describe('templates', () => {
  it('a receptionist can neither list, create nor delete templates → 403 (SEC-02: templates are clinical)', async () => {
    svc.listTemplates.mockResolvedValue([]);
    expect((await call('GET', '/prescription-templates', { role: 'receptionist' })).status).toBe(403);
    expect(svc.listTemplates).not.toHaveBeenCalled();
    expect((await call('POST', '/prescription-templates', { role: 'receptionist', body: { name: 'T', items: [item] } })).status).toBe(403);
    expect((await call('DELETE', `/prescription-templates/${TPL}`, { role: 'receptionist' })).status).toBe(403);
    expect(svc.createTemplate).not.toHaveBeenCalled();
    expect(svc.deleteTemplate).not.toHaveBeenCalled();
  });
  it('a dentist creates and deactivates templates in the token clinic; invalid input → 400', async () => {
    svc.createTemplate.mockResolvedValue({ id: TPL }); svc.deleteTemplate.mockResolvedValue({ id: TPL });
    expect((await call('POST', '/prescription-templates', { role: 'dentist', clinic: B, body: { name: 'Post-RCT', items: [item] } })).status).toBe(201);
    expect(svc.createTemplate.mock.calls[0][0]).toBe(B);
    expect((await call('POST', '/prescription-templates', { role: 'dentist', body: { items: [item] } })).status).toBe(400);
    expect((await call('DELETE', `/prescription-templates/${TPL}`, { role: 'dentist', clinic: B })).status).toBe(200);
    expect(svc.deleteTemplate).toHaveBeenCalledWith(B, TPL);
    expect((await call('DELETE', '/prescription-templates/abc', { role: 'dentist' })).status).toBe(400);
  });
});
