/** Audit trail is METADATA-ONLY (Phase 1 owner policy): no request/response bodies and no exception messages are retained. Unit tests, recording fake Prisma. */
jest.mock('../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
import * as fs from 'fs';
import * as path from 'path';
import { of, throwError, lastValueFrom } from 'rxjs';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { AuditInterceptor } from './audit.interceptor';
import { runWithRequestContext } from '../observability/context-store';

const PID = '0f8fad5b-d9cb-469f-a165-70867728950e';
function setup(over: { method?: string; path?: string; body?: any; status?: number } = {}) {
  const created: any[] = [];
  const prisma: any = { auditLog: { create: jest.fn(async (a: any) => { created.push(a.data); }) } };
  const req: any = { method: over.method ?? 'POST', path: over.path ?? `/v1/patients/${PID}`, body: over.body ?? {}, user: { id: 'u-1', clinicId: 'c-1' }, clinicId: 'c-1',
    headers: { 'user-agent': 'jest' }, socket: { remoteAddress: '10.0.0.1' }, requestId: 'req-audit-0001' };
  const res: any = { statusCode: over.status ?? 201 };
  const ctx: any = { switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }) };
  return { it: new AuditInterceptor(prisma), ctx, created, prisma };
}
const flush = () => new Promise((r) => setImmediate(r));
const BODY = { fullName: 'Asha Rao', phone: '9876543210', email: 'asha@example.com', allergies: 'penicillin', notes: 'root canal 36', password: 'Secret#123', nested: { token: 'abc', dob: '1990-01-01' } };

describe('success path', () => {
  it('stores who/what/outcome metadata only: no body, no response, newData is never written', async () => {
    const { it: ai, ctx, created } = setup({ body: BODY, status: 201 });
    await lastValueFrom(ai.intercept(ctx, { handle: () => of({ id: PID, fullName: 'Asha Rao', allergies: 'penicillin' }) }));
    await flush();
    expect(created).toHaveLength(1);
    const row = created[0];
    expect(row).not.toHaveProperty('newData'); expect(row).not.toHaveProperty('oldData');
    expect(row).toMatchObject({ userId: 'u-1', clinicId: 'c-1', action: 'create', entityType: 'patients', entityId: PID, ipAddress: '10.0.0.1', userAgent: 'jest' });
    expect(row.meta).toMatchObject({ method: 'POST', endpoint: '/v1/patients/:id', statusCode: 201, requestId: 'req-audit-0001' });
    expect(typeof row.meta.durationMs).toBe('number');
    expect(Object.keys(row.meta).sort()).toEqual(['durationMs', 'endpoint', 'method', 'requestId', 'statusCode']);
    const text = JSON.stringify(row);
    for (const leak of ['Asha Rao', '9876543210', 'asha@example.com', 'penicillin', 'root canal', 'Secret#123', 'abc', '1990-01-01']) expect(text).not.toContain(leak);
  });
  it('records the real status code (not a hard-coded 200) and maps methods to actions', async () => {
    for (const [method, status, action] of [['PATCH', 200, 'update'], ['DELETE', 204, 'delete'], ['PUT', 200, 'update']] as const) {
      const { it: ai, ctx, created } = setup({ method, status });
      await lastValueFrom(ai.intercept(ctx, { handle: () => of({}) })); await flush();
      expect(created[0]).toMatchObject({ action }); expect(created[0].meta.statusCode).toBe(status);
    }
  });
  it('read requests are not audited', async () => {
    const { it: ai, ctx, prisma } = setup({ method: 'GET' });
    await lastValueFrom(ai.intercept(ctx, { handle: () => of({}) })); await flush();
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
  });
  it('falls back to the correlation id of the active request context when the request has none', async () => {
    const { it: ai, ctx, created } = setup(); delete (ctx.switchToHttp().getRequest() as any).requestId;
    await runWithRequestContext({ requestId: 'ctx-req-00001', traceId: 't' }, async () => { await lastValueFrom(ai.intercept(ctx, { handle: () => of({}) })); });
    await flush();
    expect(created[0].meta.requestId).toBe('ctx-req-00001');
  });
});

describe('failure path: exception messages are never retained', () => {
  it('stores the HTTP status and a stable error code, not the exception text', async () => {
    const { it: ai, ctx, created } = setup({ body: BODY });
    const boom = new BadRequestException('Patient Asha Rao (9876543210) already has an appointment at 10:00');
    await expect(lastValueFrom(ai.intercept(ctx, { handle: () => throwError(() => boom) }))).rejects.toBe(boom);
    await flush();
    expect(created[0].meta).toMatchObject({ statusCode: 400, errorCode: 'BAD_REQUEST' });
    expect(created[0].meta).not.toHaveProperty('errorMessage');
    expect(JSON.stringify(created[0])).not.toMatch(/Asha|9876543210|appointment at/);
    expect(created[0]).not.toHaveProperty('newData');
  });
  it('unknown and not-found failures are classified; an unclassifiable throw is a 500 with a code', async () => {
    const a = setup(); await expect(lastValueFrom(a.it.intercept(a.ctx, { handle: () => throwError(() => new NotFoundException('x')) }))).rejects.toBeTruthy(); await flush();
    expect(a.created[0].meta).toMatchObject({ statusCode: 404, errorCode: 'NOT_FOUND' });
    const b = setup(); await expect(lastValueFrom(b.it.intercept(b.ctx, { handle: () => throwError(() => 'plain string with Asha Rao') }))).rejects.toBeTruthy(); await flush();
    expect(b.created[0].meta.statusCode).toBe(500); expect(typeof b.created[0].meta.errorCode).toBe('string');
    expect(JSON.stringify(b.created[0])).not.toContain('Asha Rao');
  });
});

describe('write failure', () => {
  it('a failing audit write never fails or alters the request', async () => {
    const { it: ai, ctx, prisma } = setup(); prisma.auditLog.create.mockRejectedValue(new Error('db down: Asha Rao'));
    await expect(lastValueFrom(ai.intercept(ctx, { handle: () => of({ ok: 1 }) }))).resolves.toEqual({ ok: 1 }); await flush();
  });
  it('source never reads the request body or the exception message', () => {
    const src = fs.readFileSync(path.join(__dirname, 'audit.interceptor.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    expect(src).not.toMatch(/req\.body|\.body\b|newData|\.message\b|sanitiseBody/);
  });
});
