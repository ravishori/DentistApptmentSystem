/** E1 Phase 1: token and password-policy units (no database, no HTTP). */
import { generateInvitationToken, hashInvitationToken, hashesEqual, isSanitiserSafe, looksLikeToken, INVITATION_TTL_MS } from './invitation-token';
import { validatePassword, PASSWORD_MAX_BYTES } from './password-policy';

describe('invitation token', () => {
  it('is 32 random bytes as base64url (43 chars), unique, and 72 h is the lifetime', () => {
    const set = new Set(Array.from({ length: 500 }, generateInvitationToken));
    expect(set.size).toBe(500); for (const t of set) expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(INVITATION_TTL_MS).toBe(72 * 3600 * 1000);
  });
  it('is stored as SHA-256 hex only (deterministic, 64 hex chars, not reversible by inspection)', () => {
    const t = generateInvitationToken(); const h = hashInvitationToken(t);
    expect(h).toMatch(/^[0-9a-f]{64}$/); expect(h).toBe(hashInvitationToken(t)); expect(h).not.toContain(t);
    expect(hashInvitationToken('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');   // SHA-256("abc")
  });
  it('compares hashes in constant time and safely for any input', () => {
    const h = hashInvitationToken('x');
    expect(hashesEqual(h, h)).toBe(true); expect(hashesEqual(h, hashInvitationToken('y'))).toBe(false);
    expect(hashesEqual(h, h.slice(1))).toBe(false); expect(hashesEqual(h, undefined as any)).toBe(false);
  });
  it('never issues a token the request sanitiser would reject (contains "--" etc.); the check recognises such strings', () => {
    expect(isSanitiserSafe('abc--def')).toBe(false); expect(isSanitiserSafe('x-select-y')).toBe(false); expect(isSanitiserSafe('abc-def_ghi')).toBe(true);
    for (let i = 0; i < 3000; i++) expect(generateInvitationToken()).not.toContain('--');
  });
  it('looksLikeToken rejects anything that cannot be a token before any database access', () => {
    expect(looksLikeToken(generateInvitationToken())).toBe(true);
    for (const bad of ['', 'a'.repeat(42), 'a'.repeat(44), 'a'.repeat(42) + '!', undefined, null, 5, {}]) expect(looksLikeToken(bad)).toBe(false);
  });
});

describe('password policy', () => {
  const ok = 'Correct-Horse-Battery-9';
  it('accepts a strong password of 12..72 bytes', () => { expect(validatePassword(ok)).toBeNull(); expect(validatePassword('Abcdefghijk1')).toBeNull(); });
  it('minimum 12 characters (boundary 11 / 12)', () => { expect(validatePassword('Abcdefghij1')).toMatch(/at least 12/); expect(validatePassword('Abcdefghijk1')).toBeNull(); });
  it('maximum 72 UTF-8 BYTES, not characters (boundary 72 / 73; multi-byte characters count by bytes)', () => {
    expect(PASSWORD_MAX_BYTES).toBe(72);
    expect(validatePassword('aB3$'.repeat(18))).toBeNull();                       // 72 bytes
    expect(validatePassword('aB3$'.repeat(18) + 'x')).toMatch(/at most 72 bytes/); // 73 bytes
    expect(validatePassword('é'.repeat(37))).toMatch(/at most 72 bytes/);          // 37 characters but 74 bytes
    expect(validatePassword('éa'.repeat(24))).toBeNull();                          // 24 x (2+1) = 72 bytes
  });
  it("rejects the user's e-mail address or its local part (case-insensitive)", () => {
    expect(validatePassword('Nisha@Clinic.test', 'nisha@clinic.test')).toMatch(/email/i);
    expect(validatePassword('nishaxxxxxxxxA1', 'nishaxxxxxxxx@clinic.test')).toBeNull();      // only an exact match is refused
    expect(validatePassword('nishaxxxxxxxx', 'nishaxxxxxxxx@clinic.test')).toMatch(/email/i);
  });
  it('rejects common passwords and a single repeated character; rejects non-strings', () => {
    expect(validatePassword('Password1234')).toMatch(/common/); expect(validatePassword('DentalEase123')).toMatch(/common/); expect(validatePassword('zzzzzzzzzzzz')).toMatch(/easy/);
    expect(validatePassword(undefined)).toBeTruthy(); expect(validatePassword(123456789012 as any)).toBeTruthy();
  });
});
