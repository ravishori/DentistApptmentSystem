/**
 * SEC-01 regression tests: inbound Twilio webhook authenticity.
 * HTTP-level: real WhatsappController + real TwilioSignatureGuard + real body parsing (rawBody enabled as in main.ts).
 * Signatures are computed with the Twilio SDK and a DETERMINISTIC TEST token; WebhookHandler is a stub. This is NOT a
 * delivery test against real Twilio and uses no real credentials or database.
 */
jest.mock('../../../prisma/prisma.service', () => ({ PrismaService: class {} }), { virtual: true });
jest.setTimeout(30_000);

import { INestApplication, VersioningType } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PATH_METADATA, METHOD_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getExpectedTwilioSignature } from 'twilio/lib/webhooks/webhooks';
import { WhatsappController } from '../whatsapp.controller';
import { WhatsappService } from '../whatsapp.service';
import { PublicBookingService } from '../public-booking.service';
import { WebhookHandler } from './webhook.handler';
import { TwilioSignatureGuard } from './twilio-signature.guard';

const TOKEN = 'test-auth-token-0123456789abcdef';          // fixture only
const BASE = 'https://api.test.example';
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const PATH = (id: string) => `/api/v1/whatsapp/webhook/${id}`;
const PARAMS = { From: 'whatsapp:+919800000001', Body: 'STOP', MessageSid: 'SM00000000000000000000000000000001' };

const cfg: Record<string, string | undefined> = { 'twilio.authToken': TOKEN, 'twilio.webhookBaseUrl': BASE };
const handle = jest.fn().mockResolvedValue(undefined);

let app: INestApplication; let origin: string;
let out = '';
beforeAll(async () => {
  const mod = await Test.createTestingModule({
    controllers: [WhatsappController],
    providers: [
      { provide: WhatsappService, useValue: {} },
      { provide: PublicBookingService, useValue: {} },
      { provide: WebhookHandler, useValue: { handle } },
      { provide: ConfigService, useValue: { get: (k: string) => cfg[k] } },
      TwilioSignatureGuard,
    ],
  }).compile();
  app = mod.createNestApplication({ logger: ['error'], rawBody: true });
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI });
  await app.listen(0, '127.0.0.1');
  origin = await app.getUrl();
});
afterAll(async () => { await app.close(); });
beforeEach(() => {
  handle.mockClear();
  cfg['twilio.authToken'] = TOKEN; cfg['twilio.webhookBaseUrl'] = BASE;
  out = '';
  const cap = ((s: any) => { out += String(s); return true; }) as any;
  jest.spyOn(process.stdout, 'write').mockImplementation(cap);
  jest.spyOn(process.stderr, 'write').mockImplementation(cap);
});
afterEach(() => { jest.restoreAllMocks(); });

const sign = (url: string, params: Record<string, string>, token = TOKEN) => getExpectedTwilioSignature(token, url, params);
async function post(path: string, params: Record<string, string>, headers: Record<string, string> = {}, rawBody?: string) {
  const body = rawBody ?? new URLSearchParams(params).toString();
  const r = await fetch(`${origin}${path}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body });
  return { status: r.status, text: await r.text() };
}
const expectRejected = (r: { status: number }) => { expect(r.status).toBe(403); expect(handle).not.toHaveBeenCalled(); };

describe('SEC-01 Twilio webhook signature', () => {
  it('accepts a correctly signed request and processes it (TwiML 200, handler gets the clinic and payload)', async () => {
    const r = await post(PATH(A), PARAMS, { 'x-twilio-signature': sign(`${BASE}${PATH(A)}`, PARAMS) });
    expect(r.status).toBe(200);
    expect(r.text).toContain('<Response>');
    expect(handle).toHaveBeenCalledTimes(1);
    expect(handle).toHaveBeenCalledWith(A, expect.objectContaining(PARAMS));
  });

  it('rejects a missing signature, with no side effect', async () => {
    expectRejected(await post(PATH(A), PARAMS));
  });

  it('rejects an empty / malformed / wrong-token signature', async () => {
    for (const sig of ['', 'not-base64!!', 'x'.repeat(500), sign(`${BASE}${PATH(A)}`, PARAMS, 'another-token')]) {
      handle.mockClear();
      expectRejected(await post(PATH(A), PARAMS, { 'x-twilio-signature': sig }));
    }
  });

  it('rejects tampered parameters (changed, added or removed field)', async () => {
    const sig = sign(`${BASE}${PATH(A)}`, PARAMS);
    for (const p of [{ ...PARAMS, Body: 'BOOK' }, { ...PARAMS, Extra: '1' }, { From: PARAMS.From, Body: PARAMS.Body }]) {
      handle.mockClear();
      expectRejected(await post(PATH(A), p, { 'x-twilio-signature': sig }));
    }
  });

  it('rejects a signature made for a different canonical URL (other clinic path, other host, http, query added)', async () => {
    for (const url of [`${BASE}${PATH(B)}`, `https://evil.example${PATH(A)}`, `http://api.test.example${PATH(A)}`, `${BASE}${PATH(A)}?x=1`]) {
      handle.mockClear();
      expectRejected(await post(PATH(A), PARAMS, { 'x-twilio-signature': sign(url, PARAMS) }));
    }
  });

  it('a signature for the same body replayed against another clinic id is rejected (clinic id is part of the signed URL)', async () => {
    expectRejected(await post(PATH(B), PARAMS, { 'x-twilio-signature': sign(`${BASE}${PATH(A)}`, PARAMS) }));
  });

  it('does not trust Host / X-Forwarded-* headers: a signature built for the forwarded host is rejected', async () => {
    const sig = sign(`https://attacker.example${PATH(A)}`, PARAMS);
    expectRejected(await post(PATH(A), PARAMS, { 'x-twilio-signature': sig, 'x-forwarded-host': 'attacker.example', 'x-forwarded-proto': 'https' }));
  });

  it('a signed query string is honoured and a tampered one rejected', async () => {
    const ok = await post(`${PATH(A)}?k=v`, PARAMS, { 'x-twilio-signature': sign(`${BASE}${PATH(A)}?k=v`, PARAMS) });
    expect(ok.status).toBe(200);
    handle.mockClear();
    expectRejected(await post(`${PATH(A)}?k=other`, PARAMS, { 'x-twilio-signature': sign(`${BASE}${PATH(A)}?k=v`, PARAMS) }));
  });

  it('rejects a non-UUID clinic id even when the signature matches that URL', async () => {
    const p = '/api/v1/whatsapp/webhook/not-a-uuid';
    expectRejected(await post(p, PARAMS, { 'x-twilio-signature': sign(`${BASE}${p}`, PARAMS) }));
  });

  it('rejects an unsigned JSON body', async () => {
    const r = await post(PATH(A), PARAMS, { 'content-type': 'application/json' }, JSON.stringify(PARAMS));
    expectRejected(r);
  });

  describe('fails closed on missing or invalid configuration, even with a valid signature', () => {
    const valid = () => ({ 'x-twilio-signature': sign(`${BASE}${PATH(A)}`, PARAMS) });
    it.each([
      ['no auth token', () => { cfg['twilio.authToken'] = undefined; }],
      ['empty auth token', () => { cfg['twilio.authToken'] = ''; }],
      ['no canonical URL', () => { cfg['twilio.webhookBaseUrl'] = undefined; }],
      ['unparseable canonical URL', () => { cfg['twilio.webhookBaseUrl'] = 'not a url'; }],
      ['non-http(s) canonical URL', () => { cfg['twilio.webhookBaseUrl'] = 'ftp://api.test.example'; }],
    ])('%s', async (_n, mutate) => {
      mutate();
      expectRejected(await post(PATH(A), PARAMS, valid()));
    });

    it('plain http canonical URL is refused when NODE_ENV=production', async () => {
      const prev = process.env.NODE_ENV; process.env.NODE_ENV = 'production';
      try {
        cfg['twilio.webhookBaseUrl'] = 'http://api.test.example';
        expectRejected(await post(PATH(A), PARAMS, { 'x-twilio-signature': sign(`http://api.test.example${PATH(A)}`, PARAMS) }));
      } finally { process.env.NODE_ENV = prev; }
    });
  });

  it('never logs the token, the signature or the body on rejection; logs only a reason code', async () => {
    const sig = 'c2lnbmF0dXJlLXRoYXQtaXMtd3Jvbmc=';
    expectRejected(await post(PATH(A), PARAMS, { 'x-twilio-signature': sig }));
    expect(out).toContain('whatsapp.webhook_rejected');
    expect(out).toContain('bad_signature');
    for (const secret of [TOKEN, sig, PARAMS.From, '919800000001', PARAMS.MessageSid]) expect(out).not.toContain(secret);
  });

  it('every POST webhook route on the WhatsApp controller is guarded', () => {
    const proto = WhatsappController.prototype as any;
    const webhookPosts = Object.getOwnPropertyNames(proto).filter((n) => {
      const h = proto[n];
      return typeof h === 'function' && n !== 'constructor'
        && Reflect.getMetadata(METHOD_METADATA, h) === RequestMethod.POST
        && String(Reflect.getMetadata(PATH_METADATA, h)).includes('webhook');
    });
    expect(webhookPosts).toEqual(['receiveWebhook']);
    for (const n of webhookPosts) expect(Reflect.getMetadata('__guards__', proto[n])).toContain(TwilioSignatureGuard);
  });

  it('the GET health check on the same path is unchanged (no side effects, no signature needed)', async () => {
    const r = await fetch(`${origin}${PATH(A)}`);
    expect(r.status).toBe(200);
    expect(handle).not.toHaveBeenCalled();
  });
});
