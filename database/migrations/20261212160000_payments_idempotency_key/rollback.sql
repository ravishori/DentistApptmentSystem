-- Roll back 20261212160000_payments_idempotency_key. Deploy the previous application release first.
DROP INDEX IF EXISTS payments_clinic_idempotency_key_uniq;
ALTER TABLE payments DROP COLUMN IF EXISTS idempotency_key;
