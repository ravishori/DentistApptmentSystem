/**
 * E1 Phase 3 helpers (pure, no framework imports): invitation-token handling, the password rules and the staff-roster display rules.
 * The API is the authority for every rule here; these only give early feedback and decide what to show.
 */

// ── token (URL fragment) ──────────────────────────────────────────────────────────────────────────────────────────
/** Matches the API's token shape: 32 random bytes, base64url. Anything else is rejected without being sent anywhere. */
const TOKEN_FRAGMENT = /^#token=([A-Za-z0-9_-]{43})$/;

/** The token in a `location.hash` value, or null when it is missing or malformed. */
export function readInvitationToken(hash: string | null | undefined): string | null {
  const m = TOKEN_FRAGMENT.exec(hash ?? '');
  return m ? m[1] : null;
}

/** Removes the fragment (and any query) from the visible URL without navigating or adding a history entry. */
export function scrubInvitationUrl(win: { history: { replaceState: (s: unknown, t: string, u?: string) => void }; location: { pathname: string } }): void {
  win.history.replaceState(null, '', win.location.pathname);
}

// ── password (mirror of apps/api/src/modules/staff-invitations/password-policy.ts; a test keeps the two in step) ────
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_BYTES = 72;
export const COMMON_PASSWORDS: ReadonlySet<string> = new Set([
  'password', 'password1', 'password12', 'password123', 'password1234', 'passw0rd1234', '123456789012', '1234567890123',
  'qwertyuiop12', 'qwertyuiopas', 'qwerty123456', 'qwertyuiop123', 'iloveyou1234', 'letmein12345', 'welcome12345', 'welcome1234',
  'administrator', 'admin1234567', 'admin12345678', 'changeme1234', 'changemenow', 'abcdefghijkl', 'abcd12345678', 'abc123456789',
  'monkey123456', 'dragon123456', 'football1234', 'baseball1234', 'sunshine1234', 'princess1234', 'trustno1trustno1', 'dentalease123',
  'dentalease1234', 'dentalease@123', 'dentist12345', 'clinic123456', 'doctor123456', 'receptionist', 'p@ssw0rd1234', 'password@123',
  'welcome@12345', 'india@123456', 'iloveyou12345', '111111111111', '000000000000', 'aaaaaaaaaaaa', 'qazwsxedcrfv', '1q2w3e4r5t6y',
]);

/** First violated rule, or null. The e-mail rule is enforced by the API only (the accept page never learns the address). */
export function validateNewPassword(password: string): string | null {
  if (Array.from(password).length < PASSWORD_MIN_LENGTH) return `Use at least ${PASSWORD_MIN_LENGTH} characters.`;
  if (new TextEncoder().encode(password).length > PASSWORD_MAX_BYTES) return `Use at most ${PASSWORD_MAX_BYTES} bytes (some characters count as more than one).`;
  if (new Set(Array.from(password)).size === 1) return 'This password is too easy to guess.';
  if (COMMON_PASSWORDS.has(password.toLowerCase())) return 'This password is too common.';
  return null;
}

// ── roles / staff roster ────────────────────────────────────────────────────────────────────────────────────────────
export const ROLE_LABEL: Record<string, string> = { super_admin: 'Super Administrator', clinic_admin: 'Clinic Administrator', dentist: 'Dentist', receptionist: 'Receptionist', assistant: 'Dental Assistant' };
export const roleLabel = (r: string | null | undefined) => (r ? ROLE_LABEL[r] ?? r.replace(/_/g, ' ') : '');
/** Roles an administrator can invite from this screen (super_admin is a platform role and is not offered). */
export const INVITABLE_ROLES = ['dentist', 'receptionist', 'assistant', 'clinic_admin'] as const;

export type InvitationStatus = 'pending' | 'accepted' | 'expired' | 'revoked' | 'none';
export interface StaffRow {
  id: string; fullName: string; email: string; role: string; isActive: boolean; accountState: 'active' | 'pending';
  invitation: { status: InvitationStatus; expiresAt: string; lastSentAt?: string | null; sendCount: number } | null;
}
/** Resend works for a pending (not yet activated), active account: the API revokes the old link and issues a new one. */
export const canResend = (r: StaffRow) => r.accountState === 'pending' && r.isActive;
/** Revoke applies only to an invitation that is still open. */
export const canRevoke = (r: StaffRow) => r.invitation?.status === 'pending';

export const INVITATION_LABEL: Record<InvitationStatus, string> = { pending: 'Invitation pending', accepted: 'Accepted', expired: 'Expired', revoked: 'Revoked', none: 'No invitation' };
export function invitationLabel(r: StaffRow): string { return INVITATION_LABEL[r.invitation?.status ?? 'none']; }

/** What to tell the admin after create / resend. `emailAccepted` = a mail transport took the message; it is NOT inbox delivery. */
export function sendOutcomeMessage(emailAccepted: boolean | undefined, verb: 'created' | 'resent'): { ok: boolean; text: string } {
  return emailAccepted
    ? { ok: true, text: `Invitation ${verb}. The email was handed to the mail server; delivery to the inbox is not confirmed.` }
    : { ok: false, text: `Invitation ${verb}, but the email could not be sent. Use Resend to try again.` };
}
