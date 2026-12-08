-- 20261208120000_teeth_fdi_supported_set
-- STATUS: PREPARED. Rehearsed on a disposable cluster only (see README.md). NOT applied to any shared database; needs owner approval.
-- CH-1A: teeth.fdi_number accepts exactly the 52 FDI numbers the application supports:
--   permanent 11-18, 21-28, 31-38, 41-48   (32)
--   primary   51-55, 61-65, 71-75, 81-85   (20)
-- Replaces the baseline's inline CHECK (fdi_number BETWEEN 11 AND 48), which rejected every primary tooth and wrongly allowed
-- 19, 20, 29, 30, 39 and 40. Scope: this one constraint on public.teeth. No column, index, data or other table is touched.
--
-- Fail-closed: the migration RAISES (and changes nothing) unless the schema is exactly the expected "old constraint only" state:
--   * public.teeth.fdi_number must exist;
--   * teeth_fdi_number_supported_chk must NOT already exist (this migration is not idempotent on purpose);
--   * exactly one single-column CHECK on fdi_number must exist and its definition must be the baseline range;
--   * no existing row may fall outside the 52 values (the offending values are listed; rows are never altered or deleted).
-- The constraint name is looked up (it is unnamed in the baseline), never assumed. DROP and ADD are ONE ALTER TABLE statement, so the
-- table is never without a constraint. ACCESS EXCLUSIVE is held for the validation scan; lock_timeout makes it fail fast instead of queueing.

-- Transaction handling: deliberately NO explicit BEGIN/COMMIT. The whole migration is ONE DO statement, which is atomic under every runner
-- (psql -f, Prisma migrate deploy). An explicit BEGIN ... COMMIT around it made Prisma replace the RAISE text with the generic
-- "current transaction is aborted" error (verified on PostgreSQL 18.6), hiding the diagnostics above. lock_timeout is set transaction-locally
-- inside the block with set_config(..., true), so it is scoped to this statement under any runner.

DO $$
DECLARE
  v_supported CONSTANT int[] := ARRAY[
    11,12,13,14,15,16,17,18, 21,22,23,24,25,26,27,28, 31,32,33,34,35,36,37,38, 41,42,43,44,45,46,47,48,
    51,52,53,54,55, 61,62,63,64,65, 71,72,73,74,75, 81,82,83,84,85];
  v_att   smallint;
  v_n     int;
  v_name  text;
  v_def   text;
  v_bad   text;
BEGIN
  PERFORM set_config('lock_timeout', '5s', true);
  LOCK TABLE public.teeth IN ACCESS EXCLUSIVE MODE;

  SELECT attnum INTO v_att FROM pg_attribute
   WHERE attrelid = 'public.teeth'::regclass AND attname = 'fdi_number' AND NOT attisdropped;
  IF v_att IS NULL THEN
    RAISE EXCEPTION 'CH-1A: column public.teeth.fdi_number not found';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.teeth'::regclass AND conname = 'teeth_fdi_number_supported_chk') THEN
    RAISE EXCEPTION 'CH-1A: constraint teeth_fdi_number_supported_chk already exists; refusing to continue (unexpected state)';
  END IF;

  SELECT count(*), min(conname), min(pg_get_constraintdef(oid)) INTO v_n, v_name, v_def
    FROM pg_constraint
   WHERE conrelid = 'public.teeth'::regclass AND contype = 'c' AND conkey = ARRAY[v_att];
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'CH-1A: expected exactly one single-column CHECK on teeth.fdi_number, found %', v_n;
  END IF;
  IF lower(regexp_replace(v_def, '[\s()]', '', 'g')) <> 'checkfdi_number>=11andfdi_number<=48' THEN
    RAISE EXCEPTION 'CH-1A: constraint % has an unexpected definition: %', v_name, v_def;
  END IF;

  SELECT string_agg(fdi_number::text || ' (x' || n || ')', ', ' ORDER BY fdi_number) INTO v_bad
    FROM (SELECT fdi_number, count(*) AS n FROM public.teeth WHERE NOT (fdi_number = ANY (v_supported)) GROUP BY fdi_number) s;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'CH-1A: existing teeth rows violate the supported FDI set: %. No data was changed; correct them under an approved data-fix first.', v_bad;
  END IF;

  EXECUTE format(
    'ALTER TABLE public.teeth DROP CONSTRAINT %I, ADD CONSTRAINT teeth_fdi_number_supported_chk CHECK (fdi_number IN (%s))',
    v_name,
    array_to_string(v_supported, ','));
END
$$;
