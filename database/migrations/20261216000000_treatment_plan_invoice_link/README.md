# 20261216000000_treatment_plan_invoice_link (R-01, Step 3)

Additive and nullable: links completed treatment-plan items to the invoice lines they were billed on, and stores the idempotency key and request fingerprint of a plan-to-invoice request. Design: `docs/features/treatment-plans/DE-R01-TDS-001` v1.6 sections 6 and 9 (baseline approved by `DE-R01-APR-001` v1.0; D-11 approved).

**Status: PREPARED. Applied only to throwaway disposable PostgreSQL 18.6 databases (127.0.0.1:55432). NOT applied to any persistent database. The application does not use these columns yet (R-01 service and endpoints are later steps).**

## Contents
- `treatment_plan_items.invoice_item_id uuid NULL`, immediate foreign key `treatment_plan_items_invoice_item_id_fkey` to `invoice_items(id)` `ON DELETE NO ACTION ON UPDATE NO ACTION` (not deferrable), plain unique index `treatment_plan_items_invoice_item_id_key`.
- `invoices.idempotency_key text NULL`, `invoices.request_fingerprint text NULL`, check `invoices_idempotency_pair_chk` (both null or both set), plain unique index `invoices_clinic_id_idempotency_key_key (clinic_id, idempotency_key)`.
- No partial index, no deferrable constraint, no backfill, no change to any existing column, trigger or row. NULLs are distinct in a unique index, so unlinked items and keyless (manual) invoices never collide.

## Deploy order
Apply before the release that reads or writes the columns. Locks: `ADD COLUMN` (nullable, no default) is a catalog-only change; the foreign key validates against all-NULL values and the unique indexes are built non-concurrently (short write locks on `treatment_plan_items` and `invoices`, negligible at pilot volume). The migration sets `lock_timeout = '5s'`. Requires DBA approval for any persistent database (PR #4 baseline is approved for development and disposable rehearsal only).

## Rollback
`rollback.sql` locks both tables against writes, then **refuses with an exception naming the counts** while any `treatment_plan_items.invoice_item_id` or `invoices.idempotency_key` is non-null. It has no override switch, no archiving and no forced path. It touches no invoice, line, payment or audit row, and is a no-op if already rolled back. Exceptional recovery (links or keys exist and the columns must go) is a separate DBA procedure, not part of this package (design section 6.5). Deploy the previous application release first.

## Rehearsal evidence (disposable PostgreSQL 18.6, 2026-12-13)
- Full chain `00000000000000_init` to this migration applied with `ON_ERROR_STOP`, no error.
- Catalog: foreign key `confdeltype = a`, `confupdtype = a`, not deferrable, validated; both indexes `indisunique` and not partial; check constraint present; all three columns nullable with no default.
- Behaviour (18 checks, all passed): second link to one line rejected by the unique index; direct delete and key update of a linked line, and deletion of an invoice with a linked line, blocked by the foreign key; link to a missing line rejected; patient, clinic and plan deletions succeed with a link present; duplicate key in one clinic rejected, same key in another clinic allowed, keyless invoices coexist; key without fingerprint and fingerprint without key rejected.
- Rollback: succeeds and drops all three columns on an empty feature, is a no-op when repeated, re-applies cleanly; refuses with a link present, with a key present and with both (columns and data untouched); a bypass-style setting does not help.
- Prisma drift: `prisma migrate diff` from the migration chain to `schema.prisma` is byte-identical (41,024 bytes, same SHA-256) with this migration plus the R-01 model fields and without both, so the migration adds no Prisma-visible drift. G-3 and G-4 remain PARTIAL: single connection, small data, no concurrency.
