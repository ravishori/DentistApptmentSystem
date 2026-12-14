'use client';
import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { UserPlus } from 'lucide-react';
import { staffApi } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { hasPermission } from '@/lib/permissions';
import { createSubmitGuard, describeApiError } from '@/lib/api-error';
import {
  INVITABLE_ROLES, canResend, canRevoke, invitationLabel, roleLabel, sendOutcomeMessage, type StaffRow,
} from '@/lib/invitation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { FormField } from '@/components/ui/form-field';
import { QueryBoundary } from '@/components/ui/query-boundary';
import { DialogShell } from '@/components/appointments/dialog-shell';

export const STAFF_KEY = 'staff';
const fmt = (d?: string | null) => (d ? new Date(d).toLocaleString() : '');
const BADGE: Record<string, 'success' | 'warning' | 'destructive' | 'secondary' | 'info'> = { pending: 'info', accepted: 'success', expired: 'warning', revoked: 'destructive', none: 'secondary' };

/** One roster row: identity, role, account state, invitation state, and the actions that state allows. Buttons are disabled while any request runs. */
export function StaffRowView({ row, busy, onResend, onAskRevoke }: { row: StaffRow; busy: boolean; onResend: (r: StaffRow) => void; onAskRevoke: (r: StaffRow) => void }) {
  const inv = row.invitation;
  return (
    <tr className="border-t border-border" data-testid={`staff-${row.email}`}>
      <td className="px-3 py-2 font-medium">{row.fullName}</td>
      <td className="px-3 py-2 text-muted-foreground">{row.email}</td>
      <td className="px-3 py-2">{roleLabel(row.role)}</td>
      <td className="px-3 py-2">
        <Badge variant={row.accountState === 'active' ? 'success' : 'warning'} data-account={row.accountState}>{row.accountState === 'active' ? 'Active' : 'Not activated'}</Badge>
        {!row.isActive && <Badge variant="secondary" className="ml-1">Deactivated</Badge>}
      </td>
      <td className="px-3 py-2">
        {row.accountState === 'active' && inv?.status !== 'accepted' ? <span className="text-xs text-muted-foreground">—</span> : (
          <>
            <Badge variant={BADGE[inv?.status ?? 'none']} data-invitation={inv?.status ?? 'none'}>{invitationLabel(row)}</Badge>
            {inv?.status === 'pending' && <p className="mt-0.5 text-xs text-muted-foreground">Expires {fmt(inv.expiresAt)}</p>}
          </>
        )}
      </td>
      <td className="px-3 py-2">
        <div className="flex flex-wrap gap-2">
          {canResend(row) && <Button type="button" size="sm" variant="outline" disabled={busy} aria-label={`Resend invitation to ${row.fullName}`} data-action="resend" onClick={() => onResend(row)}>Resend</Button>}
          {canRevoke(row) && <Button type="button" size="sm" variant="outline" disabled={busy} aria-label={`Revoke invitation for ${row.fullName}`} data-action="revoke" className="border-destructive/40 text-destructive" onClick={() => onAskRevoke(row)}>Revoke</Button>}
        </div>
      </td>
    </tr>
  );
}

export function StaffTable({ rows, busy, onResend, onAskRevoke }: { rows: StaffRow[]; busy: boolean; onResend: (r: StaffRow) => void; onAskRevoke: (r: StaffRow) => void }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-border bg-card">
      <table className="w-full text-sm">
        <thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground">
          <tr><th className="px-3 py-2">Name</th><th className="px-3 py-2">Email</th><th className="px-3 py-2">Role</th><th className="px-3 py-2">Account</th><th className="px-3 py-2">Invitation</th><th className="px-3 py-2"><span className="sr-only">Actions</span></th></tr>
        </thead>
        <tbody>{rows.map((r) => <StaffRowView key={r.id} row={r} busy={busy} onResend={onResend} onAskRevoke={onAskRevoke} />)}</tbody>
      </table>
    </div>
  );
}

export function InviteDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [form, setForm] = useState({ fullName: '', email: '', phone: '', role: 'receptionist' });
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const guard = useRef<ReturnType<typeof createSubmitGuard>>();
  if (!guard.current) guard.current = createSubmitGuard();   // synchronous: state-based guards miss a second click in the same tick
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const valid = form.fullName.trim() && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim()) && form.phone.trim();
  const submit = (e: React.FormEvent) => {
    e.preventDefault(); if (!valid) { setError('Enter the name, a valid email and a phone number.'); return; }
    void guard.current!.run(async () => {
      setError(null); setPending(true);
      try {
        const r = await staffApi.create({ fullName: form.fullName.trim(), email: form.email.trim(), phone: form.phone.trim(), role: form.role });
        const m = sendOutcomeMessage(r?.invitation?.emailAccepted, 'created'); (m.ok ? toast.success : toast.warning)(m.text);
        onDone(); onClose();
      } catch (err) { setError(describeApiError(err, 'Could not create the invitation.')); } finally { setPending(false); }
    });
  };
  return (
    <DialogShell title="Invite staff member" description="They receive an email with a link to choose their own password." onClose={onClose}>
      <form onSubmit={submit} className="space-y-3" noValidate>
        {error && <Alert variant="destructive" title="Not created">{error}</Alert>}
        <FormField label="Full name" required><Input value={form.fullName} onChange={set('fullName')} disabled={pending} autoComplete="off" /></FormField>
        <FormField label="Email" required><Input type="email" value={form.email} onChange={set('email')} disabled={pending} autoComplete="off" /></FormField>
        <FormField label="Phone" required><Input type="tel" value={form.phone} onChange={set('phone')} disabled={pending} autoComplete="off" /></FormField>
        <FormField label="Role" required>
          <select value={form.role} onChange={set('role')} disabled={pending} className="flex h-9 w-full rounded-lg border border-input bg-card px-3 text-sm">
            {INVITABLE_ROLES.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
          </select>
        </FormField>
        <div className="flex gap-2 pt-1">
          <Button type="button" variant="outline" className="flex-1" onClick={onClose} disabled={pending}>Cancel</Button>
          <Button type="submit" className="flex-1" loading={pending} disabled={pending}>Send invitation</Button>
        </div>
      </form>
    </DialogShell>
  );
}

function RevokeDialog({ row, onClose, onDone }: { row: StaffRow; onClose: () => void; onDone: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const guard = useRef<ReturnType<typeof createSubmitGuard>>();
  if (!guard.current) guard.current = createSubmitGuard();
  const go = () => void guard.current!.run(async () => {
    setError(null); setPending(true);
    try { await staffApi.revoke(row.id); toast.success('Invitation revoked'); onDone(); onClose(); }
    catch (err) { setError(describeApiError(err, 'Could not revoke the invitation.')); } finally { setPending(false); }
  });
  return (
    <DialogShell title="Revoke invitation?" description={`The link sent to ${row.email} will stop working. You can send a new invitation later.`} onClose={onClose}>
      <div className="space-y-3">
        {error && <Alert variant="destructive" title="Not revoked">{error}</Alert>}
        <div className="flex gap-2">
          <Button type="button" variant="outline" className="flex-1" onClick={onClose} disabled={pending}>Keep invitation</Button>
          <Button type="button" variant="destructive" className="flex-1" loading={pending} disabled={pending} onClick={go}>Revoke</Button>
        </div>
      </div>
    </DialogShell>
  );
}

export function StaffManager() {
  const role = useAuth((s) => s.user?.role);
  const qc = useQueryClient();
  const allowed = hasPermission(role, 'users:write');
  const q = useQuery({ queryKey: [STAFF_KEY], queryFn: staffApi.list, enabled: allowed });
  const [inviting, setInviting] = useState(false);
  const [revoking, setRevoking] = useState<StaffRow | null>(null);
  const [busy, setBusy] = useState(false);
  const guard = useRef<ReturnType<typeof createSubmitGuard>>();
  if (!guard.current) guard.current = createSubmitGuard();
  const refresh = () => qc.invalidateQueries({ queryKey: [STAFF_KEY] });   // the server's state is re-read after every change

  if (!allowed) return <Alert variant="warning" title="Not available">Only clinic administrators can manage staff invitations.</Alert>;

  const resend = (row: StaffRow) => void guard.current!.run(async () => {
    setBusy(true);
    try { const r = await staffApi.resend(row.id); const m = sendOutcomeMessage(r?.invitation?.emailAccepted, 'resent'); (m.ok ? toast.success : toast.warning)(m.text); await refresh(); }
    catch (err) { toast.error(describeApiError(err, 'Could not resend the invitation.')); } finally { setBusy(false); }
  });

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button type="button" onClick={() => setInviting(true)} disabled={busy}><UserPlus className="mr-1 h-4 w-4" aria-hidden="true" />Invite staff</Button>
      </div>
      <QueryBoundary query={q} isEmpty={(d: StaffRow[]) => d.length === 0} errorTitle="Could not load staff">
        {(rows: StaffRow[]) => <StaffTable rows={rows} busy={busy} onResend={resend} onAskRevoke={setRevoking} />}
      </QueryBoundary>
      {inviting && <InviteDialog onClose={() => setInviting(false)} onDone={() => void refresh()} />}
      {revoking && <RevokeDialog row={revoking} onClose={() => setRevoking(null)} onDone={() => void refresh()} />}
    </div>
  );
}
