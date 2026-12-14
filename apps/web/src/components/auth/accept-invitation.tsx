'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Eye, EyeOff } from 'lucide-react';
import { invitationApi } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { createSubmitGuard, describeApiError, parseApiError } from '@/lib/api-error';
import { readInvitationToken, roleLabel, scrubInvitationUrl, validateNewPassword, PASSWORD_MIN_LENGTH } from '@/lib/invitation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Alert } from '@/components/ui/alert';
import { FormField } from '@/components/ui/form-field';

export interface InvitationInfo { clinicName: string; role: string; fullName?: string | null; expiresAt?: string }
export type AcceptPhase =
  | { kind: 'reading' } | { kind: 'invalid' } | { kind: 'error'; message: string } | { kind: 'ready'; info: InvitationInfo };

export const INVALID_MESSAGE = 'This invitation link is not valid or has expired. Please contact your clinic administrator to request a new invitation.';

/**
 * Presentational part (also used by the server-rendered tests). Holds no token: the stateful wrapper keeps it in a ref and
 * only ever passes the password and a submit callback down.
 */
export function AcceptInvitationView({ phase, onSubmit, busy = false, serverError = null }: {
  phase: AcceptPhase; onSubmit?: (password: string, confirm: string) => void; busy?: boolean; serverError?: string | null;
}) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [touched, setTouched] = useState(false);
  const problem = password ? validateNewPassword(password) : null;
  const mismatch = confirm.length > 0 && confirm !== password;
  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-4">
      <div className="w-full max-w-md rounded-xl border border-border bg-card p-6 shadow-sm">
        <h1 className="text-xl font-bold text-foreground">DentalEase</h1>
        {phase.kind === 'reading' && <p role="status" aria-busy="true" className="mt-4 text-sm text-muted-foreground">Checking your invitation…</p>}
        {phase.kind === 'invalid' && <Alert variant="destructive" title="Invitation not valid" className="mt-4">{INVALID_MESSAGE}</Alert>}
        {phase.kind === 'error' && <Alert variant="destructive" title="Could not check the invitation" className="mt-4">{phase.message}</Alert>}
        {phase.kind === 'ready' && (
          <form
            className="mt-4 space-y-4" noValidate
            onSubmit={(e) => { e.preventDefault(); setTouched(true); if (!validateNewPassword(password) && password === confirm) onSubmit?.(password, confirm); }}
          >
            <div>
              <p className="text-sm text-muted-foreground">You have been invited to join</p>
              <p className="text-lg font-semibold text-foreground" data-testid="invite-clinic">{phase.info.clinicName}</p>
              <p className="text-sm text-muted-foreground" data-testid="invite-role">as {roleLabel(phase.info.role)}{phase.info.fullName ? ` · ${phase.info.fullName}` : ''}</p>
            </div>
            <p className="text-sm text-muted-foreground">Choose a password to activate your account. Use at least {PASSWORD_MIN_LENGTH} characters; avoid common passwords and your email address.</p>
            {serverError && <Alert variant="destructive" title="Could not activate your account">{serverError}</Alert>}
            <FormField label="Password" required error={touched && problem ? problem : undefined}>
              <Input
                type={show ? 'text' : 'password'} autoComplete="new-password" value={password} disabled={busy}
                onChange={(e) => setPassword(e.target.value)} iconRight={
                  <button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? 'Hide password' : 'Show password'} className="pointer-events-auto text-muted-foreground">
                    {show ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                  </button>
                }
              />
            </FormField>
            <FormField label="Confirm password" required error={touched && mismatch ? 'The passwords do not match.' : undefined}>
              <Input type={show ? 'text' : 'password'} autoComplete="new-password" value={confirm} disabled={busy} onChange={(e) => setConfirm(e.target.value)} />
            </FormField>
            <Button type="submit" className="w-full" loading={busy} disabled={busy}>Activate account</Button>
          </form>
        )}
      </div>
    </main>
  );
}

/**
 * The accept-invitation page logic. Token handling:
 *  - read ONLY from the URL fragment (never sent to a server by the browser), validated for shape, then the fragment is removed from the address bar
 *  - kept in a ref: never state, storage, a query parameter, a log line or an error message
 *  - sent only to the lookup (GET, read-only) and accept (POST) endpoints; a dead token is dropped
 */
export function AcceptInvitation() {
  const router = useRouter();
  const setAuth = useAuth((s) => s.setAuth);
  const tokenRef = useRef<string | null | undefined>(undefined);   // undefined = fragment not read yet (survives the dev double-mount)
  const guard = useRef<ReturnType<typeof createSubmitGuard>>();
  if (!guard.current) guard.current = createSubmitGuard();
  const [phase, setPhase] = useState<AcceptPhase>({ kind: 'reading' });
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const begin = () => {
      const token = tokenRef.current;
      if (!token) { setPhase({ kind: 'invalid' }); return; }
      setPhase({ kind: 'reading' });
      invitationApi.lookup(token).then(
        (info) => { if (live) setPhase({ kind: 'ready', info }); },
        (e) => { if (!live) return; if (parseApiError(e).status === 404) { tokenRef.current = null; setPhase({ kind: 'invalid' }); } else setPhase({ kind: 'error', message: describeApiError(e, 'Could not check the invitation. Please try again.') }); },
      );
    };
    const readFragment = () => { tokenRef.current = readInvitationToken(window.location.hash); scrubInvitationUrl(window); };   // scrub immediately, usable or not
    if (tokenRef.current === undefined) readFragment();
    begin();
    // A second link pasted into the same tab changes only the fragment (no reload): read it again.
    const onHash = () => { if (window.location.hash) { readFragment(); begin(); } };
    window.addEventListener('hashchange', onHash);
    return () => { live = false; window.removeEventListener('hashchange', onHash); };
  }, []);

  const submit = (password: string) => {
    const token = tokenRef.current; if (!token) { setPhase({ kind: 'invalid' }); return; }
    void guard.current!.run(async () => {
      setBusy(true); setServerError(null);
      try {
        const r = await invitationApi.accept(token, password);
        tokenRef.current = null;
        setAuth(r.user, r.clinic ?? r.tenant, r.accessToken, r.refreshToken);
        toast.success('Your account is active. Welcome!');
        router.replace('/dashboard');
      } catch (e) {
        if (parseApiError(e).status === 404) { tokenRef.current = null; setPhase({ kind: 'invalid' }); }   // used, revoked or expired meanwhile
        else setServerError(describeApiError(e, 'Could not activate your account. Please try again.'));
      } finally { setBusy(false); }
    });
  };
  return <AcceptInvitationView phase={phase} onSubmit={submit} busy={busy} serverError={serverError} />;
}
