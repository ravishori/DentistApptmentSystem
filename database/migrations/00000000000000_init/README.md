# Baseline migration — `00000000000000_init`

Baseline for `database/schema.prisma` + the SQL-managed objects the application depends on.

**Production adoption has NOT occurred.** The baseline has been authored and rehearsed on disposable PostgreSQL 18.6 only; it has NOT been marked applied on `dentalease_db` or any shared database, and no `prisma migrate resolve --applied 00000000000000_init` command has been executed outside the session's disposable clusters. Awaiting owner approval per `docs/database/DATABASE_REMEDIATION_PLAN.md` R-01 / BR-OPEN-007 and the production-adoption blockers listed below.

## What this folder contains

| File | Purpose |
|---|---|
| `migration.sql` | **Authoritative canonical SQL baseline.** Concatenation of the six canonical DDL files in `database/` in the same FK-safe order as `database/setup.sql` (seeds.sql excluded — seeds are data, not schema). Reproduces the state that `database/setup.sql` produces on a blank PG 18 database; verified byte-for-byte parity on disposable PostgreSQL 18.6. This is the project's declared schema state, not a dump of any production database — `dentalease_db` has not been inspected. `prisma migrate deploy` applies this file. |
| `migration.prisma-diff.reference.sql` | **Reference only; NOT applied.** Captures what Prisma 5.22 would emit from `prisma migrate diff --from-empty --to-schema-datamodel database/schema.prisma --script` — i.e. what the baseline would look like **if** Prisma were asked to generate it from the schema alone. It covers only the 38 tables and the enums; it does NOT emit the 193 functions, 28 triggers, 4 rules, 2 materialised views, or 4 extensions the application depends on. Kept here so a reviewer can diff this file against `migration.sql` and see the gap concretely. |
| `drift.evidence.sql` | **Reproducible drift evidence; NOT applied.** The literal output of `prisma migrate diff --from-url=<disposable DB with migration.sql applied> --to-schema-datamodel=database/schema.prisma --script`. Captured 2026-11-29 on disposable PG 18.6 against a fresh canonical-baseline installation (`createdb` + `prisma migrate deploy` with this folder's `migration.sql`). 1021 lines, 345 ALTER / CREATE / DROP operations. **Not derived from `dentalease_db` or any production dump.** Supports the five-category classification below; a reviewer can regenerate this output on any disposable DB and diff against this file. Distinct from `migration.prisma-diff.reference.sql` — that is `--from-empty`, this is `--from-url=<canonical-baseline DB>`. |
| `rollback.sql` | `DROP SCHEMA public CASCADE` + recreate. Disposable-DB only. Production rollback means restoring from the backup taken immediately before baseline marking — see PAC-LG-007. |
| `README.md` | This document. |

A `migration_lock.toml` sits one level up (`database/migrations/migration_lock.toml`) declaring `provider = "postgresql"`. Prisma 5.22 does not require this file for `migrate deploy` / `migrate status` / `migrate resolve` (verified on a fresh clone), but it is the standard team-safety marker: it prevents `migrate dev` or a CI-generated migration from silently targeting a different datasource provider.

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

Catalog counts re-measured 2026-11-29 under identical SQL (`\copy`-style single query against each DB) on freshly initialised, isolated databases on the same cluster:

| Artefact | Fresh `setup.sql` install | Fresh `migration.sql` install |
|---|---:|---:|
| Base tables | 38 | 38 |
| Materialised views | 2 | 2 |
| PL/pgSQL functions | 193 | 193 |
| Triggers | 28 | 28 |
| Rules | 4 | 4 |
| Enum types | 28 | 28 |
| Extensions (excluding `plpgsql`) | 4 | 4 |

The two installations match byte-for-byte. An earlier working note that mentioned 194 / 29 vs 193 / 28 is **retracted**: it was measured during an interactive session where a prior run's objects had not been fully dropped. `seeds.sql` does not create schema objects (it only calls `REFRESH MATERIALIZED VIEW`), so the earlier "seeds.sql delta" rationale was incorrect.

Reproduce the counts with:

```sql
SELECT 'funcs='||(SELECT COUNT(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public')
    ||', trigs='||(SELECT COUNT(*) FROM pg_trigger WHERE NOT tgisinternal)
    ||', rules='||(SELECT COUNT(*) FROM pg_rules WHERE schemaname='public')
    ||', mv='||(SELECT COUNT(*) FROM pg_matviews WHERE schemaname='public')
    ||', ext='||(SELECT COUNT(*) FROM pg_extension WHERE extname<>'plpgsql')
    ||', tbls='||(SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE');
```

Expected on both a `setup.sql` and a `migration.sql` install: `funcs=193, trigs=28, rules=4, mv=2, ext=4, tbls=38`.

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
| 2 — Type representation / widening | 15 | Bounded (DB CHECK preserved). PostgreSQL may perform binary-compatible conversions in place without a rewrite (for example VARCHAR(n) → TEXT when the length check is not dropped); storage-widening conversions (SMALLINT → INTEGER) require a physical table rewrite. All take an `ACCESS EXCLUSIVE` lock on the target table. | Zero correctness gain |
| 3 — Default-value changes | 66 | **Breaks direct-SQL inserts in PL/pgSQL and ops scripts** | DB defaults are a stricter superset Prisma does not need |
| 4 — Constraint / nullability / generated columns | 4 | **Would drop generated cost columns and loosen NOT NULL** | DB holds correctness guarantees Prisma cannot express |
| 5 — Uniqueness | 2 | **Would forbid cancel-and-rebook / void-and-reissue patterns** | Requires business-logic decision, not a drift fix |
| **Total** | **345** | | |

### Decision

The documented adoption path (not yet executed against `dentalease_db`): the baseline is marked applied via `prisma migrate resolve --applied 00000000000000_init`; none of the 345 operations is executed. This has been rehearsed on disposable PostgreSQL 18.6 only. Production adoption is still blocked (see list at the bottom of this document).

**Observed Prisma behaviour** (corrected statement):

- `prisma migrate deploy` executes only the SQL inside tracked `migration.sql` files. It does not re-emit the 345 standing-drift operations against the live DB. This is the production-adoption command; it is safe.
- `prisma migrate dev`, `prisma migrate diff --from-url=<live DB> --to-schema-datamodel=…`, and `prisma db push` **will** reproduce the 345 operations every time they are run, because they compute a live-DB-vs-schema diff from scratch. 70 of those are prohibited. These commands are **not** safe to use for authoring migrations against this baseline without the Stage B / Stage C gate in the policy section below.

**DBA / owner acceptance of this classification is a mandatory production-adoption gate.** If a future migration needs to rename an index or FK, we do it explicitly in that migration, not under the baseline. Categories 3, 4 and 5 are permanent design divergences between the Prisma model and the DBA-maintained SQL schema and will remain in every `prisma migrate diff` output until either the Prisma model is tightened, the SQL schema is loosened, or Prisma adds first-class support for generated columns and composite defaults.

## Verified facts

- `prisma validate` — valid 🚀
- `prisma migrate deploy` applies `migration.sql` cleanly on a blank DB — exit 0, 38 tables + 2 MVs + 193 functions + 28 triggers + 4 rules created.
- `rollback.sql` applied after `migration.sql` on a disposable DB restores the empty-schema state.
- `prisma migrate deploy` is a no-op on a DB where `_prisma_migrations` already carries `00000000000000_init` as applied (verified on disposable PG only).
- R-03 column types (`appointment_slots.*_time`, `appointments.*_time` as TEXT with the four `*_fmt` CHECK constraints) are included via the embedded `schema.sql` content.

### H-1 resolution — HH:MM:SS canonical storage (2026-11-29, follow-up commit `68115ca`)

- The four appointment time-format CHECK constraints (`slots_start_time_fmt`,
  `slots_end_time_fmt`, `appt_start_time_fmt`, `appt_end_time_fmt`) now enforce
  **`HH:MM:SS` only** via regex `^([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]$`.
- The database column type remains **TEXT**; the Prisma field type remains `String`.
- Application DTOs continue to accept `HH:MM` at the API boundary (`class-validator`
  `@Matches(/^([01]\d|2[0-3]):[0-5]\d$/)`). The service layer normalises to
  `HH:MM:SS` before writing (`appointments.service.ts` line 122 and 273 append
  `':00'`; `slots.service.ts` formats via `.format('HH:mm:ss')`).
- The ordering constraints `slots_time_order` / `appt_time_order` (`end_time > start_time`)
  are safe because every stored value is now fixed-length 8-character `HH:MM:SS`,
  so lex comparison agrees with time comparison.
- **Direct SQL** that attempts to INSERT `HH:MM` is rejected by PostgreSQL with
  SQLSTATE 23514 (`new row … violates check constraint "..._fmt"`). Verified on
  disposable PG 18.6 across both `appointment_slots` and `appointments`.

### H-1 evidence procedure — `drift.evidence.sql` left unchanged (verified)

- CHECK constraints are a DB-only artefact; the Prisma schema model does not
  express them. `prisma migrate diff` therefore never emits CHECK lines in
  either direction, so changing a CHECK regex cannot alter the diff output.
- To confirm, a fresh disposable PostgreSQL 18.6 cluster was initialised,
  `prisma migrate deploy` applied the updated baseline, and
  `prisma migrate diff --from-url=<the deployed DB> --to-schema-datamodel=database/schema.prisma --script`
  was captured.
- `diff` between the new capture and the committed
  `database/migrations/00000000000000_init/drift.evidence.sql` → **exit 0**
  (byte-identical, 1021 lines each).
- Consequently the committed evidence file remains a valid, reproducible
  artefact and was correctly left unchanged. Any future change to
  `drift.evidence.sql` must be backed by a `diff` run that demonstrates a
  real difference.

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

## Future migration-generation policy (mandatory)

The baseline intentionally diverges from the Prisma model on 345 operations (see classification above). `prisma migrate dev` uses a **shadow database**: it initialises a disposable DB, applies `migration.sql` (so the shadow holds the DB state the baseline produces), then diffs the shadow against the datamodel in `database/schema.prisma`. That diff is the 345-operation standing drift plus whatever the author just added to the schema. `prisma migrate dev` writes **that whole diff** into a new migration file and asks the user to accept it.

**This is the structural problem:** `prisma migrate diff --from-url=<any baseline-applied DB> --to-schema-datamodel=database/schema.prisma --script` also produces the same 345 operations — of which **70 are directly prohibited** (64 × `DROP DEFAULT`, 3 × `DROP COLUMN` on PG-generated cost columns, 1 × `DROP NOT NULL` on `chairs.color`, 2 × `CREATE UNIQUE INDEX` on `appointments.slot_id` / `invoices.appointment_id`). A dev who runs `prisma migrate dev` or who captures the `diff --from-url` output and commits it verbatim would land every one of those 70 operations.

Observed behaviour, for the record:

- `prisma migrate deploy` applies **only** the SQL inside `migration.sql` files under `database/migrations/*/`. It does NOT independently compute diffs and does NOT re-emit the 345 standing-drift operations. This is the production-adoption path.
- `prisma migrate dev`, `prisma migrate diff --from-url=… --to-schema-datamodel=…`, and `prisma db push` all compute a live-DB-vs-schema diff and will reproduce the 345 operations (including the 70 prohibited ones). These are development-time commands and **must not** be used to author migrations against this baseline without the safeguards below.

### Safe workflow for a new migration (do this; do not use `prisma migrate dev`)

Three-stage gate: **capture → allowlist → review**. Nothing is silently stripped.

**Stage A — capture the pre-change drift, once per baseline rev:** `drift.evidence.sql` in this folder already holds this capture. Any future baseline change (follow-on migration that lands on `main`) must refresh `drift.evidence.sql` in the same PR.

**Stage B — author the migration, with an explicit allowlist:**

1. Edit `database/schema.prisma` with the intended change. `npx prisma validate --schema=database/schema.prisma`.
2. On a disposable PG 18 cluster: `createdb baseline_db` → `prisma migrate deploy --schema=database/schema.prisma` into `baseline_db`.
3. Capture the full candidate diff: `prisma migrate diff --from-url="postgresql://…/baseline_db" --to-schema-datamodel=database/schema.prisma --script > /tmp/candidate.sql`.
4. **Compute the intended-change delta** (set-difference, not grep-strip): `diff --changed-group-format='%>' --unchanged-group-format='' drift.evidence.sql /tmp/candidate.sql > /tmp/intended.sql`. This is the set of lines in the candidate that are NOT in the standing drift.
5. **Open `/tmp/intended.sql`** and confirm *every* line is a change the author intended. If any line is unexpected (e.g. because Prisma re-interpreted an existing column), **stop**. Do not commit; investigate the schema change first.
6. Write the final migration with a two-line allowlist header at the top:
   ```sql
   -- INTENDED-CHANGES-ALLOWLIST-BEGIN
   --   <one-line summary of each intended operation; e.g. "ALTER TABLE x ADD COLUMN y">
   -- INTENDED-CHANGES-ALLOWLIST-END
   ```
   Followed by the actual SQL. Hand-author the SQL — do not paste the `prisma migrate diff` output. Composite FK choices, index names, `ON DELETE` semantics, and generated-column handling must match the project's DBA conventions, not Prisma's.
7. Hand-write `rollback.sql` and a folder `README.md`.
8. Mirror the SQL change into `database/schema.sql` (or the appropriate DDL file) so `setup.sql` stays canonical.
9. Rehearse: fresh DB → `prisma migrate deploy` applies baseline + new migration; the new `prisma migrate diff --from-url=<result>` output = `drift.evidence.sql` (byte-identical, no new drift introduced).

**Stage C — proposed automated rejection gate (not yet implemented in CI).** The repository has no CI pipeline (PFSR O3 is open), and **no gate script is currently committed** — `scripts/db/check-migration-safety.sh` does not exist in this repository. The design below is the proposal that must be implemented alongside CI. The two-test behaviour (negative = 70 hits, positive = 0 hits) was observed by running `grep -cE …` directly against the two inputs as a disposable experiment; this is NOT an executed CI gate.

Proposed script (**not committed**; to be added when PFSR O3 lands):

```sh
#!/usr/bin/env bash
# PROPOSED — not committed. See migration README Stage C.
# Rejects any new migration SQL that contains prohibited operations unless they
# are explicitly listed inside its INTENDED-CHANGES-ALLOWLIST block.
set -euo pipefail

# Operation-specific checks, not broad keyword matching. The patterns below
# target the exact prohibited shapes; a legitimate ADD COLUMN that happens to
# include "DEFAULT" will not match a "DROP DEFAULT" scan.
check_file() {
  local mig="$1"
  local body hits
  body=$(awk '/INTENDED-CHANGES-ALLOWLIST-END/{p=1;next} p' "$mig")
  hits=""

  # Operation 1: DROP DEFAULT  (ALTER COLUMN "x" DROP DEFAULT)
  while IFS= read -r line; do
    [[ $line =~ ALTER[[:space:]]+COLUMN[[:space:]]+\"[a-z_]+\"[[:space:]]+DROP[[:space:]]+DEFAULT ]] \
      && hits+="DROP DEFAULT:$line\n"
  done <<< "$body"

  # Operation 2: DROP COLUMN on generated cost columns
  while IFS= read -r line; do
    [[ $line =~ DROP[[:space:]]+COLUMN[[:space:]]+\"(net_cost|line_total)\" ]] \
      && hits+="DROP GENERATED COLUMN:$line\n"
  done <<< "$body"

  # Operation 3: DROP NOT NULL on chairs.color
  while IFS= read -r line; do
    [[ $line =~ ALTER[[:space:]]+TABLE[[:space:]]+\"chairs\".*DROP[[:space:]]+NOT[[:space:]]+NULL ]] \
      && hits+="DROP NOT NULL:$line\n"
  done <<< "$body"

  # Operation 4: CREATE UNIQUE INDEX on protected columns
  while IFS= read -r line; do
    [[ $line =~ CREATE[[:space:]]+UNIQUE[[:space:]]+INDEX.*(appointments_slot_id_key|invoices_appointment_id_key) ]] \
      && hits+="CREATE UNIQUE INDEX:$line\n"
  done <<< "$body"

  [ -n "$hits" ] && { echo -e "::error file=$mig::\n$hits"; return 1; }
  return 0
}

EXIT=0
for mig in database/migrations/*/migration.sql; do
  [ "$mig" = database/migrations/00000000000000_init/migration.sql ] && continue
  check_file "$mig" || EXIT=1
done
exit $EXIT
```

Design rules (to govern the eventual implementation, not current behaviour):

- Each prohibited operation is checked with a shape-specific pattern against the migration file's post-allowlist body. **Broad keyword matching is explicitly out of scope** — e.g. a new `CREATE INDEX … UNIQUE` on a different column is not the same operation as the two prohibited unique indexes and must not be rejected on keyword alone.
- The baseline `00000000000000_init` is exempt by path.
- Allowlist entries must be plain-English sentences, one per intended operation.
- CI must never silently strip or rewrite migration SQL. If the gate fails, the PR author either fixes the SQL or adds an explicit allowlist entry; the fix goes into the author's commit.
- Until the gate is implemented in CI, reviewers enforce the policy manually by comparing any new migration SQL against this list.

### Gate design-test (2026-11-29, disposable PG 18.6)

Not an executed CI gate — a manual experiment confirming that the `drift.evidence.sql` capture contains the prohibited shapes in expected quantities, and that a hand-written intentional migration does not. The experiment used `grep -cE` with broad patterns against the two inputs:

**Test 1 — standing drift as-is:**

```
64 × DROP DEFAULT     — on id and updated_at columns
 3 × DROP COLUMN      — on treatment_plans.net_cost, treatment_plan_items.line_total, treatments.line_total
 1 × DROP NOT NULL    — on chairs.color
 2 × CREATE UNIQUE INDEX — on appointments(slot_id), invoices(appointment_id)
```

Reviewer conclusion for the proposed gate: **reject** (70 prohibited operations).

**Test 2 — hand-written migration adding a column:**

```sql
-- INTENDED-CHANGES-ALLOWLIST-BEGIN
--   ALTER TABLE patients ADD COLUMN preferred_language TEXT NOT NULL DEFAULT 'en'
-- INTENDED-CHANGES-ALLOWLIST-END
ALTER TABLE patients ADD COLUMN preferred_language TEXT NOT NULL DEFAULT 'en';
```

Reviewer conclusion for the proposed gate: **accept** — no `DROP DEFAULT`, `DROP COLUMN` on generated columns, `DROP NOT NULL` on `chairs.color`, or `CREATE UNIQUE INDEX` on the protected columns. (`NOT NULL DEFAULT 'en'` on a brand-new column is not a prohibited operation.)

Both tests are reproducible by any reviewer on a disposable PG 18 cluster using `drift.evidence.sql` as the fixture. **These are design experiments, not CI runs.**

### Prohibitions (plain list for grep-ability)

- `DROP DEFAULT` on any `id` or `updated_at` column.
- `DROP COLUMN` on `treatment_plans.net_cost`, `treatment_plan_items.line_total`, `treatments.line_total` (PG `GENERATED ALWAYS AS … STORED`).
- `DROP NOT NULL` on `chairs.color`.
- `CREATE UNIQUE INDEX` on `appointments(slot_id)` or `invoices(appointment_id)`.
- `ALTER COLUMN … SET DATA TYPE` on any column covered by Category 2 unless the current DB storage is demonstrably wrong.

If a dev needs any of these, the allowlist entry must say so verbatim and reference an owner-approved ticket.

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
