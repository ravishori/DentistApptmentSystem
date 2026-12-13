-- R-01 (DE-R01-TDS-001 v1.6 section 6): link completed treatment-plan items to the invoice lines they were billed on, and store the idempotency
-- key of a plan-to-invoice request. ADDITIVE and NULLABLE: no existing column, row, trigger or function is altered; no backfill; every existing
-- invoice (including every manual invoice) stays valid. The application does not use these columns until the R-01 service ships.
--
-- D-11 (approved): an IMMEDIATE foreign key with ON DELETE NO ACTION ON UPDATE NO ACTION, and PLAIN unique indexes.
-- No deferrable constraint and no partial index. PostgreSQL treats NULLs as distinct in a unique index, so unlinked items and keyless invoices
-- never collide.
--
-- INTENDED-CHANGES-ALLOWLIST-BEGIN
--   ALTER TABLE treatment_plan_items ADD COLUMN invoice_item_id uuid (nullable)
--   ALTER TABLE treatment_plan_items ADD CONSTRAINT treatment_plan_items_invoice_item_id_fkey  FOREIGN KEY -> invoice_items(id) NO ACTION / NO ACTION
--   CREATE UNIQUE INDEX treatment_plan_items_invoice_item_id_key ON treatment_plan_items (invoice_item_id)
--   ALTER TABLE invoices ADD COLUMN idempotency_key text, ADD COLUMN request_fingerprint text (both nullable)
--   ALTER TABLE invoices ADD CONSTRAINT invoices_idempotency_pair_chk CHECK ((idempotency_key IS NULL) = (request_fingerprint IS NULL))
--   CREATE UNIQUE INDEX invoices_clinic_id_idempotency_key_key ON invoices (clinic_id, idempotency_key)
-- INTENDED-CHANGES-ALLOWLIST-END
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE treatment_plan_items ADD COLUMN invoice_item_id uuid;
ALTER TABLE treatment_plan_items
  ADD CONSTRAINT treatment_plan_items_invoice_item_id_fkey
  FOREIGN KEY (invoice_item_id) REFERENCES invoice_items (id) ON DELETE NO ACTION ON UPDATE NO ACTION;
CREATE UNIQUE INDEX treatment_plan_items_invoice_item_id_key ON treatment_plan_items (invoice_item_id);

ALTER TABLE invoices ADD COLUMN idempotency_key text, ADD COLUMN request_fingerprint text;
ALTER TABLE invoices
  ADD CONSTRAINT invoices_idempotency_pair_chk CHECK ((idempotency_key IS NULL) = (request_fingerprint IS NULL));
CREATE UNIQUE INDEX invoices_clinic_id_idempotency_key_key ON invoices (clinic_id, idempotency_key);

COMMENT ON COLUMN treatment_plan_items.invoice_item_id IS 'R-01: the invoice line this completed plan item was billed on; NULL while unbilled. At most one item per line (unique) and one line per item (single column).';
COMMENT ON COLUMN invoices.idempotency_key IS 'R-01: client Idempotency-Key of the plan-to-invoice request that created this invoice; NULL for manual invoices.';
COMMENT ON COLUMN invoices.request_fingerprint IS 'R-01: SHA-256 hex of the canonical request; set together with idempotency_key (CHECK invoices_idempotency_pair_chk).';
COMMIT;
