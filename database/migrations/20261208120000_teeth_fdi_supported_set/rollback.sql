-- Rollback for 20261208120000_teeth_fdi_supported_set (CH-1A). PRE-ADOPTION / DISPOSABLE USE ONLY.
-- Restores CHECK (fdi_number BETWEEN 11 AND 48) under the explicit name teeth_fdi_number_check (the baseline's constraint was unnamed).
-- It never deletes or edits data: it REFUSES if any teeth row is outside 11-48 (primary teeth, or legacy values), because the old constraint
-- could not hold them. Once primary-tooth clinical records exist, rollback is not available: use a forward-fix migration instead.
-- A database restore is NOT a substitute: it would discard every clinical record entered since the backup.
-- It also refuses if the CH-1A constraint is missing or teeth_fdi_number_check already exists (unexpected state).
-- One DO statement = atomic; no explicit BEGIN/COMMIT (see migration.sql: it would hide the diagnostics under Prisma). lock_timeout is local to it.

DO $$
DECLARE
  v_n int; v_name text; v_def text;
BEGIN
  PERFORM set_config('lock_timeout', '5s', true);
  LOCK TABLE public.teeth IN ACCESS EXCLUSIVE MODE;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.teeth'::regclass AND conname = 'teeth_fdi_number_supported_chk') THEN
    RAISE EXCEPTION 'CH-1A rollback: teeth_fdi_number_supported_chk is missing (unexpected state); nothing changed';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.teeth'::regclass AND conname = 'teeth_fdi_number_check') THEN
    RAISE EXCEPTION 'CH-1A rollback: teeth_fdi_number_check already exists (unexpected state); nothing changed';
  END IF;
  -- the new constraint must be the ONLY CHECK on fdi_number, and must still be the 52-value set (nothing else was added or edited by hand)
  SELECT count(*), min(conname), min(pg_get_constraintdef(c.oid)) INTO v_n, v_name, v_def
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attname = 'fdi_number' AND NOT a.attisdropped
   WHERE c.conrelid = 'public.teeth'::regclass AND c.contype = 'c' AND c.conkey = ARRAY[a.attnum];
  IF v_n <> 1 OR v_name <> 'teeth_fdi_number_supported_chk' THEN
    RAISE EXCEPTION 'CH-1A rollback: expected teeth_fdi_number_supported_chk to be the only CHECK on teeth.fdi_number, found % (%); nothing changed', v_n, v_name;
  END IF;
  IF v_def !~ '85\]\)\)\)$' OR v_def !~ 'ARRAY\[11, 12, 13' THEN
    RAISE EXCEPTION 'CH-1A rollback: teeth_fdi_number_supported_chk has an unexpected definition: %; nothing changed', v_def;
  END IF;
  IF EXISTS (SELECT 1 FROM public.teeth WHERE fdi_number NOT BETWEEN 11 AND 48) THEN
    RAISE EXCEPTION 'CH-1A rollback refused: teeth rows outside 11-48 exist (primary-tooth records). Forward-fix only; no data was changed';
  END IF;

  ALTER TABLE public.teeth
    DROP CONSTRAINT teeth_fdi_number_supported_chk,
    ADD CONSTRAINT teeth_fdi_number_check CHECK (fdi_number BETWEEN 11 AND 48);
END
$$;
