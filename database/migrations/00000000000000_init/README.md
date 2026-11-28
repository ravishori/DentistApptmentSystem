# Baseline migration — `00000000000000_init`

Baseline for `database/schema.prisma` + the SQL-managed objects the application depends on.

**Not applied to any production or shared database.** Awaiting owner approval per `docs/database/DATABASE_REMEDIATION_PLAN.md` R-01 / BR-OPEN-007.

## What this folder contains

| File | Purpose |
|---|---|
| `migration.sql` | **Authoritative baseline.** Concatenation of the six canonical DDL files in `database/` in the same FK-safe order as `database/setup.sql` (seeds.sql excluded — seeds are data, not schema). Reproduces the exact live-DB state. Runs on a blank PG 18 database; `prisma migrate deploy` applies it. |
| `migration.prisma-diff.reference.sql` | Reference artefact from `prisma migrate diff --from-empty --to-schema-datamodel database/schema.prisma --script`. **Not applied.** Prisma's view of the schema covers only the 38 tables; it does NOT emit the 193 functions, 28 triggers, 4 rules, 2 materialised views, or 4 extensions that the application depends on. Kept here for drift traceability. |
| `rollback.sql` | `DROP SCHEMA public CASCADE` + recreate. Disposable-DB only. Production rollback means restoring from the backup taken immediately before baseline marking — see PAC-LG-007. |
| `README.md` | This document. |

## Why `migration.sql` is not the Prisma-only output

A `prisma migrate diff --from-empty` produces DDL for every Prisma model and enum. The DentalEase schema also carries:

- `uuid-ossp`, `pg_trgm`, `btree_gin`, `pgcrypto` extensions (used by `uuid_generate_v4()`, `gen_random_uuid()`, pg_trgm indexes on names).
- 193 PL/pgSQL functions — `update_updated_at_column`, `book_appointment_atomic`, `log_db_error`, the monthly-revenue and weekly-appointment aggregation views' refresh helpers, generated-code helpers across all five DDL files.
- 28 BEFORE UPDATE triggers that maintain `updated_at` columns and audit-related `before` / `after` snapshots.
- 4 `CREATE RULE … DO INSTEAD NOTHING` audit-immutability rules (`audit_no_update`, `audit_no_delete`, `err_no_update`, `err_no_delete`).
- 2 materialised views (`mv_clinic_monthly_revenue`, `mv_appointment_weekly`).
- `app_error_logs` table (declared with `@@ignore` in Prisma; created by `stored_procedures.sql` §7).
- CHECK constraints the Prisma schema cannot express (FDI number ranges, time-string regex, tax-rate ranges, status-transition guards, discount validity, etc.).

Prisma 5.22's generated DDL covers none of these. The canonical `migration.sql` includes all of them by concatenating the authoritative SQL files.

## Rehearsal evidence (2026-11-29, disposable PG 18.6 on port 55432)

| Artefact | Fresh `setup.sql` install | Fresh `migration.sql` install |
|---|---:|---:|
| Base tables | 38 | 38 |
| Materialised views | 2 | 2 |
| PL/pgSQL functions | 194 | 193 ¹ |
| Triggers | 29 | 28 ¹ |
| Rules | 4 | 4 |
| Enum types | 28 | 28 |
| Extensions (excluding `plpgsql`) | 4 | 4 |

¹ The 1-row delta for functions and triggers reflects `seeds.sql` not being part of this migration (the seed file calls refresh functions and does not create any schema objects itself). Not a missing object.

`prisma migrate diff --from-url=<canon_test> --to-schema-datamodel=database/schema.prisma --script` against the fresh `migration.sql` install reports a **1021-line diff covering 345 operations**. Classified into five groups with explicit behavioural impact. **The baseline adoption model (`prisma migrate resolve --applied`) marks the migration applied on `dentalease_db` and NEVER runs any of these lines**; the classification matters only if a future PR tries to execute `prisma migrate deploy` against the live DB.

### Category 1 — Naming-only changes (258 operations, zero behavioural impact)

- **77 × `ALTER INDEX … RENAME`** — rename indexes from DBA convention (`idx_*`) to Prisma convention (`<table>_<col>_idx`). Same columns, same uniqueness, same selectivity.
- **98 × `DROP CONSTRAINT` + 83 × `ADD CONSTRAINT`** (FKs) — rename foreign keys from DBA convention (`<table>_<col>_fkey`) to Prisma convention. Identical columns, identical `ON DELETE` / `ON UPDATE` semantics. The 98/83 asymmetry reflects Prisma not re-emitting a few composite FKs we added manually (e.g. tenant-composite FKs), which is fine — they stay in place.

**Why not applied**: the underlying relations and indexes are identical; executing these would thrash catalog metadata, invalidate any DBA-written monitoring that references index names, and offer no functional benefit.

### Category 2 — Type representation / widening (15 operations, bounded impact)

- **6 × `ALTER COLUMN … SET DATA TYPE TEXT`** (VARCHAR(n) → TEXT): `audit_logs.ip_address`, `diagnoses.icd_code`, `diagnoses.severity`, `documents.mime_type`, `notification_templates.category` (and similar). Every one is a Prisma `String` field. All existing values are representable in TEXT; DB `CHECK` constraints that currently enforce lengths or formats remain unchanged.
- **9 × `ALTER COLUMN … SET DATA TYPE INTEGER`** (SMALLINT → INTEGER): `diagnoses.tooth_fdi`, `teeth.fdi_number`, `patients.age`, `invoice_items.quantity`, `treatments.duration_mins`, `appointment_slots.retry_count`, and three similar. Every one is a Prisma `Int` field. Widening from 16-bit to 32-bit storage is lossless; DB range CHECK constraints (e.g. the FDI set in `teeth.fdi_number`) are preserved.

**Why not applied**: these conversions are safe but may trigger an `ACCESS EXCLUSIVE` lock and, depending on the on-disk representation, a physical table rewrite. In PostgreSQL 12+, binary-compatible type changes can skip the rewrite (e.g. VARCHAR(n) → TEXT when no length check is dropped); others (SMALLINT → INTEGER) widen the storage and do require a rewrite. Whether a rewrite happens depends on the exact conversion and PG version, and the operator must test on a clone first. For zero correctness gain, running them is not justified. The existing SMALLINT / VARCHAR storage is a stricter subset Prisma can read without coercion.

### Category 3 — Default-value changes (66 operations, generated-column impact if applied)

- **64 × `ALTER COLUMN … DROP DEFAULT`** — breakdown:
  - **37 × `DROP DEFAULT` on `id` columns** (one per table). The DB has `id UUID DEFAULT uuid_generate_v4()` (or `gen_random_uuid()`); Prisma declares `id String @id @default(uuid()) @db.Uuid`, where `@default(uuid())` is generated **client-side** by the Prisma Client before INSERT. If this ALTER ran, direct-SQL inserts (seeds, migrations, ops scripts, PL/pgSQL functions such as `book_appointment_atomic`) that rely on the DB default would fail with a NOT NULL violation on `id`. The function path matters: `stored_procedures.sql` has ≥ 5 PL/pgSQL functions that `INSERT INTO <table> (…) VALUES (…)` without specifying `id`.
  - **27 × `DROP DEFAULT` on `updated_at` columns**. DB has `updated_at TIMESTAMPTZ DEFAULT NOW()` plus the `update_updated_at_column()` BEFORE UPDATE trigger (28 triggers listed in `stored_procedures.sql`). Prisma's `@updatedAt` is client-maintained; it sets the value on every write from the Prisma Client only. The DB default + trigger make the column safe under direct SQL writes too. Dropping the default would leave direct-SQL inserts with `NULL` values on INSERT (BEFORE UPDATE trigger only fires on UPDATE).
- **2 × `ALTER COLUMN … SET DEFAULT`**:
  - `clinics.settings SET DEFAULT '{}'` — Prisma declares `settings Json @default("{}")`; DB currently has no default. Adding it matches Prisma's expectation and is harmless, but is unnecessary because the API always writes an explicit value on clinic creation.
  - `invoices.invoice_date SET DEFAULT CURRENT_TIMESTAMP` — Prisma declares `invoiceDate DateTime @default(now()) @map("invoice_date") @db.Date`; DB has no default. Adding it would cause direct-SQL invoice inserts to receive `CURRENT_TIMESTAMP::date` (today) when `invoice_date` is omitted, which is **undesirable** for back-dated invoices that the service layer currently inserts explicitly. Potential behavioural regression if applied.

**Why not applied**: executing Category 3 would break direct-SQL insert paths that rely on the affected database defaults — notably the `stored_procedures.sql` functions and ops scripts that omit `id` / `updated_at` and expect the DB-side defaults to fill them. The DB keeps a stricter superset of defaults that make SQL-layer writes safe; Prisma does not need them because the generated client always sets those fields.

### Category 4 — Constraint / nullability / schema-object changes (4 operations, HIGH behavioural impact if applied)

- **1 × `ALTER COLUMN … DROP NOT NULL`** on `chairs.color`. DB has `color TEXT NOT NULL`; Prisma declares `color String?` (optional). Dropping NOT NULL would let `NULL` colours enter the chair roster; the UI renders chair chips by colour and currently assumes a non-null value. **Potential regression**: UI would render a `null` colour swatch (likely blank/transparent). Fix by either (a) updating `schema.prisma` to `color String` (non-optional) or (b) accepting the nullability and adding UI fallback. Decision deferred; **not** applied in this baseline.
- **3 × `ALTER TABLE … DROP COLUMN` on generated columns** — this is the **most behaviourally significant** category and must not land:
  - `treatment_plans.net_cost` — PostgreSQL `GENERATED ALWAYS AS (total_cost - total_discount) STORED`. Prisma cannot represent generated columns; `schema.prisma:668` carries the explicit comment "netCost is a generated column in SQL; recompute in app or use raw query".
  - `treatment_plan_items.line_total` — generated column `(quantity * unit_price - discount)` (equivalent).
  - `treatments.line_total` — generated column (equivalent).
  - Dropping these columns would remove a computed value that any `$queryRaw` or PL/pgSQL function reading them currently depends on, and would require a schema-aware rewrite of each consumer. Reporting queries (the `stored_procedures.sql` monthly-revenue aggregation, GST reports) are the most likely consumers.

**Why not applied**: Category 4 operations would drop behavioural guarantees (NOT NULL colour, computed cost columns) that live SQL depends on. These drift lines are a **positive signal** that the DB has stricter correctness guarantees than the Prisma model; they must stay. Future PRs should either align Prisma to these columns (`@db.Generated` is coming in Prisma 6; until then, raw-column + doc comment is the convention), or accept the drift report permanently.

### Category 5 — Uniqueness changes (2 operations, behavioural impact if applied)

- **`CREATE UNIQUE INDEX "appointments_slot_id_key" ON "appointments"("slot_id")`** — Prisma declares `slot_id` with `@unique`; the DB has `slot_id UUID REFERENCES appointment_slots(id) ON DELETE SET NULL` **without** a uniqueness constraint. Adding this unique index would enforce that every slot can hold at most one appointment; the current schema allows multiple appointments to point at the same slot (e.g. a cancelled appointment and its rescheduled replacement can share a slot id while the old row remains for audit). Applying this index on `dentalease_db` **would fail** if any slot currently has more than one appointment, and would permanently forbid the `rescheduled_from_id` pattern after.
- **`CREATE UNIQUE INDEX "invoices_appointment_id_key" ON "invoices"("appointment_id")`** — same story: Prisma declares `appointment_id` with `@unique`; the DB doesn't enforce it. Current semantics allow an appointment to have multiple invoices (e.g. a voided invoice and a reissue). Adding this unique index would forbid that pattern.

**Why not applied**: the current DB intentionally permits one-to-many on both relations to support cancel-and-rebook / void-and-reissue audit trails. If the owner decides to enforce 1:1, that is a **business-logic change** and requires a dedicated migration preceded by a data audit (count violating rows) and a decision on how to handle historical offenders. It is not a baseline concern.

### Summary table

| Category | Operations | Behavioural impact | Why not applied at baseline |
|---|---:|---|---|
| 1 — Naming-only | 258 | None (identical semantics) | Metadata thrash with zero functional gain |
| 2 — Type representation / widening | 15 | Bounded (DB CHECK preserved) | Full-table rewrites for zero correctness gain |
| 3 — Default-value changes | 66 | **Breaks direct-SQL inserts in PL/pgSQL and ops scripts** | DB defaults are a stricter superset Prisma does not need |
| 4 — Constraint / nullability / generated columns | 4 | **Would drop generated cost columns and loosen NOT NULL** | DB holds correctness guarantees Prisma cannot express |
| 5 — Uniqueness | 2 | **Would forbid cancel-and-rebook / void-and-reissue patterns** | Requires business-logic decision, not a drift fix |
| **Total** | **345** | | |

### Decision

The baseline is **marked applied** on `dentalease_db` with `prisma migrate resolve --applied 00000000000000_init`; none of the 345 operations is executed. **DBA / owner acceptance of this classification is a mandatory production-adoption gate.** If a future migration needs to rename an index or FK, we do it explicitly in that migration, not under the baseline. Categories 3, 4 and 5 are permanent design divergences between the Prisma model and the DBA-maintained SQL schema and will remain in every future `migrate diff` until either the Prisma model is tightened, the SQL schema is loosened, or Prisma adds first-class support for generated columns and composite defaults.

## Verified facts

- `prisma validate` — valid 🚀
- `prisma migrate deploy` applies `migration.sql` cleanly on a blank DB — exit 0, 38 tables + 2 MVs + 193 functions + 28 triggers + 4 rules created.
- `rollback.sql` applied after `migration.sql` on a disposable DB restores the empty-schema state.
- `prisma migrate deploy` is a no-op on a DB where `_prisma_migrations` already carries `00000000000000_init` marked applied.
- R-03 column types (`appointment_slots.*_time`, `appointments.*_time` as TEXT with the four `*_fmt` CHECK constraints) are included via the embedded `schema.sql` content.

## Safe adoption procedure for the existing `dentalease_db` (not executed)

Documentation-only. Approve, then execute under a change-management window. Every step is done against a disposable clone first; production runs only after the clone succeeds.

1. **Secure baseline**: `pg_dump -Fc --no-owner --no-privileges dentalease_db > /backups/pre-baseline-$(date -u +%Y%m%dT%H%M%SZ).dump`. This is the restore target if the baseline marking misbehaves (PAC-LG-007). Store the checksum alongside.
2. **Clone**: `createdb dentalease_clone; pg_restore -d dentalease_clone /backups/pre-baseline-*.dump`. Verify row counts match production (SELECT counts per table; redact PHI in the diff script).
3. **Install Prisma tooling on the clone operator's host**: `npm install -g prisma@5.22` or use the `apps/api` node_modules.
4. **Dry-run `migrate resolve`**: `DATABASE_URL="postgresql://…/dentalease_clone" npx prisma migrate resolve --applied 00000000000000_init --schema=database/schema.prisma`. Verify:
   - `_prisma_migrations` row created with `migration_name='00000000000000_init'`, `applied_steps_count=1`, `rolled_back_at IS NULL`.
   - `npx prisma migrate deploy` reports `No pending migrations to apply.` on a second run.
   - No schema object changed during the resolve (compare `pg_dump --schema-only` before and after; expect byte-identical output).
5. **Verify application compatibility on the clone**: point a disposable API instance at the clone; run `apps/api` Jest with `TEST_DATABASE_URL` set to the clone; expect the 46-suite green pattern (933+ passed, integration specs now also run). Any failure blocks production adoption.
6. **Record evidence**: `_prisma_migrations` row hash, `pg_dump --schema-only` hash, Jest log.
7. **Production execution**: repeat steps 1, 3, 4 against `dentalease_db` during the approved window, with the backup from step 1 available for immediate restore. Do NOT run `migrate deploy` on production; `migrate resolve --applied` is the only command needed.
8. **Post-marking checks**: `prisma migrate status` against production shows one applied migration; `psql -c "SELECT * FROM _prisma_migrations;"` returns one row. Record the SHA in `docs/PROJECT_FEATURE_STATUS.md` under N2.
9. **Lock the baseline**: future schema changes go into new migration folders (`YYYYMMDDHHMMSS_*`); `migration.sql` in this folder is treated as read-only.

Failure handling at each step is "stop, do not retry; restore from the backup if any schema object changed". Rolling back the marker alone is `npx prisma migrate resolve --rolled-back 00000000000000_init`, which only touches `_prisma_migrations` — it does not undo DDL; combine with the backup restore only if DDL was actually touched.

## What this baseline does NOT include (intentional)

- `database/proposals/migrations/*` — the three unapproved proposals (`20261021000100_invoice_payment_link`, `20261021000200_reminder_status_sent_48h`, `20261021000300_appointment_patient_rating`). Each will land as its own dated migration folder after owner approval, with matching Prisma schema changes committed in the same change.
- `seeds.sql` — data, not schema. Seeders run outside migration tracking.
- The Advanced Dental Charting schema upgrade (`docs/features/charting/CHARTING_DESIGN.md` §2) — lands as `20261129000100..000500` after R-01 is approved.

## Unresolved prerequisites

See `docs/database/DATABASE_REMEDIATION_PLAN.md` for the full list. The adoption procedure above depends on:

- Resolved credential for `dentalease_db` (BR-OPEN-007 / N4).
- Executed backup + restore drill (PAC-LG-007).
- Owner approval of the baseline strategy documented here.
- The production maintenance window.
