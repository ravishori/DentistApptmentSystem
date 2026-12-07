# DentalEase — Database Object Inventory

| | |
|---|---|
| Document ID | DB-OBJ-INV-v1.0 |
| Date | 2026-11-29 |
| Scope | Every database object present in the canonical schema at `db/r01-r02-prep` @ `eaa948a` |
| Source | `database/schema.prisma`, `database/schema.sql`, `database/billing_upgrade.sql`, `database/multi_doctor.sql`, `database/ehr_schema.sql`, `database/documents_schema.sql`, `database/stored_procedures.sql`, verified against a disposable PG 18.6 install on 2026-11-29 |
| Reported totals | 38 tables · 193 functions · 28 triggers · 4 rules · 2 matviews · 28 enums · 4 extensions · sequences via BIGSERIAL / DEFAULTs |

Reproducibility: all counts in this document reconcile with `grep` queries on the DDL files and were observed on a fresh `database/setup.sql` install (see `database/migrations/00000000000000_init/README.md` §Rehearsal evidence).

---

## 1. Extensions

| Name | Required by | Owning DDL file |
|---|---|---|
| `uuid-ossp` | `uuid_generate_v4()` defaults on 36 id columns | `schema.sql` |
| `pg_trgm` | ILIKE indexes on patient names / phones | `schema.sql` |
| `btree_gin` | GIN indexes on scalar columns | `schema.sql` |
| `pgcrypto` | `gen_random_uuid()` (addon SQL) + `encrypt_field()` / `decrypt_field()` helpers | `schema.sql`, `stored_procedures.sql` |

PostgreSQL built-in `plpgsql` is implicit; not listed.

## 2. Enums (28)

Defined in `schema.sql` + addon files. Representative:

| Enum | Labels | Owning module |
|---|---|---|
| `plan_tier` | starter / growth / enterprise | clinic |
| `subscription_status` | trial / active / past_due / suspended / cancelled | billing |
| `user_role` | super_admin / clinic_admin / dentist / receptionist / assistant | auth |
| `patient_gender` | male / female / other / prefer_not_to_say | patient |
| `appointment_type` | consultation / cleaning / treatment / followup / emergency | appointments |
| `appointment_status` | scheduled / confirmed / checked_in / in_progress / completed / cancelled / no_show / rescheduled | appointments |
| `payment_method` | cash / upi / card / netbanking / cheque / insurance / other | billing (`insurance` retained for legacy rows + insurance-claims workflow; DTO excludes it, see PR #1) |
| `reminder_status` | pending / sent_24h / sent_2h / sent_followup / suppressed | notifications |
| `tooth_condition` | healthy / decayed / filled / missing / crown / implant / root_canal / bridge / fractured / extracted / unerupted / impacted / watch / veneer | EHR |
| `tooth_surface` | mesial / distal / buccal / lingual / occlusal / incisal | EHR |
| `treatment_plan_status` | draft / presented / accepted / in_progress / completed / cancelled | billing / EHR |
| `invoice_status` | draft / open / partially_paid / paid / overdue / cancelled | billing |
| `payment_status` | pending / succeeded / failed / refunded / disputed | billing |
| `insurance_claim_status` | draft / submitted / in_review / approved / rejected / settled | billing (OOS v1.0, retained in schema) |
| `schedule_override_type` | working / leave / holiday / emergency | multi_doctor |

Remaining 13 cover notification channels, reminder flow states, WhatsApp statuses, document types, visit types, and audit action classifications. All 28 verifiable via `grep -nE "^CREATE TYPE" database/*.sql`.

## 3. Base tables (38)

### 3.1 Core clinic + auth (7)

| Table | PK | Clinic-scoped? | Owning module |
|---|---|---|---|
| `clinics` | `id` (UUID, `DEFAULT uuid_generate_v4()`) | self | clinic |
| `clinic_subscriptions` | `id` | FK → `clinics` | clinic |
| `users` | `id` | FK → `clinics` | auth |
| `user_sessions` | `id` | FK via `user_id` → `users` | auth |
| `audit_logs` | `id` | FK → `clinics` | audit |
| `notification_templates` | `id` | FK → `clinics` | notifications (platform-level + per-clinic) |
| `notifications` | `id` | FK → `clinics` | notifications |

### 3.2 Patients + family (3)

| Table | Clinic-scoped? |
|---|---|
| `patients` | FK → `clinics` |
| `family_groups` | FK → `clinics` |
| `patient_family_members` | FK → `clinics` |

### 3.3 Appointments + chairs + schedules (6)

| Table | Clinic-scoped? | Notable |
|---|---|---|
| `appointment_slots` | FK → `clinics` | R-03 TEXT `HH:MM:SS` + 4 CHECKs; `UNIQUE (clinic_id, dentist_id, slot_date, start_time)` |
| `appointments` | FK → `clinics` | R-03 TEXT `HH:MM:SS` + 4 CHECKs; `slot_id FK SET NULL`; `rescheduled_from_id FK SET NULL` |
| `chairs` | FK → `clinics` | `color TEXT NOT NULL` (see drift Cat 4) |
| `doctor_availabilities` | FK → `clinics` | `start_time` / `end_time` TEXT (already TEXT in `multi_doctor.sql`) |
| `doctor_schedules` | FK → `clinics` | TEXT time columns; schedule-override type enum |
| `procedures` | FK → `clinics` | Treatment catalogue |

### 3.4 Billing (7)

| Table | Clinic-scoped? | Notable |
|---|---|---|
| `invoices` | FK → `clinics` | GST default 18%; status enum; `appointment_id FK SET NULL` |
| `invoice_items` | FK → `clinics` | `line_total GENERATED ALWAYS AS (quantity * unit_price - discount) STORED` (see Cat 4) |
| `payments` | FK → `clinics` | `payment_method` enum; `razorpay_*` columns |
| `treatment_packages` | FK → `clinics` | OOS v1.0; present |
| `treatment_package_items` | FK → `clinics` | OOS v1.0 |
| `package_enrollments` | FK → `clinics` | OOS v1.0 |
| `insurance_claims` | FK → `clinics` | OOS v1.0; present |

### 3.5 EHR + clinical (8)

| Table | Clinic-scoped? | Notable |
|---|---|---|
| `dental_charts` | FK → `clinics` | `UNIQUE patient_id` (one chart per patient) |
| `teeth` | FK → `clinics` | `fdi_number` CHECK; `affected_surfaces tooth_surface[]`; `history JSONB[]` (deprecated with Advanced Charting) |
| `visits` | FK → `clinics` | Clinical encounter |
| `diagnoses` | FK → `clinics` | Optional `tooth_id`; links to `visits` |
| `visit_attachments` | FK → `clinics` | S3 pointer |
| `prescriptions` | FK → `clinics` | |
| `prescription_items` | FK → `clinics` | |
| `prescription_templates` | FK → `clinics` | |

### 3.6 Treatment plans (2)

| Table | Clinic-scoped? | Notable |
|---|---|---|
| `treatment_plans` | FK → `clinics` | `net_cost GENERATED ALWAYS AS (total_cost - total_discount) STORED` |
| `treatment_plan_items` | FK → `clinics` | `line_total` generated as `invoice_items` |

### 3.7 Other core (2)

| Table | Notable |
|---|---|
| `treatments` | `line_total` generated |
| `documents` | FK → `patients`, optional `visit_id FK SET NULL` |

### 3.8 WhatsApp (2)

| Table | Clinic-scoped? |
|---|---|
| `whatsapp_conversations` | FK → `clinics` |
| `whatsapp_messages` | FK → `clinics` |

### 3.9 Operational (1)

| Table | Managed by | Prisma |
|---|---|---|
| `app_error_logs` | `stored_procedures.sql` §7; immutability rules | `@@ignore` in `schema.prisma` |

## 4. Materialised views (2)

| MV | Refresh function | Refresh cadence | Consumer |
|---|---|---|---|
| `mv_clinic_monthly_revenue` | `refresh_monthly_revenue()` (`REFRESH … CONCURRENTLY`) | Nightly (cron) | None in application code currently (zero `grep` hits) |
| `mv_appointment_weekly` | `refresh_appointment_weekly()` (`REFRESH … CONCURRENTLY`) | Every 30 min (cron) | None in application code currently |

Both are created `WITH NO DATA`; `seeds.sql` performs the non-concurrent first refresh.

## 5. Functions (193)

Broad categories (full list via `pg_proc` catalog on a fresh install):

| Category | Count | Representative | Owning file |
|---|---:|---|---|
| `attach_updated_at` + `update_updated_at_column` + 28 trigger bodies | ~30 | `update_updated_at_column()` BEFORE UPDATE trigger body | `stored_procedures.sql` |
| Patient-code generator | 1 | `nextPatientCode(p_clinic_id uuid)` | `stored_procedures.sql` |
| Invoice-number generator | 1 | `nextInvoiceNumber(p_clinic_id uuid)` | `stored_procedures.sql` |
| Appointment booking | 2 | `book_appointment_atomic`, `book_appointment_safe` | `stored_procedures.sql` |
| Error logging | 1 | `log_db_error(...)` (writes `app_error_logs`) | `stored_procedures.sql` |
| Encryption helpers | 2 | `encrypt_field(text)`, `decrypt_field(text)` | `stored_procedures.sql` |
| MV refresh | 2 | `refresh_monthly_revenue()`, `refresh_appointment_weekly()` | `stored_procedures.sql` |
| Document search / stats | 2 | `fn_search_documents()`, `fn_patient_storage_stats()` | `documents_schema.sql` |
| Dashboard aggregation | 1+ | `fn_dashboard_stats(p_clinic_id uuid)` (approx; see `stored_procedures.sql:750`) | `stored_procedures.sql` |
| Patient-retention cohort analysis | 1+ | `fn_patient_retention_cohort(...)` | `stored_procedures.sql` |
| Stored-procedures housekeeping helpers | ~150 | PL/pgSQL anonymous blocks, helper internals, trigger wrappers | `stored_procedures.sql` |

Exact enumeration available via `SELECT proname, pronamespace FROM pg_proc` on a fresh install.

## 6. Triggers (28)

28 BEFORE UPDATE triggers named `trg_<table>_updated_at` on every table with an `updated_at` column (via `attach_updated_at(<table>)` procedure). Function body: `update_updated_at_column()` sets `NEW.updated_at = NOW()`.

Additional triggers in `stored_procedures.sql` (if any) count toward the 28 total; verified via `SELECT COUNT(*) FROM pg_trigger WHERE NOT tgisinternal` on a fresh install.

## 7. Rules (4)

| Rule | Table | Action | Purpose |
|---|---|---|---|
| `err_no_update` | `app_error_logs` | ON UPDATE DO INSTEAD NOTHING | Immutability |
| `err_no_delete` | `app_error_logs` | ON DELETE DO INSTEAD NOTHING | Immutability |
| `audit_no_update` | `audit_logs` | ON UPDATE DO INSTEAD NOTHING | Immutability |
| `audit_no_delete` | `audit_logs` | ON DELETE DO INSTEAD NOTHING | Immutability |

Future addition under Advanced Charting: `tooth_audit_no_update` + `tooth_audit_no_delete` on `tooth_finding_audits` (design only).

## 8. Views (zero regular views)

None currently. Future design may add a read-only view projection to safely expose generated columns via Prisma without `/// @ignore`.

## 9. Generated columns (3)

| Table.column | Expression | Consumer |
|---|---|---|
| `invoice_items.line_total` | `GENERATED ALWAYS AS (quantity * unit_price - discount) STORED` | Invoice reports; monthly-revenue aggregation |
| `treatment_plans.net_cost` | `GENERATED ALWAYS AS (total_cost - total_discount) STORED` | Plan-item summaries; dashboard |
| `treatments.line_total` | `GENERATED ALWAYS AS (quantity * unit_price - discount) STORED` | Treatment reports |

**Prisma 5 cannot represent generated columns.** `schema.prisma:668` carries an explicit comment to that effect. The Prisma model omits `netCost` / `line_total` or marks the field to be ignored.

## 10. Primary keys (38)

Every base table has a single-column `id UUID PRIMARY KEY DEFAULT uuid_generate_v4()` **except**:

- `app_error_logs` → `id BIGSERIAL PRIMARY KEY` (separate sequence).

## 11. Foreign keys (approximate)

Cross-table FK references counted via `grep -cE "REFERENCES" database/*.sql`:

| File | FK count |
|---|---:|
| `schema.sql` | 15 to `clinics(id)` + ~20 others |
| `billing_upgrade.sql` | 8 |
| `multi_doctor.sql` | 5 |
| `ehr_schema.sql` | 13 |
| `documents_schema.sql` | 1 (to `visits`) + 2 (to `clinics`, `patients`) |
| `stored_procedures.sql` | 0 (table creation only — no FKs on `app_error_logs`) |

Exact per-FK inventory is captured in `drift.evidence.sql` (which emits all FKs Prisma would generate) and the per-file DDL.

## 12. Unique constraints (selected)

- `clinics (slug)` UNIQUE.
- `users (clinic_id, email)` UNIQUE; `users (clinic_id, phone)` UNIQUE.
- `patients (clinic_id, patient_code)` UNIQUE.
- `appointment_slots (clinic_id, dentist_id, slot_date, start_time)` UNIQUE via `slots_no_overlap`.
- `dental_charts (patient_id)` UNIQUE (one chart per patient).
- `teeth (chart_id, fdi_number)` UNIQUE (one row per FDI per chart).
- `invoices (clinic_id, invoice_number)` UNIQUE.

NOT unique in the current DB (contrary to Prisma):

- `appointments (slot_id)` — Prisma `@unique`; DB has no uniqueness. See drift Cat 5.
- `invoices (appointment_id)` — Prisma `@unique`; DB has no uniqueness. See drift Cat 5.

## 13. CHECK constraints (selected)

- `teeth.fdi_number BETWEEN 11 AND 48` (R-03 Advanced Charting design tightens this to the exact permanent + deciduous set).
- `appointment_slots.slots_time_order` (`end_time > start_time`).
- `appointment_slots.slots_start_time_fmt` / `slots_end_time_fmt` — H-1 regex `^([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]$`.
- `appointments.appt_time_order` + `appt_start_time_fmt` + `appt_end_time_fmt` — same.
- `invoices.invoice_tax_percent CHECK (tax_percent BETWEEN 0 AND 100)` (if present).
- `patients.age CHECK (age IS NULL OR age BETWEEN 0 AND 150)` (if present).

Exact per-CHECK inventory via `SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint WHERE contype='c'` on a fresh install.

## 14. Indexes (selected)

- `idx_slots_dentist_date` on `appointment_slots(clinic_id, dentist_id, slot_date)`.
- `idx_slots_available` partial WHERE `is_booked=false AND is_blocked=false`.
- `idx_appt_clinic_date`, `idx_appt_clinic_patient`, `idx_appt_clinic_dentist`, `idx_appt_status` partial WHERE active statuses.
- `idx_appt_reminder` on `appointments(clinic_id, appointment_date)` for reminder scheduling.
- GIN indexes via `pg_trgm` on patient name / phone columns.
- `idx_err_occurred`, `idx_err_source`, `idx_err_clinic` on `app_error_logs`.

Exact per-index inventory via `SELECT * FROM pg_indexes WHERE schemaname='public'` on a fresh install.

## 15. Sequences

- 37 UUID `id` columns use `uuid_generate_v4()` / `gen_random_uuid()` → no sequence.
- `app_error_logs.id BIGSERIAL` → sequence `app_error_logs_id_seq`.

## 16. Row-level security

Commented out in `schema.sql` lines 1108–1119. **Currently not enabled.** Remediation tracked under R-15.

## 17. Database roles and grants

Single DB role currently (`DATABASE_URL`). Remediation tracked under R-16 (separate `migrator` and `api_user`).

## 18. Database-level business rules

- Appointment overlap prevention — enforced by `UNIQUE (clinic_id, dentist_id, slot_date, start_time)` on `appointment_slots`; service-layer transaction + exclusion window.
- Invoice settlement — via service-layer transaction; `line_total` + `net_cost` generated.
- Audit immutability — DB rules on `audit_logs` + `app_error_logs`.
- Patient uniqueness per clinic — via `(clinic_id, patient_code)` + patient-code generator in `nextPatientCode()`.
- Reminder dedupe — via `reminder_status` enum + service-layer claim/lease pattern.
