# DentalEase — Database Migration Strategy

| | |
|---|---|
| Document ID | DB-MIG-STRAT-v1.0 |
| Date | 2026-11-29 |
| Status | Proposal — awaiting DBA + owner sign-off |
| Supersedes | nothing; extends `AGENTS.md` §6 and `database/migrations/00000000000000_init/README.md` |

Scope: migration governance for a greenfield SaaS entering production. Covers naming, ownership, authoring workflow, Prisma compatibility, PostgreSQL-specific objects, validation, deployment, and rollback.

---

## 1. Migration ownership

| Who | What they own |
|---|---|
| **Engineering (feature author)** | Drafts a new migration folder on a feature branch alongside the Prisma schema change and application code. Writes `migration.sql`, `rollback.sql`, folder-local `README.md` with an `INTENDED-CHANGES-ALLOWLIST` block. Proves on disposable PG 18.6. |
| **DBA** | Reviews the migration against the gate in `database/migrations/00000000000000_init/README.md` §"Future migration-generation policy". Signs off on technical correctness and the allowlist entry per prohibited operation. |
| **Owner / Operations** | Approves the production maintenance window, confirms backup + restore drill is current, grants change-management permission. |
| **On-call** | Executes against production inside the window, with the change ticket as script. |

No single role has all four signatures. Any one missing signature blocks production execution.

## 2. Naming conventions

### 2.1 Migration folder

```
database/migrations/YYYYMMDDHHMMSS_<snake_case_name>/
    migration.sql
    rollback.sql
    README.md
```

- `YYYYMMDDHHMMSS` is UTC at folder creation time.
- Names are descriptive and verbs first (`20261205090000_add_dentist_approval_to_appointments/`).
- Folder names are immutable once pushed; corrections go in a follow-up folder.

### 2.2 SQL objects

- `tables` — plural snake_case (`appointments`, `treatment_plans`).
- `columns` — snake_case (`approved_by_user_id`, `created_at`).
- Constraints —
  - PK: default PG name `<table>_pkey`.
  - FK: `<table>_<col>_fkey`.
  - CHECK: `<table>_<col>_<rule>_check` (`appt_start_time_fmt` acceptable).
  - UNIQUE: `<table>_<col1>_<col2>_key`.
- Indexes — `idx_<table>_<purpose>` (DBA-authored). Prisma-generated indexes use Prisma convention; both coexist.
- Enums — snake_case (`appointment_status`, `finding_origin`).
- Functions / triggers — `fn_<purpose>` / `trg_<table>_<event>`.
- Rules — `<table>_no_<action>` for immutability rules (`err_no_update`).

## 3. Migration ordering

- Migrations execute in folder-name lexicographic order.
- Each migration applies in a single transaction unless explicitly stated otherwise in its README (e.g. `REINDEX CONCURRENTLY` cannot run inside a tx).
- Dependencies declared in the folder README under a "Depends on" section referencing previous migration folder names.
- No migration folder may be edited after it has been merged to `main`; corrections go in a follow-up migration.

## 4. Prisma compatibility rules

- **Do NOT use `prisma migrate dev`** to author migrations against this project. Its shadow-DB diff would re-emit the 345-operation standing drift (70 prohibited operations) into every new migration.
- Use the three-stage gate from `database/migrations/00000000000000_init/README.md` §"Future migration-generation policy":
  1. **Capture** — refresh `drift.evidence.sql` only when the baseline itself changes.
  2. **Allowlist** — every new migration lists its intended operations in an `INTENDED-CHANGES-ALLOWLIST-BEGIN … END` block at the top of `migration.sql`.
  3. **Review** — DBA compares the migration body against the standing drift; nothing from the drift's 70 prohibited shapes may land outside the allowlist.
- Prisma schema changes land in the same PR as the matching migration folder; the PR description links them.
- Mirror every SQL change into `database/schema.sql` (or the appropriate addon file) so `database/setup.sql` continues to produce the same canonical state.

## 5. Raw SQL and PostgreSQL-specific objects

Prisma 5 cannot represent:

- `CHECK` constraints.
- `GENERATED ALWAYS AS … STORED` columns.
- `CREATE RULE`, `CREATE TRIGGER`, `CREATE FUNCTION`.
- Materialised views.
- Extensions.
- Row-level security policies.
- Partial indexes with complex predicates.
- `EXCLUDE USING gist` constraints.

All of the above are **raw-SQL first-class citizens** and live in migration `migration.sql` files. Prisma schema annotations (`/// @ignore` on affected models, doc comments on affected fields) point at the SQL source.

Explicit exception-policy:

- **A Prisma field may be omitted entirely** if the column is PG-generated and the application never writes it. The field can be re-added as part of a read-only Prisma view projection in a future migration.
- **A Prisma model may be `@@ignore`d entirely** for SQL-managed audit tables (`AppErrorLog` pattern, `ToothFindingAudit` design pattern).
- **A Prisma `@db.*` annotation is preferred** over raw SQL when both can express the column type (e.g. `@db.Timestamptz(6)` for `TIMESTAMPTZ`; `@db.Uuid` for UUID).

## 6. Rollback and recovery

### 6.1 Rollback.sql rules

- Every migration folder has a `rollback.sql`.
- `rollback.sql` is executed only against disposable environments for rehearsal.
- Production rollback relies on backup restore (PAC-LG-007), not on `rollback.sql`.
- `rollback.sql` must be idempotent and must assume the migration ran partially (use `DROP … IF EXISTS`).
- `rollback.sql` for the baseline `00000000000000_init/` is `DROP SCHEMA public CASCADE` + recreate — disposable-only.

### 6.2 Recovery scenarios

| Scenario | Action |
|---|---|
| Migration failed partway | Transaction wraps the migration — PG rolls back automatically. On-call verifies no leftover state and re-runs after root-cause fix. |
| Migration applied but surfaced a business-logic bug | Author a follow-up migration that undoes the specific change (never edit the historical migration). |
| Baseline marker row inserted but production data corrupted independently | Restore from pre-adoption backup (BK-01 in `PRODUCTION_ADOPTION_READINESS.md`); the marker is not the root cause of corruption. |
| Prisma drift re-appears after migration | `migrate diff` was always going to show the 345 standing-drift operations; this is expected. Verify the new drift vs `drift.evidence.sql` is unchanged. |

## 7. Future module migrations

Each new module's schema lands as a sequence of migrations in dependency order. Example (Advanced Dental Charting, per `CHARTING_DESIGN.md`):

```
database/migrations/
  20261129000100_charting_enums/
  20261129000200_charting_tooth_fdi_dentition/
  20261129000300_charting_findings/
  20261129000400_charting_audits/
  20261129000500_charting_backfill_from_teeth/
```

Each folder's `README.md` lists the intended operations in the allowlist and names the follow-up data-migration (if any) separately.

## 8. Validation gates

Every new migration must pass **all** of the following on disposable PG 18.6 before DBA sign-off:

1. `prisma validate --schema=database/schema.prisma` → exit 0.
2. On a fresh DB + prior migrations applied: `prisma migrate deploy` applies the new migration cleanly.
3. `prisma migrate status` reports "Database schema is up to date!".
4. Re-run `prisma migrate deploy` → "No pending migrations to apply." (idempotency).
5. `prisma migrate diff --from-url=<post-migration DB> --to-schema-datamodel=database/schema.prisma --script` → byte-identical to the standing `drift.evidence.sql` (no new drift beyond the standing 1021 lines).
6. Service-layer integration tests covering the new functionality pass (gated by `TEST_DATABASE_URL`).
7. `rollback.sql` rolls the migration back cleanly on the disposable DB; migration re-applies cleanly after rollback.
8. Any prohibited-shape operation (`DROP DEFAULT`, `DROP COLUMN` on generated, `DROP NOT NULL`, `CREATE UNIQUE INDEX` on protected columns) outside the `INTENDED-CHANGES-ALLOWLIST` fails the check.

CI integration of these checks is **proposed only** (Stage C of `database/migrations/00000000000000_init/README.md`) and tracked under PFSR O3.

## 9. Fresh-install deterministic reconstruction

For a new environment (new developer, new disposable staging), the deterministic reconstruction path is:

```
createdb dentalease_fresh
prisma migrate deploy --schema=database/schema.prisma
# applies 00000000000000_init plus every subsequent migration in order
# produces the exact canonical state (193 funcs, 28 triggers, 4 rules, 2 matviews, 4 extensions, N tables)
```

Alternative path for environments that need the full canonical state in one shot (e.g. dev laptop quick-start):

```
psql -f database/setup.sql dentalease_fresh
```

`setup.sql` and the sum of all migration-folder `migration.sql` files must produce byte-identical schema state. Enforced by:

- Any migration author who adds a new SQL object also updates the relevant `database/*.sql` file (schema, addon, or stored-procedures).
- The reconciliation check in Validation Gate §8.5 (migrate diff against datamodel = standing drift).

## 10. Credentials and role separation

- `prisma migrate deploy` and `prisma migrate resolve` require a role with DDL privileges. This role (`migrator`) is distinct from the application-runtime role (`api_user`), per R-16 remediation (not yet implemented).
- Credentials never appear in the repository, chat, or ticket bodies. Platform-ops supplies them via the operator's secret store.
- Post-adoption rotation: schedule credential rotation after any production migration.

## 11. Baseline revision policy

If the existing `database/migrations/00000000000000_init/migration.sql` ever needs revision before production adoption (which is where PR #4 currently sits):

- A new follow-up PR edits the baseline in place.
- `drift.evidence.sql` is re-captured only if the Prisma-generated diff output changes (PR #4 H-1 is a worked example: CHECK regex tightening did not change the drift output, so the evidence file was correctly left unchanged).
- The baseline's dated folder name (`00000000000000_init/`) does not change; only the contents of its files do.
- After production adoption, the baseline is **frozen**. Future schema changes land as new dated folders.

## 12. Change log

| Date | Change | Author |
|---|---|---|
| 2026-11-29 | Initial migration strategy drafted. | Documentation agent |
| 2026-11-29 | Design-approved refund-ledger work surfaces the following **future** migrations (none authorised, none drafted): (a) new `refunds` table with `refund_status`, `refund_method`, `refund_source` enums; (b) new `payments.refunded_amount` and `payments.reserved_refund_amount` columns with CHECK constraints; (c) `AuditAction` enum expansion (`approve`, `reject`, `reverse`, `reconcile`, `refund`) per F-04 — the committed `payment_method` enum already includes `razorpay` in both canonical SQL and Prisma, so F-05-03b's specific migration has no work to do (applicability correction pending separate owner review); (d) new `webhook_events` idempotency table; (e) new `clinic_refund_policy` surface (per F-05-03e Option B). Each is a separate migration under the standard three-stage policy. See [OWNER_DECISION_REGISTER.md](OWNER_DECISION_REGISTER.md), [F05_03_GATE2_TECHNICAL_VERIFICATION.md](F05_03_GATE2_TECHNICAL_VERIFICATION.md), [F05_03_GATE2_REMEDIATION_ANALYSIS.md](F05_03_GATE2_REMEDIATION_ANALYSIS.md). | Owner approval reference |
