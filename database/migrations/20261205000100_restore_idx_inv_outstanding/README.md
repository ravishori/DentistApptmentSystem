# 20261205000100_restore_idx_inv_outstanding

**Status: prepared; rehearsed on disposable databases only. Not applied to any shared database.**

## Why
`database/schema.sql` defines `idx_inv_outstanding` (`invoices(clinic_id) WHERE balance_amount > 0`). The baseline migration
runs `billing_upgrade.sql`, which converts `invoices.balance_amount` from a generated column to a plain column with
`DROP COLUMN`/`ADD COLUMN`; the drop silently removes the index. The `setup.sql` path keeps it. This migration restores it on the
`prisma migrate deploy` path so both paths end with the same index set. `balance_amount` stays a plain column.

## Expected definition (verified against a `setup.sql`-built database)
`CREATE INDEX idx_inv_outstanding ON public.invoices USING btree (clinic_id) WHERE (balance_amount > (0)::numeric)`;
non-unique, valid, ready.

## Behaviour
Creates the index if absent; no-op if it exists exactly as above; **fails with a diagnostic and changes nothing** if a same-named
index (or relation) exists with any other definition, is UNIQUE, or is INVALID. Ends with a post-condition check.
Runs in one transaction (so not `CONCURRENTLY`): `CREATE INDEX` blocks writes to `invoices` while it builds (`lock_timeout` 5 s).

## Order
Applied after `20261205000000_drop_sync_invoice_paid_trigger` (timestamp order). In `setup.sql` it is step 8 (before `seeds.sql`);
there it is a verified no-op because `schema.sql` already created the index.

## Rollback
`rollback.sql` drops the index only if it is exactly the managed one. See the file header for the caveat on `setup.sql`-built databases.
