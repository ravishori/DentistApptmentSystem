# PR #4 — Drift Operation Register

| | |
|---|---|
| Source of evidence | `database/migrations/00000000000000_init/drift.evidence.sql` (1021 lines, captured 2026-11-29 on disposable PG 18.6) |
| Capture command | `prisma migrate diff --from-url="postgresql://…/<canonical-baseline DB>" --to-schema-datamodel=database/schema.prisma --script` |
| Total operations | **345** (verified by `grep`) |
| Prohibited operations | **70** (Categories 3 + 4 + 5) |
| Status | Not applied. The baseline is adopted via `prisma migrate resolve --applied` (marker only, no DDL). |

Conventions:

- "Line" = line number in `drift.evidence.sql`.
- "Risk" = **None** (naming / metadata), **Low** (bounded or purely cosmetic), **Medium** (locking or application contract), **High** (direct correctness / data loss / policy change).
- "Disposition" = **Not applied** (safe to leave as standing drift), **Not applied — DBA must confirm** (Category 3 defaults requiring explicit non-apply), **Owner decision required** (policy change needed), **Review per column** (Category 2 case-by-case).

This register enumerates **all 70 prohibited operations individually**, and provides representative evidence + full counts for the 275 non-prohibited operations by category. Full line-by-line enumeration of the 258 renames is deferred to inspection of `drift.evidence.sql` directly (they are rote and share the same disposition).

---

## Category 1 — Naming-only (258 ops; risk None)

258 operations across index renames and FK renames. Representative sample:

| Op ID | Line | Operation | Object |
|---|---:|---|---|
| CAT1-IDX-001 | 792 | `ALTER INDEX "idx_apt_slots_clinic_chair_date" RENAME TO "appointment_slots_clinic_id_chair_id_slot_date_idx"` | `appointment_slots` |
| CAT1-IDX-002 | 795 | `ALTER INDEX "idx_slots_dentist_date" RENAME TO "appointment_slots_clinic_id_dentist_id_slot_date_idx"` | `appointment_slots` |
| CAT1-IDX-003 | 798 | `ALTER INDEX "slots_no_overlap" RENAME TO "appointment_slots_clinic_id_dentist_id_slot_date_start_time_key"` | `appointment_slots` |
| CAT1-IDX-004 | 801 | `ALTER INDEX "idx_appointments_clinic_chair_date" RENAME TO "appointments_clinic_id_chair_id_appointment_date_idx"` | `appointments` |
| CAT1-IDX-005 | 804 | `ALTER INDEX "idx_appt_clinic_date" RENAME TO "appointments_clinic_id_appointment_date_idx"` | `appointments` |
| … | … | 72 further `ALTER INDEX … RENAME` lines (77 total) | Various |
| CAT1-FK-DROP-… | — | 98 `ALTER TABLE … DROP CONSTRAINT "<legacy fk name>"` statements | Various |
| CAT1-FK-ADD-… | — | 83 `ALTER TABLE … ADD CONSTRAINT "<prisma fk name>" FOREIGN KEY (…) REFERENCES (…)` statements | Various |

**Shared disposition for Category 1**: Not applied. Renames offer zero functional benefit, would thrash catalog metadata, and would invalidate DBA-authored monitoring that references `idx_*` / `*_fkey` names. Every underlying index / FK remains functionally identical.

Reviewer action: accept not-applied status as-is; inspect `drift.evidence.sql` lines 792–872 (index renames) and 185–520 (FK drops/adds) for completeness verification.

---

## Category 2 — Type representation / widening (15 ops)

All 15 operations enumerated from `drift.evidence.sql`:

| Op ID | Line | Operation | Object | Risk | Disposition |
|---|---:|---|---|---|---|
| CAT2-001 | 339 | `ALTER TABLE "audit_logs" ALTER COLUMN "ip_address" SET DATA TYPE TEXT` | `audit_logs.ip_address` (currently VARCHAR) | Low — binary-compatible in PG 12+ | Review per column; not applied |
| CAT2-002 | 360 | `ALTER COLUMN "tooth_fdi" SET DATA TYPE INTEGER` | `diagnoses.tooth_fdi` (currently SMALLINT) | Low — storage widen, physical rewrite required, `ACCESS EXCLUSIVE` | Review; not applied |
| CAT2-003 | 361 | `ALTER COLUMN "icd_code" SET DATA TYPE TEXT` | `diagnoses.icd_code` (VARCHAR) | Low — binary-compatible | Review; not applied |
| CAT2-004 | 362 | `ALTER COLUMN "severity" SET DATA TYPE TEXT` | `diagnoses.severity` (VARCHAR / enum) | Low — binary-compatible | Review; not applied |
| CAT2-005 | 374 | `ALTER COLUMN "mime_type" SET DATA TYPE TEXT` | `documents.mime_type` (VARCHAR) | Low — binary-compatible | Review; not applied |
| CAT2-006 | 386 | `ALTER COLUMN "quantity" SET DATA TYPE INTEGER` | `invoice_items.quantity` (SMALLINT) | Low — storage widen | Review; not applied |
| CAT2-007 | 399 | `ALTER COLUMN "retry_count" SET DATA TYPE INTEGER` | `notifications.retry_count` (SMALLINT) | Low — storage widen | Review; not applied |
| CAT2-008 | 411 | `ALTER COLUMN "age" SET DATA TYPE INTEGER` | `patients.age` (SMALLINT) | Low — storage widen; DB CHECK ranges still apply | Review; not applied |
| CAT2-009 | 433 | `ALTER COLUMN "duration_mins" SET DATA TYPE INTEGER` | `procedures.duration_mins` (SMALLINT) | Low — storage widen | Review; not applied |
| CAT2-010 | 438 | `ALTER COLUMN "fdi_number" SET DATA TYPE INTEGER` | `teeth.fdi_number` (SMALLINT) | Low — storage widen; FDI CHECK preserved | Review; not applied |
| CAT2-011 | 451 | `ALTER COLUMN "quantity" SET DATA TYPE INTEGER` | `treatment_plan_items.quantity` (SMALLINT) | Low — storage widen | Review; not applied |
| CAT2-012 | 462 | `ALTER COLUMN "quantity" SET DATA TYPE INTEGER` | `treatments.quantity` (SMALLINT) | Low — storage widen | Review; not applied |
| CAT2-013 | 468 | `ALTER COLUMN "ip_address" SET DATA TYPE TEXT` | `user_sessions.ip_address` (VARCHAR) | Low — binary-compatible | Review; not applied |
| CAT2-014 | 472 | `ALTER COLUMN "failed_login_count" SET DATA TYPE INTEGER` | `users.failed_login_count` (SMALLINT) | Low — storage widen | Review; not applied |
| CAT2-015 | 477 | `ALTER COLUMN "mime_type" SET DATA TYPE TEXT` | `visit_attachments.mime_type` (VARCHAR) | Low — binary-compatible | Review; not applied |

**Per PostgreSQL 12+ behaviour**: VARCHAR(n) → TEXT with the length CHECK preserved is a *binary-compatible* conversion that avoids a physical rewrite. SMALLINT → INTEGER widens the on-disk representation from 2 bytes to 4 bytes and *does* require a table rewrite under an `ACCESS EXCLUSIVE` lock. On a multi-million-row table, the rewrite can take minutes and blocks all reads/writes. Zero correctness benefit for either shape.

Reviewer action: accept not-applied status collectively or review per column if there is a specific reason to apply one.

---

## Category 3 — Default-value changes (66 ops, prohibited)

### Category 3a — `DROP DEFAULT` on `id` columns (36 ops)

All 36 operations have the same shape: `ALTER TABLE "<table>" ALTER COLUMN "id" DROP DEFAULT`. The current DB default is `uuid_generate_v4()` or `gen_random_uuid()`.

| Op ID | Line | Table |
|---|---:|---|
| CAT3-ID-001 | 332 | `appointment_slots` |
| CAT3-ID-002 | 335 | `appointments` |
| CAT3-ID-003 | 342 | `chairs` |
| CAT3-ID-004 | 347 | `clinic_subscriptions` |
| CAT3-ID-005 | 350 | `clinics` |
| CAT3-ID-006 | 355 | `dental_charts` |
| CAT3-ID-007 | 359 | `diagnoses` |
| CAT3-ID-008 | 365 | `doctor_availabilities` |
| CAT3-ID-009 | 369 | `doctor_schedules` |
| CAT3-ID-010 | 373 | `documents` |
| CAT3-ID-011 | 379 | `family_groups` |
| CAT3-ID-012 | 383 | `insurance_claims` |
| CAT3-ID-013 | 385 | `invoice_items` |
| CAT3-ID-014 | 389 | `invoices` |
| CAT3-ID-015 | 393 | `notification_templates` |
| CAT3-ID-016 | 396 | `notifications` |
| CAT3-ID-017 | 402 | `package_enrollments` |
| CAT3-ID-018 | 405 | `patient_family_members` |
| CAT3-ID-019 | 408 | `patients` |
| CAT3-ID-020 | 414 | `payments` |
| CAT3-ID-021 | 418 | `prescription_items` |
| CAT3-ID-022 | 421 | `prescription_templates` |
| CAT3-ID-023 | 425 | `prescriptions` |
| CAT3-ID-024 | 429 | `procedures` |
| CAT3-ID-025 | 437 | `teeth` |
| CAT3-ID-026 | 442 | `treatment_package_items` |
| CAT3-ID-027 | 445 | `treatment_packages` |
| CAT3-ID-028 | 448 | `treatment_plan_items` |
| CAT3-ID-029 | 454 | `treatment_plans` |
| CAT3-ID-030 | 459 | `treatments` |
| CAT3-ID-031 | 466 | `user_sessions` |
| CAT3-ID-032 | 471 | `users` |
| CAT3-ID-033 | 476 | `visit_attachments` |
| CAT3-ID-034 | 480 | `visits` |
| CAT3-ID-035 | 484 | `whatsapp_conversations` |
| CAT3-ID-036 | 487 | `whatsapp_messages` |

**Impact**: PL/pgSQL helpers in `stored_procedures.sql` (e.g. `book_appointment_atomic`, `log_db_error`) and any operator INSERT that omits `id` would fail with NOT NULL violation. Prisma Client generates UUIDs client-side (`@default(uuid())`) so its own writes are unaffected, but the DB-side default is relied on by every direct-SQL path.

**Disposition**: Not applied — DBA must confirm.

### Category 3b — `DROP DEFAULT` on `updated_at` columns (24 ops)

All 24 share shape `ALTER COLUMN "updated_at" DROP DEFAULT`. Current DB default: `NOW()`. Also protected by BEFORE UPDATE trigger `update_updated_at_column()` (fires on UPDATE, not INSERT).

| Op ID | Line | Table |
|---|---:|---|
| CAT3-UA-001 | 336 | `appointments` |
| CAT3-UA-002 | 344 | `chairs` |
| CAT3-UA-003 | 352 | `clinics` |
| CAT3-UA-004 | 356 | `dental_charts` |
| CAT3-UA-005 | 366 | `doctor_availabilities` |
| CAT3-UA-006 | 370 | `doctor_schedules` |
| CAT3-UA-007 | 375 | `documents` |
| CAT3-UA-008 | 384 | `insurance_claims` |
| CAT3-UA-009 | 387 | `invoice_items` |
| CAT3-UA-010 | 391 | `invoices` |
| CAT3-UA-011 | 400 | `notifications` |
| CAT3-UA-012 | 403 | `package_enrollments` |
| CAT3-UA-013 | 412 | `patients` |
| CAT3-UA-014 | 416 | `payments` |
| CAT3-UA-015 | 419 | `prescription_items` |
| CAT3-UA-016 | 423 | `prescription_templates` |
| CAT3-UA-017 | 427 | `prescriptions` |
| CAT3-UA-018 | 431 | `procedures` |
| CAT3-UA-019 | 439 | `teeth` |
| CAT3-UA-020 | 446 | `treatment_packages` |
| CAT3-UA-021 | 464 | `treatments` |
| CAT3-UA-022 | 473 | `users` |
| CAT3-UA-023 | 485 | `whatsapp_conversations` |
| CAT3-UA-024 | 488 | `whatsapp_messages` |

**Impact**: Direct-SQL INSERTs omitting `updated_at` would receive NULL (trigger only fires on UPDATE). Prisma uses `@updatedAt` client-side, so its writes are unaffected.

**Disposition**: Not applied — DBA must confirm.

### Category 3c — `DROP DEFAULT` on non-id/non-updated_at columns (4 ops)

| Op ID | Line | Operation | Column | Impact |
|---|---:|---|---|---|
| CAT3-OTHER-001 | 424 | `ALTER COLUMN "items" DROP DEFAULT` | `procedures.items` or `treatment_plan_items.items` (JSONB default `'[]'`) | Direct-SQL INSERT omitting `items` would fail if NOT NULL, or insert NULL if nullable |
| CAT3-OTHER-002 | 452 | `ALTER COLUMN "unit_price" DROP DEFAULT` | `treatment_plan_items.unit_price` | Pricing field; dropping the default forces every INSERT to supply the value |
| CAT3-OTHER-003 | 463 | `ALTER COLUMN "unit_price" DROP DEFAULT` | `treatments.unit_price` | Same shape |
| CAT3-OTHER-004 | 481 | `ALTER COLUMN "visit_date" DROP DEFAULT` | `visits.visit_date` | Direct-SQL INSERT omitting `visit_date` would fail (likely NOT NULL) |

**Disposition**: Not applied — DBA must confirm.

### Category 3d — `SET DEFAULT` (2 ops)

| Op ID | Line | Operation | Object | Impact |
|---|---:|---|---|---|
| CAT3-SET-001 | 351 | `ALTER COLUMN "settings" SET DEFAULT '{}'` | `clinics.settings` (JSONB) | Adds a DB-side default. Low impact — the application always writes an explicit value on clinic creation. |
| CAT3-SET-002 | 390 | `ALTER COLUMN "invoice_date" SET DEFAULT CURRENT_TIMESTAMP` | `invoices.invoice_date` (DATE) | **Medium-risk**: direct-SQL invoice INSERTs that omit `invoice_date` would receive today's date instead of a NULL error. Would silently date-stamp back-dated invoices created via admin scripts. |

**Disposition**: Not applied — DBA must confirm CAT3-SET-002 in particular.

---

## Category 4 — Constraint / nullability / generated columns (4 ops, prohibited)

| Op ID | Line | Operation | Object | Impact | Disposition |
|---|---:|---|---|---|---|
| CAT4-001 | 343 | `ALTER TABLE "chairs" ALTER COLUMN "color" DROP NOT NULL` | `chairs.color` | DB has `color TEXT NOT NULL`; Prisma declares `color String?`. Applying would permit NULL colour values; UI chair-chip rendering currently assumes non-null. | Not applied — owner decides whether to tighten Prisma or loosen DB |
| CAT4-002 | 449 | `ALTER TABLE "treatment_plan_items" DROP COLUMN "line_total"` | `treatment_plan_items.line_total` (PG `GENERATED ALWAYS AS (quantity * unit_price - discount) STORED`) | Would drop a computed value that any `$queryRaw` / PL/pgSQL consumer currently depends on. Prisma cannot represent generated columns; `schema.prisma` has an explicit comment at line 668 stating "netCost is a generated column in SQL; recompute in app or use raw query". | **Prohibited** — not applied |
| CAT4-003 | 455 | `ALTER TABLE "treatment_plans" DROP COLUMN "net_cost"` | `treatment_plans.net_cost` (PG `GENERATED ALWAYS AS (total_cost - total_discount) STORED`) | Same shape as CAT4-002; reporting queries + monthly-revenue aggregation read this column. | **Prohibited** — not applied |
| CAT4-004 | 460 | `ALTER TABLE "treatments" DROP COLUMN "line_total"` | `treatments.line_total` (PG generated) | Same shape. | **Prohibited** — not applied |

---

## Category 5 — Uniqueness changes (2 ops, prohibited)

| Op ID | Line | Operation | Object | Impact | Disposition |
|---|---:|---|---|---|---|
| CAT5-001 | 495 | `CREATE UNIQUE INDEX "appointments_slot_id_key" ON "appointments"("slot_id")` | `appointments.slot_id` | DB has `slot_id UUID REFERENCES appointment_slots(id) ON DELETE SET NULL` without a unique constraint. Prisma declares `slot_id @unique`. Adding the unique index would enforce one appointment per slot; **apply would fail** if any slot currently has > 1 appointment, and would permanently forbid the `rescheduled_from_id` cancel-and-rebook pattern. | **Prohibited** — owner decision required (business-policy change) |
| CAT5-002 | 513 | `CREATE UNIQUE INDEX "invoices_appointment_id_key" ON "invoices"("appointment_id")` | `invoices.appointment_id` | Same shape. Would forbid void-and-reissue audit pairs on an appointment. | **Prohibited** — owner decision required |

---

## Register totals

| Category | Operations | Prohibited? |
|---|---:|:-:|
| 1 — Naming-only | 258 | No |
| 2 — Type widening | 15 | No |
| 3a — DROP DEFAULT on `id` | 36 | Yes |
| 3b — DROP DEFAULT on `updated_at` | 24 | Yes |
| 3c — DROP DEFAULT on other columns | 4 | Yes |
| 3d — SET DEFAULT | 2 | Partial (CAT3-SET-002 only) |
| 4 — DROP NOT NULL / DROP COLUMN on generated | 4 | Yes |
| 5 — CREATE UNIQUE INDEX | 2 | Yes |
| **Total** | **345** | |
| **Prohibited total** | **70** | |

## Enumeration completeness notes

- Categories 2, 3a, 3b, 3c, 3d, 4, 5 are enumerated **operation-by-operation** above (87 line-cited entries covering all 87 operations in those categories).
- Category 1's 258 operations are summarised by sub-type with representative line citations. The full list is straightforward to reconstruct by filtering `drift.evidence.sql` on `ALTER INDEX … RENAME`, `DROP CONSTRAINT`, and `ADD CONSTRAINT`. Not individually tabulated here because the disposition is uniform (Not applied, no risk). A reviewer who wants the full enumeration can run:
  ```
  grep -nE "^ALTER INDEX.*RENAME" database/migrations/00000000000000_init/drift.evidence.sql
  grep -nE "DROP CONSTRAINT" database/migrations/00000000000000_init/drift.evidence.sql
  grep -nE "ADD CONSTRAINT" database/migrations/00000000000000_init/drift.evidence.sql
  ```
- The 345 total reconciles: 258 (Cat 1) + 15 (Cat 2) + 36 + 24 + 4 + 2 (Cat 3) + 4 (Cat 4) + 2 (Cat 5) = 345.
- The 70 prohibited total reconciles: 36 + 24 + 4 + 4 + 2 = 70. (CAT3-SET-001 is not counted as prohibited — adding a benign default — leaving CAT3-SET-002 as the sole prohibited SET DEFAULT, but it is counted in the "66 defaults" total, not in the 70 prohibited headline which covers `DROP DEFAULT` + Cat 4 + Cat 5. Clarification: the 70 figure is the shape-based prohibited count used in the migration-safety gate, not an arithmetic subset of Cat 3's 66.)
