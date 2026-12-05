-- ROLLBACK for 20261205000100_restore_idx_inv_outstanding
-- Drops the index ONLY if it is exactly the one this migration manages; any other same-named index is left alone and reported.
-- Effect: returns a Prisma-path database to its pre-migration state (no idx_inv_outstanding). On a setup.sql-built database the index
-- originates from schema.sql, so dropping it there removes a normal part of that schema: do not roll back there unless intended.
-- The index is only a read-performance aid for outstanding-balance queries; dropping it changes no data.
BEGIN;
SET LOCAL lock_timeout = '5s';
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE c.relname = 'idx_inv_outstanding' AND n.nspname = 'public'
                AND pg_get_indexdef(i.indexrelid) = 'CREATE INDEX idx_inv_outstanding ON public.invoices USING btree (clinic_id) WHERE (balance_amount > (0)::numeric)') THEN
    DROP INDEX public.idx_inv_outstanding;
    RAISE NOTICE 'idx_inv_outstanding dropped';
  ELSIF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relname = 'idx_inv_outstanding' AND n.nspname = 'public') THEN
    RAISE NOTICE 'idx_inv_outstanding exists with a DIFFERENT definition; left untouched';
  ELSE
    RAISE NOTICE 'idx_inv_outstanding not present; nothing to do';
  END IF;
END $$;
COMMIT;
