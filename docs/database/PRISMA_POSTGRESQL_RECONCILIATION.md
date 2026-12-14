# DentalEase — Prisma ↔ PostgreSQL Reconciliation

| | |
|---|---|
| Document ID | PRISMA-PG-RECON-v1.0 |
| Date | 2026-11-29 |
| Scope | Disposition for every one of the 345 Prisma-drift operations captured in `database/migrations/00000000000000_init/drift.evidence.sql` |
| Status | Proposal — not approved, nothing executed |
| Dispositions used | KEEP_EXISTING · ADOPT_PRISMA · ADJUST_PRISMA · ADJUST_SQL · PRESERVE_POSTGRESQL_SPECIFIC · REMOVE_AFTER_DEPENDENCY_REVIEW · REQUIRE_OWNER_DECISION |

This document assigns a final disposition to each of the 345 drift operations. The per-operation detail (exact line in `drift.evidence.sql`, exact SQL, impact classification) was captured in [`PR4_DRIFT_OPERATION_REGISTER.md`](PR4_DRIFT_OPERATION_REGISTER.md); this document reads on top of that register and layers the disposition decision per operation.

---

## 1. Reconciliation framework

### 1.1 Disposition definitions

| Disposition | Meaning | Who decides |
|---|---|---|
| `KEEP_EXISTING` | DB stays as it is; Prisma's preferred change is **not applied**. | DBA |
| `ADOPT_PRISMA` | DB is changed to match Prisma's declared shape. | DBA + Owner (if behavioural) |
| `ADJUST_PRISMA` | Prisma schema is corrected to match the authoritative DB. | Engineering |
| `ADJUST_SQL` | DB SQL is corrected (not to match Prisma blindly, but to fix a genuine defect). | DBA |
| `PRESERVE_POSTGRESQL_SPECIFIC` | DB behaviour cannot be expressed in Prisma; keep the DB object, flag it with `/// @ignore` in the Prisma model (or omit field entirely). | Engineering |
| `REMOVE_AFTER_DEPENDENCY_REVIEW` | Object can be removed, but only after confirming no consumer depends on it. | DBA + Engineering |
| `REQUIRE_OWNER_DECISION` | Decision is a business-policy question, not a technical one. | Owner |

### 1.2 Where disposition is uniform, it is batched

The 345 operations split into **ten shape-clusters (A–J)**. Dispositions are assigned per cluster. Any per-row exceptions are documented inside the cluster entry.

---

## 2. Cluster A — Index renames (77 operations, Category 1)

**All 77 ALTER INDEX … RENAME operations.** Evidence: `drift.evidence.sql` lines 792–872 (sampled); full enumeration via `grep -nE "^ALTER INDEX" drift.evidence.sql`.

| Field | Decision |
|---|---|
| Exact SQL | `ALTER INDEX "<DBA name>" RENAME TO "<Prisma convention name>"` |
| Current behaviour | DBA-authored names describe purpose (`idx_apt_slots_clinic_chair_date`) and are referenced in monitoring, documentation, and operational run-books |
| Proposed behaviour | Rename to Prisma's auto-generated convention (`appointment_slots_clinic_id_chair_id_slot_date_idx`) — longer, less descriptive, machine-regular |
| Application dependency | None |
| Business impact | None |
| Data integrity impact | None |
| Locking / rewrite | Metadata-only; catalog ACCESS EXCLUSIVE briefly |
| Recommended design | Retain DBA names |
| **Disposition** | **KEEP_EXISTING** for all 77 |

Reason: cosmetic. Prisma `migrate deploy` applies tracked migrations only; the drift re-appears every `migrate diff` run but is never executed.

## 3. Cluster B — FK renames (181 operations, Category 1: 98 DROP + 83 ADD)

**All 98 `ALTER TABLE … DROP CONSTRAINT "<legacy_fk>"` + all 83 `ALTER TABLE … ADD CONSTRAINT "<prisma_fk>" FOREIGN KEY …` operations.** Evidence: `drift.evidence.sql` lines 185–520 (sampled).

| Field | Decision |
|---|---|
| Exact SQL | DROP + ADD CONSTRAINT pair per FK |
| Current behaviour | DBA-named FKs (`<table>_<col>_fkey`) with explicit `ON DELETE` semantics |
| Proposed behaviour | Prisma-convention names (`<table>_<col>_fkey` typically; occasionally differs). The 98/83 asymmetry reflects Prisma not re-emitting a few composite FKs we added manually |
| Application dependency | None |
| Business impact | None |
| Data integrity impact | None (relations preserved byte-for-byte) |
| Locking / rewrite | Metadata-only; FK drop and re-create briefly take ACCESS EXCLUSIVE on both ends |
| Recommended design | Retain DBA FK names |
| **Disposition** | **KEEP_EXISTING** for all 181 |

## 4. Cluster C — Type widening (15 operations, Category 2)

Evidence: `drift.evidence.sql` lines 339, 360, 361, 362, 374, 386, 399, 411, 433, 438, 451, 462, 468, 472, 477. Per-operation table is in [`PR4_DRIFT_OPERATION_REGISTER.md`](PR4_DRIFT_OPERATION_REGISTER.md) §Category 2.

### 4a — SMALLINT → INTEGER (9 ops): `tooth_fdi`, `invoice_items.quantity`, `notifications.retry_count`, `patients.age`, `procedures.duration_mins`, `teeth.fdi_number`, `treatment_plan_items.quantity`, `treatments.quantity`, `user_sessions.failed_login_count`

| Field | Decision |
|---|---|
| Exact SQL | `ALTER COLUMN "<col>" SET DATA TYPE INTEGER` |
| Current behaviour | SMALLINT (2 bytes) with DB CHECK constraints bounding range |
| Proposed behaviour | INTEGER (4 bytes); no CHECK change |
| Application dependency | Prisma Client maps both via `Int` — no code change |
| Business impact | None |
| Data integrity impact | None (widening) |
| Locking / rewrite | Physical table rewrite required (storage width changes); ACCESS EXCLUSIVE on target |
| **Disposition** | **KEEP_EXISTING** (all 9) |

Reason: no correctness or query-plan benefit from widening; SMALLINT storage is cheaper and all CHECK ranges fit.

### 4b — VARCHAR(n) → TEXT (6 ops): `audit_logs.ip_address`, `diagnoses.icd_code`, `diagnoses.severity`, `documents.mime_type`, `user_sessions.ip_address`, `visit_attachments.mime_type`

| Field | Decision |
|---|---|
| Exact SQL | `ALTER COLUMN "<col>" SET DATA TYPE TEXT` |
| Current behaviour | VARCHAR(n) with explicit length; DB CHECK preserved |
| Proposed behaviour | TEXT; CHECK preserved |
| Locking / rewrite | Binary-compatible in PG 12+ when the length CHECK is preserved — no rewrite; ACCESS EXCLUSIVE catalog update only |
| **Disposition** | **KEEP_EXISTING** for 5 operations · **REQUIRE_OWNER_DECISION** for `audit_logs.ip_address` (recommend widen to TEXT if IPv6 CIDR strings ever exceed VARCHAR limit — otherwise KEEP) |

## 5. Cluster D — DROP DEFAULT on `id` (36 operations, Category 3a)

**All 36 operations.** Evidence: `drift.evidence.sql` lines 332, 335, 342, 347, 350, 355, 359, 365, 369, 373, 379, 383, 385, 389, 393, 396, 402, 405, 408, 414, 418, 421, 425, 429, 437, 442, 445, 448, 454, 459, 466, 471, 476, 480, 484, 487.

| Field | Decision |
|---|---|
| Exact SQL | `ALTER TABLE "<table>" ALTER COLUMN "id" DROP DEFAULT` |
| Current behaviour | `id UUID DEFAULT uuid_generate_v4()` (or `gen_random_uuid()`); 36 PL/pgSQL functions and ops scripts omit `id` and rely on this default |
| Proposed behaviour | No DB-side default; Prisma Client generates UUIDs client-side via `@default(uuid())` |
| Application dependency | **Direct-SQL paths** in `stored_procedures.sql` (e.g. `book_appointment_atomic`, `log_db_error`) would fail NOT NULL if applied |
| Business impact | None |
| Data integrity impact | Would break direct-SQL inserts; Prisma Client inserts unaffected |
| Locking / rewrite | Metadata-only |
| **Disposition** | **KEEP_EXISTING** for all 36 |

Reason: belt-and-braces. Keeping the DB default costs nothing when Prisma Client always supplies the `id`, and protects direct-SQL paths.

## 6. Cluster E — DROP DEFAULT on `updated_at` (24 operations, Category 3b)

**All 24 operations.** Evidence: `drift.evidence.sql` lines 336, 344, 352, 356, 366, 370, 375, 384, 387, 391, 400, 403, 412, 416, 419, 423, 427, 431, 439, 446, 464, 473, 485, 488.

| Field | Decision |
|---|---|
| Exact SQL | `ALTER COLUMN "updated_at" DROP DEFAULT` |
| Current behaviour | `updated_at TIMESTAMPTZ DEFAULT NOW()`; plus BEFORE UPDATE trigger `update_updated_at_column()` keeps the column current on UPDATE |
| Proposed behaviour | No DB-side default; Prisma `@updatedAt` is client-maintained on Prisma writes only |
| Application dependency | Direct-SQL INSERTs that omit `updated_at` would receive NULL (the trigger only fires on UPDATE) |
| Locking / rewrite | Metadata-only |
| **Disposition** | **KEEP_EXISTING** for all 24 |

Reason: same as Cluster D. The DB default is a correctness-protecting superset.

## 7. Cluster F — DROP DEFAULT on other columns (4 operations, Category 3c)

| Op | Line | Column | Current default | Disposition |
|---|---:|---|---|---|
| F-1 | 424 | `items` (JSONB column on `procedures` or `treatment_plan_items`) | `'[]'` or `'{}'` | **KEEP_EXISTING** — removes a benign empty-collection default |
| F-2 | 452 | `treatment_plan_items.unit_price` | numeric default (likely `0.00`) | **KEEP_EXISTING** |
| F-3 | 463 | `treatments.unit_price` | numeric default | **KEEP_EXISTING** |
| F-4 | 481 | `visits.visit_date` | `CURRENT_DATE` | **KEEP_EXISTING** |

Reason: same as Cluster D/E.

## 8. Cluster G — SET DEFAULT (2 operations, Category 3d)

| Op | Line | Change | Disposition |
|---|---:|---|---|
| G-1 | 351 | `clinics.settings SET DEFAULT '{}'` | **ADJUST_PRISMA** (already proposed in Rev 2 draft): add `@default("{}")` on the Prisma side so both agree. Cheap alignment. Or **ADJUST_SQL** to ADD the default on the DB side — either works. |
| G-2 | 390 | `invoices.invoice_date SET DEFAULT CURRENT_TIMESTAMP` | **KEEP_EXISTING** (do not apply) — adding a CURRENT_TIMESTAMP default would silently date-stamp back-dated invoices created via admin scripts. Invoice date must remain explicit. |

Owner should sign off G-1's direction (Prisma side vs DB side). G-2 is a technical hard no.

## 9. Cluster H — DROP COLUMN on generated cost columns (3 operations, Category 4)

Evidence: `drift.evidence.sql` lines 449 (`treatment_plan_items.line_total`), 455 (`treatment_plans.net_cost`), 460 (`treatments.line_total`).

| Field | Decision |
|---|---|
| Exact SQL | `ALTER TABLE "<table>" DROP COLUMN "<col>"` |
| Current behaviour | `GENERATED ALWAYS AS (…) STORED` — PG computes on write, persists on disk, reads are cheap |
| Proposed behaviour | Drop the column; recompute in application for every read |
| Application dependency | Reporting SQL (dashboard aggregation, monthly-revenue matview) reads these columns. `schema.prisma:668` carries explicit comment: "netCost is a generated column in SQL; recompute in app or use raw query" |
| Business impact | Reports break or require rewrite |
| Data integrity impact | Loss of financial correctness guarantee |
| Locking / rewrite | DROP COLUMN requires ACCESS EXCLUSIVE; data dropped |
| **Disposition** | **PRESERVE_POSTGRESQL_SPECIFIC** for all 3. Future task: either (a) add a Prisma schema view / raw-query helper that exposes the columns read-only, or (b) omit the fields from the Prisma model entirely and keep DB-only. Prisma 6 may add first-class generated-column support; evaluate then. |

Reason: Prisma 5 cannot express `GENERATED ALWAYS AS`; the limitation is Prisma's, not the schema's.

## 10. Cluster I — DROP NOT NULL on `chairs.color` (1 operation, Category 4)

Evidence: `drift.evidence.sql` line 343.

| Field | Decision |
|---|---|
| Current behaviour | DB has `color TEXT NOT NULL`; UI assumes a non-null colour for the chair chip |
| Proposed behaviour | Allow NULL colour |
| Business question | Is a "no colour" chair a valid business state? If no → tighten Prisma schema to `color String` (non-optional). If yes → tighten the UI to render a fallback swatch for NULL. |
| **Disposition** | **REQUIRE_OWNER_DECISION** (recommend `ADJUST_PRISMA` to `color String` — small change, matches the current DB + UI contract) |

## 11. Cluster J — CREATE UNIQUE INDEX (2 operations, Category 5)

Evidence: `drift.evidence.sql` lines 495 (`appointments.slot_id`), 513 (`invoices.appointment_id`).

| Field | Decision |
|---|---|
| Current behaviour | DB allows multiple rows pointing at the same slot / appointment (supports cancel-and-rebook / void-and-reissue audit pairs) |
| Proposed behaviour | Enforce 1:1 (one appointment per slot, one invoice per appointment) |
| Application dependency | `rescheduled_from_id` and audit trails rely on the many-to-one relationship |
| Business impact | Applying would fail if any slot has > 1 appointment today; permanently forbids cancel-and-rebook |
| **Disposition** | **REQUIRE_OWNER_DECISION** (recommend `ADJUST_PRISMA` — remove `@unique` on both fields; the business model is 1:N with audit history, not 1:1). |

## 12. Summary table

| Cluster | Operations | Disposition |
|---|---:|---|
| A — Index renames | 77 | KEEP_EXISTING (all) |
| B — FK renames | 181 | KEEP_EXISTING (all) |
| C — Type widening | 15 | KEEP_EXISTING (14) + REQUIRE_OWNER_DECISION (1) |
| D — DROP DEFAULT on `id` | 36 | KEEP_EXISTING (all) |
| E — DROP DEFAULT on `updated_at` | 24 | KEEP_EXISTING (all) |
| F — DROP DEFAULT on other cols | 4 | KEEP_EXISTING (all) |
| G — SET DEFAULT | 2 | ADJUST_PRISMA (1) + KEEP_EXISTING (1) |
| H — DROP generated columns | 3 | PRESERVE_POSTGRESQL_SPECIFIC (all) |
| I — DROP NOT NULL `chairs.color` | 1 | REQUIRE_OWNER_DECISION (recommend ADJUST_PRISMA) |
| J — CREATE UNIQUE INDEX | 2 | REQUIRE_OWNER_DECISION (recommend ADJUST_PRISMA) |
| **Total** | **345** | |

Outcome: **342 operations get `KEEP_EXISTING`, `PRESERVE_POSTGRESQL_SPECIFIC`, or `ADJUST_PRISMA`** — none execute against the DB. **3 operations (type widening in C, SET DEFAULT in G) + `chairs.color` + 2 uniqueness indexes = 4 operations require owner decisions**, of which 3 are small Prisma-side adjustments.

## 13. Unresolved owner decisions

| # | Decision | Default recommendation |
|---|---|---|
| OWN-01 | Widen `audit_logs.ip_address` from VARCHAR(n) to TEXT (future-proof for CIDR)? | Yes if IPv6 CIDR strings approach VARCHAR limit; otherwise KEEP |
| OWN-02 | `clinics.settings` default — DB-side `'{}'` or Prisma-side `@default("{}")`? | Prisma-side (cheaper alignment) |
| OWN-03 | `chairs.color` — tighten Prisma to `color String` (non-optional)? | Yes |
| OWN-04 | `appointments.slot_id` — 1:1 or 1:N? | 1:N (remove Prisma `@unique`) |
| OWN-05 | `invoices.appointment_id` — 1:1 or 1:N? | 1:N (remove Prisma `@unique`) |

## 14. Implementation footprint

If all recommendations above are approved:

- **SQL changes**: none (every DB-side change is `KEEP_EXISTING` or `PRESERVE_POSTGRESQL_SPECIFIC`).
- **Prisma schema changes** (deferred to a follow-up PR):
  - `Clinic.settings Json @default("{}")` (G-1).
  - `Chair.color String` (remove optional) (I).
  - Remove `@unique` from `Appointment.slotId` and `Invoice.appointmentId` (J).
  - Optional: remove `netCost`, `lineTotal` fields from the Prisma model or mark them `/// @ignore` (H).
- **Drift reduction (projection, UNVERIFIED)**: if the Prisma-side alignments are applied, roughly 258 (A) + 181 (B) + 15 (C) + 64 (D+E+F) + 3 (H) ≈ 521 of the 1021 lines *would* disappear from future `migrate diff` outputs. **This is a paper projection**, not a measurement. The actual reduction depends on how Prisma emits the diff after the Prisma-schema edits land and must be demonstrated by regenerating `drift.evidence.sql` on a fresh disposable PG 18.6 cluster after each Prisma change. Do not quote the 521-line figure as evidence until that experiment is recorded.

## 15. Non-goals

This document does not propose:

- Changes to Prisma schema in this PR (follow-up PR needed, author `AGENTS.md` §6 compliant migrations).
- Changes to `database/schema.sql` or the baseline migration.
- Execution of any SQL against any database.
- A new `drift.evidence.sql` capture (the current one is byte-identical to a fresh re-capture and remains valid evidence).

All disposition entries above are permissions, not commitments.
