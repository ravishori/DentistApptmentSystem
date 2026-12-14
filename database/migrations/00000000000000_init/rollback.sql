-- =============================================================================
-- Rollback for 00000000000000_init
-- =============================================================================
--
-- DESTRUCTIVE: drops the entire `public` schema and recreates it empty.
-- Use ONLY on a disposable database (test, rehearsal, local dev). NEVER on
-- a database carrying real patient, billing or clinical data.
--
-- AGENTS.md §3 forbids this against the real `dentalease_db` without owner
-- authorisation. On production, a rollback of the baseline is not a drop; it
-- is a full restore from the backup taken immediately before the baseline
-- marker was applied (PAC-LG-007). Document the backup location, run the
-- restore in a disposable clone first, and verify row counts before
-- considering the rollback complete.
--
-- Safe ordering:
--   1. DROP SCHEMA public CASCADE  — removes tables, enums, functions,
--      triggers, rules, views, materialised views, and extensions bound
--      to public.
--   2. CREATE SCHEMA public        — recreate the empty namespace.
--   3. GRANT ALL ON SCHEMA public  — restore the default grants.
--
-- Extensions `uuid-ossp`, `pg_trgm`, `btree_gin`, `pgcrypto` are installed
-- INTO public, so step 1 removes them as a side effect; they are recreated
-- by the next `migrate deploy` (migration.sql reruns `CREATE EXTENSION`).
-- =============================================================================

DROP SCHEMA IF EXISTS public CASCADE;
CREATE SCHEMA public;
GRANT ALL ON SCHEMA public TO postgres;
GRANT ALL ON SCHEMA public TO public;
