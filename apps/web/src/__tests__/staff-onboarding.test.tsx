/**
 * E1 Phase 3 frontend. Evidence type: pure functions, source-text pins to the API, and server-rendered markup (no DOM, no clicks).
 * Interactive behaviour (fragment removal, submission, duplicate-click handling) is covered by the browser run, recorded in the tracker.
 */
import * as React from 'react';
import { readFileSync } from 'fs';
import { join } from 'path';
import { html, newClient, succeedQueries } from './helpers';
import {
  readInvitationToken, scrubInvitationUrl, validateNewPassword, COMMON_PASSWORDS, PASSWORD_MIN_LENGTH, PASSWORD_MAX_BYTES,
  canResend, canRevoke, invitationLabel, sendOutcomeMessage, roleLabel, INVITABLE_ROLES, type StaffRow,
} from '@/lib/invitation';
import { AcceptInvitationView, INVALID_MESSAGE } from '@/components/auth/accept-invitation';
import { StaffTable, InviteDialog } from '@/components/settings/staff-manager';
import { describeApiError } from '@/lib/api-error';
import { httpError } from './helpers';

const T = 'A'.repeat(43);
const apiSrc = (...p: string[]) => readFileSync(join(__dirname, '..', '..', '..', 'api', 'src', 'modules', ...p), 'utf8');
const render = (ui: React.ReactElement) => html(ui, newClient());

describe('token fragment handling', () => {
  it('accepts only #token=<43 base64url chars>', () => {
    expect(readInvitationToken(`#token=${T}`)).toBe(T);
    expect(readInvitationToken(`#token=${'a-b_C'.repeat(8)}abc`)).toHaveLength(43);
    for (const bad of ['', '#', '#token=', '#token=short', `#token=${T}x`, `#tok=${T}`, `token=${T}`, `#token=${T}&x=1`, `#x=1&token=${T}`, '#token=' + '!'.repeat(43), null, undefined]) expect(readInvitationToken(bad as any)).toBeNull();
  });
  it('scrubbing replaces the URL with the bare path (no fragment, no query, no new history entry)', () => {
    const replaceState = jest.fn(); scrubInvitationUrl({ history: { replaceState }, location: { pathname: '/accept-invitation' } });
    expect(replaceState).toHaveBeenCalledWith(null, '', '/accept-invitation');
  });
  it('the accept component reads the fragment, scrubs it, and never touches storage, console or the query string (source pin)', () => {
    const src = readFileSync(join(__dirname, '..', 'components', 'auth', 'accept-invitation.tsx'), 'utf8');
    expect(src).toMatch(/readInvitationToken\(window\.location\.hash\)/); expect(src).toMatch(/scrubInvitationUrl\(window\)/);
    for (const forbidden of [/localStorage/, /sessionStorage/, /console\./, /searchParams|useSearchParams/, /document\.cookie/, /analytics|gtag|sentry/i, /<script|<img|https?:\/\//]) expect(src).not.toMatch(forbidden);
    expect(src).not.toMatch(/useState<[^>]*token/i);   // the token is a ref, not state
  });
  it('the lookup is a GET and accept a POST, and the token is never put in a query string (source pin)', () => {
    const src = readFileSync(join(__dirname, '..', 'lib', 'api.ts'), 'utf8');
    expect(src).toMatch(/const t = encodeURIComponent\(token\); return api\.get\(`\/auth\/invitation\/\$\{t\}`\)/);
    expect(src).toMatch(/accept: \(token: string, password: string\) => api\.post\('\/auth\/invitation\/accept', \{ token, password \}\)/);
    expect(src).not.toMatch(/\?token=/);
  });
  it('the route opts out of Referer and indexing', () => {
    const src = readFileSync(join(__dirname, '..', 'app', '(auth)', 'accept-invitation', 'layout.tsx'), 'utf8');
    expect(src).toMatch(/referrer: 'no-referrer'/); expect(src).toMatch(/index: false/);
  });
});

describe('password rules mirror the API policy', () => {
  it('constants and the common-password list are identical to the API source', () => {
    const api = apiSrc('staff-invitations', 'password-policy.ts');
    expect(PASSWORD_MIN_LENGTH).toBe(Number(/PASSWORD_MIN_LENGTH = (\d+)/.exec(api)![1])); expect(PASSWORD_MAX_BYTES).toBe(Number(/PASSWORD_MAX_BYTES = (\d+)/.exec(api)![1]));
    const list = Array.from(/new Set\(\[([\s\S]*?)\]\)/.exec(api)![1].matchAll(/'([^']+)'/g)).map((m) => m[1]).sort();
    expect(Array.from(COMMON_PASSWORDS).sort()).toEqual(list);
  });
  it.each([['short', /at least 12/], ['a'.repeat(11), /at least 12/], ['é'.repeat(37), /at most 72 bytes/], ['x'.repeat(12), /too easy/], ['Password1234', /too common/], ['DENTALEASE123', /too common/]])('rejects %s', (pw, re) => {
    expect(validateNewPassword(pw)).toMatch(re);
  });
  it('accepts a long mixed password, 72 bytes exactly, and 12 characters exactly', () => {
    for (const pw of ['Correct-Horse-Battery-9', 'ab'.repeat(36), 'Zq7!Zq7!Zq7!']) expect(validateNewPassword(pw)).toBeNull();
    expect(validateNewPassword('ab'.repeat(36) + 'c')).toMatch(/at most/);
  });
});

describe('accept-invitation view (server-rendered)', () => {
  it('reading, invalid and error states; invalid uses the generic message and offers no form', () => {
    expect(render(<AcceptInvitationView phase={{ kind: 'reading' }} />)).toContain('Checking your invitation');
    const m = render(<AcceptInvitationView phase={{ kind: 'invalid' }} />);
    expect(m).toContain(INVALID_MESSAGE); expect(m).toMatch(/contact your clinic administrator/i); expect(m).not.toContain('<form'); expect(m).not.toContain('type="password"');
    expect(render(<AcceptInvitationView phase={{ kind: 'error', message: 'Cannot reach the server.' }} />)).toContain('Cannot reach the server.');
  });
  it('ready: shows clinic and role, a password form with new-password autocomplete, and takes NO user/role/clinic/email input', () => {
    const m = render(<AcceptInvitationView phase={{ kind: 'ready', info: { clinicName: 'Smile <b>Care</b>', role: 'receptionist', fullName: 'Nisha' } }} />);
    expect(m).toContain('Receptionist'); expect(m).toContain('Smile &lt;b&gt;Care&lt;/b&gt;'); expect(m).not.toContain('<b>Care');
    expect(Array.from(m.matchAll(/<input[^>]*>/g)).filter((x) => /type="password"/.test(x[0]))).toHaveLength(2);
    expect(Array.from(m.matchAll(/<input[^>]*>/g)).length).toBe(2);            // only password + confirmation
    expect(m).toMatch(/autoComplete="new-password"|autocomplete="new-password"/i); expect(m).toContain('Activate account'); expect(m).not.toMatch(/name="(role|clinicId|userId|email)"/);
  });
  it('busy disables the form fields', () => {
    const m = render(<AcceptInvitationView phase={{ kind: 'ready', info: { clinicName: 'C', role: 'dentist' } }} busy />);
    expect(Array.from(m.matchAll(/<input[^>]*>/g)).every((x) => /\sdisabled(=""|[\s>])/.test(x[0]))).toBe(true);
  });
  it('a server error is shown without the token', () => {
    const m = render(<AcceptInvitationView phase={{ kind: 'ready', info: { clinicName: 'C', role: 'dentist' } }} serverError="Password is too common" />);
    expect(m).toContain('Password is too common'); expect(m).not.toContain(T);
  });
});

const row = (o: Partial<StaffRow> = {}): StaffRow => ({ id: 'u1', fullName: 'Nisha Rao', email: 'nisha@x.test', role: 'receptionist', isActive: true, accountState: 'pending', invitation: { status: 'pending', expiresAt: '2030-01-01T00:00:00Z', sendCount: 1 }, ...o });
describe('staff roster rules', () => {
  it('resend: pending active accounts only; revoke: open invitations only', () => {
    expect(canResend(row())).toBe(true); expect(canRevoke(row())).toBe(true);
    for (const s of ['expired', 'revoked'] as const) { expect(canResend(row({ invitation: { status: s, expiresAt: '', sendCount: 1 } }))).toBe(true); expect(canRevoke(row({ invitation: { status: s, expiresAt: '', sendCount: 1 } }))).toBe(false); }
    const active = row({ accountState: 'active', invitation: { status: 'accepted', expiresAt: '', sendCount: 1 } }); expect(canResend(active)).toBe(false); expect(canRevoke(active)).toBe(false);
    expect(canResend(row({ isActive: false }))).toBe(false); expect(canResend(row({ accountState: 'active', invitation: null }))).toBe(false);
  });
  it('labels, roles and outcome messages (accepted by transport is never called delivered)', () => {
    expect(invitationLabel(row())).toBe('Invitation pending'); expect(invitationLabel(row({ invitation: null }))).toBe('No invitation'); expect(roleLabel('clinic_admin')).toBe('Clinic Administrator');
    expect(INVITABLE_ROLES).not.toContain('super_admin');
    const ok = sendOutcomeMessage(true, 'created'); expect(ok.ok).toBe(true); expect(ok.text).toMatch(/not confirmed/); expect(ok.text).not.toMatch(/delivered to/i);
    expect(sendOutcomeMessage(false, 'resent')).toMatchObject({ ok: false }); expect(sendOutcomeMessage(undefined, 'created').ok).toBe(false);
  });
  it('the table shows one row per member with the right buttons, and disables them while busy', () => {
    const rows = [row(), row({ id: 'u2', email: 'a@x.test', fullName: 'Active Amy', accountState: 'active', invitation: { status: 'accepted', expiresAt: '', sendCount: 1 } }), row({ id: 'u3', email: 'r@x.test', fullName: 'Rev Oked', invitation: { status: 'revoked', expiresAt: '', sendCount: 2 } })];
    const m = render(<StaffTable rows={rows} busy={false} onResend={() => undefined} onAskRevoke={() => undefined} />);
    expect(m).toContain('aria-label="Resend invitation to Nisha Rao"'); expect(m).toContain('aria-label="Revoke invitation for Nisha Rao"');
    expect(m).not.toContain('Active Amy"'); expect(m).toContain('aria-label="Resend invitation to Rev Oked"'); expect(m).not.toContain('aria-label="Revoke invitation for Rev Oked"');
    expect(m).toContain('data-account="active"'); expect(m).toContain('data-invitation="revoked"');
    const busy = render(<StaffTable rows={rows} busy onResend={() => undefined} onAskRevoke={() => undefined} />);
    expect(Array.from(busy.matchAll(/<button[^>]*data-action[^>]*>/g)).every((x) => /\sdisabled(=""|[\s>])/.test(x[0]))).toBe(true);
  });
  it('invite dialog has no password field and offers no super_admin', () => {
    const m = render(<InviteDialog onClose={() => undefined} onDone={() => undefined} />);
    expect(m).not.toContain('type="password"'); expect(m).not.toContain('super_admin'); expect(m).toContain('Send invitation'); expect(m).toContain('value="clinic_admin"');
  });
});

describe('staff page access', () => {
  it('the manager is gated on users:write and the page loads data only when allowed (source pin)', () => {
    const src = readFileSync(join(__dirname, '..', 'components', 'settings', 'staff-manager.tsx'), 'utf8');
    expect(src).toMatch(/hasPermission\(role, 'users:write'\)/); expect(src).toMatch(/enabled: allowed/);
    expect(src).not.toMatch(/setQueryData|optimistic/);   // no optimistic updates
  });
  it('API errors become safe text (a 403/409 shows the server wording, a 500 never leaks)', () => {
    expect(describeApiError(httpError(409, { message: 'A staff member with this email already exists in this clinic' }))).toMatch(/already exists/);
    expect(describeApiError(httpError(500, { message: 'PrismaClientKnownRequestError SELECT * FROM users' }))).not.toMatch(/Prisma|SELECT/);
  });
});
