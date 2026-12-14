-- Rollback for 20261206120000_staff_invitations. Drops the invitation table and the new users column/index.
-- Data loss: all invitations and every users.activated_at value. Run only if no invitation has been accepted that you want to keep
-- (accepted accounts keep their password hash and keep working: sign-in no longer checks activated_at once the app is rolled back).
BEGIN;
DROP TABLE IF EXISTS staff_invitations;
DROP INDEX IF EXISTS users_clinic_id_id_key;
ALTER TABLE users DROP COLUMN IF EXISTS activated_at;
COMMIT;
