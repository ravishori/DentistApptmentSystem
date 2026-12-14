# 20261206120000_staff_invitations

**Status: prepared and rehearsed on a disposable cluster (port 55432). Not applied to any shared database. Needs owner approval.**

E1 Phase 1 (invitation-based staff onboarding, backend only; no email, no frontend).

## What it does
* `users.activated_at` (nullable). Existing accounts with a password hash are backfilled (`activated_at = created_at`), so current
  sign-ins are unchanged. Accounts with an empty hash stay `NULL` (pending) and are not silently activated.
* `UNIQUE (clinic_id, id)` on `users` (trivially satisfied: `id` is already unique) so invitations use a composite tenant FK.
* `staff_invitations`: SHA-256 token hash only, `expires_at`, `consumed_at`, `revoked_at`, creator, send bookkeeping; CHECK that an
  invitation is never both consumed and revoked; a partial unique index allows ONE open invitation per user.

## Deployment order
Apply the migration, then deploy the application. The OLD application keeps working on the new schema (it never reads
`activated_at` and creates no invitations). The NEW application on the OLD schema fails (missing column), so migrate first.
After deployment, accounts created by other paths must set `activated_at` (register, seed and the local-admin script now do).

## Rollback
`rollback.sql` drops the table, index and column. Accounts activated by invitation keep their password and keep working on the old app.
