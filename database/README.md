# DentalEase — Database files

Canonical PostgreSQL schema, stored procedures, seeds and the `setup.sql`
bootstrap. The source of truth for application queries is
[`schema.prisma`](./schema.prisma); the SQL files hold DDL that Prisma cannot
express (checks, rules, triggers, helper functions, materialised views).

## Files

| File | Purpose |
|---|---|
| `schema.prisma` | Prisma data model. 37 application models + 1 `@@ignore` model (`AppErrorLog`). |
| `schema.sql` | 21 base tables, enums, indexes (clinics, users, patients, appointments, invoices, payments, notifications, audit_logs, …). |
| `billing_upgrade.sql` | 4 tables: `treatment_packages`, `treatment_package_items`, `package_enrollments`, `insurance_claims`. |
| `multi_doctor.sql` | 3 tables: `chairs`, `doctor_availabilities`, `doctor_schedules`; ALTERs `appointment_slots` / `appointments` to add `chair_id`. |
| `ehr_schema.sql` | 8 tables: `dental_charts`, `teeth`, `visits`, `diagnoses`, `visit_attachments`, `prescriptions`, `prescription_items`, `prescription_templates`. |
| `documents_schema.sql` | 1 table: `documents` (FK on `visits(id)`, **must be run after `ehr_schema.sql`**). |
| `stored_procedures.sql` | Triggers, helper functions (`log_db_error`, `book_appointment_atomic`, …), materialised views (`mv_clinic_monthly_revenue`, `mv_appointment_weekly`) and refresh functions. Also creates `app_error_logs` (section 7). |
| `seeds.sql` | Platform-level seed + first (non-concurrent) MV refresh. |
| `setup.sql` | Orchestrator. Runs the seven files above in FK-correct order via `\ir` (CWD-independent). |
| `proposals/migrations/` | Three unapproved, unapplied proposals + rollback. See the folder's own README. |

## Bootstrapping a fresh database

```bash
createdb dentalease_db
psql -h localhost -U postgres -d dentalease_db -f database/setup.sql
```

Also works from inside `database/`:

```bash
cd database
psql -h localhost -U postgres -d dentalease_db -f setup.sql
```

`setup.sql` uses `\ir` (include relative) so includes resolve against the
script's own directory regardless of psql's CWD.

## Tables that live outside the Prisma Client

- `app_error_logs` — created in `stored_procedures.sql` section 7, written by
  the PL/pgSQL helper `log_db_error()`, made immutable by DB rules
  `err_no_update` and `err_no_delete`. Declared in `schema.prisma` with
  `@@ignore` so the baseline migration and `prisma migrate diff` know the
  table exists, but the generated Prisma Client cannot read or write it (its
  rules would silently NOOP any UPDATE / DELETE — don't try). The table has
  38 live tables counts (37 models + this one).

## Canonical column types

- **R-03 resolved 2026-11-29** — `appointment_slots.start_time` /
  `end_time` and `appointments.start_time` / `end_time` are **`TEXT`**, not
  `TIME`. The canonical stored format is **`HH:MM:SS` only** (strict 24-hour, 8
  chars), enforced by the CHECK constraints `slots_start_time_fmt`,
  `slots_end_time_fmt`, `appt_start_time_fmt`, `appt_end_time_fmt`. Short-form
  `HH:MM` is rejected at the DB layer. Earlier drafts accepted both forms, but
  mixed-format text comparison is unsafe (`'09:00' < '09:00:00'` is TRUE
  lexicographically, which would let the `*_time_order` CHECKs pass a 0-second
  or paradoxically-ordered appointment). Tightening to fixed-length 8-char
  values eliminates that risk while keeping the Prisma `String` contract
  intact. Prisma fields stay `String`;
  DTO-level `class-validator @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)` guards
  every write surface (see
  `apps/api/src/modules/appointments/dto/{book-appointment,update-appointment,generate-slots}.dto.ts`).
  The service layer normalises HH:MM → HH:MM:SS before DB write
  (`appointments.service.ts` lines 122 / 273).
  Why: PG `time` is incompatible with Prisma Client 5.22 reads into
  `String` — verified by disposable-PG CRUD test
  (`found incompatible value of "1970-01-01 09:30:00 +00:00"`). The
  equivalent columns in `multi_doctor.sql` already used `TEXT`, so
  this aligns the two canonical sources.
- 95 Prisma `DateTime` fields carry `@db.Timestamptz(6)` to match the
  TIMESTAMPTZ columns across the five DDL files (verified by `prisma migrate
  diff` — no TIMESTAMPTZ drift lines emitted after annotation).

## Materialised views

Both MVs (`mv_clinic_monthly_revenue`, `mv_appointment_weekly`) are created
`WITH NO DATA`. The stored `refresh_*()` functions use `REFRESH …
CONCURRENTLY`, which PostgreSQL rejects on an unpopulated MV. `seeds.sql`
therefore does the FIRST refresh non-concurrently. Every subsequent refresh
(cron / on-demand) goes through the concurrent functions.

No application code currently reads either MV (`grep -r mv_clinic apps/`
returns zero hits). Disposition is tracked as remediation item R-12.

## Verifying actual production column types

Do NOT run SQL directly against production for column-type inspection.
Procedure:

```bash
# On the production operator's host, in a maintenance window:
pg_dump --schema-only --no-owner --no-privileges dentalease_db > /tmp/prod_schema.sql

# On a disposable, off-network PG 18 cluster:
createdb prod_schema_check
psql -d prod_schema_check -f /tmp/prod_schema.sql

# Then, from this repo:
psql -d prod_schema_check -f docs/database/diagnostics/01_schema_inventory.sql
psql -d prod_schema_check -f docs/database/diagnostics/03_migration_drift.sql
prisma migrate diff --from-url=<clone_url> --to-schema-datamodel=database/schema.prisma --script
```

PostgreSQL 18 `pg_dump` flag notes (verified against `pg_dump --help` on
PG 18.6, 2026-11-28):

- `--schema-only` / `-s` — ✔ present.
- `--no-owner` / `-O` — ✔ present.
- `--no-privileges` / `-x` — ✔ present (use this, **not** `--no-acl`;
  `--no-acl` was dropped from `--help` in current PG 18).
- `--no-extensions` — ✘ not a PG 18 flag. The schema's four extensions
  (`uuid-ossp`, `pg_trgm`, `btree_gin`, `pgcrypto`) are public-usable, so
  `pg_dump`'s default behaviour (emit `CREATE EXTENSION`) is desirable on
  the clone. Use `--exclude-extension=<name>` only if an operator needs to
  skip a specific one.

When finished, drop the clone and delete the dump file; do not retain
production schema artefacts in shared storage.
