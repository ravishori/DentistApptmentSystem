-- 20261205000100_restore_idx_inv_outstanding
-- STATUS: PREPARED. Not applied to any shared database. Requires separate owner approval before any shared environment.
--
-- Restores the partial index defined in database/schema.sql:
--     CREATE INDEX idx_inv_outstanding ON invoices(clinic_id) WHERE balance_amount > 0;
-- The baseline migration loses it: billing_upgrade.sql converts invoices.balance_amount from a GENERATED column to a plain
-- column by DROP COLUMN / ADD COLUMN, and dropping the column drops every index that referenced it. The setup.sql install
-- path keeps the index (the column is already plain there), so this migration makes `prisma migrate deploy` converge.
--
-- Behaviour:
--   * index absent                          -> created
--   * index present and exactly as expected -> no-op (verified, NOTICE)
--   * same-named index present but different (other table/columns/predicate/method, UNIQUE, INVALID, not ready, wrong schema)
--                                           -> migration FAILS with a diagnostic; nothing is altered or dropped.
-- Not CONCURRENTLY: it must run inside the transaction. CREATE INDEX takes a SHARE lock on invoices (reads allowed, writes
-- blocked) for the duration of the build; run in a maintenance window on a large table.

BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
  expected CONSTANT text :=
    'CREATE INDEX idx_inv_outstanding ON public.invoices USING btree (clinic_id) WHERE (balance_amount > (0)::numeric)';
  r RECORD;
BEGIN
  -- Any relation with this name anywhere in the search path namespace that is not an index in public is a conflict.
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE c.relname = 'idx_inv_outstanding' AND NOT (n.nspname = 'public' AND c.relkind = 'i')
                AND n.nspname = 'public') THEN
    RAISE EXCEPTION 'idx_inv_outstanding: a non-index relation with this name exists in schema public; refusing to continue';
  END IF;

  SELECT i.indisunique, i.indisvalid, i.indisready, i.indislive, i.indrelid::regclass::text AS tbl,
         pg_get_indexdef(i.indexrelid) AS def
    INTO r
    FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE c.relname = 'idx_inv_outstanding' AND n.nspname = 'public';

  IF NOT FOUND THEN
    CREATE INDEX idx_inv_outstanding ON invoices (clinic_id) WHERE balance_amount > 0;
    RAISE NOTICE 'idx_inv_outstanding created';
  ELSIF r.def IS DISTINCT FROM expected OR r.indisunique OR NOT r.indisvalid OR NOT r.indisready OR NOT r.indislive THEN
    RAISE EXCEPTION 'idx_inv_outstanding already exists but is NOT the expected index (table=%, unique=%, valid=%, ready=%, live=%). Found: %  Expected: %. Nothing was changed; resolve manually (drop or rename the existing index after review) and re-run.',
      r.tbl, r.indisunique, r.indisvalid, r.indisready, r.indislive, r.def, expected;
  ELSE
    RAISE NOTICE 'idx_inv_outstanding already exists with the expected definition; no change';
  END IF;
END $$;

-- Post-condition: exactly one such index, valid, ready, non-unique, expected definition.
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid JOIN pg_namespace ns ON ns.oid = c.relnamespace
   WHERE c.relname = 'idx_inv_outstanding' AND ns.nspname = 'public' AND i.indisvalid AND i.indisready AND NOT i.indisunique
     AND pg_get_indexdef(i.indexrelid) = 'CREATE INDEX idx_inv_outstanding ON public.invoices USING btree (clinic_id) WHERE (balance_amount > (0)::numeric)';
  IF n <> 1 THEN RAISE EXCEPTION 'idx_inv_outstanding post-condition failed'; END IF;
END $$;

COMMIT;
