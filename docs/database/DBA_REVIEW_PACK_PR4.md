# DentalEase — DBA / Database Owner Review Pack (PR #4)

| | |
|---|---|
| Document ID | DBA-REVIEW-PR4-v1.0 |
| Date prepared | 2026-11-29 |
| Repository | `ravishori/DentistApptmentSystem` |
| PR | [#4](https://github.com/ravishori/DentistApptmentSystem/pull/4) |
| Base / Head | `main` ← `db/r01-r02-prep` |
| HEAD at pack preparation | `eaa948a0f834c1d147f24af17d86b6825599802e` |
| Number of commits on PR | 6 |
| Unique changed files on PR | 15 |
| Purpose | Prepare an independent DBA / Database-Owner review of R-01 + R-02. **Not an approval or deployment.** |

---

## 1. Executive summary

PR #4 ships a canonical Prisma baseline migration (R-01), a deterministic `database/setup.sql` bootstrap (R-02), and an R-03 `TEXT` canonical type for four appointment time columns with CHECK-enforced `HH:MM:SS` storage. All verification was performed on disposable PostgreSQL 18.6 only; **`dentalease_db` was not accessed and production adoption has NOT occurred**. The baseline deliberately diverges from Prisma's auto-generated DDL on 345 operations (1021-line diff), of which **70 are prohibited** — their application would damage generated columns, drop defaults relied on by direct-SQL insert paths, or add uniqueness constraints that forbid cancel-and-rebook / void-and-reissue audit patterns. The project's documented adoption procedure is `prisma migrate resolve --applied 00000000000000_init` (marks the migration applied without executing DDL), executed only after the production-adoption blockers close.

This pack is **documentation only**. It does not grant any approval or trigger any production action.

## 2. Scope and safety boundaries

Scope of this review pack (what is being reviewed):

- The 345-operation Prisma drift classification and the 70-operation prohibited subset.
- The R-01 baseline migration and supporting evidence artefacts.
- The R-02 deterministic bootstrap and its ordering / seed behaviour.
- The production-adoption blockers and the documented adoption procedure.

Out of scope (reviewer decides separately):

- Independent DBA approval of the drift classification.
- Business / owner approval of the overall database foundation.
- Production-readiness approval and the maintenance-window decision.

Review-preparation boundaries (enforced during this pack's authoring):

- No merges, pushes, commits, branch switches, migrations, or production database contact.
- No modification of canonical SQL, Prisma schema, migration SQL, `drift.evidence.sql`, application code, or the three `database/proposals/migrations/*` proposals.
- The pre-existing untracked file `database/# PPMS Clinical Business Requiremen.txt` is preserved untouched.

## 3. Repository and PR baseline

Verified via `git` and `gh pr view 4` on 2026-11-29:

| Check | Expected | Actual |
|---|---|---|
| Local branch | `db/r01-r02-prep` | `db/r01-r02-prep` ✓ |
| Local HEAD | `eaa948a…` | `eaa948a0f834c1d147f24af17d86b6825599802e` ✓ |
| PR state | OPEN | OPEN ✓ |
| PR base | `main` | `main` ✓ |
| PR head | `db/r01-r02-prep` | `db/r01-r02-prep` ✓ |
| PR commits | 6 | 6 ✓ (`14424f6`, `b3b3084`, `b1d28fe`, `bb84c39`, `68115ca`, `eaa948a`) |
| PR unique files | 15 | 15 ✓ |
| Working-tree untracked files | pre-existing PPMS only | pre-existing PPMS only ✓ |
| PPMS file preserved | yes | yes ✓ |

All checked files exist on disk: `database/schema.sql`, `database/setup.sql`, `database/migrations/00000000000000_init/{migration.sql, migration.prisma-diff.reference.sql, drift.evidence.sql, rollback.sql, README.md}`, `database/migrations/migration_lock.toml`, `docs/PROJECT_FEATURE_STATUS.md`, `AGENTS.md`.

## 4. Evidence inventory

| Artefact | Lines | Role |
|---|---:|---|
| [`database/schema.sql`](../../database/schema.sql) | ~1150 | Base 21 tables (clinics, users, patients, appointments, invoices, payments, notifications, audit_logs, …) + enums + indexes. R-03 CHECKs and TEXT columns live here. |
| [`database/billing_upgrade.sql`](../../database/billing_upgrade.sql) | ~255 | 4 billing tables (packages, enrolments, insurance claims). |
| [`database/multi_doctor.sql`](../../database/multi_doctor.sql) | ~130 | 3 tables (chairs, doctor_availabilities, doctor_schedules) + ALTERs appointment_slots/appointments to add `chair_id`. |
| [`database/ehr_schema.sql`](../../database/ehr_schema.sql) | ~200 | 8 EHR tables incl. `visits`. |
| [`database/documents_schema.sql`](../../database/documents_schema.sql) | ~190 | 1 table with FK on `visits(id)` — must run after EHR. |
| [`database/stored_procedures.sql`](../../database/stored_procedures.sql) | ~1160 | 193 PL/pgSQL functions, 28 triggers, 4 rules, 2 matviews, and the `app_error_logs` table (not in Prisma; `@@ignore`). |
| [`database/setup.sql`](../../database/setup.sql) | 61 | Bootstrap that runs all 7 DDL files via `\ir` + `seeds.sql`. Final `\echo` reports 38 tables. |
| [`database/seeds.sql`](../../database/seeds.sql) | ~15 | First MV refresh (now non-concurrent, R-02 fix). |
| [`database/migrations/00000000000000_init/migration.sql`](../../database/migrations/00000000000000_init/migration.sql) | 3145 | Canonical baseline Prisma applies via `migrate deploy`. |
| [`database/migrations/00000000000000_init/migration.prisma-diff.reference.sql`](../../database/migrations/00000000000000_init/migration.prisma-diff.reference.sql) | 1424 | Reference-only — Prisma's `--from-empty` output (what Prisma would generate on its own). Not applied. |
| [`database/migrations/00000000000000_init/drift.evidence.sql`](../../database/migrations/00000000000000_init/drift.evidence.sql) | 1021 | Reproducible evidence of `migrate diff --from-url` against a disposable canonical install. 345 operations. |
| [`database/migrations/00000000000000_init/rollback.sql`](../../database/migrations/00000000000000_init/rollback.sql) | 31 | `DROP SCHEMA public CASCADE` + recreate. Disposable-DB only. |
| [`database/migrations/00000000000000_init/README.md`](../../database/migrations/00000000000000_init/README.md) | 220+ | Adoption procedure, drift classification, H-1 resolution note, evidence procedure. |
| [`database/migrations/migration_lock.toml`](../../database/migrations/migration_lock.toml) | 3 | `provider = "postgresql"`. |

## 5. 345-operation drift classification (summary)

The full per-operation register is in [`docs/database/PR4_DRIFT_OPERATION_REGISTER.md`](PR4_DRIFT_OPERATION_REGISTER.md). Counts re-verified via `grep -cE` against `drift.evidence.sql`:

| Category | Expected | Verified | Risk | Reviewer action |
|---|---:|---:|---|---|
| 1 — Naming-only (77 `ALTER INDEX … RENAME` + 98 `DROP CONSTRAINT` FK + 83 `ADD CONSTRAINT` FK) | 258 | 258 | None — identical semantics, index/FK renames only | Accept not-applied status |
| 2 — Type representation / widening (6 `SET DATA TYPE TEXT` + 9 `SET DATA TYPE INTEGER`) | 15 | 15 | Varies: PG 12+ may convert in place (binary-compatible, VARCHAR(n) → TEXT when length check preserved) or require a physical table rewrite (SMALLINT → INTEGER); all take `ACCESS EXCLUSIVE` on the target table. DB CHECKs preserved. | DBA reviews per operation; not-applied acceptable |
| 3 — Default-value changes (64 `DROP DEFAULT` + 2 `SET DEFAULT`) | 66 | 66 | 36 `DROP DEFAULT` on `id` columns + 24 on `updated_at` + 4 on other columns (`items`, `unit_price` × 2, `visit_date`) would break direct-SQL insert paths that rely on DB-side defaults (PL/pgSQL functions in `stored_procedures.sql`, ops scripts); `SET DEFAULT CURRENT_TIMESTAMP` on `invoices.invoice_date` would silently date-stamp back-dated invoices. | DBA must not apply; owner must sign off |
| 4 — Constraint / nullability / generated-column changes (3 `DROP COLUMN` on generated cost columns + 1 `DROP NOT NULL`) | 4 | 4 | Would drop `treatment_plans.net_cost`, `treatment_plan_items.line_total`, `treatments.line_total` (PG `GENERATED ALWAYS AS … STORED`) and loosen `chairs.color NOT NULL` | DBA must not apply |
| 5 — Uniqueness changes (2 `CREATE UNIQUE INDEX`) | 2 | 2 | Would forbid cancel-and-rebook on `appointments.slot_id` and void-and-reissue on `invoices.appointment_id` | Owner must decide business policy |
| **Total** | **345** | **345** | | |

**Prohibited subtotal (Categories 3+4+5): 70** — see §6.

### Reproducibility

Each reviewer can regenerate the drift on a disposable PG 18.6 cluster:

```
createdb drift_check
psql -f database/migrations/00000000000000_init/migration.sql drift_check
prisma migrate diff --from-url="postgresql://…/drift_check" \
  --to-schema-datamodel=database/schema.prisma --script > /tmp/drift.sql
diff /tmp/drift.sql database/migrations/00000000000000_init/drift.evidence.sql  # expect exit 0
```

## 6. 70-operation prohibited risk register (summary)

Full detail in [`PR4_DRIFT_OPERATION_REGISTER.md`](PR4_DRIFT_OPERATION_REGISTER.md).

| Operation | Count | Representative evidence (line in `drift.evidence.sql`) | Representative impact |
|---|---:|---|---|
| `DROP DEFAULT` on `id` columns | 36 | L332 `ALTER TABLE "appointment_slots" ALTER COLUMN "id" DROP DEFAULT;` + 35 similar | Direct-SQL INSERTs that omit `id` would fail (NOT NULL violation). Affects PL/pgSQL helpers, seeds, ops scripts |
| `DROP DEFAULT` on `updated_at` columns | 24 | L336 `ALTER COLUMN "updated_at" DROP DEFAULT;` + 23 similar | Direct-SQL INSERTs that omit `updated_at` would receive NULL (trigger `update_updated_at_column` only fires on UPDATE) |
| `DROP DEFAULT` on other columns | 4 | L424 `items`, L452 / L463 `unit_price`, L481 `visit_date` | Varies per column; same shape of direct-SQL breakage |
| `DROP COLUMN` on generated cost columns | 3 | L449 `treatment_plan_items.line_total`, L455 `treatment_plans.net_cost`, L460 `treatments.line_total` | Would drop PG `GENERATED ALWAYS AS … STORED` computed values. Any `$queryRaw` or PL/pgSQL consumer of those columns breaks |
| `DROP NOT NULL` on `chairs.color` | 1 | L343 `ALTER COLUMN "color" DROP NOT NULL,` | Permits NULL colour on chairs; UI chair-chip rendering currently assumes non-null |
| `CREATE UNIQUE INDEX` on `appointments(slot_id)` | 1 | L495 `CREATE UNIQUE INDEX "appointments_slot_id_key"` | Forbids cancel-and-rebook within an audit window; apply would fail if any slot has > 1 appointment today |
| `CREATE UNIQUE INDEX` on `invoices(appointment_id)` | 1 | L513 `CREATE UNIQUE INDEX "invoices_appointment_id_key"` | Forbids void-and-reissue; same apply-time risk |

All 70 operations are **documentary findings only** — `prisma migrate deploy` would apply only the committed `migration.sql`, not these drift operations. The documented adoption procedure (`prisma migrate resolve --applied`) inserts a marker without executing DDL.

## 7. R-01 baseline assessment

- **Canonical SQL ordering**: `schema.sql` (21 tables) → `billing_upgrade.sql` (4) → `multi_doctor.sql` (3 + ALTERs) → `ehr_schema.sql` (8) → `documents_schema.sql` (1, FK on `visits(id)`) → `stored_procedures.sql` (functions / triggers / rules / matviews + `app_error_logs`). FK dependencies honoured; verified by inspection of the five DDL files. **Status: correct**.
- **`seeds.sql` exclusion**: seeds carry only a non-concurrent MV refresh, not schema; Prisma applies migrations, not data. **Exclusion is correct**.
- **Baseline construction**: `migration.sql` is a byte-faithful concatenation of the six DDL files minus two `\echo` psql meta-commands (`ehr_schema.sql:203`, `documents_schema.sql:192`) that libpq would reject. Line count (3145) ≈ sum of source files minus meta-commands + header comments. **Status: accurate**.
- **Reference diff (`migration.prisma-diff.reference.sql`)**: 1424 lines, Prisma's `--from-empty` output. Covers 38 tables + enums only, omitting 193 functions / 28 triggers / 4 rules / 2 matviews / 4 extensions the app depends on. **Correctly labelled "not applied"**.
- **`drift.evidence.sql` provenance**: Captured on 2026-11-29 against a fresh disposable PG 18.6 cluster via `prisma migrate diff --from-url=<disposable canonical install>`. **Not derived from a production dump**. Verified reproducible: a reviewer-run re-capture yields byte-identical output (diff exit 0, 1021 lines).
- **Disposable PG validation reported**: fresh install produces `funcs=193, trigs=28, rules=4, mv=2, ext=4, tbls=38` from both `setup.sql` and `migration.sql` (byte-for-byte parity). **Reported, reproducible on disposable PG**.
- **`migration_lock.toml`**: present, declares `provider = "postgresql"`. **Correct**.
- **Rollback (`rollback.sql`)**: `DROP SCHEMA public CASCADE` + recreate. Disposable-only. Production rollback = restore from pre-adoption backup. **Correctly scoped**.
- **Documented adoption procedure** (`database/migrations/00000000000000_init/README.md`): six-step procedure using `pg_dump --schema-only` → disposable clone restore → `prisma migrate resolve --applied 00000000000000_init` → verification → change window → production marker. The **marker inserts a row in `_prisma_migrations` without executing DDL**. This is a proposed future action, not an executed one.
- **Important distinction preserved**: on an existing populated database, the adoption mechanism is `migrate resolve --applied`, **not** `migrate deploy`. The latter would attempt to execute the migration SQL against the already-populated DB, failing on `CREATE TABLE` or (worse) mutating state. The documentation is correct on this point.

## 8. R-02 bootstrap assessment

- **Includes**: `database/setup.sql` uses `\ir` (include-relative) 7 times in FK-safe order (lines 41–59). Both `psql -f database/setup.sql` from the repo root and `psql -f setup.sql` from `database/` succeed (reported, reproducible). **Status: correct**.
- **Dependencies**: `documents_schema.sql` FK on `visits(id)` honoured by order; `multi_doctor.sql` ALTERs follow `schema.sql`. **Verified by inspection**.
- **Initial matview refresh**: `seeds.sql:11,12` now calls `REFRESH MATERIALIZED VIEW mv_clinic_monthly_revenue;` and `REFRESH MATERIALIZED VIEW mv_appointment_weekly;` (non-concurrent — required because both MVs are created `WITH NO DATA`; concurrent refresh fails SQLSTATE 55000 on an unpopulated MV). **Fix is correct**.
- **Subsequent refresh**: `refresh_monthly_revenue()` and `refresh_appointment_weekly()` in `stored_procedures.sql` continue to use `REFRESH MATERIALIZED VIEW CONCURRENTLY`. Safe once the MV is populated. **Correct**.
- **Reported disposable PG 18.6 validation**: 38 base tables, both matviews populated, parity with `migration.sql`. **Reported; reviewer can reproduce**.

Unverified by this pack: no live-DB execution; no fresh `psql -f` re-run as part of this review-pack authoring step. Previous disposable-DB evidence recorded in `database/migrations/00000000000000_init/README.md` is the source.

## 9. Production-adoption blocker register

| ID | Description | Current status | Risk / consequence | Required evidence | Responsible role | Closure criteria | Blocks production adoption? |
|---|---|---|---|---|---|---|:-:|
| BR-OPEN-007 / N4 | PostgreSQL credential for `dentalease_db` unresolved | Open | Baseline-marker step cannot run without connection; schema-only clone procedure cannot source its dump | Credential available via the operator's secret store; verified non-production usage | Platform-ops owner | Credential handed to the DBA (not into chat / tickets / code); successful read-only connection from the operator's host | **Yes** |
| PAC-LG-007 | Backup + restore drill on `dentalease_db` not executed | Open | Rollback relies on backup restore; without a drill, RTO/RPO are unknown and recovery from a misconfigured `migrate resolve` is unassured | `pg_dump` + `pg_restore` round-trip into a disposable clone; documented RTO/RPO; drill report | Platform-ops owner | Dated drill report; both dump and restore artefacts kept for the adoption window | **Yes** |
| SCRC-01 | Schema-only clone rehearsal (end-to-end procedure in `database/README.md`) | Open | The adoption procedure has been rehearsed on `migration.sql`-generated disposable DBs but not against a clone of the live schema | Clone built from `pg_dump --schema-only` of `dentalease_db`; `prisma migrate diff --from-url=<clone> --to-schema-datamodel` yields the documented 1021-line output; marker rehearsed | DBA + Platform-ops | Dated report showing diff size, clone drop | **Yes** |
| DBA-DRIFT-ACCEPT | Independent DBA / owner acceptance of the 345-operation drift classification | Open | Without acceptance, the baseline cannot be marked applied even if all other blockers close | Signed review of this pack + the per-operation register | DBA + Owner | Sign-off recorded in §12 of this pack | **Yes** |
| CM-WIN | Approved production change-management window for `prisma migrate resolve --applied` | Open | Even a non-DDL marker touches `_prisma_migrations`; owner may require a window | Owner-approved window and comms plan | Owner + Operations | Window recorded and communicated to on-call | **Yes** |
| PLI-01 | Payment-link proposal (`database/proposals/migrations/20261021000100_invoice_payment_link`) requires `Invoice.razorpayPaymentLink` Prisma field | Open | Future-only; does not block R-01 adoption itself. Next migration after baseline cannot land until the Prisma field is declared and an aligned Prisma-aware migration is authored | Prisma field + service write code + aligned migration file | Engineering + Owner | Follow-up PR | No (this PR), Yes (next migration) |

No credentials, individuals, approvals, or completion dates are invented in this register.

## 10. Review decision framework

Independent reviewers select exactly one outcome:

| Outcome | Meaning | When to choose |
|---|---|---|
| **ACCEPT** | Evidence supports the baseline and classification; operational gates remain outstanding but are tracked and separately owned | All findings in §5–§7 reconcile; all §9 blockers listed as "Yes, blocks" are tracked; the reviewer has no technical objection |
| **ACCEPT WITH REMEDIATION** | Specific corrections required before approval | Technical correctness is sound but one or more listed items need a small follow-up (documentation, a specific SQL correction, a missing rehearsal) |
| **DEFER** | Evidence, testing, or independent review is incomplete | The reviewer cannot evaluate because evidence is missing or unreproducible |
| **REJECT** | Baseline or adoption strategy is technically unacceptable | A documented gap makes the approach unworkable (e.g. the ordering CHECK is unsafe, the adoption procedure risks production data, or the classification misstates behaviour) |

This pack **does not preselect** any outcome. The pack's role is to present evidence; the reviewer's role is to decide.

The reviewer's decision is distinct from:

- **Owner approval** of the overall database foundation (business decision; separate from DBA's technical opinion).
- **Production-readiness approval** (whole-system decision covering backup, monitoring, run-books, on-call; see `docs/project/Production_Acceptance_Criteria_v1.0.md`).
- **Operational "go" for the maintenance window** (ops decision).

## 11. Recommended next actions (pack author's, not reviewer's)

1. DBA reads §5 and the per-operation register; validates the 345-op classification against `drift.evidence.sql` (optionally reproduces the capture per §5 instructions).
2. DBA / owner validates §6's 70-operation prohibited list.
3. Platform-ops closes BR-OPEN-007 and PAC-LG-007 (register §9) before any production action.
4. If DBA accepts §5/§6 and the operational blockers close: schedule the adoption procedure under a change window.
5. If DBA has objections: file corrections against the baseline before the branch is merged; do not merge PR #4 in the meantime.

## 12. Reviewer sign-off

This section is intentionally empty. Independent reviewer records their decision here; the pack author does not fill it in.

| Field | Value |
|---|---|
| Reviewer role | |
| Reviewer identifier | |
| Review date | |
| Outcome (ACCEPT / ACCEPT WITH REMEDIATION / DEFER / REJECT) | |
| Required remediations (if any) | |
| Signature / reference | |

Note: **No independent DBA approval has occurred** at the time of this pack's authoring. The pack is review-ready, not reviewed.

---

## Appendix A — Reproducibility cheat-sheet

```sh
# All commands below run against disposable PG 18.6 only.

# 1. Drift regeneration (compare against drift.evidence.sql)
createdb drift_check
psql -f database/migrations/00000000000000_init/migration.sql drift_check
DATABASE_URL="postgresql://…/drift_check" \
  npx prisma migrate diff \
    --from-url="postgresql://…/drift_check" \
    --to-schema-datamodel=database/schema.prisma \
    --script > /tmp/drift.sql
diff /tmp/drift.sql database/migrations/00000000000000_init/drift.evidence.sql

# 2. Prohibited-op grep
grep -cE "DROP DEFAULT|DROP COLUMN|DROP NOT NULL|CREATE UNIQUE INDEX" \
  database/migrations/00000000000000_init/drift.evidence.sql    # expect 70

# 3. setup.sql parity
createdb setup_check
psql -f database/setup.sql setup_check
psql -d setup_check -c "SELECT
  'funcs='||(SELECT COUNT(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public')
||', trigs='||(SELECT COUNT(*) FROM pg_trigger WHERE NOT tgisinternal)
||', rules='||(SELECT COUNT(*) FROM pg_rules WHERE schemaname='public')
||', mv='||(SELECT COUNT(*) FROM pg_matviews WHERE schemaname='public')
||', ext='||(SELECT COUNT(*) FROM pg_extension WHERE extname<>'plpgsql')
||', tbls='||(SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE');"
# expect funcs=193, trigs=28, rules=4, mv=2, ext=4, tbls=38
```

## Appendix B — Terminology

- **Canonical SQL baseline**: `migration.sql` in `00000000000000_init/`; the SQL `prisma migrate deploy` applies. Produces the same state as a fresh `database/setup.sql` install (verified parity on disposable PG 18.6).
- **Standing drift**: the 345-operation output of `prisma migrate diff --from-url=<canonical-baseline DB>`. Expresses Prisma's model preferences against the DBA-maintained canonical schema. **Not applied**.
- **Prohibited operation**: a drift operation that would damage correctness if applied (Category 3, 4, or 5). 70 in total.
- **Marker adoption**: `prisma migrate resolve --applied 00000000000000_init` — writes `_prisma_migrations` without executing DDL. The intended production adoption step. **Not yet executed anywhere outside disposable rehearsals.**
