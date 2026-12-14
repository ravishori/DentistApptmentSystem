-- PAY-01 Q4 — SQL semantics only (no Prisma dependency).
-- Run against a disposable PostgreSQL 18.6 instance (e.g. port 55432).
-- Verifies INSERT ... ON CONFLICT DO UPDATE RETURNING with UUID cast + rollback behaviour.

\echo === Q4-A: Table creation ===
CREATE TABLE IF NOT EXISTS clinic_invoice_counters (
  clinic_id  UUID        NOT NULL,
  year       INT         NOT NULL,
  next_seq   INT         NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (clinic_id, year)
);
TRUNCATE clinic_invoice_counters;

\echo === Q4-B: Three sequential allocations (expect 1, 2, 3) ===
WITH a AS (
  INSERT INTO clinic_invoice_counters (clinic_id, year, next_seq)
  VALUES ('00000000-0000-0000-0000-000000000001'::uuid, 2026, 2)
  ON CONFLICT (clinic_id, year) DO UPDATE
    SET next_seq = clinic_invoice_counters.next_seq + 1, updated_at = NOW()
  RETURNING next_seq - 1 AS allocated_seq
) SELECT allocated_seq FROM a;
WITH a AS (
  INSERT INTO clinic_invoice_counters (clinic_id, year, next_seq)
  VALUES ('00000000-0000-0000-0000-000000000001'::uuid, 2026, 2)
  ON CONFLICT (clinic_id, year) DO UPDATE
    SET next_seq = clinic_invoice_counters.next_seq + 1, updated_at = NOW()
  RETURNING next_seq - 1 AS allocated_seq
) SELECT allocated_seq FROM a;
WITH a AS (
  INSERT INTO clinic_invoice_counters (clinic_id, year, next_seq)
  VALUES ('00000000-0000-0000-0000-000000000001'::uuid, 2026, 2)
  ON CONFLICT (clinic_id, year) DO UPDATE
    SET next_seq = clinic_invoice_counters.next_seq + 1, updated_at = NOW()
  RETURNING next_seq - 1 AS allocated_seq
) SELECT allocated_seq FROM a;

\echo === Q4-C: Transaction rollback preserves no gap (next_seq stays at 4) ===
BEGIN;
WITH a AS (
  INSERT INTO clinic_invoice_counters (clinic_id, year, next_seq)
  VALUES ('00000000-0000-0000-0000-000000000001'::uuid, 2026, 2)
  ON CONFLICT (clinic_id, year) DO UPDATE
    SET next_seq = clinic_invoice_counters.next_seq + 1, updated_at = NOW()
  RETURNING next_seq - 1 AS allocated_seq
) SELECT allocated_seq FROM a;
ROLLBACK;
SELECT next_seq FROM clinic_invoice_counters
 WHERE clinic_id = '00000000-0000-0000-0000-000000000001'::uuid AND year = 2026;
-- Expect next_seq = 4

\echo === Q4-D: Fresh clinic/year yields allocated_seq = 1 ===
WITH a AS (
  INSERT INTO clinic_invoice_counters (clinic_id, year, next_seq)
  VALUES ('00000000-0000-0000-0000-000000000002'::uuid, 2027, 2)
  ON CONFLICT (clinic_id, year) DO UPDATE
    SET next_seq = clinic_invoice_counters.next_seq + 1, updated_at = NOW()
  RETURNING next_seq - 1 AS allocated_seq
) SELECT allocated_seq FROM a;

\echo === Q4-E: Final state ===
SELECT clinic_id, year, next_seq FROM clinic_invoice_counters ORDER BY clinic_id, year;

DROP TABLE clinic_invoice_counters;
