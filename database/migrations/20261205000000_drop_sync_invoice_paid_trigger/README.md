# 20261205000000_drop_sync_invoice_paid_trigger

**Status: prepared, not applied to any database. Do not apply without separate owner approval.**

## What it does
`DROP TRIGGER trg_payments_sync_invoice ON payments; DROP FUNCTION sync_invoice_paid();` in one transaction (5 s lock timeout,
no CASCADE, post-condition check). No tables, columns, enums, constraints or data change. No balance CHECK constraint is added.

## Why
Payment state is owned by `apps/api/src/modules/billing/billing-ledger.service.ts` (one locked transaction per payment, refund or
cancel). The old trigger fails every payment insert (42804), would reset cancelled/refunded invoices to `sent`, ignores refund rows
and never maintains `balance_amount`.

## Deployment order and compatibility
| App version | Trigger present | Result |
|---|---|---|
| old | present | payment inserts fail (42804) - the existing defect |
| old | dropped | works (old code computed invoice state itself) |
| new (ledger) | present | payment inserts fail (42804) - **migration must be applied first** |
| new (ledger) | dropped | intended state |

Apply the migration, then deploy the application. The migration is safe to apply before the new app.

## Pre-flight (before approval)
1. Confirm the live definition/attachment of `sync_invoice_paid()` and triggers on `payments`/`invoices` (production definition is not known).
2. Confirm nothing other than the API inserts into `payments` or updates `invoices.paid_amount/status`
   (the migration prints a NOTICE for any routine that does; `create_invoice_from_appointment` and `mark_overdue_invoices_bulk`
   exist but have no application callers).
3. Rehearse on a disposable cluster (port 55432 only, never 5432) built from the baseline: apply, run
   `billing-ledger.int.spec.ts` with `TEST_DATABASE_URL`, apply `rollback.sql`, confirm it only reports.
4. Existing legacy refund rows (written before the ledger) carry no link to their original payment; see "Legacy data" below.

## Rollback / recovery
`rollback.sql` deliberately recreates nothing. The dropped function cannot be restored as-is: it makes every payment insert fail.
Recovery options:
- **App rollback:** safe at any time, the old app works on the trigger-less schema.
- **Data incident:** restore from a backup/PITR taken before applying; do not "recreate the trigger".
- **If a database trigger is ever wanted again** it needs a new, reviewed design (explicit enum casts, state-aware, refund- and
  reconciliation-aware); it must not be combined with the ledger service, which already writes the same columns.

## Legacy data
- Reconciliation flag lives in the existing JSONB column `payments.gateway_response` (`{"reconciliation":{"required":true,"reason":...}}`)
  and a `RECONCILIATION REQUIRED` prefix in `notes`. Query: `WHERE gateway_response #>> '{reconciliation,required}' = 'true'`.
- Refund rows now store the original payment id in `transaction_ref`. Older refund rows have none: for those only the invoice-level
  cap (refund <= paid) is enforced, per-payment cumulative refunds cannot be verified.
