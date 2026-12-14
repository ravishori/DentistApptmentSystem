# DentalEase — Database Object Completion Matrix

| | |
|---|---|
| Document ID | DB-OBJ-COMPL-v1.0 |
| Date | 2026-11-29 |
| Role | **Permanent engineering control.** Tracks the lifecycle of every DentalEase database object from requirement → design → SQL → Prisma → validation → approval → migration. |
| Scope | Existing objects + proposed new objects (Rev 1.1 scope + Advanced Charting + reconciliation outcomes) |
| Governance | Update this matrix in the same change that adds, modifies, deprecates or removes any database object. Never mark an object MIGRATED on the basis of planned work; evidence must exist. |

Lifecycle: `REQUIREMENT_DEFINED` → `DESIGN_APPROVED` → `SQL_PREPARED` → `PRISMA_RECONCILED` → `VALIDATED` → `DBA_APPROVED` → `MIGRATED`. An object is considered production-ready only when **all** applicable stages are completed and supported by evidence.

Column definitions in task brief §2 above. Compressed column headings used in tables below: Obj ID · Module · Name · Type · Business Req · Dependencies · Design · SQL · Prisma · Validation · Approval · Migration · Evidence · Remarks.

---

## 1. Module summary dashboard

| Module | Required (approx) | Lifecycle complete | SQL prepared | Validated (disposable PG 18.6) | DBA approved | Migrated to production |
|---|---:|---:|---:|---:|---:|---:|
| Core platform / tenant | 6 | 2 | 2 | 2 | 0 | 0 |
| Clinic + staff | 7 | 7 | 7 | 7 (via PR #4 baseline) | 0 | 0 |
| Patients | 4 | 3 | 3 | 3 | 0 | 0 |
| Appointments | 8 (Rev 1.1) | 4 | 4 | 4 | 0 | 0 |
| Billing | 12 (Rev 1.1) | 6 | 6 | 6 | 0 | 0 |
| EHR | 8 | 7 | 7 | 7 | 0 | 0 |
| Documents | 2 | 2 | 2 | 2 | 0 | 0 |
| Clinical audit | 3 | 2 | 2 | 2 | 0 | 0 |
| Advanced Dental Charting | 9 | 0 (design only) | 0 | 0 | 0 | 0 |
| Treatment plan link | 1 | 0 | 0 | 0 | 0 | 0 |
| Recall / scheduling smart | 5+ | 0 | 0 | 0 | 0 | 0 |
| Inventory | 7+ | 0 | 0 | 0 | 0 | 0 |
| Analytics expansion | 2+ | 2 | 2 | 2 | 0 | 0 |
| AI assist | 3+ | 0 | 0 | 0 | 0 | 0 |

No invented percentages. "Required" counts tables + significant PG objects only (indexes + FKs counted separately below). Totals are owed to the per-row register; dashboard refreshed every time a row changes stage.

---

## 2. Register — existing objects (summary rows)

For each existing table / significant PG object, one row. Indexes and FK constraints are captured by aggregate in §3; individual indexes/FKs are tracked directly in the DDL files.

### 2.1 Clinic + tenant management

| Obj ID | Name | Type | Business req | Design | SQL | Prisma | Validation | Approval | Migration | Evidence | Remarks |
|---|---|---|---|---|---|---|---|---|---|---|---|
| OBJ-001 | `clinics` | Table | BR-SCP-010 multi-tenant foundation | ✓ | ✓ | ✓ | ✓ (disposable) | — | — | `schema.sql`; disposable PG 18.6 install | Rev 1.1 extensions pending (OBJ-101..OBJ-103). |
| OBJ-002 | `clinic_subscriptions` | Table | BR-SCP-001 billing lifecycle | ✓ | ✓ | ✓ | ✓ (disposable) | — | — | `schema.sql` | — |
| OBJ-003 | `plan_tier` | Enum | BR-SCP-001 | ✓ | ✓ | ✓ | ✓ (disposable) | — | — | `schema.sql` | — |
| OBJ-004 | `subscription_status` | Enum | BR-SCP-001 | ✓ | ✓ | ✓ | ✓ (disposable) | — | — | `schema.sql` | — |

### 2.2 Users / auth

| Obj ID | Name | Type | Business req | Design | SQL | Prisma | Validation | Approval | Migration | Evidence | Remarks |
|---|---|---|---|---|---|---|---|---|---|---|---|
| OBJ-010 | `users` | Table | BR-SCP-001 | ✓ | ✓ | ✓ | ✓ | — | — | `schema.sql` | Rev 1.1 `isClinicOwner` pending (OBJ-120). |
| OBJ-011 | `user_sessions` | Table | BR-SCP-001 (JWT refresh) | ✓ | ✓ | ✓ | ✓ | — | — | `schema.sql` | — |
| OBJ-012 | `user_role` | Enum | BR-SCP-001 | ✓ | ✓ | ✓ | ✓ | — | — | `schema.sql` | Rev 1.1 collapse of `clinic_admin` into `isClinicOwner` pending (BR-OPEN-011). |

### 2.3 Patients

| Obj ID | Name | Type | Design | SQL | Prisma | Validation | Approval | Migration | Remarks |
|---|---|---|---|---|---|---|---|---|---|
| OBJ-020 | `patients` | Table | ✓ | ✓ | ✓ | ✓ | — | — | — |
| OBJ-021 | `family_groups` | Table | ✓ | ✓ | ✓ | ✓ | — | — | — |
| OBJ-022 | `patient_family_members` | Table | ✓ | ✓ | ✓ | ✓ | — | — | — |
| OBJ-023 | `nextPatientCode()` | Function | ✓ | ✓ | n/a | ✓ | — | — | Race on `COUNT(*) + 1` (PFSR N-adjacent). |
| OBJ-024 | `patient_gender` | Enum | ✓ | ✓ | ✓ | ✓ | — | — | — |

### 2.4 Appointments

| Obj ID | Name | Type | Design | SQL | Prisma | Validation | Approval | Migration | Remarks |
|---|---|---|---|---|---|---|---|---|---|
| OBJ-030 | `appointment_slots` | Table | ✓ | ✓ (R-03 TEXT + H-1 CHECKs) | ✓ | ✓ | — | — | — |
| OBJ-031 | `appointments` | Table | ✓ | ✓ (R-03 TEXT + H-1 CHECKs) | ✓ | ✓ | — | — | — |
| OBJ-032 | `appointment_type` | Enum | ✓ | ✓ | ✓ | ✓ | — | — | — |
| OBJ-033 | `appointment_status` | Enum | ✓ | ✓ | ✓ | ✓ | — | — | — |
| OBJ-034 | `chairs` | Table | ✓ | ✓ | ✓ | ✓ | — | — | `color` nullability dispute (OWN-03). |
| OBJ-035 | `doctor_availabilities` | Table | ✓ | ✓ | ✓ | ✓ | — | — | — |
| OBJ-036 | `doctor_schedules` | Table | ✓ | ✓ | ✓ | ✓ | — | — | — |
| OBJ-037 | `schedule_override_type` | Enum | ✓ | ✓ | ✓ | ✓ | — | — | — |

### 2.5 Billing

| Obj ID | Name | Type | Design | SQL | Prisma | Validation | Approval | Migration | Remarks |
|---|---|---|---|---|---|---|---|---|---|
| OBJ-040 | `invoices` | Table | ✓ | ✓ | ✓ | ✓ | — | — | Rev 1.1 GST toggle pending (OBJ-101..103). Prisma `appointment_id` `@unique` disputes (OWN-05). |
| OBJ-041 | `invoice_items` | Table | ✓ | ✓ | Partial (generated `line_total` omitted) | ✓ | — | — | Generated column preserved (Cluster H). |
| OBJ-042 | `payments` | Table | ✓ | ✓ | ✓ | ✓ | — | — | `insurance` retained in enum; DTO excludes (PR #1). |
| OBJ-043 | `payment_method` | Enum | ✓ | ✓ | ✓ | ✓ | — | — | — |
| OBJ-044 | `payment_status` | Enum | ✓ | ✓ | ✓ | ✓ | — | — | — |
| OBJ-045 | `invoice_status` | Enum | ✓ | ✓ | ✓ | ✓ | — | — | — |
| OBJ-046 | `nextInvoiceNumber()` | Function | ✓ | ✓ | n/a | ✓ | — | — | Race on `COUNT(*)+1`. |
| OBJ-047 | `treatment_packages` (OOS v1.0) | Table | ✓ | ✓ | ✓ | ✓ | — | — | Owner disposition pending (PAC-SEC-017). |
| OBJ-048 | `treatment_package_items` (OOS) | Table | ✓ | ✓ | ✓ | ✓ | — | — | Same. |
| OBJ-049 | `package_enrollments` (OOS) | Table | ✓ | ✓ | ✓ | ✓ | — | — | Same. |
| OBJ-050 | `insurance_claims` (OOS) | Table | ✓ | ✓ | ✓ | ✓ | — | — | Same. |
| OBJ-051 | `insurance_claim_status` (OOS) | Enum | ✓ | ✓ | ✓ | ✓ | — | — | Same. |

### 2.6 EHR

| Obj ID | Name | Type | Design | SQL | Prisma | Validation | Approval | Migration | Remarks |
|---|---|---|---|---|---|---|---|---|---|
| OBJ-060 | `dental_charts` | Table | ✓ | ✓ | ✓ | ✓ | — | — | — |
| OBJ-061 | `teeth` | Table | ✓ | ✓ | ✓ | ✓ | — | — | FDI CHECK widens in Advanced Charting (OBJ-210). |
| OBJ-062 | `visits` | Table | ✓ | ✓ | ✓ | ✓ | — | — | — |
| OBJ-063 | `diagnoses` | Table | ✓ | ✓ | ✓ | ✓ | — | — | — |
| OBJ-064 | `visit_attachments` | Table | ✓ | ✓ | ✓ | ✓ | — | — | — |
| OBJ-065 | `prescriptions` | Table | ✓ | ✓ | ✓ | ✓ | — | — | — |
| OBJ-066 | `prescription_items` | Table | ✓ | ✓ | ✓ | ✓ | — | — | — |
| OBJ-067 | `prescription_templates` | Table | ✓ | ✓ | ✓ | ✓ | — | — | — |
| OBJ-068 | `tooth_condition` | Enum | ✓ | ✓ | ✓ | ✓ | — | — | — |
| OBJ-069 | `tooth_surface` | Enum | ✓ | ✓ | ✓ | ✓ | — | — | — |
| OBJ-070 | `procedures` | Table | ✓ | ✓ | ✓ | ✓ | — | — | — |
| OBJ-071 | `treatments` | Table | ✓ | ✓ | Partial (generated `line_total` omitted) | ✓ | — | — | Generated column preserved. |

### 2.7 Treatment plans

| Obj ID | Name | Type | Design | SQL | Prisma | Validation | Approval | Migration | Remarks |
|---|---|---|---|---|---|---|---|---|---|
| OBJ-080 | `treatment_plans` | Table | ✓ | ✓ | Partial (generated `net_cost`) | ✓ | — | — | Generated column preserved. |
| OBJ-081 | `treatment_plan_items` | Table | ✓ | ✓ | Partial (generated `line_total`) | ✓ | — | — | Generated column preserved. |
| OBJ-082 | `treatment_plan_status` | Enum | ✓ | ✓ | ✓ | ✓ | — | — | — |

### 2.8 Documents

| Obj ID | Name | Type | Design | SQL | Prisma | Validation | Approval | Migration | Remarks |
|---|---|---|---|---|---|---|---|---|---|
| OBJ-090 | `documents` | Table | ✓ | ✓ | ✓ | ✓ | — | — | — |
| OBJ-091 | `fn_search_documents` | Function | ✓ | ✓ | n/a | ✓ | — | — | Awaits S3 mock integration test (PFSR C5). |
| OBJ-092 | `fn_patient_storage_stats` | Function | ✓ | ✓ | n/a | ✓ | — | — | — |

### 2.9 Audit / observability

| Obj ID | Name | Type | Design | SQL | Prisma | Validation | Approval | Migration | Remarks |
|---|---|---|---|---|---|---|---|---|---|
| OBJ-095 | `audit_logs` | Table | ✓ | ✓ | ✓ | ✓ | — | — | D-AUDIT retention pending. |
| OBJ-096 | `audit_no_update`, `audit_no_delete` | Rules | ✓ | ✓ | n/a | ✓ | — | — | — |
| OBJ-097 | `app_error_logs` | Table | ✓ | ✓ (in `stored_procedures.sql`) | `@@ignore` | ✓ | — | — | — |
| OBJ-098 | `err_no_update`, `err_no_delete` | Rules | ✓ | ✓ | n/a | ✓ | — | — | — |
| OBJ-099 | `log_db_error()` | Function | ✓ | ✓ | n/a | ✓ | — | — | — |

### 2.10 Notifications / WhatsApp

| Obj ID | Name | Type | Design | SQL | Prisma | Validation | Approval | Migration | Remarks |
|---|---|---|---|---|---|---|---|---|---|
| OBJ-110 | `notifications` | Table | ✓ | ✓ | ✓ | ✓ | — | — | — |
| OBJ-111 | `notification_templates` | Table | ✓ | ✓ | ✓ | ✓ | — | — | — |
| OBJ-112 | `reminder_status` | Enum | ✓ | ✓ | ✓ | ✓ | — | — | `sent_48h` proposal unapproved. |
| OBJ-113 | `whatsapp_conversations` | Table | ✓ | ✓ | ✓ | ✓ | — | — | — |
| OBJ-114 | `whatsapp_messages` | Table | ✓ | ✓ | ✓ | ✓ | — | — | — |

### 2.11 Analytics

| Obj ID | Name | Type | Design | SQL | Prisma | Validation | Approval | Migration | Remarks |
|---|---|---|---|---|---|---|---|---|---|
| OBJ-120 | `mv_clinic_monthly_revenue` | Matview | ✓ | ✓ | n/a | ✓ | — | — | No app consumer (R-12 — drop or wire). |
| OBJ-121 | `mv_appointment_weekly` | Matview | ✓ | ✓ | n/a | ✓ | — | — | Same. |
| OBJ-122 | `refresh_monthly_revenue()` | Function | ✓ | ✓ | n/a | ✓ | — | — | — |
| OBJ-123 | `refresh_appointment_weekly()` | Function | ✓ | ✓ | n/a | ✓ | — | — | — |
| OBJ-124 | `fn_dashboard_stats()` | Function | ✓ | ✓ | n/a | ✓ | — | — | — |

### 2.12 Infrastructure

| Obj ID | Name | Type | Status |
|---|---|---|---|
| OBJ-130 | `uuid-ossp` | Extension | SQL ✓, Validated ✓ |
| OBJ-131 | `pg_trgm` | Extension | SQL ✓, Validated ✓ |
| OBJ-132 | `btree_gin` | Extension | SQL ✓, Validated ✓ |
| OBJ-133 | `pgcrypto` | Extension | SQL ✓, Validated ✓ |
| OBJ-134 | `update_updated_at_column()` | Function | SQL ✓, Validated ✓ |
| OBJ-135 | 28× `trg_<table>_updated_at` | Triggers | SQL ✓, Validated ✓ |
| OBJ-136 | `attach_updated_at(regclass)` | Procedure | SQL ✓, Validated ✓ |
| OBJ-137 | `encrypt_field(text)` / `decrypt_field(text)` | Functions | SQL ✓, Validated ✓ |
| OBJ-138 | `app_error_logs_id_seq` | Sequence (BIGSERIAL) | SQL ✓, Validated ✓ |

---

## 3. Register — proposed objects (Rev 1.1 + reconciliation)

### 3.1 Clinic / GST (Rev 1.1, PAC-SEC-015)

| Obj ID | Name | Type | Design | SQL | Prisma | Validation | Approval | Migration | Remarks |
|---|---|---|---|---|---|---|---|---|---|
| OBJ-200 | `clinics.gst_enabled BOOLEAN NOT NULL DEFAULT FALSE` | Column | ✓ (Decision Record B12) | Pending | Pending | — | — | — | Future migration. |
| OBJ-201 | `clinics.gst_number VARCHAR(15)` | Column | ✓ | Pending | Pending | — | — | — | Add GST-number format CHECK. |
| OBJ-202 | `clinics.gst_default_percent NUMERIC(5,2) DEFAULT 18.00` | Column | ✓ | Pending | Pending | — | — | — | — |
| OBJ-203 | `clinics.settings` default (reconciliation G-1) | Default | ✓ | Pending (ADJUST_PRISMA) | Pending | — | — | — | Add `@default("{}")` on Prisma. |

### 3.2 Users / roles (Rev 1.1, PAC-SEC-010)

| Obj ID | Name | Type | Design | SQL | Prisma | Validation | Approval | Migration | Remarks |
|---|---|---|---|---|---|---|---|---|---|
| OBJ-210 | `users.is_clinic_owner BOOLEAN NOT NULL DEFAULT FALSE` | Column | ✓ (Decision Record A2) | Pending | Pending | — | — | — | Needs BR-OPEN-011 plan. |

### 3.3 Appointments (Rev 1.1, PAC-SEC-011/012)

| Obj ID | Name | Type | Design | SQL | Prisma | Validation | Approval | Migration | Remarks |
|---|---|---|---|---|---|---|---|---|---|
| OBJ-220 | `appointments.approved_by_user_id UUID NULL REFERENCES users(id)` | Column | ✓ (Decision Record A5) | Pending | Pending | — | — | — | — |
| OBJ-221 | `appointments.approved_at TIMESTAMPTZ(6) NULL` | Column | ✓ | Pending | Pending | — | — | — | — |
| OBJ-222 | `appointments.pending_approval_expires_at TIMESTAMPTZ(6) NULL` | Column | ✓ | Pending | Pending | — | — | — | BR-OPEN-014 timeout value pending. |
| OBJ-223 | `appointment_source` (new enum: receptionist / whatsapp / dentist) | Enum | ✓ | Pending | Pending | — | — | — | — |
| OBJ-224 | `appointments.created_via appointment_source NOT NULL DEFAULT 'receptionist'` | Column | ✓ | Pending | Pending | — | — | — | — |
| OBJ-225 | `Appointment.slotId` uniqueness decision (OWN-04) | Decision | — | n/a | Pending (recommend remove `@unique`) | — | — | — | Business policy. |
| OBJ-226 | `Invoice.appointmentId` uniqueness decision (OWN-05) | Decision | — | n/a | Pending (recommend remove `@unique`) | — | — | — | Same. |

### 3.4 Billing (Rev 1.1, PAC-SEC-013/014/016)

| Obj ID | Name | Type | Design | SQL | Prisma | Validation | Approval | Migration | Remarks |
|---|---|---|---|---|---|---|---|---|---|
| OBJ-230 | `receipts` | Table | ✓ (Decision Record B13) | Pending | Pending | — | — | — | Columns: id, payment_id, clinic_id, receipt_number, issued_at, pdf_url; UNIQUE (clinic_id, receipt_number). |
| OBJ-231 | `nextReceiptNumber(clinic_id)` | Function | ✓ | Pending | n/a | — | — | — | — |
| OBJ-232 | `clinics.discount_cap_percent NUMERIC(5,2)` | Column | ✓ (Decision Record B14) | Pending | Pending | — | — | — | BR-OPEN-013 default value pending. |
| OBJ-233 | `clinics.discount_cap_fixed_inr NUMERIC(12,2)` | Column | ✓ | Pending | Pending | — | — | — | — |
| OBJ-234 | `clinics.discount_approval_required BOOLEAN NOT NULL DEFAULT FALSE` | Column | ✓ | Pending | Pending | — | — | — | — |
| OBJ-235 | `invoices.discount_approved_by_user_id UUID NULL` | Column | ✓ | Pending | Pending | — | — | — | — |
| OBJ-236 | `invoices.discount_approval_reason TEXT NULL` | Column | ✓ | Pending | Pending | — | — | — | — |
| OBJ-237 | Refund table OR `payments.refund_approved_by_dentist_id UUID NULL` + `payments.refund_approved_at TIMESTAMPTZ(6) NULL` | Table/Columns | ✓ (Decision Record B11) | Pending | Pending | — | — | — | Favour dedicated `refunds` table per BR-SCP-007a. |
| OBJ-238 | `invoices.invoice_date SET DEFAULT CURRENT_TIMESTAMP` (reconciliation G-2) | Default | ✗ Rejected | — | — | — | — | — | Do not apply (KEEP_EXISTING). |

### 3.5 EHR (Rev 1.1, PAC-SEC-018)

| Obj ID | Name | Type | Design | SQL | Prisma | Validation | Approval | Migration | Remarks |
|---|---|---|---|---|---|---|---|---|---|
| OBJ-240 | TreatmentSession entity OR extension of `appointments` | Table/Columns | ✓ (BR-OPEN-012) | Pending | Pending | — | — | — | Owner schema decision pending. |
| OBJ-241 | Invoice-anchor rule (no session ⇒ no invoice) | Constraint | ✓ | Pending | — | — | — | — | Trigger-based. |

### 3.6 Clinical audit expansion

| Obj ID | Name | Type | Design | SQL | Prisma | Validation | Approval | Migration | Remarks |
|---|---|---|---|---|---|---|---|---|---|
| OBJ-250 | `tooth_finding_audits` table + immutability rules | Table + Rules | ✓ (Advanced Charting) | Pending (migration folder `20261129000400_charting_audits` not created) | `@@ignore` design | — | — | — | Design only. |

### 3.7 Advanced Dental Charting (future)

| Obj ID | Name | Type | Design | SQL | Prisma | Validation | Approval | Migration | Remarks |
|---|---|---|---|---|---|---|---|---|---|
| OBJ-260 | `dentition_stage` enum | Enum | ✓ | Pending | Pending | — | — | — | Design in `CHARTING_DESIGN.md` §4.1. |
| OBJ-261 | `finding_origin` enum | Enum | ✓ | Pending | Pending | — | — | — | — |
| OBJ-262 | `finding_status` enum | Enum | ✓ | Pending | Pending | — | — | — | — |
| OBJ-263 | `finding_severity` enum | Enum | ✓ | Pending | Pending | — | — | — | — |
| OBJ-264 | `finding_change_kind` enum | Enum | ✓ | Pending | n/a (audit-only) | — | — | — | — |
| OBJ-265 | `teeth.dentition dentition_stage GENERATED` | Generated column | ✓ | Pending | `/// @ignore` on field | — | — | — | Prisma 5 compat caveat. |
| OBJ-266 | Widened `teeth.fdi_number` CHECK (exact permanent + deciduous set) | Constraint | ✓ | Pending | — | — | — | — | Replaces existing `BETWEEN 11 AND 48`. |
| OBJ-267 | `tooth_findings` table | Table | ✓ | Pending | Pending | — | — | — | — |
| OBJ-268 | Composite `@@unique([clinicId, id])` on `patients`, `teeth`, `dental_charts` | Constraints | ✓ | Pending | Pending | — | — | — | — |

### 3.8 Reconciliation decisions carried over

| Decision ID | Scope | Status |
|---|---|---|
| OWN-01 | `audit_logs.ip_address` widening | Pending owner decision |
| OWN-02 | `clinics.settings` default placement (Prisma vs DB) | Pending owner decision (recommend Prisma) |
| OWN-03 | `chairs.color` NOT NULL (recommend ADJUST_PRISMA) | Pending owner decision |
| OWN-04 | `appointments.slot_id` uniqueness (recommend 1:N) | Pending owner decision |
| OWN-05 | `invoices.appointment_id` uniqueness (recommend 1:N) | Pending owner decision |

### 3.9 Deferred modules — placeholders

| Obj ID | Scope | Status |
|---|---|---|
| OBJ-300..399 | Smart Appointment Scheduling schema | Not yet designed |
| OBJ-400..499 | Inventory module | Not yet designed |
| OBJ-500..599 | AI Dental Assistant schema | Not yet designed |

---

## 4. Maintenance rule

- This matrix is updated in the same change as any DB object add / modify / deprecate / remove.
- Every object row links back to the originating business requirement (BR-SCP-*, Decision Record, remediation ID, or feature design doc).
- Never mark `MIGRATION = ✓` before the migration has been applied on `dentalease_db` and the application has been smoke-tested.
- Preserve historical rows when objects are deprecated; add a "Deprecated" column entry, do not delete the row.
- Keep this matrix consistent with [`DATABASE_OBJECT_INVENTORY.md`](DATABASE_OBJECT_INVENTORY.md), [`DATABASE_MODULE_COMPLETION_MATRIX.md`](DATABASE_MODULE_COMPLETION_MATRIX.md), and the per-migration READMEs under `database/migrations/*/README.md`.
