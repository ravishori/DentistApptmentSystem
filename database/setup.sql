-- =============================================================================
-- DentalEase — Complete Database Setup Script
-- Run this once against a blank PostgreSQL 16+ database.
--
-- Usage:
--   psql -h localhost -U postgres -d dentalease_db -f database/setup.sql
-- Or via the shell script:
--   bash scripts/setup-db.sh
--
-- Ordering rules (do not change without reviewing the FK graph):
--   1. schema.sql           — base tables: clinics, users, patients, appointments,
--                             invoices, payments, notifications, audit_logs, …
--   2. billing_upgrade.sql  — treatment_packages, treatment_package_items,
--                             package_enrollments, insurance_claims; FKs to
--                             clinics / patients / invoices from step 1.
--   3. multi_doctor.sql     — chairs, doctor_availabilities, doctor_schedules;
--                             FKs to clinics / users / chairs; also ALTERs
--                             appointment_slots and appointments to add chair_id.
--   4. ehr_schema.sql       — dental_charts, teeth, visits, diagnoses,
--                             visit_attachments, prescriptions, prescription_items,
--                             prescription_templates; FKs to clinics / patients /
--                             users / appointments from step 1.
--   5. documents_schema.sql — documents table. MUST come after step 4 because its
--                             visit_id column references visits(id) created in
--                             ehr_schema.sql.
--   6. stored_procedures.sql — functions, triggers and materialised views.
--                             Defines refresh_monthly_revenue() and
--                             refresh_appointment_weekly() called by seeds.sql.
--   7. seeds.sql            — platform-level seed data and the first refresh of
--                             the materialised views. Must come after step 6.
-- =============================================================================

\set ON_ERROR_STOP on
\timing on

-- Includes use \ir ("include relative") so the paths resolve against this
-- script's own location, not psql's working directory. `psql -f
-- database/setup.sql` and `cd database && psql -f setup.sql` both work.

\echo '=== Step 1/7: Base schema (clinics, users, patients, appointments, billing core, …) ==='
\ir schema.sql

\echo '=== Step 2/7: Billing upgrade (packages, package enrollments, insurance claims) ==='
\ir billing_upgrade.sql

\echo '=== Step 3/7: Multi-doctor (chairs, doctor_availabilities, doctor_schedules) ==='
\ir multi_doctor.sql

\echo '=== Step 4/7: EHR schema (dental_charts, teeth, visits, prescriptions, …) ==='
\ir ehr_schema.sql

\echo '=== Step 5/7: Documents schema (FKs to visits from step 4) ==='
\ir documents_schema.sql

\echo '=== Step 6/7: Stored procedures, triggers, materialised views and refresh functions ==='
\ir stored_procedures.sql

\echo '=== Step 7/7: Seed system data and initial MV refresh ==='
\ir seeds.sql

\echo '=== Database setup complete (38 tables; 21 base + 4 billing upgrade + 3 multi-doctor + 8 EHR + 1 documents + 1 app_error_logs created in stored_procedures.sql section 7) ==='
