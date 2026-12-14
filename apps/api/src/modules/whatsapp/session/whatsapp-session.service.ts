import { Injectable, Logger } from '@nestjs/common';
import { InjectRedis } from '@nestjs-modules/ioredis';
import Redis from 'ioredis';

// ── Flow names ────────────────────────────────────────────────────────────────
export type FlowName =
  | 'BOOKING'
  | 'RESCHEDULE'
  | 'CANCEL'
  | 'PAYMENT'
  | 'FOLLOWUP'
  | 'BROADCAST'
  | null;

// ── Step within a flow ────────────────────────────────────────────────────────
export type BookingStep =
  | 'SELECT_DENTIST'
  | 'SELECT_DATE'
  | 'SELECT_SLOT'
  | 'CONFIRM';

export type RescheduleStep =
  | 'SELECT_APPOINTMENT'
  | 'SELECT_DATE'
  | 'SELECT_SLOT'
  | 'CONFIRM';

export type CancelStep =
  | 'SELECT_APPOINTMENT'
  | 'CONFIRM';

export type FlowStep = BookingStep | RescheduleStep | CancelStep | string;

// ── Session data stored per clinic + phone number ───────────────────────────
/** The identity of a session: BOTH parts are required. A phone number alone never identifies a session (WP-TEN-2). */
export interface WaScope {
  phone:    string;
  clinicId: string;
}

export interface WaSession extends WaScope {
  patientId?: string;
  flow:       FlowName;
  step:       FlowStep | null;
  data:       Record<string, any>;   // scratch-pad for flow state
  updatedAt:  number;
}

/** Thrown when a session is requested without a valid clinic id or phone. Fails closed: nothing is read or written. */
export class InvalidSessionScopeError extends Error {
  constructor(reason: string) { super(`Invalid WhatsApp session scope: ${reason}`); this.name = 'InvalidSessionScopeError'; }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SESSION_TTL = 30 * 60; // 30 minutes idle timeout

/**
 * WP-TEN-2 (TEN-01): sessions are stored under `wa:session:v2:<clinicId>:<phone>`, so the same phone number talking to two
 * clinics has two independent sessions. Defence in depth: the stored session must also carry the same clinic and phone as the
 * key, otherwise it is discarded and replaced with an empty one.
 *
 * Legacy phone-only keys (`wa:session:<phone>`) are never read, written or migrated: their owning clinic is unknown, so they
 * are not associated with any clinic. They expire by themselves within SESSION_TTL (30 minutes).
 */
@Injectable()
export class WhatsappSessionService {
  private readonly logger = new Logger(WhatsappSessionService.name);
  private readonly prefix  = 'wa:session:v2:';

  constructor(@InjectRedis() private readonly redis: Redis) {}

  private key(scope: WaScope): string {
    const { phone, clinicId } = scope ?? ({} as WaScope);
    if (typeof clinicId !== 'string' || !UUID.test(clinicId)) throw new InvalidSessionScopeError('clinicId is missing or not a UUID');
    if (typeof phone !== 'string' || phone.length === 0 || phone.length > 64 || /[\s\u0000-\u001f]/.test(phone)) throw new InvalidSessionScopeError('phone is missing or malformed');
    return `${this.prefix}${clinicId.toLowerCase()}:${phone}`;
  }

  /** Throws InvalidSessionScopeError unless both a UUID clinic id and a sane phone are present. */
  assertScope(scope: WaScope): void { this.key(scope); }

  // ── Get or create ─────────────────────────────────────────────────────────

  async get(phone: string, clinicId: string): Promise<WaSession> {
    const scope = { phone, clinicId };
    const key = this.key(scope);
    const raw = await this.redis.get(key);
    if (raw) {
      let session: WaSession | null = null;
      try { session = JSON.parse(raw); } catch { /* corrupt entry: replaced below */ }
      if (session && session.phone === phone && typeof session.clinicId === 'string' && session.clinicId.toLowerCase() === clinicId.toLowerCase()) {
        await this.redis.expire(key, SESSION_TTL);
        return session;
      }
      this.logger.warn('Discarding a WhatsApp session whose stored scope does not match its key');
    }
    return this.reset(phone, clinicId);
  }

  // ── Persist updated session ───────────────────────────────────────────────

  async save(session: WaSession): Promise<void> {
    const key = this.key(session);
    session.updatedAt = Date.now();
    await this.redis.setex(key, SESSION_TTL, JSON.stringify(session));
  }

  // ── Set active flow + step ────────────────────────────────────────────────

  async startFlow(phone: string, clinicId: string, flow: FlowName, step: FlowStep): Promise<WaSession> {
    const session = await this.get(phone, clinicId);
    session.flow  = flow;
    session.step  = step;
    session.data  = {};
    await this.save(session);
    return session;
  }

  /** `scope` is the session (or any { phone, clinicId }) the update belongs to. */
  async advanceStep(scope: WaScope, step: FlowStep, data?: Record<string, any>): Promise<WaSession> {
    const session = await this.get(scope.phone, scope.clinicId);
    session.step  = step;
    if (data) session.data = { ...session.data, ...data };
    await this.save(session);
    return session;
  }

  async patchData(scope: WaScope, data: Record<string, any>): Promise<void> {
    const session = await this.get(scope.phone, scope.clinicId);
    session.data  = { ...session.data, ...data };
    await this.save(session);
  }

  // ── End flow ──────────────────────────────────────────────────────────────

  async reset(phone: string, clinicId: string): Promise<WaSession> {
    const session: WaSession = {
      phone,
      clinicId,
      flow:      null,
      step:      null,
      data:      {},
      updatedAt: Date.now(),
    };
    await this.save(session);
    return session;
  }

  async end(scope: WaScope): Promise<void> {
    await this.redis.del(this.key(scope));
  }
}
