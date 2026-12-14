import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { validateRequest, validateRequestWithBody } from 'twilio';
import { logEvent } from '../../../common/observability/structured-logger';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROUTE_PREFIX = '/api/v1/whatsapp/webhook/';

/**
 * Authenticates inbound Twilio webhooks (SEC-01). Rejects with 403 BEFORE any handler runs, so a rejected request has no
 * business side effect. Fails closed: a missing Auth Token, missing/invalid canonical base URL, missing raw body, missing
 * signature, malformed clinic id or any signature mismatch is rejected.
 *
 * The URL that was signed is rebuilt from `twilio.webhookBaseUrl` (TWILIO_WEBHOOK_BASE_URL, the externally visible origin
 * registered in the Twilio console) plus the route path, NEVER from Host / X-Forwarded-* headers, which a caller controls.
 * The signature is checked against the exact raw form body Twilio sent (not a re-serialised parsed object).
 * Nothing secret (token, signature, body, phone) is logged: only a fixed reason code.
 */
@Injectable()
export class TwilioSignatureGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest();
    const reject = (reason: string): never => {
      logEvent('warn', 'whatsapp.webhook_rejected', { reason });
      throw new ForbiddenException('Webhook authentication failed');
    };

    const authToken = this.config.get<string>('twilio.authToken');
    const base = this.config.get<string>('twilio.webhookBaseUrl');
    if (!authToken) return reject('not_configured_token');
    if (!base) return reject('not_configured_url');

    let origin: URL;
    try { origin = new URL(base); } catch { return reject('not_configured_url'); }
    if (origin.protocol !== 'https:' && !(origin.protocol === 'http:' && process.env.NODE_ENV !== 'production')) return reject('not_configured_url');

    const clinicId = String(req.params?.clinicId ?? '');
    if (!UUID.test(clinicId)) return reject('bad_clinic_id');

    const signature = req.headers?.['x-twilio-signature'];
    if (typeof signature !== 'string' || signature.length === 0 || signature.length > 200) return reject('missing_signature');

    const raw: Buffer | undefined = req.rawBody;
    if (!Buffer.isBuffer(raw)) return reject('no_raw_body');

    // Query string (if any) is part of what Twilio signs; the signature check covers it.
    const qIndex = typeof req.originalUrl === 'string' ? req.originalUrl.indexOf('?') : -1;
    const query = qIndex >= 0 ? req.originalUrl.slice(qIndex) : '';
    const url = `${origin.origin}${ROUTE_PREFIX}${clinicId}${query}`;

    // Form-encoded (what Twilio sends for WhatsApp): signature covers URL + the sorted form parameters, taken from the RAW body.
    // JSON bodies are signed over the URL with a bodySHA256 query parameter, which validateRequestWithBody checks.
    const contentType = String(req.headers?.['content-type'] ?? '').toLowerCase();
    let ok = false;
    try {
      if (contentType.startsWith('application/json')) {
        ok = validateRequestWithBody(authToken, signature, url, raw.toString('utf8'));
      } else if (contentType.startsWith('application/x-www-form-urlencoded')) {
        const params: Record<string, string | string[]> = {};
        for (const [k, v] of new URLSearchParams(raw.toString('utf8'))) {
          const prev = params[k];
          params[k] = prev === undefined ? v : Array.isArray(prev) ? [...prev, v] : [prev, v];
        }
        ok = validateRequest(authToken, signature, url, params);
      }
    } catch { ok = false; }
    if (!ok) return reject('bad_signature');
    return true;
  }
}
