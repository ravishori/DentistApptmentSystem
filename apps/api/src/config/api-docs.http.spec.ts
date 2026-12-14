/** SEC-05A-1: API documentation exposure by NODE_ENV (helper table + real HTTP behaviour of the same mount function main.ts uses). */
import { Controller, Get, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { mountApiDocs, shouldServeDocs } from './api-docs';

@Controller('ping') class PingController { @Get() ping() { return { ok: true }; } }

async function appFor(nodeEnv: string | undefined): Promise<{ app: INestApplication; base: string; mounted: boolean }> {
  const mod = await Test.createTestingModule({ controllers: [PingController] }).compile();
  const app = mod.createNestApplication({ logger: false });
  app.setGlobalPrefix('api');
  const mounted = mountApiDocs(app, nodeEnv);
  await app.listen(0, '127.0.0.1');
  return { app, base: await app.getUrl(), mounted };
}
const PATHS = ['/api/docs', '/api/docs/', '/api/docs-json', '/api/docs-yaml', '/api/docs/swagger-ui-init.js'];

describe('shouldServeDocs', () => {
  it.each([
    ['development', true], ['production', false], ['test', false], [undefined, false], ['', false],
    ['staging', false], ['Development', false], ['DEVELOPMENT', false], [' development', false], ['prod', false],
  ])('NODE_ENV=%p -> %p', (env, want) => expect(shouldServeDocs(env as string | undefined)).toBe(want));
  it('has no override: the process environment does not change the result', () => {
    const keep = process.env.ENABLE_SWAGGER; process.env.ENABLE_SWAGGER = 'true';
    try { expect(shouldServeDocs('production')).toBe(false); } finally { if (keep === undefined) delete process.env.ENABLE_SWAGGER; else process.env.ENABLE_SWAGGER = keep; }
  });
});

describe.each(['production', 'test', undefined, 'staging'])('HTTP, NODE_ENV=%p: docs are not exposed', (env) => {
  let h: Awaited<ReturnType<typeof appFor>>;
  beforeAll(async () => { h = await appFor(env as string | undefined); }, 30_000);
  afterAll(async () => { await h.app.close(); });
  it('mount reports false', () => expect(h.mounted).toBe(false));
  it.each(PATHS)('GET %s -> 404', async (p) => { expect((await fetch(h.base + p)).status).toBe(404); });
  it('the application itself is unaffected', async () => { expect((await fetch(h.base + '/api/ping')).status).toBe(200); });
});

describe('HTTP, NODE_ENV=development: docs are served', () => {
  let h: Awaited<ReturnType<typeof appFor>>;
  beforeAll(async () => { h = await appFor('development'); }, 30_000);
  afterAll(async () => { await h.app.close(); });
  it('mount reports true', () => expect(h.mounted).toBe(true));
  it('serves the UI and the OpenAPI JSON', async () => {
    expect((await fetch(h.base + '/api/docs')).status).toBe(200);
    const j = await fetch(h.base + '/api/docs-json'); expect(j.status).toBe(200);
    expect((await j.json()).info.title).toBe('DentalEase API');
  });
});
