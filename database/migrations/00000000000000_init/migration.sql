-- ============================================================================
-- DentalEase — Baseline migration (00000000000000_init)
-- Generated 2026-11-29 on branch db/r01-r02-prep
--
-- This file reproduces the state of a fresh database/setup.sql install.
-- It is the source of truth that prisma migrate deploy applies and that
-- prisma migrate resolve --applied marks on an existing dentalease_db.
--
-- CANONICAL DDL files, concatenated in the same FK-safe order as setup.sql:
--   1. schema.sql           (21 base tables, enums, indexes)
--   2. billing_upgrade.sql  (4 billing tables)
--   3. multi_doctor.sql     (3 clinic / chair tables + ALTERs)
--   4. ehr_schema.sql       (8 EHR tables, enums)
--   5. documents_schema.sql (1 documents table; FK on visits from #4)
--   6. stored_procedures.sql (functions, triggers, rules, materialised views,
--                             app_error_logs, helper procedures)
--
-- seeds.sql is INTENTIONALLY EXCLUDED. Seeds are data, applied by seeders,
-- not by prisma migrate deploy.
--
-- The Prisma-generated reference diff (migration.prisma-diff.reference.sql)
-- is retained in this folder for traceability. It covers only the 38 tables;
-- it does not cover the 193 functions, 28 triggers, 4 rules or 2 matviews
-- that this project needs. Do NOT apply that reference file to a real DB.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1/6 — schema.sql
-- ---------------------------------------------------------------------------
-- =============================================================================
-- DentalEase — PostgreSQL Schema
-- Multi-tenant SaaS · India-first · WhatsApp-first
-- =============================================================================

-- Extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";      -- fast ILIKE search on names/phones
CREATE EXTENSION IF NOT EXISTS "btree_gin";    -- GIN indexes on scalar columns
CREATE EXTENSION IF NOT EXISTS "pgcrypto";     -- gen_random_uuid(), encrypt()

-- =============================================================================
-- ENUMS
-- =============================================================================

CREATE TYPE plan_tier AS ENUM (
    'starter',      -- 1 dentist, up to 500 patients
    'growth',       -- 5 dentists, up to 3000 patients
    'enterprise'    -- unlimited
);

CREATE TYPE subscription_status AS ENUM (
    'trial',
    'active',
    'past_due',
    'suspended',
    'cancelled'
);

CREATE TYPE user_role AS ENUM (
    'super_admin',      -- DentalEase platform owner
    'clinic_admin',     -- clinic owner / principal dentist
    'dentist',
    'receptionist',
    'assistant'
);

CREATE TYPE gender AS ENUM ('male', 'female', 'other', 'prefer_not_to_say');

CREATE TYPE blood_group AS ENUM (
    'A+', 'A-', 'B+', 'B-', 'O+', 'O-', 'AB+', 'AB-', 'unknown'
);

CREATE TYPE appointment_type AS ENUM (
    'consultation',
    'cleaning',
    'filling',
    'extraction',
    'root_canal',
    'crown',
    'braces',
    'whitening',
    'xray',
    'followup',
    'emergency',
    'other'
);

CREATE TYPE appointment_status AS ENUM (
    'scheduled',
    'confirmed',
    'in_progress',
    'completed',
    'cancelled',
    'no_show',
    'rescheduled'
);

CREATE TYPE reminder_status AS ENUM (
    'pending',
    'sent_24h',
    'sent_2h',
    'sent_followup',
    'suppressed'    -- patient opted out
);

CREATE TYPE treatment_plan_status AS ENUM (
    'draft',
    'presented',
    'accepted',
    'in_progress',
    'completed',
    'cancelled'
);

CREATE TYPE treatment_status AS ENUM (
    'planned',
    'in_progress',
    'completed',
    'cancelled'
);

CREATE TYPE invoice_status AS ENUM (
    'draft',
    'sent',
    'partially_paid',
    'paid',
    'overdue',
    'cancelled',
    'refunded'
);

CREATE TYPE payment_method AS ENUM (
    'razorpay',
    'cash',
    'upi',
    'card',
    'netbanking',
    'insurance',
    'other'
);

CREATE TYPE payment_status AS ENUM (
    'pending',
    'success',
    'failed',
    'refunded'
);

CREATE TYPE message_direction AS ENUM ('inbound', 'outbound');

CREATE TYPE message_type AS ENUM (
    'text',
    'template',
    'interactive',
    'image',
    'document',
    'audio',
    'video',
    'location',
    'sticker'
);

CREATE TYPE message_status AS ENUM (
    'queued',
    'sent',
    'delivered',
    'read',
    'failed'
);

CREATE TYPE conversation_state AS ENUM (
    'idle',
    'booking_flow',
    'reschedule_flow',
    'cancellation_flow',
    'faq_flow',
    'payment_flow',
    'human_takeover'
);

CREATE TYPE notification_channel AS ENUM (
    'whatsapp',
    'email',
    'sms',
    'push'
);

CREATE TYPE notification_type AS ENUM (
    'appointment_confirmation',
    'appointment_reminder_24h',
    'appointment_reminder_2h',
    'appointment_cancelled',
    'appointment_rescheduled',
    'invoice_sent',
    'payment_received',
    'payment_failed',
    'treatment_plan_shared',
    'followup',
    'birthday_wish',
    'recall',
    'custom'
);

CREATE TYPE notification_status AS ENUM (
    'pending',
    'sent',
    'delivered',
    'read',
    'failed',
    'cancelled'
);

CREATE TYPE audit_action AS ENUM (
    'create',
    'update',
    'delete',
    'login',
    'logout',
    'payment',
    'export'
);


-- =============================================================================
-- UTILITY: auto-update updated_at
-- =============================================================================

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

-- Macro to attach the trigger to any table
CREATE OR REPLACE PROCEDURE attach_updated_at(tbl TEXT)
LANGUAGE plpgsql AS $$
BEGIN
    EXECUTE format(
        'CREATE TRIGGER trg_%s_updated_at
         BEFORE UPDATE ON %I
         FOR EACH ROW EXECUTE FUNCTION set_updated_at()',
        tbl, tbl
    );
END;
$$;


-- =============================================================================
-- PLATFORM LAYER  (no clinic_id — these are global)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- clinics  (tenants)
-- -----------------------------------------------------------------------------
CREATE TABLE clinics (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug                TEXT NOT NULL,       -- url-safe: "smile-dental-bandra"
    name                TEXT NOT NULL,
    owner_name          TEXT,
    email               TEXT NOT NULL,
    phone               TEXT,
    address             TEXT,
    city                TEXT,
    state               TEXT,
    pincode             CHAR(6),
    country             CHAR(2) NOT NULL DEFAULT 'IN',
    logo_url            TEXT,
    gst_number          TEXT,
    timezone            TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    currency            CHAR(3) NOT NULL DEFAULT 'INR',

    -- Subscription
    plan                plan_tier NOT NULL DEFAULT 'starter',
    sub_status          subscription_status NOT NULL DEFAULT 'trial',
    trial_ends_at       TIMESTAMPTZ,
    current_period_start TIMESTAMPTZ,
    current_period_end   TIMESTAMPTZ,
    razorpay_customer_id TEXT,
    razorpay_sub_id      TEXT,

    -- WhatsApp
    wa_number           TEXT,               -- clinic's WA Business number
    wa_api_key          TEXT,               -- 360Dialog per-tenant key (encrypted)
    wa_verify_token     TEXT,               -- webhook verification token
    wa_phone_number_id  TEXT,               -- Meta phone number ID

    -- Working hours & slot config (JSONB for flexibility)
    settings JSONB NOT NULL DEFAULT '{
        "workStart":      "09:00",
        "workEnd":        "18:00",
        "slotDuration":   30,
        "breakStart":     "13:00",
        "breakEnd":       "14:00",
        "workDays":       [1,2,3,4,5,6],
        "taxPercent":     18,
        "invoicePrefix":  "INV",
        "patientPrefix":  "PT",
        "reminderChannels": ["whatsapp"]
    }'::jsonb,

    patient_count       INT NOT NULL DEFAULT 0,
    is_active           BOOLEAN NOT NULL DEFAULT true,

    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT clinics_slug_unique   UNIQUE (slug),
    CONSTRAINT clinics_email_unique  UNIQUE (email)
);
COMMENT ON TABLE clinics IS 'SaaS tenants — one row per dental clinic';
COMMENT ON COLUMN clinics.wa_api_key IS 'Stored encrypted with pgcrypto; decrypt in application layer';

CALL attach_updated_at('clinics');

-- -----------------------------------------------------------------------------
-- clinic_subscriptions  (audit trail of plan changes)
-- -----------------------------------------------------------------------------
CREATE TABLE clinic_subscriptions (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id       UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
    plan            plan_tier NOT NULL,
    status          subscription_status NOT NULL,
    amount_paise    INT NOT NULL DEFAULT 0,  -- in paise (₹ × 100)
    razorpay_sub_id TEXT,
    razorpay_inv_id TEXT,
    period_start    TIMESTAMPTZ NOT NULL,
    period_end      TIMESTAMPTZ NOT NULL,
    cancelled_at    TIMESTAMPTZ,
    cancel_reason   TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_clinic_subs_clinic ON clinic_subscriptions(clinic_id);


-- =============================================================================
-- USERS  (staff per clinic)
-- =============================================================================

CREATE TABLE users (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id           UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
    full_name           TEXT NOT NULL,
    email               TEXT NOT NULL,
    phone               TEXT,
    password_hash       TEXT NOT NULL,
    role                user_role NOT NULL DEFAULT 'receptionist',

    -- Dentist-specific
    specialization      TEXT,               -- "Orthodontist", "Endodontist"
    registration_number TEXT,               -- Dental Council of India reg#
    qualification       TEXT,               -- "BDS", "MDS"
    bio                 TEXT,
    avatar_url          TEXT,

    -- Auth
    is_active           BOOLEAN NOT NULL DEFAULT true,
    email_verified      BOOLEAN NOT NULL DEFAULT false,
    last_login_at       TIMESTAMPTZ,
    failed_login_count  SMALLINT NOT NULL DEFAULT 0,
    locked_until        TIMESTAMPTZ,
    refresh_token_hash  TEXT,               -- hashed, not plain

    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT users_clinic_email_unique UNIQUE (clinic_id, email)
);
COMMENT ON TABLE users IS 'Clinic staff — dentists, receptionists, assistants';

CALL attach_updated_at('users');

CREATE INDEX idx_users_clinic          ON users(clinic_id);
CREATE INDEX idx_users_clinic_role     ON users(clinic_id, role) WHERE is_active = true;
CREATE INDEX idx_users_email           ON users(email);  -- for cross-tenant login lookup

-- Session table (for refresh token rotation)
CREATE TABLE user_sessions (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    clinic_id       UUID NOT NULL,
    refresh_token   TEXT NOT NULL UNIQUE,   -- hashed token
    user_agent      TEXT,
    ip_address      INET,
    expires_at      TIMESTAMPTZ NOT NULL,
    revoked_at      TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_sessions_user     ON user_sessions(user_id);
CREATE INDEX idx_sessions_expires  ON user_sessions(expires_at) WHERE revoked_at IS NULL;


-- =============================================================================
-- PATIENTS  (CRM)
-- =============================================================================

CREATE TABLE patients (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id           UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,

    -- Identity
    patient_code        TEXT NOT NULL,          -- PT-0001, auto-generated per clinic
    full_name           TEXT NOT NULL,
    phone               TEXT,                   -- primary WhatsApp number
    alt_phone           TEXT,
    email               TEXT,
    date_of_birth       DATE,
    age                 SMALLINT,               -- stored for quick display; recomputed on DOB change
    gender              gender,
    blood_group         blood_group DEFAULT 'unknown',

    -- Address
    address             TEXT,
    city                TEXT,
    state               TEXT,
    pincode             CHAR(6),

    -- Medical
    allergies           TEXT[] NOT NULL DEFAULT '{}',
    medical_conditions  TEXT[] NOT NULL DEFAULT '{}',
    current_medications TEXT[] NOT NULL DEFAULT '{}',
    dental_notes        TEXT,               -- freeform clinical notes

    -- Engagement
    wa_opt_in           BOOLEAN NOT NULL DEFAULT false,
    email_opt_in        BOOLEAN NOT NULL DEFAULT false,
    referred_by         UUID REFERENCES patients(id) ON DELETE SET NULL,
    source              TEXT,               -- 'walkin','online','referral','whatsapp'

    -- Aggregates (updated by triggers / app)
    last_visit_date     DATE,
    total_visits        INT NOT NULL DEFAULT 0,
    outstanding_balance NUMERIC(12,2) NOT NULL DEFAULT 0.00,

    is_active           BOOLEAN NOT NULL DEFAULT true,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT patients_clinic_code_unique  UNIQUE (clinic_id, patient_code),
    CONSTRAINT patients_balance_nonneg      CHECK  (outstanding_balance >= 0)
);
COMMENT ON TABLE patients IS 'Patient CRM records — one row per patient per clinic';
COMMENT ON COLUMN patients.age IS 'Denormalized for display speed; authoritative value is date_of_birth';

CALL attach_updated_at('patients');

CREATE INDEX idx_patients_clinic              ON patients(clinic_id);
CREATE INDEX idx_patients_clinic_active       ON patients(clinic_id) WHERE is_active = true;
CREATE INDEX idx_patients_phone               ON patients(clinic_id, phone);
CREATE INDEX idx_patients_last_visit          ON patients(clinic_id, last_visit_date DESC NULLS LAST);
CREATE INDEX idx_patients_outstanding         ON patients(clinic_id, outstanding_balance) WHERE outstanding_balance > 0;
-- Full-text search (GIN trigram) — supports ILIKE on name/phone/email
CREATE INDEX idx_patients_name_trgm   ON patients USING gin(full_name gin_trgm_ops);
CREATE INDEX idx_patients_phone_trgm  ON patients USING gin(phone gin_trgm_ops);

-- Auto-increment patient_code per clinic
CREATE OR REPLACE FUNCTION generate_patient_code()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
    v_prefix TEXT;
    v_seq    INT;
BEGIN
    SELECT COALESCE((settings->>'patientPrefix'), 'PT')
    INTO v_prefix
    FROM clinics WHERE id = NEW.clinic_id;

    SELECT COUNT(*) + 1
    INTO v_seq
    FROM patients
    WHERE clinic_id = NEW.clinic_id;

    NEW.patient_code := v_prefix || '-' || LPAD(v_seq::TEXT, 4, '0');
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_patients_code
    BEFORE INSERT ON patients
    FOR EACH ROW
    WHEN (NEW.patient_code IS NULL OR NEW.patient_code = '')
    EXECUTE FUNCTION generate_patient_code();


-- =============================================================================
-- FAMILY LINKING
-- Two-table design: a group can span patients who registered separately.
-- family_groups is the "anchor"; every member points to the group.
-- The head is denoted by family_groups.head_patient_id.
-- =============================================================================

CREATE TABLE family_groups (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id       UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
    group_name      TEXT,                   -- optional: "Sharma Family"
    head_patient_id UUID REFERENCES patients(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_family_groups_clinic ON family_groups(clinic_id);

CREATE TABLE patient_family_members (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id       UUID NOT NULL,
    group_id        UUID NOT NULL REFERENCES family_groups(id) ON DELETE CASCADE,
    patient_id      UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    relationship    TEXT NOT NULL,      -- 'self','spouse','child','parent','sibling','other'
    joined_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT pfm_group_patient_unique UNIQUE (group_id, patient_id)
);
CREATE INDEX idx_pfm_clinic    ON patient_family_members(clinic_id);
CREATE INDEX idx_pfm_patient   ON patient_family_members(patient_id);
CREATE INDEX idx_pfm_group     ON patient_family_members(group_id);


-- =============================================================================
-- APPOINTMENT SLOTS  (availability grid)
-- Generated ahead of time by the API; one row = one bookable block.
-- =============================================================================

CREATE TABLE appointment_slots (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id       UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
    dentist_id      UUID NOT NULL REFERENCES users(id)   ON DELETE CASCADE,
    slot_date       DATE        NOT NULL,
    -- R-03: canonical type is TEXT ("HH:MM" or "HH:MM:SS"). PG `time` was
    -- rejected by Prisma Client 5.22 when the Prisma field is `String` (the
    -- generated client reads it as "1970-01-01 09:30:00 +00:00" and fails
    -- the String cast). doctor_schedules / doctor_availabilities in
    -- multi_doctor.sql already use TEXT; this aligns the two canonical
    -- sources. Format enforced by CHECK below.
    start_time      TEXT        NOT NULL,
    end_time        TEXT        NOT NULL,
    is_booked       BOOLEAN     NOT NULL DEFAULT false,
    is_blocked      BOOLEAN     NOT NULL DEFAULT false,
    block_reason    TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT slots_no_overlap UNIQUE (clinic_id, dentist_id, slot_date, start_time),
    -- Canonical storage is HH:MM:SS (8 chars). Short-form HH:MM is NOT
    -- accepted at the DB layer because a mixed-format comparison can
    -- paradoxically make a longer HH:MM:SS value sort higher than an
    -- HH:MM value representing the same or later clock time (lex order
    -- on TEXT: '09:00' < '09:00:00' is TRUE). The application services
    -- accept HH:MM at the DTO boundary and normalise to HH:MM:SS before
    -- INSERT/UPDATE (appointments.service.ts :: dto.startTime + ':00';
    -- slots.service.ts :: .format('HH:mm:ss')), so this stricter CHECK
    -- is purely defensive against direct-SQL paths.
    CONSTRAINT slots_time_order CHECK (end_time > start_time),
    CONSTRAINT slots_start_time_fmt CHECK (
        start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]$'
    ),
    CONSTRAINT slots_end_time_fmt   CHECK (
        end_time   ~ '^([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]$'
    )
);
CREATE INDEX idx_slots_dentist_date ON appointment_slots(clinic_id, dentist_id, slot_date);
CREATE INDEX idx_slots_available    ON appointment_slots(clinic_id, dentist_id, slot_date)
    WHERE is_booked = false AND is_blocked = false;


-- =============================================================================
-- APPOINTMENTS
-- =============================================================================

CREATE TABLE appointments (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id           UUID NOT NULL REFERENCES clinics(id)   ON DELETE CASCADE,
    patient_id          UUID NOT NULL REFERENCES patients(id)  ON DELETE CASCADE,
    dentist_id          UUID NOT NULL REFERENCES users(id)     ON DELETE RESTRICT,
    slot_id             UUID REFERENCES appointment_slots(id)  ON DELETE SET NULL,

    -- Schedule
    appointment_date    DATE        NOT NULL,
    -- R-03: TEXT, not TIME. See appointment_slots above for rationale.
    start_time          TEXT        NOT NULL,
    end_time            TEXT        NOT NULL,

    -- Classification
    type                appointment_type   NOT NULL DEFAULT 'consultation',
    status              appointment_status NOT NULL DEFAULT 'scheduled',

    -- Clinical
    chief_complaint     TEXT,
    clinical_notes      TEXT,
    estimated_cost      NUMERIC(10,2),

    -- Booking metadata
    booked_via          TEXT NOT NULL DEFAULT 'web',    -- 'web','whatsapp','phone','walkin'
    booked_by_user_id   UUID REFERENCES users(id) ON DELETE SET NULL,

    -- Reminder tracking
    reminder_status     reminder_status NOT NULL DEFAULT 'pending',
    reminder_24h_at     TIMESTAMPTZ,
    reminder_2h_at      TIMESTAMPTZ,
    followup_sent_at    TIMESTAMPTZ,

    -- Cancellation / reschedule
    cancelled_at        TIMESTAMPTZ,
    cancel_reason       TEXT,
    cancelled_by        UUID REFERENCES users(id) ON DELETE SET NULL,
    rescheduled_from_id UUID REFERENCES appointments(id) ON DELETE SET NULL,

    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT appt_time_order  CHECK (end_time > start_time),
    CONSTRAINT appt_cost_pos    CHECK (estimated_cost IS NULL OR estimated_cost >= 0),
    -- R-03: TEXT storage with HH:MM or HH:MM:SS format enforced in-DB.
    -- Canonical storage is HH:MM:SS (see note on appointment_slots above).
    -- Short-form HH:MM is NOT accepted at the DB layer; `appt_time_order`
    -- (above) is a safe lex comparison because every stored value is
    -- fixed-length 8-char HH:MM:SS.
    CONSTRAINT appt_start_time_fmt CHECK (
        start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]$'
    ),
    CONSTRAINT appt_end_time_fmt   CHECK (
        end_time   ~ '^([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]$'
    )
);
COMMENT ON TABLE appointments IS 'Bookings — one row per patient visit slot';

CALL attach_updated_at('appointments');

CREATE INDEX idx_appt_clinic_date       ON appointments(clinic_id, appointment_date);
CREATE INDEX idx_appt_clinic_patient    ON appointments(clinic_id, patient_id);
CREATE INDEX idx_appt_clinic_dentist    ON appointments(clinic_id, dentist_id, appointment_date);
CREATE INDEX idx_appt_status            ON appointments(clinic_id, status) WHERE status NOT IN ('completed','cancelled');
CREATE INDEX idx_appt_reminder          ON appointments(clinic_id, appointment_date)
    WHERE reminder_status = 'pending' AND status = 'scheduled';


-- =============================================================================
-- PROCEDURES CATALOG  (per clinic — customisable prices)
-- =============================================================================

CREATE TABLE procedures (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id       UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
    code            TEXT,                   -- ICD-10 / clinic code e.g. "D0120"
    name            TEXT NOT NULL,
    category        TEXT,                   -- "Restorative","Endodontic","Orthodontic"
    description     TEXT,
    default_price   NUMERIC(10,2) NOT NULL DEFAULT 0.00,
    duration_mins   SMALLINT NOT NULL DEFAULT 30,
    is_active       BOOLEAN NOT NULL DEFAULT true,
    sort_order      INT NOT NULL DEFAULT 0,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT procedures_price_pos CHECK (default_price >= 0),
    CONSTRAINT procedures_duration_pos CHECK (duration_mins > 0)
);
CALL attach_updated_at('procedures');

CREATE INDEX idx_procedures_clinic    ON procedures(clinic_id) WHERE is_active = true;
CREATE INDEX idx_procedures_category  ON procedures(clinic_id, category);


-- =============================================================================
-- TREATMENT PLANS
-- =============================================================================

CREATE TABLE treatment_plans (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id       UUID NOT NULL REFERENCES clinics(id)  ON DELETE CASCADE,
    patient_id      UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    dentist_id      UUID NOT NULL REFERENCES users(id)    ON DELETE RESTRICT,

    plan_title      TEXT NOT NULL,
    diagnosis       TEXT,
    notes           TEXT,
    status          treatment_plan_status NOT NULL DEFAULT 'draft',

    total_cost      NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    total_discount  NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    net_cost        NUMERIC(12,2) GENERATED ALWAYS AS (total_cost - total_discount) STORED,

    presented_at    TIMESTAMPTZ,
    accepted_at     TIMESTAMPTZ,
    completed_at    TIMESTAMPTZ,
    cancelled_at    TIMESTAMPTZ,

    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
COMMENT ON TABLE treatment_plans IS 'Treatment plan header — groups multiple procedures for a patient';

CALL attach_updated_at('treatment_plans');

CREATE INDEX idx_tp_clinic         ON treatment_plans(clinic_id);
CREATE INDEX idx_tp_patient        ON treatment_plans(clinic_id, patient_id);
CREATE INDEX idx_tp_status         ON treatment_plans(clinic_id, status);


-- =============================================================================
-- TREATMENT PLAN ITEMS  (line items inside a plan)
-- =============================================================================

CREATE TABLE treatment_plan_items (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    treatment_plan_id   UUID NOT NULL REFERENCES treatment_plans(id) ON DELETE CASCADE,
    procedure_id        UUID REFERENCES procedures(id) ON DELETE SET NULL,

    description         TEXT NOT NULL,
    tooth_number        TEXT,               -- FDI notation: "11","26","47"
    surfaces            TEXT[] DEFAULT '{}',-- ["M","O","D"] mesial/occlusal/distal
    quantity            SMALLINT NOT NULL DEFAULT 1,
    unit_price          NUMERIC(10,2) NOT NULL DEFAULT 0.00,
    discount_pct        NUMERIC(5,2) NOT NULL DEFAULT 0.00,
    line_total          NUMERIC(10,2) GENERATED ALWAYS AS (
                            quantity * unit_price * (1 - discount_pct / 100)
                        ) STORED,

    status              treatment_status NOT NULL DEFAULT 'planned',
    completed_at        TIMESTAMPTZ,
    completed_appt_id   UUID REFERENCES appointments(id) ON DELETE SET NULL,

    sort_order          INT NOT NULL DEFAULT 0,

    CONSTRAINT tpi_qty_pos      CHECK (quantity > 0),
    CONSTRAINT tpi_price_pos    CHECK (unit_price >= 0),
    CONSTRAINT tpi_disc_range   CHECK (discount_pct BETWEEN 0 AND 100)
);
CREATE INDEX idx_tpi_plan ON treatment_plan_items(treatment_plan_id);
CREATE INDEX idx_tpi_procedure ON treatment_plan_items(procedure_id);


-- =============================================================================
-- TREATMENTS  (delivered / completed — one per appointment + procedure)
-- Records what was actually done, as opposed to what was planned.
-- =============================================================================

CREATE TABLE treatments (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id           UUID NOT NULL REFERENCES clinics(id)      ON DELETE CASCADE,
    appointment_id      UUID NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
    patient_id          UUID NOT NULL REFERENCES patients(id)     ON DELETE CASCADE,
    dentist_id          UUID NOT NULL REFERENCES users(id)        ON DELETE RESTRICT,
    procedure_id        UUID REFERENCES procedures(id)            ON DELETE SET NULL,
    plan_item_id        UUID REFERENCES treatment_plan_items(id)  ON DELETE SET NULL,

    description         TEXT NOT NULL,
    tooth_number        TEXT,
    surfaces            TEXT[] DEFAULT '{}',
    quantity            SMALLINT NOT NULL DEFAULT 1,
    unit_price          NUMERIC(10,2) NOT NULL DEFAULT 0.00,
    discount_pct        NUMERIC(5,2) NOT NULL DEFAULT 0.00,
    line_total          NUMERIC(10,2) GENERATED ALWAYS AS (
                            quantity * unit_price * (1 - discount_pct / 100)
                        ) STORED,

    clinical_notes      TEXT,
    status              treatment_status NOT NULL DEFAULT 'completed',

    performed_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT tr_qty_pos    CHECK (quantity > 0),
    CONSTRAINT tr_price_pos  CHECK (unit_price >= 0),
    CONSTRAINT tr_disc_range CHECK (discount_pct BETWEEN 0 AND 100)
);
COMMENT ON TABLE treatments IS 'Treatments actually delivered — source of truth for invoicing';

CALL attach_updated_at('treatments');

CREATE INDEX idx_treatments_clinic      ON treatments(clinic_id);
CREATE INDEX idx_treatments_patient     ON treatments(clinic_id, patient_id);
CREATE INDEX idx_treatments_appointment ON treatments(appointment_id);


-- =============================================================================
-- INVOICES
-- =============================================================================

CREATE TABLE invoices (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id       UUID NOT NULL REFERENCES clinics(id)         ON DELETE CASCADE,
    patient_id      UUID NOT NULL REFERENCES patients(id)        ON DELETE CASCADE,
    appointment_id  UUID REFERENCES appointments(id)             ON DELETE SET NULL,
    created_by_id   UUID REFERENCES users(id)                   ON DELETE SET NULL,

    invoice_number  TEXT NOT NULL,          -- INV-2024-0001 (unique per clinic)
    invoice_date    DATE NOT NULL DEFAULT CURRENT_DATE,
    due_date        DATE,

    status          invoice_status NOT NULL DEFAULT 'draft',

    -- Amounts
    subtotal        NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    discount_pct    NUMERIC(5,2)  NOT NULL DEFAULT 0.00,
    discount_amt    NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    tax_pct         NUMERIC(5,2)  NOT NULL DEFAULT 18.00,   -- GST
    tax_amt         NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    total_amount    NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    paid_amount     NUMERIC(12,2) NOT NULL DEFAULT 0.00,
    balance_amount  NUMERIC(12,2) GENERATED ALWAYS AS (total_amount - paid_amount) STORED,

    notes           TEXT,
    terms           TEXT,

    -- Razorpay
    razorpay_order_id TEXT,
    payment_link      TEXT,
    pdf_url           TEXT,

    sent_at         TIMESTAMPTZ,
    paid_at         TIMESTAMPTZ,
    overdue_at      TIMESTAMPTZ,
    cancelled_at    TIMESTAMPTZ,

    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT inv_clinic_number_unique UNIQUE (clinic_id, invoice_number),
    CONSTRAINT inv_subtotal_pos         CHECK (subtotal >= 0),
    CONSTRAINT inv_paid_range           CHECK (paid_amount >= 0 AND paid_amount <= total_amount),
    CONSTRAINT inv_disc_range           CHECK (discount_pct BETWEEN 0 AND 100),
    CONSTRAINT inv_tax_range            CHECK (tax_pct BETWEEN 0 AND 100)
);
COMMENT ON TABLE invoices IS 'Billing headers — one per billing event; may cover multiple treatments';

CALL attach_updated_at('invoices');

CREATE INDEX idx_inv_clinic         ON invoices(clinic_id);
CREATE INDEX idx_inv_patient        ON invoices(clinic_id, patient_id);
CREATE INDEX idx_inv_status         ON invoices(clinic_id, status);
CREATE INDEX idx_inv_due_date       ON invoices(clinic_id, due_date) WHERE status NOT IN ('paid','cancelled');
CREATE INDEX idx_inv_outstanding    ON invoices(clinic_id) WHERE balance_amount > 0;

-- Auto-generate invoice number per clinic
CREATE OR REPLACE FUNCTION generate_invoice_number()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
    v_prefix TEXT;
    v_year   TEXT;
    v_seq    INT;
BEGIN
    SELECT COALESCE((settings->>'invoicePrefix'), 'INV')
    INTO v_prefix
    FROM clinics WHERE id = NEW.clinic_id;

    v_year := TO_CHAR(NOW(), 'YYYY');

    SELECT COUNT(*) + 1
    INTO v_seq
    FROM invoices
    WHERE clinic_id = NEW.clinic_id
      AND EXTRACT(YEAR FROM invoice_date) = EXTRACT(YEAR FROM NOW());

    NEW.invoice_number := v_prefix || '-' || v_year || '-' || LPAD(v_seq::TEXT, 4, '0');
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_invoices_number
    BEFORE INSERT ON invoices
    FOR EACH ROW
    WHEN (NEW.invoice_number IS NULL OR NEW.invoice_number = '')
    EXECUTE FUNCTION generate_invoice_number();


-- =============================================================================
-- INVOICE ITEMS
-- =============================================================================

CREATE TABLE invoice_items (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    invoice_id      UUID NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
    treatment_id    UUID REFERENCES treatments(id)        ON DELETE SET NULL,
    procedure_id    UUID REFERENCES procedures(id)        ON DELETE SET NULL,

    description     TEXT NOT NULL,
    tooth_number    TEXT,
    quantity        SMALLINT NOT NULL DEFAULT 1,
    unit_price      NUMERIC(10,2) NOT NULL,
    discount_pct    NUMERIC(5,2)  NOT NULL DEFAULT 0.00,
    tax_pct         NUMERIC(5,2)  NOT NULL DEFAULT 0.00,
    line_total      NUMERIC(10,2) GENERATED ALWAYS AS (
                        ROUND(quantity * unit_price * (1 - discount_pct / 100), 2)
                    ) STORED,

    sort_order      INT NOT NULL DEFAULT 0,

    CONSTRAINT ii_qty_pos    CHECK (quantity > 0),
    CONSTRAINT ii_price_pos  CHECK (unit_price >= 0),
    CONSTRAINT ii_disc_range CHECK (discount_pct BETWEEN 0 AND 100)
);
CREATE INDEX idx_ii_invoice   ON invoice_items(invoice_id);
CREATE INDEX idx_ii_treatment ON invoice_items(treatment_id);


-- =============================================================================
-- PAYMENTS
-- =============================================================================

CREATE TABLE payments (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id           UUID NOT NULL REFERENCES clinics(id)  ON DELETE CASCADE,
    invoice_id          UUID NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
    recorded_by_id      UUID REFERENCES users(id)             ON DELETE SET NULL,

    amount              NUMERIC(12,2) NOT NULL,
    method              payment_method NOT NULL,
    status              payment_status NOT NULL DEFAULT 'pending',

    -- Razorpay fields
    razorpay_order_id   TEXT,
    razorpay_payment_id TEXT UNIQUE,
    razorpay_signature  TEXT,

    -- Generic
    transaction_ref     TEXT,
    gateway_response    JSONB,

    notes               TEXT,
    paid_at             TIMESTAMPTZ,
    refunded_at         TIMESTAMPTZ,
    refund_reason       TEXT,

    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT pay_amount_nonzero CHECK (amount <> 0)
);
COMMENT ON TABLE payments IS 'Individual payment transactions against an invoice';

CALL attach_updated_at('payments');

CREATE INDEX idx_pay_clinic    ON payments(clinic_id);
CREATE INDEX idx_pay_invoice   ON payments(invoice_id);
CREATE INDEX idx_pay_status    ON payments(clinic_id, status);
CREATE INDEX idx_pay_rzp       ON payments(razorpay_payment_id) WHERE razorpay_payment_id IS NOT NULL;

-- Keep invoice.paid_amount in sync
CREATE OR REPLACE FUNCTION sync_invoice_paid()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
    v_paid NUMERIC(12,2);
BEGIN
    SELECT COALESCE(SUM(amount), 0)
    INTO v_paid
    FROM payments
    WHERE invoice_id = COALESCE(NEW.invoice_id, OLD.invoice_id)
      AND status = 'success';

    UPDATE invoices
    SET    paid_amount = v_paid,
           status = CASE
               WHEN v_paid <= 0             THEN 'sent'
               WHEN v_paid < total_amount   THEN 'partially_paid'
               ELSE                              'paid'
           END,
           paid_at = CASE WHEN v_paid >= total_amount THEN NOW() ELSE NULL END
    WHERE  id = COALESCE(NEW.invoice_id, OLD.invoice_id);

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_payments_sync_invoice
    AFTER INSERT OR UPDATE OF status ON payments
    FOR EACH ROW EXECUTE FUNCTION sync_invoice_paid();


-- =============================================================================
-- WHATSAPP CONVERSATIONS
-- One row per (clinic, patient_phone) pair — session / state machine.
-- =============================================================================

CREATE TABLE whatsapp_conversations (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id       UUID NOT NULL REFERENCES clinics(id)  ON DELETE CASCADE,
    patient_id      UUID REFERENCES patients(id)          ON DELETE SET NULL,
    patient_phone   TEXT NOT NULL,

    state           conversation_state NOT NULL DEFAULT 'idle',
    context         JSONB,                  -- flow step data (chosen date, dentist, etc.)

    last_message_at     TIMESTAMPTZ,
    is_human_takeover   BOOLEAN NOT NULL DEFAULT false,
    assigned_to_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    snoozed_until       TIMESTAMPTZ,

    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT conv_clinic_phone_unique UNIQUE (clinic_id, patient_phone)
);

CALL attach_updated_at('whatsapp_conversations');

CREATE INDEX idx_conv_clinic       ON whatsapp_conversations(clinic_id);
CREATE INDEX idx_conv_patient      ON whatsapp_conversations(patient_id);
CREATE INDEX idx_conv_last_msg     ON whatsapp_conversations(clinic_id, last_message_at DESC NULLS LAST);
CREATE INDEX idx_conv_takeover     ON whatsapp_conversations(clinic_id)
    WHERE is_human_takeover = true;


-- =============================================================================
-- WHATSAPP MESSAGES
-- =============================================================================

CREATE TABLE whatsapp_messages (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id           UUID NOT NULL REFERENCES clinics(id)              ON DELETE CASCADE,
    conversation_id     UUID NOT NULL REFERENCES whatsapp_conversations(id) ON DELETE CASCADE,

    direction           message_direction NOT NULL,
    type                message_type NOT NULL DEFAULT 'text',
    content             TEXT NOT NULL,

    -- Template fields (outbound only)
    template_name       TEXT,
    template_params     JSONB,
    template_language   CHAR(5) DEFAULT 'en',

    -- Media
    media_url           TEXT,
    media_mime_type     TEXT,
    media_size_bytes    INT,

    -- External tracking
    external_id         TEXT UNIQUE,        -- 360Dialog / Twilio message SID / WAMID

    status              message_status NOT NULL DEFAULT 'queued',
    failure_reason      TEXT,
    delivered_at        TIMESTAMPTZ,
    read_at             TIMESTAMPTZ,

    -- Sender (for inbound: null; for outbound staff reply)
    sent_by_user_id     UUID REFERENCES users(id) ON DELETE SET NULL,

    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
COMMENT ON TABLE whatsapp_messages IS 'Full message log — inbound and outbound';

CREATE INDEX idx_wamsg_conversation ON whatsapp_messages(conversation_id);
CREATE INDEX idx_wamsg_clinic_date  ON whatsapp_messages(clinic_id, created_at DESC);
CREATE INDEX idx_wamsg_status       ON whatsapp_messages(clinic_id, status) WHERE status IN ('queued','failed');
CREATE INDEX idx_wamsg_external     ON whatsapp_messages(external_id) WHERE external_id IS NOT NULL;


-- =============================================================================
-- NOTIFICATION TEMPLATES  (per clinic, multi-channel)
-- =============================================================================

CREATE TABLE notification_templates (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id       UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,

    name            TEXT NOT NULL,          -- internal slug: 'appointment_reminder_24h'
    display_name    TEXT NOT NULL,
    type            notification_type NOT NULL,
    channel         notification_channel NOT NULL,

    subject         TEXT,                   -- email subject
    body            TEXT NOT NULL,          -- template with {{variable}} placeholders
    param_keys      TEXT[] NOT NULL DEFAULT '{}',
    language        CHAR(5) NOT NULL DEFAULT 'en',

    -- WhatsApp-specific
    wa_template_name TEXT,                  -- Meta-approved template name
    wa_approved      BOOLEAN NOT NULL DEFAULT false,
    wa_category      TEXT,                  -- UTILITY | MARKETING | AUTHENTICATION

    is_active        BOOLEAN NOT NULL DEFAULT true,
    is_system        BOOLEAN NOT NULL DEFAULT false,  -- system default, cannot delete

    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT ntpl_clinic_name_channel_unique UNIQUE (clinic_id, name, channel)
);

CALL attach_updated_at('notification_templates');

CREATE INDEX idx_ntpl_clinic ON notification_templates(clinic_id) WHERE is_active = true;
CREATE INDEX idx_ntpl_type   ON notification_templates(clinic_id, type, channel);


-- =============================================================================
-- NOTIFICATIONS  (delivery log — one row per send attempt)
-- =============================================================================

CREATE TABLE notifications (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id       UUID NOT NULL REFERENCES clinics(id)  ON DELETE CASCADE,
    template_id     UUID REFERENCES notification_templates(id) ON DELETE SET NULL,

    -- Target
    patient_id      UUID REFERENCES patients(id)          ON DELETE CASCADE,
    user_id         UUID REFERENCES users(id)              ON DELETE CASCADE,  -- if sending to staff
    recipient_phone TEXT,
    recipient_email TEXT,

    -- Content
    channel         notification_channel NOT NULL,
    type            notification_type    NOT NULL,
    subject         TEXT,
    body            TEXT NOT NULL,
    params          JSONB,                  -- variables used when rendering template

    -- Linked entities
    appointment_id  UUID REFERENCES appointments(id)      ON DELETE SET NULL,
    invoice_id      UUID REFERENCES invoices(id)          ON DELETE SET NULL,

    -- Delivery tracking
    status          notification_status NOT NULL DEFAULT 'pending',
    external_id     TEXT,                   -- WA WAMID / SES message ID
    failure_reason  TEXT,
    retry_count     SMALLINT NOT NULL DEFAULT 0,
    next_retry_at   TIMESTAMPTZ,

    scheduled_at    TIMESTAMPTZ,            -- NULL = send immediately
    sent_at         TIMESTAMPTZ,
    delivered_at    TIMESTAMPTZ,
    read_at         TIMESTAMPTZ,

    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT notif_one_recipient CHECK (
        patient_id IS NOT NULL OR user_id IS NOT NULL
    )
);
COMMENT ON TABLE notifications IS 'Outbound notification delivery log across all channels';

CALL attach_updated_at('notifications');

CREATE INDEX idx_notif_clinic       ON notifications(clinic_id);
CREATE INDEX idx_notif_patient      ON notifications(patient_id);
CREATE INDEX idx_notif_appointment  ON notifications(appointment_id);
CREATE INDEX idx_notif_status       ON notifications(clinic_id, status)  WHERE status IN ('pending','failed');
CREATE INDEX idx_notif_retry        ON notifications(next_retry_at)      WHERE status = 'failed' AND retry_count < 3;
CREATE INDEX idx_notif_scheduled    ON notifications(scheduled_at)       WHERE status = 'pending' AND scheduled_at IS NOT NULL;


-- =============================================================================
-- AUDIT LOG  (immutable — no UPDATE/DELETE allowed)
-- =============================================================================

CREATE TABLE audit_logs (
    id              BIGSERIAL PRIMARY KEY,
    clinic_id       UUID,                   -- NULL for platform-level actions
    user_id         UUID,                   -- actor
    action          audit_action NOT NULL,
    entity_type     TEXT NOT NULL,          -- 'appointment','invoice','patient', etc.
    entity_id       UUID,
    old_data        JSONB,
    new_data        JSONB,
    ip_address      INET,
    user_agent      TEXT,
    meta            JSONB,
    occurred_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
COMMENT ON TABLE audit_logs IS 'Immutable audit trail — no rows are ever updated or deleted';

CREATE INDEX idx_audit_clinic      ON audit_logs(clinic_id, occurred_at DESC);
CREATE INDEX idx_audit_entity      ON audit_logs(entity_type, entity_id);
CREATE INDEX idx_audit_user        ON audit_logs(user_id, occurred_at DESC);

-- Prevent modifications
CREATE RULE audit_no_update AS ON UPDATE TO audit_logs DO INSTEAD NOTHING;
CREATE RULE audit_no_delete AS ON DELETE TO audit_logs DO INSTEAD NOTHING;


-- =============================================================================
-- ROW LEVEL SECURITY  (optional — production hardening)
-- Uncomment and configure when connection pooling is per-tenant.
-- =============================================================================

-- ALTER TABLE patients           ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE appointments       ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE invoices           ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE payments           ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE whatsapp_messages  ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE notifications      ENABLE ROW LEVEL SECURITY;
--
-- CREATE POLICY clinic_isolation ON patients
--     USING (clinic_id = current_setting('app.clinic_id')::uuid);
-- (Repeat for each table)
--
-- Usage: SET LOCAL app.clinic_id = '<uuid>';


-- =============================================================================
-- SEED — system notification templates (all clinics inherit these)
-- =============================================================================

-- (Templates are inserted per-clinic on onboarding by application seed script)
-- See: apps/api/src/database/seeds/notification-templates.seed.ts

-- ---------------------------------------------------------------------------
-- 2/6 — billing_upgrade.sql
-- ---------------------------------------------------------------------------
-- =============================================================================
-- DentalEase — Billing Upgrade Migration
-- Adds: package billing, GST breakdown, insurance claims, manual payments
-- Run once against dentalease_db
-- =============================================================================

BEGIN;

-- ── 1. Extend invoices ────────────────────────────────────────────────────────

-- Convert balance_amount from generated column to stored column if needed
DO $$ BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'invoices' AND column_name = 'balance_amount'
    AND is_generated = 'ALWAYS'
  ) THEN
    DROP MATERIALIZED VIEW IF EXISTS mv_clinic_monthly_revenue;
    ALTER TABLE invoices DROP COLUMN balance_amount;
    ALTER TABLE invoices ADD COLUMN balance_amount NUMERIC(12,2) NOT NULL DEFAULT 0.00;
    UPDATE invoices SET balance_amount = GREATEST(0, total_amount - paid_amount);
    -- Recreate the materialized view
    CREATE MATERIALIZED VIEW mv_clinic_monthly_revenue AS
      SELECT clinic_id,
             (date_trunc('month', invoice_date::timestamptz))::date AS month,
             count(DISTINCT id) AS invoice_count,
             sum(total_amount) AS gross_revenue,
             sum(paid_amount) AS paid_amount,
             sum(balance_amount) AS outstanding,
             count(DISTINCT patient_id) AS unique_patients
      FROM invoices i
      WHERE status <> 'cancelled'::invoice_status
      GROUP BY clinic_id, (date_trunc('month', invoice_date::timestamptz))::date;
  END IF;
END $$;

ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS balance_amount         NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS cgst                   NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS sgst                   NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS igst                   NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS package_enrollment_id  UUID,
  ADD COLUMN IF NOT EXISTS insurance_claim_id     UUID;

-- Back-fill balance_amount for existing non-generated rows
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'invoices' AND column_name = 'balance_amount'
    AND is_generated = 'ALWAYS'
  ) THEN
    UPDATE invoices SET balance_amount = GREATEST(0, total_amount - paid_amount) WHERE balance_amount = 0;
  END IF;
END $$;

-- ── 2. Extend invoice_items ───────────────────────────────────────────────────

-- Convert line_total from generated column to stored column if needed
DO $$ BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'invoice_items' AND column_name = 'line_total'
    AND is_generated = 'ALWAYS'
  ) THEN
    ALTER TABLE invoice_items DROP COLUMN line_total;
    ALTER TABLE invoice_items ADD COLUMN line_total NUMERIC(12,2) NOT NULL DEFAULT 0.00;
    UPDATE invoice_items SET line_total = ROUND(quantity * unit_price * (1 - discount_pct / 100), 2);
  END IF;
END $$;

ALTER TABLE invoice_items
  ADD COLUMN IF NOT EXISTS line_total NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS hsn        CHAR(8),
  ADD COLUMN IF NOT EXISTS gst_rate   NUMERIC(5,2)  NOT NULL DEFAULT 0.00;

-- Back-fill line_total for non-generated rows that are zero
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'invoice_items' AND column_name = 'line_total'
    AND is_generated = 'ALWAYS'
  ) THEN
    UPDATE invoice_items
    SET line_total = ROUND(quantity * unit_price * (1 - discount_pct / 100), 2)
    WHERE line_total = 0;
  END IF;
END $$;

-- ── 3. Extend payments ────────────────────────────────────────────────────────

ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS patient_id UUID REFERENCES patients(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_payments_clinic_patient
  ON payments(clinic_id, patient_id);

-- Back-fill patient_id from invoice
UPDATE payments p
SET patient_id = i.patient_id
FROM invoices i
WHERE p.invoice_id = i.id AND p.patient_id IS NULL;

-- ── 4. Package enums ──────────────────────────────────────────────────────────

DO $$ BEGIN
  CREATE TYPE package_status AS ENUM (
    'active', 'completed', 'cancelled', 'suspended'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE insurance_claim_status AS ENUM (
    'draft', 'submitted', 'under_review',
    'approved', 'partially_approved', 'rejected', 'settled'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── 5. treatment_packages ─────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS treatment_packages (
  id           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id    UUID         NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  name         TEXT         NOT NULL,
  description  TEXT,
  total_visits INT          NOT NULL DEFAULT 1,
  total_price  NUMERIC(12,2) NOT NULL,
  tax_percent  NUMERIC(5,2) NOT NULL DEFAULT 18.00,
  is_active    BOOLEAN      NOT NULL DEFAULT TRUE,
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  UNIQUE(clinic_id, name)
);

CREATE INDEX IF NOT EXISTS idx_treatment_packages_clinic
  ON treatment_packages(clinic_id);

-- ── 6. treatment_package_items ────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS treatment_package_items (
  id          UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  package_id  UUID         NOT NULL REFERENCES treatment_packages(id) ON DELETE CASCADE,
  description TEXT         NOT NULL,
  quantity    INT          NOT NULL DEFAULT 1,
  unit_price  NUMERIC(10,2) NOT NULL,
  sort_order  INT          NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_treatment_package_items_pkg
  ON treatment_package_items(package_id);

-- ── 7. package_enrollments ────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS package_enrollments (
  id                UUID           PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id         UUID           NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  patient_id        UUID           NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  package_id        UUID           NOT NULL REFERENCES treatment_packages(id),
  status            package_status NOT NULL DEFAULT 'active',
  visits_total      INT            NOT NULL,
  visits_completed  INT            NOT NULL DEFAULT 0,
  total_amount      NUMERIC(12,2)  NOT NULL,
  paid_amount       NUMERIC(12,2)  NOT NULL DEFAULT 0.00,
  installments      JSONB          NOT NULL DEFAULT '[]',
  start_date        DATE,
  end_date          DATE,
  notes             TEXT,
  created_at        TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ    NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_package_enrollments_clinic
  ON package_enrollments(clinic_id);
CREATE INDEX IF NOT EXISTS idx_package_enrollments_patient
  ON package_enrollments(clinic_id, patient_id);
CREATE INDEX IF NOT EXISTS idx_package_enrollments_status
  ON package_enrollments(clinic_id, status);

-- Now safe to add the FK on invoices → package_enrollments
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_invoices_package_enrollment'
  ) THEN
    ALTER TABLE invoices
      ADD CONSTRAINT fk_invoices_package_enrollment
        FOREIGN KEY (package_enrollment_id) REFERENCES package_enrollments(id) ON DELETE SET NULL;
  END IF;
END $$;

-- ── 8. insurance_claims ───────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS insurance_claims (
  id                 UUID                   PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id          UUID                   NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  invoice_id         UUID                   NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  patient_id         UUID                   NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  status             insurance_claim_status NOT NULL DEFAULT 'draft',
  insurer_name       TEXT                   NOT NULL,
  policy_number      TEXT,
  membership_id      TEXT,
  claim_number       TEXT,
  claim_amount       NUMERIC(12,2)          NOT NULL,
  approved_amount    NUMERIC(12,2),
  reimbursed_amount  NUMERIC(12,2),
  submitted_at       TIMESTAMPTZ,
  settled_at         TIMESTAMPTZ,
  notes              TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_insurance_claims_clinic
  ON insurance_claims(clinic_id);
CREATE INDEX IF NOT EXISTS idx_insurance_claims_patient
  ON insurance_claims(clinic_id, patient_id);
CREATE INDEX IF NOT EXISTS idx_insurance_claims_status
  ON insurance_claims(clinic_id, status);

-- Add FK from invoices.insurance_claim_id to insurance_claims
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_invoices_insurance_claim'
  ) THEN
    ALTER TABLE invoices
      ADD CONSTRAINT fk_invoices_insurance_claim
        FOREIGN KEY (insurance_claim_id) REFERENCES insurance_claims(id) ON DELETE SET NULL;
  END IF;
END $$;

-- ── 9. updated_at triggers ────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
$$ LANGUAGE plpgsql;

DO $$ DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'treatment_packages', 'package_enrollments', 'insurance_claims'
  ] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_trigger
      WHERE tgname = 'trg_' || t || '_updated_at'
    ) THEN
      EXECUTE format(
        'CREATE TRIGGER trg_%s_updated_at
         BEFORE UPDATE ON %s
         FOR EACH ROW EXECUTE FUNCTION update_updated_at_column()',
        t, t
      );
    END IF;
  END LOOP;
END $$;

COMMIT;

-- ---------------------------------------------------------------------------
-- 3/6 — multi_doctor.sql
-- ---------------------------------------------------------------------------
-- =============================================================================
-- DentalEase — Multi-Doctor Clinic Management Migration
-- Adds: Chair, DoctorAvailability, DoctorSchedule; extends appointments/slots
-- Run once against dentalease_db
-- =============================================================================

BEGIN;

-- ── 1. Enums ──────────────────────────────────────────────────────────────────

DO $$ BEGIN
  CREATE TYPE day_of_week AS ENUM (
    'sunday','monday','tuesday','wednesday','thursday','friday','saturday'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE schedule_override_type AS ENUM (
    'working','leave','holiday','emergency'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── 2. chairs ─────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS chairs (
  id           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id    UUID         NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  name         TEXT         NOT NULL,
  chair_number INT          NOT NULL,
  description  TEXT,
  color        TEXT         NOT NULL DEFAULT '#3B82F6',
  is_active    BOOLEAN      NOT NULL DEFAULT TRUE,
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  UNIQUE(clinic_id, chair_number)
);

CREATE INDEX IF NOT EXISTS idx_chairs_clinic ON chairs(clinic_id);

-- ── 3. doctor_availabilities ──────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS doctor_availabilities (
  id           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id    UUID         NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  dentist_id   UUID         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day_of_week  day_of_week  NOT NULL,
  start_time   TEXT         NOT NULL,   -- "HH:MM"
  end_time     TEXT         NOT NULL,
  slot_mins    INT          NOT NULL DEFAULT 30,
  is_active    BOOLEAN      NOT NULL DEFAULT TRUE,
  valid_from   DATE,
  valid_until  DATE,
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  UNIQUE(clinic_id, dentist_id, day_of_week, start_time)
);

CREATE INDEX IF NOT EXISTS idx_doctor_avail_clinic_dentist
  ON doctor_availabilities(clinic_id, dentist_id);

-- ── 4. doctor_schedules ───────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS doctor_schedules (
  id          UUID                   PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id   UUID                   NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  dentist_id  UUID                   NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  chair_id    UUID                   REFERENCES chairs(id) ON DELETE SET NULL,
  date        DATE                   NOT NULL,
  type        schedule_override_type NOT NULL DEFAULT 'working',
  start_time  TEXT,
  end_time    TEXT,
  reason      TEXT,
  created_at  TIMESTAMPTZ            NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ            NOT NULL DEFAULT NOW(),
  UNIQUE(clinic_id, dentist_id, date)
);

CREATE INDEX IF NOT EXISTS idx_doctor_schedules_clinic_dentist
  ON doctor_schedules(clinic_id, dentist_id);
CREATE INDEX IF NOT EXISTS idx_doctor_schedules_clinic_date
  ON doctor_schedules(clinic_id, date);

-- ── 5. Extend appointment_slots with chair_id ─────────────────────────────────

ALTER TABLE appointment_slots
  ADD COLUMN IF NOT EXISTS chair_id UUID REFERENCES chairs(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_apt_slots_clinic_chair_date
  ON appointment_slots(clinic_id, chair_id, slot_date);

-- ── 6. Extend appointments with chair_id ─────────────────────────────────────

ALTER TABLE appointments
  ADD COLUMN IF NOT EXISTS chair_id UUID REFERENCES chairs(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_appointments_clinic_chair_date
  ON appointments(clinic_id, chair_id, appointment_date);

-- ── 7. updated_at triggers ────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
$$ LANGUAGE plpgsql;

DO $$ DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'chairs', 'doctor_availabilities', 'doctor_schedules'
  ] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_trigger WHERE tgname = 'trg_' || t || '_updated_at'
    ) THEN
      EXECUTE format(
        'CREATE TRIGGER trg_%s_updated_at
         BEFORE UPDATE ON %s
         FOR EACH ROW EXECUTE FUNCTION update_updated_at_column()',
        t, t
      );
    END IF;
  END LOOP;
END $$;

-- ── 8. Seed a default chair for every existing clinic ─────────────────────────

INSERT INTO chairs(clinic_id, name, chair_number, color)
SELECT id, 'Chair 1', 1, '#3B82F6'
FROM clinics
WHERE NOT EXISTS (
  SELECT 1 FROM chairs c WHERE c.clinic_id = clinics.id
);

COMMIT;

-- ---------------------------------------------------------------------------
-- 4/6 — ehr_schema.sql
-- ---------------------------------------------------------------------------
-- =============================================================================
-- DentalEase — EHR Schema (Phase 1)
-- Dental Chart · Visits · Diagnoses · Prescriptions
-- Run AFTER schema.sql (requires clinics, patients, users tables)
-- =============================================================================

-- ── Enums ─────────────────────────────────────────────────────────────────────

DO $$ BEGIN
  CREATE TYPE tooth_condition AS ENUM (
    'healthy','decayed','filled','missing','crown','implant',
    'root_canal','bridge','fractured','extracted','unerupted',
    'impacted','watch','veneer'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE tooth_surface AS ENUM (
    'mesial','distal','buccal','lingual','occlusal','incisal'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── Dental Chart ──────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS dental_charts (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id  UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  patient_id UUID NOT NULL UNIQUE REFERENCES patients(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_dental_charts_clinic ON dental_charts(clinic_id);

-- ── Teeth ─────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS teeth (
  id                UUID            PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id         UUID            NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  chart_id          UUID            NOT NULL REFERENCES dental_charts(id) ON DELETE CASCADE,
  fdi_number        SMALLINT        NOT NULL CHECK (fdi_number BETWEEN 11 AND 48),
  condition         tooth_condition NOT NULL DEFAULT 'healthy',
  affected_surfaces tooth_surface[] NOT NULL DEFAULT '{}',
  notes             TEXT,
  history           JSONB[]         NOT NULL DEFAULT '{}',
  created_at        TIMESTAMPTZ     NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ     NOT NULL DEFAULT now(),
  UNIQUE (chart_id, fdi_number)
);

CREATE INDEX IF NOT EXISTS idx_teeth_clinic    ON teeth(clinic_id);
CREATE INDEX IF NOT EXISTS idx_teeth_chart     ON teeth(chart_id);

-- ── Visits ────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS visits (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id       UUID        NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  patient_id      UUID        NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  dentist_id      UUID        NOT NULL REFERENCES users(id),
  appointment_id  UUID        UNIQUE REFERENCES appointments(id),
  visit_date      DATE        NOT NULL DEFAULT CURRENT_DATE,
  chief_complaint TEXT,
  clinical_notes  TEXT,
  vital_signs     JSONB,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_visits_patient  ON visits(clinic_id, patient_id);
CREATE INDEX IF NOT EXISTS idx_visits_date     ON visits(clinic_id, visit_date DESC);

-- ── Diagnoses ─────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS diagnoses (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id   UUID        NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  visit_id    UUID        NOT NULL REFERENCES visits(id) ON DELETE CASCADE,
  patient_id  UUID        NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  tooth_id    UUID        REFERENCES teeth(id),
  tooth_fdi   SMALLINT,
  icd_code    VARCHAR(20),
  description TEXT        NOT NULL,
  severity    VARCHAR(20),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_diagnoses_visit   ON diagnoses(visit_id);
CREATE INDEX IF NOT EXISTS idx_diagnoses_patient ON diagnoses(clinic_id, patient_id);

-- ── Visit Attachments ─────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS visit_attachments (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id   UUID        NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  visit_id    UUID        NOT NULL REFERENCES visits(id) ON DELETE CASCADE,
  file_name   TEXT        NOT NULL,
  file_url    TEXT        NOT NULL,
  mime_type   VARCHAR(100),
  size_bytes  INT,
  description TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_attachments_visit ON visit_attachments(visit_id);

-- ── Prescriptions ─────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS prescriptions (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id   UUID        NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  patient_id  UUID        NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  visit_id    UUID        REFERENCES visits(id),
  dentist_id  UUID        NOT NULL REFERENCES users(id),
  template_id UUID,
  notes       TEXT,
  pdf_url     TEXT,
  issued_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rx_patient ON prescriptions(clinic_id, patient_id);
CREATE INDEX IF NOT EXISTS idx_rx_issued  ON prescriptions(clinic_id, issued_at DESC);

-- ── Prescription Items ────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS prescription_items (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  prescription_id UUID        NOT NULL REFERENCES prescriptions(id) ON DELETE CASCADE,
  medicine_name   TEXT        NOT NULL,
  dosage          TEXT        NOT NULL,
  frequency       TEXT        NOT NULL,
  duration        TEXT        NOT NULL,
  instructions    TEXT,
  quantity        INT,
  sort_order      INT         NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_rx_items ON prescription_items(prescription_id);

-- ── Prescription Templates ────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS prescription_templates (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id   UUID        NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  name        TEXT        NOT NULL,
  description TEXT,
  items       JSONB       NOT NULL DEFAULT '[]',
  is_active   BOOLEAN     NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (clinic_id, name)
);

CREATE INDEX IF NOT EXISTS idx_rx_templates ON prescription_templates(clinic_id);

-- ── Forward-reference FK on prescriptions.template_id ─────────────────────────

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.table_constraints
    WHERE constraint_name = 'prescriptions_template_id_fkey'
  ) THEN
    ALTER TABLE prescriptions
      ADD CONSTRAINT prescriptions_template_id_fkey
      FOREIGN KEY (template_id) REFERENCES prescription_templates(id);
  END IF;
END $$;

-- ── updated_at triggers ───────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END;
$$;

DO $$ DECLARE t TEXT; BEGIN
  FOREACH t IN ARRAY ARRAY['dental_charts','teeth','visits','prescriptions','prescription_templates'] LOOP
    EXECUTE format(
      'DROP TRIGGER IF EXISTS trg_%s_updated_at ON %I;
       CREATE TRIGGER trg_%s_updated_at
         BEFORE UPDATE ON %I
         FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();',
      t, t, t, t
    );
  END LOOP;
END $$;

-- ── Seed demo prescription templates ─────────────────────────────────────────

-- Templates are clinic-specific; seeded per clinic via app or individually.
-- Example insert for development (uses first clinic in DB):
-- INSERT INTO prescription_templates (clinic_id, name, description, items)
-- SELECT id, 'Post-RCT', 'After root canal treatment',
--   '[{"medicineName":"Amoxicillin 500mg","dosage":"1 tablet","frequency":"TID","duration":"5 days","instructions":"After meals"},
--     {"medicineName":"Ibuprofen 400mg","dosage":"1 tablet","frequency":"BID","duration":"3 days","instructions":"With food"},
--     {"medicineName":"Metronidazole 400mg","dosage":"1 tablet","frequency":"TID","duration":"5 days","instructions":"After meals"}]'
-- FROM clinics LIMIT 1
-- ON CONFLICT (clinic_id, name) DO NOTHING;


-- ---------------------------------------------------------------------------
-- 5/6 — documents_schema.sql
-- ---------------------------------------------------------------------------
-- =============================================================================
-- DentalEase — Document Management Schema
-- Patient records: X-rays, reports, prescriptions, lab results, photos
-- Run AFTER schema.sql and ehr_schema.sql
-- =============================================================================

-- ── Document type enum ────────────────────────────────────────────────────────

DO $$ BEGIN
  CREATE TYPE document_type AS ENUM (
    'xray', 'report', 'prescription', 'lab_result',
    'consent_form', 'photo', 'other'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── Documents ─────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS documents (
  id            UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id     UUID          NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  patient_id    UUID          NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  visit_id      UUID          REFERENCES visits(id) ON DELETE SET NULL,
  uploaded_by_id UUID         REFERENCES users(id) ON DELETE SET NULL,
  type          document_type NOT NULL DEFAULT 'other',
  file_name     TEXT          NOT NULL,
  s3_key        TEXT          NOT NULL,
  mime_type     VARCHAR(100),
  size_bytes    INT,
  description   TEXT,
  -- tags: plain string array for manual + auto tags, e.g. ["xray","radiology","panoramic"]
  tags          JSONB         NOT NULL DEFAULT '[]',
  -- ai_tags: structured { auto: [], suggested: [], confidence: 0.0 }
  ai_tags       JSONB         NOT NULL DEFAULT '{"auto":[],"suggested":[],"confidence":0}',
  is_active     BOOLEAN       NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ   NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ   NOT NULL DEFAULT now()
);

-- ── Indexes ───────────────────────────────────────────────────────────────────

-- Primary list query: all docs for a patient
CREATE INDEX IF NOT EXISTS idx_docs_patient
  ON documents(clinic_id, patient_id, is_active, created_at DESC);

-- Filter by document type
CREATE INDEX IF NOT EXISTS idx_docs_type
  ON documents(clinic_id, type, is_active);

-- Visit attachment lookup
CREATE INDEX IF NOT EXISTS idx_docs_visit
  ON documents(visit_id)
  WHERE visit_id IS NOT NULL;

-- Keyword search on filename + description (GIN trigram — requires pg_trgm)
DO $$ BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS idx_docs_filename_trgm
  ON documents USING GIN(file_name gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_docs_desc_trgm
  ON documents USING GIN(description gin_trgm_ops)
  WHERE description IS NOT NULL;

-- Tag search using GIN on JSONB array
CREATE INDEX IF NOT EXISTS idx_docs_tags
  ON documents USING GIN(tags jsonb_path_ops);

CREATE INDEX IF NOT EXISTS idx_docs_ai_tags
  ON documents USING GIN(ai_tags jsonb_path_ops);

-- Date range queries
CREATE INDEX IF NOT EXISTS idx_docs_created_at
  ON documents(clinic_id, created_at DESC)
  WHERE is_active = true;

-- ── Updated_at trigger ────────────────────────────────────────────────────────

DROP TRIGGER IF EXISTS trg_documents_updated_at ON documents;
CREATE TRIGGER trg_documents_updated_at
  BEFORE UPDATE ON documents
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ── Full-text search function ─────────────────────────────────────────────────
-- Convenience helper used by fn_search_documents below

CREATE OR REPLACE FUNCTION fn_search_documents(
  p_clinic_id   UUID,
  p_patient_id  UUID,
  p_query       TEXT    DEFAULT NULL,
  p_type        TEXT    DEFAULT NULL,
  p_from_date   DATE    DEFAULT NULL,
  p_to_date     DATE    DEFAULT NULL,
  p_tag         TEXT    DEFAULT NULL,
  p_limit       INT     DEFAULT 20,
  p_offset      INT     DEFAULT 0
)
RETURNS TABLE (
  id            UUID,
  type          document_type,
  file_name     TEXT,
  s3_key        TEXT,
  mime_type     VARCHAR(100),
  size_bytes    INT,
  description   TEXT,
  tags          JSONB,
  ai_tags       JSONB,
  created_at    TIMESTAMPTZ,
  rank          REAL
)
LANGUAGE plpgsql STABLE AS $$
BEGIN
  RETURN QUERY
  SELECT
    d.id,
    d.type,
    d.file_name,
    d.s3_key,
    d.mime_type,
    d.size_bytes,
    d.description,
    d.tags,
    d.ai_tags,
    d.created_at,
    CASE
      WHEN p_query IS NOT NULL THEN
        ts_rank(
          to_tsvector('english', coalesce(d.file_name, '') || ' ' || coalesce(d.description, '')),
          plainto_tsquery('english', p_query)
        )
      ELSE 1.0
    END::REAL AS rank
  FROM documents d
  WHERE
    d.clinic_id   = p_clinic_id
    AND d.patient_id  = p_patient_id
    AND d.is_active   = true
    AND (p_type     IS NULL OR d.type::TEXT = p_type)
    AND (p_from_date IS NULL OR d.created_at >= p_from_date::TIMESTAMPTZ)
    AND (p_to_date   IS NULL OR d.created_at <= (p_to_date + INTERVAL '1 day')::TIMESTAMPTZ)
    AND (p_tag       IS NULL OR d.tags @> to_jsonb(p_tag))
    AND (
      p_query IS NULL
      OR d.file_name    ILIKE '%' || p_query || '%'
      OR d.description  ILIKE '%' || p_query || '%'
      OR d.tags::TEXT   ILIKE '%' || p_query || '%'
      OR d.ai_tags::TEXT ILIKE '%' || p_query || '%'
    )
  ORDER BY
    CASE WHEN p_query IS NOT NULL THEN
      ts_rank(to_tsvector('english', coalesce(d.file_name,'') || ' ' || coalesce(d.description,'')), plainto_tsquery('english', p_query))
    ELSE 0 END DESC,
    d.created_at DESC
  LIMIT  p_limit
  OFFSET p_offset;
END;
$$;

-- ── Storage statistics function ───────────────────────────────────────────────

CREATE OR REPLACE FUNCTION fn_patient_storage_stats(
  p_clinic_id  UUID,
  p_patient_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql STABLE AS $$
DECLARE
  result JSONB;
BEGIN
  SELECT jsonb_build_object(
    'totalDocuments', COUNT(*),
    'totalSizeBytes', COALESCE(SUM(size_bytes), 0),
    'byType', (
      SELECT jsonb_object_agg(type::TEXT, cnt)
      FROM (
        SELECT type, COUNT(*) AS cnt
        FROM documents
        WHERE clinic_id = p_clinic_id AND patient_id = p_patient_id AND is_active = true
        GROUP BY type
      ) t
    )
  )
  INTO result
  FROM documents
  WHERE clinic_id = p_clinic_id AND patient_id = p_patient_id AND is_active = true;

  RETURN result;
END;
$$;


-- ---------------------------------------------------------------------------
-- 6/6 — stored_procedures.sql
-- ---------------------------------------------------------------------------
-- =============================================================================
-- DentalEase — Stored Procedures & Functions
-- PostgreSQL 16+
-- Covers: Complex Transactions · Reports · Bulk Ops · Performance
-- =============================================================================

-- ─────────────────────────────────────────────────────────────────────────────
-- SECTION 1 — COMPLEX TRANSACTIONS
-- ─────────────────────────────────────────────────────────────────────────────

-- -----------------------------------------------------------------------------
-- 1a. book_appointment_atomic
--
-- Atomically:
--   1. Locks the slot row (FOR UPDATE SKIP LOCKED) to prevent double-booking
--   2. Creates the appointment
--   3. Marks the slot as booked
--   4. Updates patient.last_visit_date / total_visits
--   5. Inserts an audit log entry
--   6. Schedules 24h and 2h reminder timestamps
--
-- Returns the new appointment id.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION book_appointment_atomic(
    p_clinic_id         UUID,
    p_patient_id        UUID,
    p_dentist_id        UUID,
    p_slot_id           UUID,
    p_type              appointment_type DEFAULT 'consultation',
    p_chief_complaint   TEXT            DEFAULT NULL,
    p_booked_via        TEXT            DEFAULT 'web',
    p_booked_by_user_id UUID            DEFAULT NULL,
    p_estimated_cost    NUMERIC(10,2)   DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
AS $$
DECLARE
    v_slot          RECORD;
    v_appt_id       UUID;
    v_appt_date     DATE;
    v_start_time    TIME;
    v_end_time      TIME;
    v_remind_24h    TIMESTAMPTZ;
    v_remind_2h     TIMESTAMPTZ;
BEGIN
    -- Step 1: Lock slot and verify it is still free
    SELECT slot_date, start_time, end_time, is_booked, is_blocked, clinic_id, dentist_id
    INTO   v_slot
    FROM   appointment_slots
    WHERE  id = p_slot_id
      AND  clinic_id = p_clinic_id
    FOR    UPDATE SKIP LOCKED;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'SLOT_UNAVAILABLE: slot % is already being booked by another request', p_slot_id;
    END IF;

    IF v_slot.is_booked OR v_slot.is_blocked THEN
        RAISE EXCEPTION 'SLOT_TAKEN: slot % is already booked or blocked', p_slot_id;
    END IF;

    IF v_slot.clinic_id <> p_clinic_id OR v_slot.dentist_id <> p_dentist_id THEN
        RAISE EXCEPTION 'SLOT_MISMATCH: slot does not belong to this clinic/dentist';
    END IF;

    v_appt_date  := v_slot.slot_date;
    v_start_time := v_slot.start_time;
    v_end_time   := v_slot.end_time;

    -- Step 2: Compute reminder timestamps
    v_remind_24h := (v_appt_date + v_start_time)::TIMESTAMPTZ - INTERVAL '24 hours';
    v_remind_2h  := (v_appt_date + v_start_time)::TIMESTAMPTZ - INTERVAL '2 hours';

    -- Step 3: Create appointment
    INSERT INTO appointments (
        clinic_id, patient_id, dentist_id, slot_id,
        appointment_date, start_time, end_time,
        type, status, chief_complaint, estimated_cost,
        booked_via, booked_by_user_id,
        reminder_status, reminder_24h_at, reminder_2h_at
    )
    VALUES (
        p_clinic_id, p_patient_id, p_dentist_id, p_slot_id,
        v_appt_date, v_start_time, v_end_time,
        p_type, 'scheduled', p_chief_complaint, p_estimated_cost,
        p_booked_via, p_booked_by_user_id,
        'pending', v_remind_24h, v_remind_2h
    )
    RETURNING id INTO v_appt_id;

    -- Step 4: Mark slot booked
    UPDATE appointment_slots
    SET    is_booked = true
    WHERE  id = p_slot_id;

    -- Step 5: Update patient aggregates
    UPDATE patients
    SET    last_visit_date = GREATEST(last_visit_date, v_appt_date),
           total_visits    = total_visits + 1
    WHERE  id = p_patient_id AND clinic_id = p_clinic_id;

    -- Step 6: Audit log
    INSERT INTO audit_logs (clinic_id, user_id, action, entity_type, entity_id, new_data)
    VALUES (
        p_clinic_id,
        p_booked_by_user_id,
        'create',
        'appointment',
        v_appt_id,
        jsonb_build_object(
            'patientId',   p_patient_id,
            'dentistId',   p_dentist_id,
            'slotId',      p_slot_id,
            'date',        v_appt_date,
            'startTime',   v_start_time,
            'bookedVia',   p_booked_via
        )
    );

    RETURN v_appt_id;
END;
$$;

COMMENT ON FUNCTION book_appointment_atomic IS
    'Atomically book a slot, create appointment, update patient stats, schedule reminders';


-- -----------------------------------------------------------------------------
-- 1b. complete_appointment_with_invoice
--
-- Marks an appointment completed and optionally auto-creates a draft invoice
-- from treatments linked to the appointment.
-- Returns: JSONB { appointmentId, invoiceId }
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION complete_appointment_with_invoice(
    p_clinic_id     UUID,
    p_appointment_id UUID,
    p_completed_by  UUID DEFAULT NULL,
    p_clinical_notes TEXT DEFAULT NULL,
    p_create_invoice BOOLEAN DEFAULT true
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_appt     RECORD;
    v_invoice_id UUID;
    v_subtotal NUMERIC(12,2) := 0;
    v_tax_pct  NUMERIC(5,2);
    v_tax_amt  NUMERIC(12,2);
    v_total    NUMERIC(12,2);
    v_inv_prefix TEXT;
BEGIN
    -- Lock appointment row
    SELECT id, patient_id, status, appointment_date
    INTO   v_appt
    FROM   appointments
    WHERE  id = p_appointment_id AND clinic_id = p_clinic_id
    FOR    UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Appointment % not found', p_appointment_id;
    END IF;

    IF v_appt.status NOT IN ('scheduled','confirmed','in_progress') THEN
        RAISE EXCEPTION 'Appointment is in % state — cannot complete', v_appt.status;
    END IF;

    -- Mark appointment completed
    UPDATE appointments
    SET    status       = 'completed',
           clinical_notes = COALESCE(p_clinical_notes, clinical_notes),
           updated_at   = NOW()
    WHERE  id = p_appointment_id;

    IF NOT p_create_invoice THEN
        RETURN jsonb_build_object('appointmentId', p_appointment_id, 'invoiceId', NULL);
    END IF;

    -- Gather treatment totals for this appointment
    SELECT COALESCE(SUM(line_total), 0)
    INTO   v_subtotal
    FROM   treatments
    WHERE  appointment_id = p_appointment_id AND status = 'completed';

    IF v_subtotal = 0 THEN
        RETURN jsonb_build_object('appointmentId', p_appointment_id, 'invoiceId', NULL);
    END IF;

    -- Clinic tax setting
    SELECT COALESCE((settings->>'taxPercent')::NUMERIC, 18)
    INTO   v_tax_pct
    FROM   clinics WHERE id = p_clinic_id;

    v_tax_amt := ROUND(v_subtotal * v_tax_pct / 100, 2);
    v_total   := v_subtotal + v_tax_amt;

    -- Create draft invoice (number filled by trigger)
    INSERT INTO invoices (
        clinic_id, patient_id, appointment_id,
        invoice_date, status,
        subtotal, tax_pct, tax_amt, total_amount,
        due_date
    )
    VALUES (
        p_clinic_id, v_appt.patient_id, p_appointment_id,
        CURRENT_DATE, 'draft',
        v_subtotal, v_tax_pct, v_tax_amt, v_total,
        CURRENT_DATE + INTERVAL '7 days'
    )
    RETURNING id INTO v_invoice_id;

    -- Populate invoice items from treatments
    INSERT INTO invoice_items (
        invoice_id, treatment_id, procedure_id,
        description, tooth_number, quantity,
        unit_price, discount_pct, sort_order
    )
    SELECT
        v_invoice_id,
        t.id,
        t.procedure_id,
        t.description,
        t.tooth_number,
        t.quantity,
        t.unit_price,
        t.discount_pct,
        ROW_NUMBER() OVER (ORDER BY t.created_at)
    FROM treatments t
    WHERE t.appointment_id = p_appointment_id AND t.status = 'completed';

    -- Audit
    INSERT INTO audit_logs (clinic_id, user_id, action, entity_type, entity_id, new_data)
    VALUES (
        p_clinic_id, p_completed_by, 'create', 'invoice', v_invoice_id,
        jsonb_build_object('appointmentId', p_appointment_id, 'total', v_total)
    );

    RETURN jsonb_build_object(
        'appointmentId', p_appointment_id,
        'invoiceId',     v_invoice_id,
        'total',         v_total
    );
END;
$$;


-- -----------------------------------------------------------------------------
-- 1c. cancel_appointment_atomic
--
-- Cancels an appointment, frees the slot, decrements patient.total_visits,
-- and logs the action.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION cancel_appointment_atomic(
    p_clinic_id      UUID,
    p_appointment_id UUID,
    p_cancelled_by   UUID,
    p_reason         TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE
    v_appt RECORD;
BEGIN
    SELECT id, slot_id, patient_id, status
    INTO   v_appt
    FROM   appointments
    WHERE  id = p_appointment_id AND clinic_id = p_clinic_id
    FOR    UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Appointment % not found', p_appointment_id;
    END IF;

    IF v_appt.status IN ('completed','cancelled') THEN
        RAISE EXCEPTION 'Cannot cancel — appointment is already %', v_appt.status;
    END IF;

    UPDATE appointments
    SET    status         = 'cancelled',
           cancelled_at   = NOW(),
           cancel_reason  = p_reason,
           cancelled_by   = p_cancelled_by
    WHERE  id = p_appointment_id;

    -- Free the slot
    IF v_appt.slot_id IS NOT NULL THEN
        UPDATE appointment_slots SET is_booked = false WHERE id = v_appt.slot_id;
    END IF;

    -- Adjust patient visit count
    UPDATE patients
    SET    total_visits = GREATEST(0, total_visits - 1)
    WHERE  id = v_appt.patient_id AND clinic_id = p_clinic_id;

    INSERT INTO audit_logs (clinic_id, user_id, action, entity_type, entity_id, new_data)
    VALUES (
        p_clinic_id, p_cancelled_by, 'update', 'appointment', p_appointment_id,
        jsonb_build_object('status', 'cancelled', 'reason', p_reason)
    );
END;
$$;


-- ─────────────────────────────────────────────────────────────────────────────
-- SECTION 2 — HEAVY DATA PROCESSING  (Reports & Aggregations)
-- ─────────────────────────────────────────────────────────────────────────────

-- -----------------------------------------------------------------------------
-- 2a. fn_monthly_revenue_report
--
-- Returns month-by-month revenue for a clinic over the last N months.
-- Covers: total_revenue, paid_revenue, outstanding, payment_count, invoice_count
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_monthly_revenue_report(
    p_clinic_id UUID,
    p_months    INT DEFAULT 12
)
RETURNS TABLE (
    month           DATE,
    invoice_count   BIGINT,
    payment_count   BIGINT,
    gross_revenue   NUMERIC,
    discount_total  NUMERIC,
    tax_total       NUMERIC,
    net_revenue     NUMERIC,
    paid_amount     NUMERIC,
    outstanding     NUMERIC,
    avg_invoice_val NUMERIC
)
LANGUAGE sql
STABLE
AS $$
    SELECT
        DATE_TRUNC('month', i.invoice_date)::DATE                          AS month,
        COUNT(DISTINCT i.id)                                               AS invoice_count,
        COUNT(DISTINCT p.id)                                               AS payment_count,
        SUM(i.total_amount)                                                AS gross_revenue,
        SUM(i.discount_amt)                                                AS discount_total,
        SUM(i.tax_amt)                                                     AS tax_total,
        SUM(i.total_amount - i.discount_amt)                               AS net_revenue,
        SUM(i.paid_amount)                                                 AS paid_amount,
        SUM(i.balance_amount)                                              AS outstanding,
        ROUND(AVG(i.total_amount), 2)                                      AS avg_invoice_val
    FROM   invoices i
    LEFT JOIN payments p
           ON  p.invoice_id = i.id
           AND p.status      = 'success'
           AND DATE_TRUNC('month', p.paid_at) = DATE_TRUNC('month', i.invoice_date)
    WHERE  i.clinic_id  = p_clinic_id
      AND  i.status    NOT IN ('cancelled')
      AND  i.invoice_date >= DATE_TRUNC('month', NOW() - (p_months - 1 || ' months')::INTERVAL)
    GROUP  BY DATE_TRUNC('month', i.invoice_date)
    ORDER  BY month DESC;
$$;


-- -----------------------------------------------------------------------------
-- 2b. fn_patient_retention_report
--
-- Cohort retention: patients acquired in each month and how many returned
-- within 30, 60, 90, and 180 days.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_patient_retention_report(
    p_clinic_id UUID,
    p_months    INT DEFAULT 6
)
RETURNS TABLE (
    cohort_month   DATE,
    new_patients   BIGINT,
    returned_30d   BIGINT,
    returned_60d   BIGINT,
    returned_90d   BIGINT,
    returned_180d  BIGINT,
    retention_30d  NUMERIC,
    retention_90d  NUMERIC
)
LANGUAGE sql
STABLE
AS $$
WITH cohorts AS (
    SELECT
        DATE_TRUNC('month', p.created_at)::DATE AS cohort_month,
        p.id                                     AS patient_id,
        p.created_at                             AS first_seen
    FROM   patients p
    WHERE  p.clinic_id = p_clinic_id
      AND  p.created_at >= DATE_TRUNC('month', NOW() - (p_months - 1 || ' months')::INTERVAL)
),
returns AS (
    SELECT
        c.cohort_month,
        c.patient_id,
        MIN(a.appointment_date) AS first_return
    FROM   cohorts c
    JOIN   appointments a
           ON  a.patient_id = c.patient_id
           AND a.clinic_id  = p_clinic_id
           AND a.appointment_date > c.first_seen::DATE
           AND a.status NOT IN ('cancelled','no_show')
    GROUP  BY c.cohort_month, c.patient_id
)
SELECT
    c.cohort_month,
    COUNT(DISTINCT c.patient_id)                                                   AS new_patients,
    COUNT(DISTINCT CASE WHEN r.first_return <= c.first_seen::DATE + 30  THEN c.patient_id END) AS returned_30d,
    COUNT(DISTINCT CASE WHEN r.first_return <= c.first_seen::DATE + 60  THEN c.patient_id END) AS returned_60d,
    COUNT(DISTINCT CASE WHEN r.first_return <= c.first_seen::DATE + 90  THEN c.patient_id END) AS returned_90d,
    COUNT(DISTINCT CASE WHEN r.first_return <= c.first_seen::DATE + 180 THEN c.patient_id END) AS returned_180d,
    ROUND(
        COUNT(DISTINCT CASE WHEN r.first_return <= c.first_seen::DATE + 30 THEN c.patient_id END)::NUMERIC
        / NULLIF(COUNT(DISTINCT c.patient_id), 0) * 100, 1
    ) AS retention_30d,
    ROUND(
        COUNT(DISTINCT CASE WHEN r.first_return <= c.first_seen::DATE + 90 THEN c.patient_id END)::NUMERIC
        / NULLIF(COUNT(DISTINCT c.patient_id), 0) * 100, 1
    ) AS retention_90d
FROM cohorts c
LEFT JOIN returns r USING (patient_id)
GROUP BY c.cohort_month
ORDER BY c.cohort_month DESC;
$$;


-- -----------------------------------------------------------------------------
-- 2c. fn_dentist_performance
--
-- Per-dentist KPIs: appointments, completions, no-shows, revenue, avg appointment value.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_dentist_performance(
    p_clinic_id  UUID,
    p_from_date  DATE DEFAULT (CURRENT_DATE - INTERVAL '30 days')::DATE,
    p_to_date    DATE DEFAULT CURRENT_DATE
)
RETURNS TABLE (
    dentist_id        UUID,
    dentist_name      TEXT,
    total_scheduled   BIGINT,
    completed         BIGINT,
    cancelled         BIGINT,
    no_show           BIGINT,
    completion_rate   NUMERIC,
    total_revenue     NUMERIC,
    avg_appt_value    NUMERIC,
    unique_patients   BIGINT
)
LANGUAGE sql
STABLE
AS $$
    SELECT
        u.id                                                  AS dentist_id,
        u.full_name                                           AS dentist_name,
        COUNT(a.id)                                           AS total_scheduled,
        COUNT(a.id) FILTER (WHERE a.status = 'completed')    AS completed,
        COUNT(a.id) FILTER (WHERE a.status = 'cancelled')    AS cancelled,
        COUNT(a.id) FILTER (WHERE a.status = 'no_show')      AS no_show,
        ROUND(
            COUNT(a.id) FILTER (WHERE a.status = 'completed')::NUMERIC
            / NULLIF(COUNT(a.id) FILTER (WHERE a.status NOT IN ('cancelled')), 0) * 100, 1
        )                                                     AS completion_rate,
        COALESCE(SUM(i.total_amount) FILTER (WHERE i.status NOT IN ('cancelled')), 0)
                                                              AS total_revenue,
        ROUND(
            COALESCE(SUM(i.total_amount) FILTER (WHERE i.status NOT IN ('cancelled')), 0)
            / NULLIF(COUNT(a.id) FILTER (WHERE a.status = 'completed'), 0), 2
        )                                                     AS avg_appt_value,
        COUNT(DISTINCT a.patient_id)                          AS unique_patients
    FROM   users u
    LEFT JOIN appointments a
           ON  a.dentist_id  = u.id
           AND a.clinic_id   = p_clinic_id
           AND a.appointment_date BETWEEN p_from_date AND p_to_date
    LEFT JOIN invoices i
           ON  i.appointment_id = a.id
    WHERE  u.clinic_id = p_clinic_id
      AND  u.role       = 'dentist'
      AND  u.is_active   = true
    GROUP  BY u.id, u.full_name
    ORDER  BY completed DESC;
$$;


-- -----------------------------------------------------------------------------
-- 2d. fn_procedure_revenue_breakdown
--
-- Breakdown of revenue by procedure category and individual procedure.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_procedure_revenue_breakdown(
    p_clinic_id UUID,
    p_from_date DATE DEFAULT (CURRENT_DATE - INTERVAL '30 days')::DATE,
    p_to_date   DATE DEFAULT CURRENT_DATE
)
RETURNS TABLE (
    category         TEXT,
    procedure_name   TEXT,
    treatment_count  BIGINT,
    total_revenue    NUMERIC,
    avg_price        NUMERIC
)
LANGUAGE sql
STABLE
AS $$
    SELECT
        COALESCE(pr.category, 'Uncategorised')  AS category,
        COALESCE(pr.name, t.description)        AS procedure_name,
        COUNT(t.id)                             AS treatment_count,
        SUM(t.line_total)                       AS total_revenue,
        ROUND(AVG(t.unit_price), 2)             AS avg_price
    FROM treatments t
    LEFT JOIN procedures pr ON pr.id = t.procedure_id
    WHERE t.clinic_id    = p_clinic_id
      AND t.status       = 'completed'
      AND t.performed_at::DATE BETWEEN p_from_date AND p_to_date
    GROUP BY COALESCE(pr.category,'Uncategorised'), COALESCE(pr.name, t.description)
    ORDER BY total_revenue DESC;
$$;


-- ─────────────────────────────────────────────────────────────────────────────
-- SECTION 3 — BULK OPERATIONS
-- ─────────────────────────────────────────────────────────────────────────────

-- -----------------------------------------------------------------------------
-- 3a. fn_campaign_target_patients
--
-- Returns patients matching a campaign audience filter.
-- audience_type: 'all' | 'inactive_90d' | 'outstanding_balance' |
--                'birthday_this_month' | 'no_appointment_6m' | 'new_patients_30d'
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_campaign_target_patients(
    p_clinic_id     UUID,
    p_audience_type TEXT,
    p_limit         INT  DEFAULT 1000,
    p_offset        INT  DEFAULT 0
)
RETURNS TABLE (
    patient_id   UUID,
    full_name    TEXT,
    phone        TEXT,
    email        TEXT,
    wa_opt_in    BOOLEAN,
    email_opt_in BOOLEAN,
    last_visit   DATE,
    balance      NUMERIC
)
LANGUAGE plpgsql
STABLE
AS $$
BEGIN
    RETURN QUERY
    SELECT
        p.id,
        p.full_name,
        p.phone,
        p.email,
        p.wa_opt_in,
        p.email_opt_in,
        p.last_visit_date,
        p.outstanding_balance
    FROM patients p
    WHERE p.clinic_id = p_clinic_id
      AND p.is_active  = true
      AND CASE p_audience_type
            WHEN 'all' THEN
                true
            WHEN 'inactive_90d' THEN
                (p.last_visit_date IS NULL OR p.last_visit_date < CURRENT_DATE - 90)
            WHEN 'outstanding_balance' THEN
                p.outstanding_balance > 0
            WHEN 'birthday_this_month' THEN
                EXTRACT(MONTH FROM p.date_of_birth) = EXTRACT(MONTH FROM CURRENT_DATE)
            WHEN 'no_appointment_6m' THEN
                NOT EXISTS (
                    SELECT 1 FROM appointments a
                    WHERE a.patient_id = p.id
                      AND a.clinic_id  = p_clinic_id
                      AND a.appointment_date >= CURRENT_DATE - 180
                      AND a.status NOT IN ('cancelled','no_show')
                )
            WHEN 'new_patients_30d' THEN
                p.created_at >= CURRENT_DATE - 30
            ELSE true
          END
    ORDER BY p.full_name
    LIMIT  p_limit
    OFFSET p_offset;
END;
$$;

COMMENT ON FUNCTION fn_campaign_target_patients IS
    'Returns patients matching a broadcast campaign audience filter';


-- -----------------------------------------------------------------------------
-- 3b. schedule_appointment_reminders_bulk
--
-- Inserts pending notification rows for all appointments whose reminder
-- windows fall within the next p_lookahead_hours hours and haven't been
-- scheduled yet. Called by the cron job every 15 minutes.
-- Returns: count of notifications scheduled.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION schedule_appointment_reminders_bulk(
    p_clinic_id      UUID DEFAULT NULL,     -- NULL = all clinics
    p_lookahead_hours INT  DEFAULT 2
)
RETURNS INT
LANGUAGE plpgsql
AS $$
DECLARE
    v_count INT := 0;
    v_now   TIMESTAMPTZ := NOW();
    v_until TIMESTAMPTZ := NOW() + (p_lookahead_hours || ' hours')::INTERVAL;
BEGIN
    -- ── 24h reminders ─────────────────────────────────────────────────────────
    WITH eligible AS (
        SELECT
            a.id          AS appointment_id,
            a.clinic_id,
            a.patient_id,
            a.dentist_id,
            a.reminder_24h_at AS scheduled_at
        FROM   appointments a
        JOIN   patients p ON p.id = a.patient_id
        WHERE  (p_clinic_id IS NULL OR a.clinic_id = p_clinic_id)
          AND  a.status          = 'scheduled'
          AND  a.reminder_status = 'pending'
          AND  a.reminder_24h_at BETWEEN v_now AND v_until
          AND  p.wa_opt_in = true
          AND  p.phone IS NOT NULL
          -- Don't schedule if already queued
          AND  NOT EXISTS (
                  SELECT 1 FROM notifications n
                  WHERE n.appointment_id = a.id
                    AND n.type           = 'appointment_reminder_24h'
                    AND n.status        NOT IN ('failed','cancelled')
               )
    ),
    ins AS (
        INSERT INTO notifications (
            clinic_id, patient_id, channel, type, body,
            appointment_id, scheduled_at, status,
            recipient_phone
        )
        SELECT
            e.clinic_id, e.patient_id, 'whatsapp',
            'appointment_reminder_24h',
            'reminder_24h',   -- body rendered at send time from template
            e.appointment_id,
            e.scheduled_at,
            'pending',
            (SELECT phone FROM patients WHERE id = e.patient_id)
        FROM eligible e
        RETURNING 1
    )
    SELECT COUNT(*) INTO v_count FROM ins;

    -- Mark reminder_status updated so we don't re-check
    UPDATE appointments
    SET    reminder_status = 'sent_24h'
    WHERE  id IN (
        SELECT appointment_id FROM notifications
        WHERE  type         = 'appointment_reminder_24h'
          AND  status       = 'pending'
          AND  scheduled_at BETWEEN v_now AND v_until
    );

    -- ── 2h reminders ──────────────────────────────────────────────────────────
    WITH eligible2 AS (
        SELECT
            a.id          AS appointment_id,
            a.clinic_id,
            a.patient_id,
            a.reminder_2h_at AS scheduled_at
        FROM   appointments a
        JOIN   patients p ON p.id = a.patient_id
        WHERE  (p_clinic_id IS NULL OR a.clinic_id = p_clinic_id)
          AND  a.status          IN ('scheduled','confirmed')
          AND  a.reminder_status IN ('pending','sent_24h')
          AND  a.reminder_2h_at BETWEEN v_now AND v_until
          AND  p.wa_opt_in = true
          AND  NOT EXISTS (
                  SELECT 1 FROM notifications n
                  WHERE n.appointment_id = a.id
                    AND n.type           = 'appointment_reminder_2h'
                    AND n.status        NOT IN ('failed','cancelled')
               )
    ),
    ins2 AS (
        INSERT INTO notifications (
            clinic_id, patient_id, channel, type, body,
            appointment_id, scheduled_at, status, recipient_phone
        )
        SELECT
            e.clinic_id, e.patient_id, 'whatsapp',
            'appointment_reminder_2h', 'reminder_2h',
            e.appointment_id, e.scheduled_at, 'pending',
            (SELECT phone FROM patients WHERE id = e.patient_id)
        FROM eligible2 e
        RETURNING 1
    )
    SELECT v_count + COUNT(*) INTO v_count FROM ins2;

    RETURN v_count;
END;
$$;


-- -----------------------------------------------------------------------------
-- 3c. mark_overdue_invoices_bulk
--
-- Sets status = 'overdue' for all sent/partially-paid invoices whose due_date
-- has passed. Called nightly by cron.
-- Returns: count of invoices updated.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION mark_overdue_invoices_bulk(
    p_clinic_id UUID DEFAULT NULL
)
RETURNS INT
LANGUAGE plpgsql
AS $$
DECLARE
    v_count INT;
BEGIN
    WITH updated AS (
        UPDATE invoices
        SET    status    = 'overdue',
               overdue_at = NOW()
        WHERE  (p_clinic_id IS NULL OR clinic_id = p_clinic_id)
          AND  status   IN ('sent','partially_paid')
          AND  due_date  < CURRENT_DATE
          AND  due_date IS NOT NULL
        RETURNING id
    )
    SELECT COUNT(*) INTO v_count FROM updated;

    RETURN v_count;
END;
$$;


-- ─────────────────────────────────────────────────────────────────────────────
-- SECTION 4 — PERFORMANCE OPTIMIZATION
-- ─────────────────────────────────────────────────────────────────────────────

-- -----------------------------------------------------------------------------
-- 4a. fn_clinic_dashboard_stats
--
-- Single-call dashboard aggregation: today's stats, month-to-date, all-time.
-- Replaces 6+ separate queries from the frontend.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_clinic_dashboard_stats(p_clinic_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_result JSONB;
BEGIN
    SELECT jsonb_build_object(
        -- Today
        'todayAppointments',    (SELECT COUNT(*) FROM appointments
                                  WHERE clinic_id = p_clinic_id
                                    AND appointment_date = CURRENT_DATE
                                    AND status NOT IN ('cancelled')),
        'todayCompleted',       (SELECT COUNT(*) FROM appointments
                                  WHERE clinic_id = p_clinic_id
                                    AND appointment_date = CURRENT_DATE
                                    AND status = 'completed'),
        'todayRevenue',         (SELECT COALESCE(SUM(p.amount),0) FROM payments p
                                  JOIN invoices i ON i.id = p.invoice_id
                                  WHERE i.clinic_id = p_clinic_id
                                    AND p.paid_at::DATE = CURRENT_DATE
                                    AND p.status = 'success'),

        -- Month to date
        'mtdRevenue',           (SELECT COALESCE(SUM(p.amount),0) FROM payments p
                                  JOIN invoices i ON i.id = p.invoice_id
                                  WHERE i.clinic_id = p_clinic_id
                                    AND DATE_TRUNC('month', p.paid_at) = DATE_TRUNC('month', NOW())
                                    AND p.status = 'success'),
        'mtdAppointments',      (SELECT COUNT(*) FROM appointments
                                  WHERE clinic_id = p_clinic_id
                                    AND DATE_TRUNC('month', appointment_date::TIMESTAMPTZ) = DATE_TRUNC('month', NOW())
                                    AND status NOT IN ('cancelled')),
        'mtdNewPatients',       (SELECT COUNT(*) FROM patients
                                  WHERE clinic_id = p_clinic_id
                                    AND DATE_TRUNC('month', created_at) = DATE_TRUNC('month', NOW())),

        -- Outstanding
        'outstandingAmount',    (SELECT COALESCE(SUM(balance_amount),0) FROM invoices
                                  WHERE clinic_id = p_clinic_id
                                    AND status NOT IN ('paid','cancelled','refunded')),
        'overdueCount',         (SELECT COUNT(*) FROM invoices
                                  WHERE clinic_id = p_clinic_id AND status = 'overdue'),

        -- All-time totals
        'totalPatients',        (SELECT patient_count FROM clinics WHERE id = p_clinic_id),
        'activePatients',       (SELECT COUNT(*) FROM patients
                                  WHERE clinic_id = p_clinic_id AND is_active = true),

        -- Pending reminders
        'pendingReminders',     (SELECT COUNT(*) FROM notifications
                                  WHERE clinic_id = p_clinic_id AND status = 'pending')
    ) INTO v_result;

    RETURN v_result;
END;
$$;

COMMENT ON FUNCTION fn_clinic_dashboard_stats IS
    'Single-call dashboard aggregation — replaces 6+ individual queries';


-- -----------------------------------------------------------------------------
-- 4b. fn_patient_quick_summary
--
-- Returns a patient's full profile + recent history in one DB round-trip.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_patient_quick_summary(
    p_clinic_id  UUID,
    p_patient_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_patient    RECORD;
    v_appts      JSONB;
    v_invoices   JSONB;
    v_treatments JSONB;
BEGIN
    SELECT * INTO v_patient
    FROM patients
    WHERE id = p_patient_id AND clinic_id = p_clinic_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Patient % not found', p_patient_id;
    END IF;

    -- Last 5 appointments
    SELECT jsonb_agg(row_to_json(r)) INTO v_appts FROM (
        SELECT id, appointment_date, start_time, status, type,
               (SELECT full_name FROM users WHERE id = a.dentist_id) AS dentist_name
        FROM appointments a
        WHERE a.patient_id = p_patient_id AND a.clinic_id = p_clinic_id
        ORDER BY a.appointment_date DESC, a.start_time DESC
        LIMIT 5
    ) r;

    -- Last 3 invoices
    SELECT jsonb_agg(row_to_json(r)) INTO v_invoices FROM (
        SELECT id, invoice_number, invoice_date, status, total_amount, balance_amount
        FROM invoices
        WHERE patient_id = p_patient_id AND clinic_id = p_clinic_id
        ORDER BY invoice_date DESC LIMIT 3
    ) r;

    -- Last 10 treatments
    SELECT jsonb_agg(row_to_json(r)) INTO v_treatments FROM (
        SELECT id, description, tooth_number, quantity, unit_price, line_total, performed_at
        FROM treatments
        WHERE patient_id = p_patient_id AND clinic_id = p_clinic_id
        ORDER BY performed_at DESC LIMIT 10
    ) r;

    RETURN jsonb_build_object(
        'patient',    row_to_json(v_patient),
        'appointments', COALESCE(v_appts, '[]'::jsonb),
        'invoices',     COALESCE(v_invoices, '[]'::jsonb),
        'treatments',   COALESCE(v_treatments, '[]'::jsonb)
    );
END;
$$;


-- ─────────────────────────────────────────────────────────────────────────────
-- SECTION 5 — MATERIALIZED VIEWS (pre-computed analytics)
-- ─────────────────────────────────────────────────────────────────────────────

-- Monthly clinic revenue snapshot — refresh nightly
CREATE MATERIALIZED VIEW IF NOT EXISTS mv_clinic_monthly_revenue AS
    SELECT
        i.clinic_id,
        DATE_TRUNC('month', i.invoice_date)::DATE AS month,
        COUNT(DISTINCT i.id)                      AS invoice_count,
        SUM(i.total_amount)                       AS gross_revenue,
        SUM(i.paid_amount)                        AS paid_amount,
        SUM(i.balance_amount)                     AS outstanding,
        COUNT(DISTINCT i.patient_id)              AS unique_patients
    FROM   invoices i
    WHERE  i.status NOT IN ('cancelled')
    GROUP  BY i.clinic_id, DATE_TRUNC('month', i.invoice_date)
WITH NO DATA;

CREATE UNIQUE INDEX IF NOT EXISTS idx_mv_revenue_pk
    ON mv_clinic_monthly_revenue(clinic_id, month);

CREATE OR REPLACE FUNCTION refresh_monthly_revenue()
RETURNS VOID LANGUAGE sql AS $$
    REFRESH MATERIALIZED VIEW CONCURRENTLY mv_clinic_monthly_revenue;
$$;


-- Appointment weekly summary — refresh every 30 minutes
CREATE MATERIALIZED VIEW IF NOT EXISTS mv_appointment_weekly AS
    SELECT
        a.clinic_id,
        DATE_TRUNC('week', a.appointment_date::TIMESTAMPTZ)::DATE AS week_start,
        COUNT(*)                                             AS total,
        COUNT(*) FILTER (WHERE a.status = 'completed')     AS completed,
        COUNT(*) FILTER (WHERE a.status = 'cancelled')     AS cancelled,
        COUNT(*) FILTER (WHERE a.status = 'no_show')       AS no_show,
        COUNT(DISTINCT a.patient_id)                        AS unique_patients
    FROM   appointments a
    GROUP  BY a.clinic_id, DATE_TRUNC('week', a.appointment_date::TIMESTAMPTZ)
WITH NO DATA;

CREATE UNIQUE INDEX IF NOT EXISTS idx_mv_appt_weekly_pk
    ON mv_appointment_weekly(clinic_id, week_start);

CREATE OR REPLACE FUNCTION refresh_appointment_weekly()
RETURNS VOID LANGUAGE sql AS $$
    REFRESH MATERIALIZED VIEW CONCURRENTLY mv_appointment_weekly;
$$;


-- ─────────────────────────────────────────────────────────────────────────────
-- SECTION 6 — ROW LEVEL SECURITY  (production hardening)
-- ─────────────────────────────────────────────────────────────────────────────

-- The app uses a connection pool; SET LOCAL ensures per-transaction isolation.
-- The application sets:  SET LOCAL app.clinic_id = '<uuid>';

ALTER TABLE patients           ENABLE ROW LEVEL SECURITY;
ALTER TABLE appointments       ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoices           ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments           ENABLE ROW LEVEL SECURITY;
ALTER TABLE treatments         ENABLE ROW LEVEL SECURITY;
ALTER TABLE treatment_plans    ENABLE ROW LEVEL SECURITY;
ALTER TABLE whatsapp_messages  ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications      ENABLE ROW LEVEL SECURITY;

-- Helper function — reads the current-transaction clinic_id setting
CREATE OR REPLACE FUNCTION current_clinic_id()
RETURNS UUID LANGUAGE sql STABLE AS $$
    SELECT NULLIF(current_setting('app.clinic_id', true), '')::UUID;
$$;

-- Policies (using DO to skip if already exist)
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'rls_patients' AND tablename = 'patients') THEN
        CREATE POLICY rls_patients ON patients
            USING (clinic_id = current_clinic_id() OR current_clinic_id() IS NULL);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'rls_appointments' AND tablename = 'appointments') THEN
        CREATE POLICY rls_appointments ON appointments
            USING (clinic_id = current_clinic_id() OR current_clinic_id() IS NULL);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'rls_invoices' AND tablename = 'invoices') THEN
        CREATE POLICY rls_invoices ON invoices
            USING (clinic_id = current_clinic_id() OR current_clinic_id() IS NULL);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'rls_payments' AND tablename = 'payments') THEN
        CREATE POLICY rls_payments ON payments
            USING (clinic_id = current_clinic_id() OR current_clinic_id() IS NULL);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'rls_treatments' AND tablename = 'treatments') THEN
        CREATE POLICY rls_treatments ON treatments
            USING (clinic_id = current_clinic_id() OR current_clinic_id() IS NULL);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'rls_treatment_plans' AND tablename = 'treatment_plans') THEN
        CREATE POLICY rls_treatment_plans ON treatment_plans
            USING (clinic_id = current_clinic_id() OR current_clinic_id() IS NULL);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'rls_wa_messages' AND tablename = 'whatsapp_messages') THEN
        CREATE POLICY rls_wa_messages ON whatsapp_messages
            USING (clinic_id = current_clinic_id() OR current_clinic_id() IS NULL);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'rls_notifications' AND tablename = 'notifications') THEN
        CREATE POLICY rls_notifications ON notifications
            USING (clinic_id = current_clinic_id() OR current_clinic_id() IS NULL);
    END IF;
END;
$$;


-- ─────────────────────────────────────────────────────────────────────────────
-- SECTION 7 — DB-LEVEL ERROR LOGGING TABLE + TRIGGER
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS app_error_logs (
    id           BIGSERIAL PRIMARY KEY,
    source       TEXT NOT NULL DEFAULT 'db',   -- 'db' | 'api' | 'frontend'
    level        TEXT NOT NULL DEFAULT 'error', -- 'error' | 'warning' | 'fatal'
    context      TEXT,
    message      TEXT NOT NULL,
    detail       TEXT,
    hint         TEXT,
    sql_state    TEXT,
    clinic_id    UUID,
    user_id      UUID,
    request_path TEXT,
    stack_trace  TEXT,
    extra        JSONB,
    occurred_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
COMMENT ON TABLE app_error_logs IS 'Centralised error log: DB exceptions, API errors, and frontend errors';

CREATE INDEX IF NOT EXISTS idx_err_occurred  ON app_error_logs(occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_err_source    ON app_error_logs(source, level);
CREATE INDEX IF NOT EXISTS idx_err_clinic    ON app_error_logs(clinic_id, occurred_at DESC) WHERE clinic_id IS NOT NULL;

-- Prevent any cleanup; errors are immutable records
CREATE RULE err_no_update AS ON UPDATE TO app_error_logs DO INSTEAD NOTHING;
CREATE RULE err_no_delete AS ON DELETE TO app_error_logs DO INSTEAD NOTHING;

-- Helper function to write a DB-level error log
CREATE OR REPLACE FUNCTION log_db_error(
    p_context    TEXT,
    p_message    TEXT,
    p_detail     TEXT     DEFAULT NULL,
    p_clinic_id  UUID     DEFAULT NULL,
    p_extra      JSONB    DEFAULT NULL,
    p_sql_state  TEXT     DEFAULT NULL
)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO app_error_logs (source, level, context, message, detail, sql_state, clinic_id, extra)
    VALUES ('db', 'error', p_context, p_message, p_detail, p_sql_state, p_clinic_id, p_extra);
EXCEPTION WHEN OTHERS THEN
    NULL; -- logging must never throw
END;
$$;

-- Wrap book_appointment_atomic to auto-log exceptions
CREATE OR REPLACE FUNCTION book_appointment_safe(
    p_clinic_id         UUID,
    p_patient_id        UUID,
    p_dentist_id        UUID,
    p_slot_id           UUID,
    p_type              appointment_type DEFAULT 'consultation',
    p_chief_complaint   TEXT            DEFAULT NULL,
    p_booked_via        TEXT            DEFAULT 'web',
    p_booked_by_user_id UUID            DEFAULT NULL,
    p_estimated_cost    NUMERIC(10,2)   DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
    v_appt_id UUID;
BEGIN
    v_appt_id := book_appointment_atomic(
        p_clinic_id, p_patient_id, p_dentist_id, p_slot_id,
        p_type, p_chief_complaint, p_booked_via, p_booked_by_user_id, p_estimated_cost
    );
    RETURN jsonb_build_object('success', true, 'appointmentId', v_appt_id);
EXCEPTION WHEN OTHERS THEN
    PERFORM log_db_error(
        'book_appointment_safe',
        SQLERRM,
        SQLSTATE,
        p_clinic_id,
        jsonb_build_object(
            'patientId', p_patient_id,
            'slotId',    p_slot_id,
            'sqlState',  SQLSTATE
        ),
        SQLSTATE
    );
    RETURN jsonb_build_object('success', false, 'error', SQLERRM, 'code', SQLSTATE);
END;
$$;


-- ─────────────────────────────────────────────────────────────────────────────
-- SECTION 8 — USEFUL INDEXES FOR HIGH-FREQUENCY QUERIES
-- ─────────────────────────────────────────────────────────────────────────────

-- Appointment list page: clinic + date range + status filter
CREATE INDEX IF NOT EXISTS idx_appt_list
    ON appointments(clinic_id, appointment_date, status, dentist_id)
    INCLUDE (patient_id, start_time, end_time, type);

-- Billing page: unpaid invoices sorted by due date
CREATE INDEX IF NOT EXISTS idx_inv_unpaid_due
    ON invoices(clinic_id, due_date)
    WHERE status IN ('sent','partially_paid','overdue');

-- Patient search by phone (exact)
CREATE INDEX IF NOT EXISTS idx_patient_phone_exact
    ON patients(clinic_id, phone)
    WHERE phone IS NOT NULL AND is_active = true;

-- Payment page: look up by razorpay order id
CREATE INDEX IF NOT EXISTS idx_inv_rzp_order
    ON invoices(razorpay_order_id)
    WHERE razorpay_order_id IS NOT NULL;

-- Reminder cron: scheduled notifications not yet sent
CREATE INDEX IF NOT EXISTS idx_notif_due
    ON notifications(scheduled_at, clinic_id)
    WHERE status = 'pending' AND scheduled_at IS NOT NULL;

-- Audit log queries by clinic + action
CREATE INDEX IF NOT EXISTS idx_audit_clinic_action
    ON audit_logs(clinic_id, action, occurred_at DESC);

-- Error log queries
CREATE INDEX IF NOT EXISTS idx_err_recent ON app_error_logs(occurred_at DESC)
    WHERE level = 'error';


-- ─────────────────────────────────────────────────────────────────────────────
-- SECTION 9 — FIELD-LEVEL ENCRYPTION HELPERS  (pgcrypto)
-- ─────────────────────────────────────────────────────────────────────────────

-- Store the app encryption key as a DB-level setting (set via ALTER SYSTEM or
-- session variable — never hard-code here in production).
-- Usage: SELECT current_setting('app.encryption_key');

CREATE OR REPLACE FUNCTION encrypt_field(plaintext TEXT)
RETURNS TEXT LANGUAGE sql AS $$
    SELECT encode(
        pgp_sym_encrypt(plaintext, current_setting('app.encryption_key', true)),
        'base64'
    );
$$;

CREATE OR REPLACE FUNCTION decrypt_field(ciphertext TEXT)
RETURNS TEXT LANGUAGE sql AS $$
    SELECT pgp_sym_decrypt(
        decode(ciphertext, 'base64'),
        current_setting('app.encryption_key', true)
    );
$$;

-- Convenience: encrypt wa_api_key on insert/update
CREATE OR REPLACE FUNCTION encrypt_clinic_secrets()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.wa_api_key IS NOT NULL
       AND current_setting('app.encryption_key', true) IS NOT NULL
       AND NOT (NEW.wa_api_key LIKE 'encrypted:%') THEN
        NEW.wa_api_key := 'encrypted:' || encrypt_field(NEW.wa_api_key);
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_clinics_encrypt_secrets
    BEFORE INSERT OR UPDATE OF wa_api_key ON clinics
    FOR EACH ROW EXECUTE FUNCTION encrypt_clinic_secrets();

-- =============================================================================
-- End of stored_procedures.sql
-- =============================================================================
