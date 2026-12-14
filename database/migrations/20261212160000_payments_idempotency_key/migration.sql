-- WP-BILL-2D: request-level idempotency key for manual payments (additive, nullable).
-- A client sends an Idempotency-Key header; a replay with the same key returns the original payment instead of recording it again.
ALTER TABLE payments ADD COLUMN idempotency_key TEXT;

-- Unique per clinic, only for rows that carry a key (existing rows and key-less payments are unaffected).
CREATE UNIQUE INDEX payments_clinic_idempotency_key_uniq
  ON payments (clinic_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

COMMENT ON COLUMN payments.idempotency_key IS 'Client-supplied Idempotency-Key of the request that recorded this payment (manual payments); NULL when none was sent.';
