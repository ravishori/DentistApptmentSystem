-- ROLLBACK for 20261205000000_drop_sync_invoice_paid_trigger
--
-- Intentionally does NOT recreate trg_payments_sync_invoice / sync_invoice_paid().
-- The dropped function was defective: every INSERT into payments failed with 42804 (enum/text), so no environment that had it
-- could ever record a payment through it, and it would also have reset cancelled/refunded invoices to 'sent' and ignored
-- refund rows. Recreating it would re-break payments for BOTH the old and the new application versions.
--
-- A trigger-less database is compatible with the previous application version (which already computed paid_amount,
-- balance_amount and status itself) and with the new one, so "rolling back" the schema is never required to roll back the app.
-- See README.md section "Rollback / recovery". This script only reports state.

DO $$
DECLARE trig int; fn int; flagged int;
BEGIN
  SELECT count(*) INTO trig FROM pg_trigger WHERE tgname = 'trg_payments_sync_invoice' AND NOT tgisinternal;
  SELECT count(*) INTO fn   FROM pg_proc    WHERE proname = 'sync_invoice_paid';
  SELECT count(*) INTO flagged FROM payments WHERE gateway_response #>> '{reconciliation,required}' = 'true';
  RAISE NOTICE 'trigger present: %, function present: %, payments flagged for reconciliation (keep these rows): %', trig, fn, flagged;
  RAISE NOTICE 'No schema change performed. To restore data after an incident use a database backup/PITR taken before the migration (README).';
END $$;
