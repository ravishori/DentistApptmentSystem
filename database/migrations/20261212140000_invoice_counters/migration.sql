-- WP-BILL-2B: per-clinic, per-year invoice counter. ADDITIVE (one new table); no existing table is altered.
-- Replaces the unsafe COUNT(*)+1 numbering. One row per (clinic, calendar year); the application allocates the next number with a single
-- atomic INSERT ... ON CONFLICT DO UPDATE ... RETURNING inside the invoice-creation transaction. The row lock taken by that statement
-- serialises concurrent creations in the same clinic and is released only at COMMIT/ROLLBACK, so a rolled-back creation also rolls back its number.
CREATE TABLE invoice_counters (
    clinic_id    UUID     NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
    year         SMALLINT NOT NULL CHECK (year BETWEEN 2000 AND 2999),
    last_number  INTEGER  NOT NULL DEFAULT 0 CHECK (last_number >= 0),
    PRIMARY KEY (clinic_id, year)
);
COMMENT ON TABLE invoice_counters IS 'Last invoice sequence number issued per clinic and calendar year (INV-YYYY-NNNNN)';

-- Continue from existing data: seed each (clinic, year) with the highest sequence already issued, so new numbers never clash with old ones.
-- Only numbers of the form INV-YYYY-digits are considered; anything else is ignored. Idempotent (ON CONFLICT DO NOTHING).
INSERT INTO invoice_counters (clinic_id, year, last_number)
SELECT clinic_id,
       substring(invoice_number FROM 5 FOR 4)::smallint,
       max(substring(invoice_number FROM 10)::integer)
FROM invoices
WHERE invoice_number ~ '^INV-[0-9]{4}-[0-9]{1,9}$'
GROUP BY clinic_id, substring(invoice_number FROM 5 FOR 4)
ON CONFLICT (clinic_id, year) DO NOTHING;
