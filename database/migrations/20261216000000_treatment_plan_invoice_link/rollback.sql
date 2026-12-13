-- Rollback of 20261216000000_treatment_plan_invoice_link (R-01).
-- Deploy the previous application release first: nothing may write the new columns while they are dropped.
-- GUARD (DE-R01-TDS-001 v1.6 section 6.4): this script REFUSES, naming the counts, while any treatment_plan_items.invoice_item_id or
-- invoices.idempotency_key is non-null. It has NO override switch, NO archiving and NO forced path, so it can only run against a database where
-- the feature never linked an item or stored a key; it can never destroy an established link or idempotency record. It touches no invoice,
-- invoice line, payment or audit row. Exceptional recovery (section 6.5) is a separate DBA procedure and is not part of this package.
-- The two tables are locked against writes (SHARE mode, reads continue) before the check, so no link or key can be written between the check
-- and the drop. Re-running after a successful rollback is a no-op.
BEGIN;
SET LOCAL lock_timeout = '5s';
LOCK TABLE treatment_plan_items, invoices IN SHARE MODE;
DO $$
DECLARE
  links int := 0;
  keys  int := 0;
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'treatment_plan_items' AND column_name = 'invoice_item_id') THEN
    EXECUTE 'SELECT count(*) FROM treatment_plan_items WHERE invoice_item_id IS NOT NULL' INTO links;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'invoices' AND column_name = 'idempotency_key') THEN
    EXECUTE 'SELECT count(*) FROM invoices WHERE idempotency_key IS NOT NULL' INTO keys;
  END IF;
  IF links > 0 OR keys > 0 THEN
    RAISE EXCEPTION 'R-01 rollback refused: % treatment plan item link(s) and % invoice idempotency key(s) exist; these records are never dropped by this script', links, keys;
  END IF;
END $$;
DROP INDEX IF EXISTS invoices_clinic_id_idempotency_key_key;
ALTER TABLE invoices DROP CONSTRAINT IF EXISTS invoices_idempotency_pair_chk;
ALTER TABLE invoices DROP COLUMN IF EXISTS request_fingerprint, DROP COLUMN IF EXISTS idempotency_key;
DROP INDEX IF EXISTS treatment_plan_items_invoice_item_id_key;
ALTER TABLE treatment_plan_items DROP CONSTRAINT IF EXISTS treatment_plan_items_invoice_item_id_fkey;
ALTER TABLE treatment_plan_items DROP COLUMN IF EXISTS invoice_item_id;
COMMIT;
