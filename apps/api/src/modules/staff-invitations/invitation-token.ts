import { createHash, randomBytes, timingSafeEqual } from 'crypto';

/** Invitation lifetime (E1 design: 72 hours). */
export const INVITATION_TTL_MS = 72 * 60 * 60 * 1000;

/**
 * The request sanitiser (common/middleware/sanitization.middleware.ts) rejects any body string that matches its SQL-injection
 * patterns. A base64url token can contain "--" (about 1 in 100 tokens) and would then be refused at the accept route, so such
 * tokens are never issued. These patterns mirror the sanitiser's SQL list; the unit test pins the behaviour.
 */
const SANITISER_SQL = [
  /(\b(union|select|insert|update|delete|drop|truncate|alter|exec|execute|cast|convert|declare|xp_)\b)/i,
  /(--|;--|\/\*|\*\/|xp_|char\s*\()/i,
  /('\s*(or|and)\s*'?\d)/i,
];
export const isSanitiserSafe = (s: string): boolean => !SANITISER_SQL.some((p) => p.test(s));

/** 32 random bytes, base64url (43 characters, ~256 bits). Only the hash is ever stored. */
export function generateInvitationToken(): string {
  for (;;) {
    const t = randomBytes(32).toString('base64url');
    if (isSanitiserSafe(t)) return t;
  }
}

/** Lower-case hex SHA-256 of the token: what the database stores. */
export const hashInvitationToken = (token: string): string => createHash('sha256').update(token, 'utf8').digest('hex');

/** Constant-time comparison of two hex hashes of equal length (false, without throwing, for any other input). */
export function hashesEqual(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/** Tokens that cannot possibly be valid are rejected before any database access (same generic outcome as an unknown token). */
export const looksLikeToken = (t: unknown): t is string => typeof t === 'string' && /^[A-Za-z0-9_-]{43}$/.test(t);
