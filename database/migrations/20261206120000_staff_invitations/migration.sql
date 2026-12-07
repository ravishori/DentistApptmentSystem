-- 20261206120000_staff_invitations
-- STATUS: PREPARED. Rehearsed on a disposable cluster only (port 55432). NOT applied to any shared database; needs owner approval.
-- E1 Phase 1: invitation-based staff onboarding.
--   1. users.activated_at (nullable). Backfill: every account that already has a password hash is marked activated at its creation
--      time, so existing sign-ins keep working. Accounts with an EMPTY hash (created by the old POST /clinic/staff) stay NULL: they are
--      NOT silently activated and remain pending until invited.
--   2. users UNIQUE (clinic_id, id): lets staff_invitations reference users with a composite FK, so an invitation can never point at a
--      user of another clinic. (id is already unique, so this cannot fail on existing data.)
--   3. staff_invitations (token hash only), a partial unique index (one OPEN invitation per user) and indexes.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE users ADD COLUMN IF NOT EXISTS activated_at TIMESTAMPTZ;
UPDATE users SET activated_at = created_at WHERE activated_at IS NULL AND password_hash <> '';

CREATE UNIQUE INDEX IF NOT EXISTS users_clinic_id_id_key ON users (clinic_id, id);

CREATE TABLE IF NOT EXISTS staff_invitations (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id   UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
    user_id     UUID NOT NULL,
    token_hash  TEXT NOT NULL,
    expires_at  TIMESTAMPTZ NOT NULL,
    consumed_at TIMESTAMPTZ,
    revoked_at  TIMESTAMPTZ,
    created_by  UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_sent_at TIMESTAMPTZ,
    send_count  INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT staff_invitations_user_fk FOREIGN KEY (clinic_id, user_id) REFERENCES users (clinic_id, id) ON DELETE CASCADE,
    CONSTRAINT staff_invitations_state_chk CHECK (NOT (consumed_at IS NOT NULL AND revoked_at IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS staff_invitations_token_hash_key ON staff_invitations (token_hash);
CREATE UNIQUE INDEX IF NOT EXISTS staff_invitations_one_open_per_user ON staff_invitations (user_id) WHERE consumed_at IS NULL AND revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS staff_invitations_clinic_user_idx ON staff_invitations (clinic_id, user_id);
CREATE INDEX IF NOT EXISTS staff_invitations_expires_idx ON staff_invitations (expires_at);

COMMIT;
