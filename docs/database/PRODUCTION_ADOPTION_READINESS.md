# DentalEase — Production Adoption Readiness Checklist (PR #4)

| | |
|---|---|
| Document ID | PROD-ADOPT-PR4-v1.0 |
| Date prepared | 2026-11-29 |
| PR | #4 — `db/r01-r02-prep` → `main` |
| HEAD at preparation | `eaa948a0f834c1d147f24af17d86b6825599802e` |
| Current readiness | **NOT READY** — multiple blockers open (see §4) |
| Intended adoption command | `prisma migrate resolve --applied 00000000000000_init` (marker only; no DDL executed) |

This is a checklist for the independent reviewer and the operations owner. Each item is either CLOSED (with evidence), OPEN (what is required), or N/A. Items marked OPEN are hard gates — adoption does not proceed until they are CLOSED.

---

## 1. Backup requirements

| ID | Requirement | Status | What is required to close |
|---|---|---|---|
| BK-01 | A current `pg_dump` of `dentalease_db` (`-Fc` or plain-text) is held in the operator's backup target, timestamped within the maintenance window | OPEN | Platform-ops executes `pg_dump -Fc --no-owner --no-privileges dentalease_db > /backups/pre-pr4-adopt-$(date -u +%Y%m%dT%H%M%SZ).dump`; records SHA-256 in the change ticket |
| BK-02 | The dump is retention-protected for ≥ 30 days post-adoption | OPEN | Operator confirms retention policy on the backup target |
| BK-03 | Dump storage location is off the production host | OPEN | Operator confirms backup target is a separate storage path / host |

## 2. Restore verification (PAC-LG-007)

| ID | Requirement | Status | What is required to close |
|---|---|---|---|
| RV-01 | The `pg_dump` from BK-01 restores cleanly into a disposable PG 18.6 clone (`pg_restore` returns exit 0; schema reconciles) | OPEN | Operator executes the restore into a non-networked disposable cluster; records the restore-report line count + exit code |
| RV-02 | Row counts between production and restored clone reconcile per approved acceptance table (the clone is used for schema-level verification only; no PHI inspection beyond row-count aggregates) | OPEN | Operator captures `SELECT COUNT(*)` per public table on production and the clone; spot-checks the two match |
| RV-03 | Documented RTO/RPO values for `dentalease_db` | OPEN | Platform-ops publishes RTO/RPO in the change ticket (times measured from BK-01/RV-01 outcome) |
| RV-04 | The restore clone is dropped and its storage reclaimed at the end of the drill | OPEN | Operator confirms `DROP DATABASE` + storage reclaim in the ticket |

## 3. Schema-only clone rehearsal (SCRC-01)

Documented procedure lives in `database/README.md` §"Verifying actual production column types". This rehearsal is **mandatory before any production action** because it is the only way to establish that `dentalease_db`'s actual schema matches the canonical SQL baseline.

| ID | Requirement | Status | What is required to close |
|---|---|---|---|
| SC-01 | A schema-only dump of `dentalease_db` taken under BK-01's window (`pg_dump --schema-only --no-owner --no-privileges`) | OPEN | Operator executes and stores the schema-only dump alongside BK-01 |
| SC-02 | The dump restores into a disposable PG 18.6 clone cleanly | OPEN | `createdb prod_schema_check; psql -f /backups/prod_schema_only-*.sql prod_schema_check`; operator records exit code |
| SC-03 | `prisma migrate diff --from-url=<clone> --to-schema-datamodel=database/schema.prisma --script` captures the drift, which is compared against `database/migrations/00000000000000_init/drift.evidence.sql` | OPEN | Operator captures the fresh diff and runs `diff <fresh> drift.evidence.sql`. Expected: byte-identical; exit 0. Any difference must be investigated and recorded before adoption. |
| SC-04 | Diagnostic SELECTs (`docs/database/diagnostics/0{1,2,3}_*.sql`) run against the clone; outputs reviewed by the DBA | OPEN | Operator runs the three diagnostic scripts; DBA signs off on the outputs (table inventory, tenant integrity, migration drift) |
| SC-05 | Clone is dropped and dump deleted at the end of the rehearsal | OPEN | Operator confirms cleanup |

## 4. Drift acceptance

| ID | Requirement | Status | What is required to close |
|---|---|---|---|
| DA-01 | DBA accepts the 345-operation drift classification | OPEN | DBA signs off `docs/database/DBA_REVIEW_PACK_PR4.md` §12 |
| DA-02 | DBA accepts each of the 70 prohibited operations is correctly classified and not to be applied | OPEN | DBA signs off `docs/database/PR4_DRIFT_OPERATION_REGISTER.md` Categories 3, 4, 5 |
| DA-03 | Owner accepts the business-policy implications of Category 5 (cancel-and-rebook / void-and-reissue are preserved) | OPEN | Owner records the decision in the change ticket |

## 5. Credential readiness

**No credentials are recorded in this document.** Secrets never leave the operator's secret store.

| ID | Requirement | Status | What is required to close |
|---|---|---|---|
| CR-01 | A role with CONNECT + SELECT on `pg_catalog`/`information_schema` + minimal-privilege for the marker row insertion exists for the adoption step | OPEN | Platform-ops confirms the role exists in the operator's identity store (not in chat, not in the repo, not in the ticket body) |
| CR-02 | The role is not the production application runtime role (least privilege) | OPEN | Platform-ops confirms a dedicated migrator role |
| CR-03 | Credential rotation after adoption is scheduled | OPEN | Platform-ops documents the rotation window in the change ticket |

## 6. Change management window

| ID | Requirement | Status | What is required to close |
|---|---|---|---|
| CM-01 | A production change-management window is approved | OPEN | Owner + operations approve and communicate the window to on-call |
| CM-02 | On-call engineer is briefed with the runbook and rollback plan (§ 9) | OPEN | On-call briefed, acknowledgment recorded in the ticket |
| CM-03 | Application does not need to be stopped (the adoption step is a marker insert, no DDL) — confirmed in the ticket | OPEN | Operations confirms no app downtime is required but a short write-pause may be prudent |

## 7. Approval gates

Each gate is a separate decision. Adoption requires all four.

| Gate | Decider | Status | Recorded where |
|---|---|---|---|
| Technical DBA acceptance | DBA | OPEN | `docs/database/DBA_REVIEW_PACK_PR4.md` §12 sign-off |
| Business / owner approval | Owner | OPEN | Change-management ticket |
| Production-readiness approval | Operations + Owner | OPEN | Reference to `docs/project/Production_Acceptance_Criteria_v1.0.md` plus the ticket |
| Maintenance-window approval | Operations | OPEN | Ticket, scheduled window |

## 8. Adoption procedure

Executed in the order below, only after **all** of §1–§7 are CLOSED. Every step is logged to the change ticket.

1. **Backup (BK-01)** — `pg_dump -Fc --no-owner --no-privileges dentalease_db > <backup>` on the production host, retained per BK-02/BK-03. Capture SHA-256 of the dump.
2. **Verify tooling** on the operator's host:
   - `prisma --version` → 5.x
   - `psql --version` → 18.x
   - `node --version`
   - Repository checked out at the PR #4 head SHA.
3. **Confirm the clone rehearsal (SC-01 … SC-05) has been completed** within the last 7 days and that the diff is byte-identical. If anything has changed on `dentalease_db` since the rehearsal, repeat the rehearsal before proceeding.
4. **Apply the baseline marker**:

   ```sh
   DATABASE_URL="<production credential from operator secret store>" \
     npx prisma migrate resolve \
       --applied 00000000000000_init \
       --schema=database/schema.prisma
   ```

   Expected output: `Migration 00000000000000_init marked as applied.`
5. **Confirm marker**:

   ```sh
   DATABASE_URL="…" npx prisma migrate status --schema=database/schema.prisma
   ```

   Expected: `Database schema is up to date!`
   Then: `SELECT migration_name, started_at, finished_at, applied_steps_count, rolled_back_at FROM _prisma_migrations;` — expect one row for `00000000000000_init` with `applied_steps_count = 0` and `rolled_back_at` NULL.
6. **No further command runs in this step**. Specifically, **do not run `prisma migrate deploy`** against `dentalease_db` — the baseline is already the state of the DB; running deploy would attempt to re-execute `migration.sql` and fail noisily on `CREATE TABLE` or (worse) mutate state.

## 9. Post-adoption verification

| ID | Check | Expected |
|---|---|---|
| PA-01 | `prisma migrate status` on `dentalease_db` | "Database schema is up to date!" |
| PA-02 | `SELECT COUNT(*) FROM _prisma_migrations` | 1 |
| PA-03 | `pg_dump --schema-only` taken immediately before and after the marker | Byte-identical (the marker touches `_prisma_migrations`, no schema change) — minor exception: a new table `_prisma_migrations` appears in the "after" dump; verify no other diff |
| PA-04 | Application smoke tests (health check, one login, one appointment-list read) | Return 200 with no new errors |
| PA-05 | Observability dashboard | No new 5xx; `audit_logs` writing as normal |
| PA-06 | Record the pre- and post-adoption `pg_stat_user_tables` snapshot | Row counts unchanged |

## 10. Rollback and recovery

The `rollback.sql` in the migration folder is **disposable-DB only** (it drops the public schema). Production rollback paths:

| Scenario | Action |
|---|---|
| Marker inserted but a later step surfaces a problem | `prisma migrate resolve --rolled-back 00000000000000_init` — this only mutates `_prisma_migrations` (sets `rolled_back_at`). It does NOT undo any DDL (there was no DDL to begin with). |
| `_prisma_migrations` table itself needs removal | `DROP TABLE _prisma_migrations;` as a last-resort operator action; followed by a fresh credential rotation and a full post-mortem. |
| Catastrophic data corruption discovered after adoption | Restore from BK-01's dump into a fresh PG 18 instance; cut over according to the operator's DR runbook. The marker is not the root cause of any data change; investigate independently. |
| Application fails post-adoption | Roll back the application code to the last known-good release; the DB marker does not affect application behaviour. |

## 11. Explicit no-go triggers

Adoption **must not proceed** if any of the following is true at the maintenance-window start:

- Any §1–§6 item remains OPEN and is not covered by an owner-approved exception.
- SC-03's diff is not byte-identical to `drift.evidence.sql` (the DB differs from the documented canonical baseline in a way not yet classified).
- A current application-side incident is in progress.
- The on-call engineer is not briefed.
- Production monitoring is impaired (dashboards offline, alerting silenced).

## 12. Reviewer note

This checklist is prepared by the pack author. The independent reviewer uses it alongside `docs/database/DBA_REVIEW_PACK_PR4.md` and `docs/database/PR4_DRIFT_OPERATION_REGISTER.md` to decide whether the database foundation is **ready to schedule** for production adoption. **This document does not grant any approval, nor does it indicate that production adoption has occurred.** All items remain OPEN until closed with evidence.
