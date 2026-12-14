-- 20261205000000_drop_sync_invoice_paid_trigger
-- STATUS: PREPARED, NOT APPLIED anywhere. Requires separate owner approval. See README.md.
--
-- Removes the obsolete payments -> invoices synchronisation trigger and its function. Invoice payment state
-- (paid_amount, balance_amount, status, paid_at) is now owned by the application's BillingLedgerService, inside one
-- row-locked transaction. The trigger cannot work (CASE of text literals assigned to enum invoice_status -> 42804 on every
-- payment insert) and, if it did, would revive cancelled/refunded invoices to 'sent' and ignore refunds and reconciliation rows.
--
-- DROP FUNCTION without CASCADE on purpose: if anything else still depends on sync_invoice_paid() the migration FAILS
-- instead of silently dropping it.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- Pre-flight (informational): any other routine that still inserts into payments / updates invoice payment columns?
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN
    SELECT p.proname
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname <> 'sync_invoice_paid' AND p.prokind IN ('f','p')
       AND (pg_get_functiondef(p.oid) ~* 'insert\s+into\s+payments' OR pg_get_functiondef(p.oid) ~* 'update\s+invoices\s+set[^;]*paid_amount')
  LOOP
    RAISE NOTICE 'Routine % writes payments/invoice payment columns: confirm it is not an application writer in use', r.proname;
  END LOOP;
END $$;

DROP TRIGGER IF EXISTS trg_payments_sync_invoice ON payments;
DROP FUNCTION IF EXISTS sync_invoice_paid();

-- Post-condition: both objects are gone.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_payments_sync_invoice' AND NOT tgisinternal)
     OR EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'sync_invoice_paid') THEN
    RAISE EXCEPTION 'sync_invoice_paid trigger/function still present after drop';
  END IF;
END $$;

COMMIT;
