# DentalEase — PAY-01 Evidence Sprint Log v1

**Status:** LIVE LOG — updated 2026-12-05
**Project authority:** Ravindra Kumar Shori
**Owner authorisation received:** DBA read-only, Operations evidence collection, Developer disposable-DB verification
**Reference plan:** [docs/database/DENTALEASE_PAY01_EVIDENCE_CLOSURE_PLAN_V1.md](docs/database/DENTALEASE_PAY01_EVIDENCE_CLOSURE_PLAN_V1.md)
**Environment at log time:** `D:/Program Files/PostgreSQL/18/bin/psql` present; Node v24.15.0; pnpm present. **Disposable PG 18.6 was initialised at `%LOCALAPPDATA%\DentalEase-PG18-Q4`, run on 127.0.0.1:55432 for Q4 verification (2026-12-05), and stopped cleanly after tests completed. Data directory preserved.** Production port 5432 untouched throughout.

Governance preserved: no production DB connection, no live SQL execution, no application/Prisma/SQL/migration changes, no PAY-01 architectural approvals recorded. F-05-03 held. Stage 2 **NOT AUTHORISED**. PR #4 merge **NOT AUTHORISED**. Gate 4 **NO-GO**.

---

## 1. Evidence status snapshot

| Q | Topic | Status | Responsible | Evidence reference |
|---|---|---|---|---|
| **Q1** | Historical invoice-number inventory | **PENDING** — awaiting DBA | DBA | §2 — ready-to-run queries attached |
| **Q2** | Stored-procedure usage | **PARTIAL** — repo greps complete; Operations attestation outstanding | Developer (partial) + Operations | §3 — repo results + attestation template |
| **Q3** | Views/matviews referencing `invoices.invoice_number` | **PENDING** — awaiting DBA | DBA + Developer | §4 — ready-to-run queries attached |
| **Q4** | Prisma 5.20 `$queryRaw` + `ON CONFLICT RETURNING` + UUID cast | **VERIFIED** (2026-12-05) — three independent passes: SQL-only (8/8), Prisma 5.22.0 (9/9, repo install), **Prisma exactly 5.20.0 (9/9, isolated workspace)**. See §5. | Developer | §5 — results captured for all three |
| **Q5** | PAC-LG-007 backup/restore drill | **PENDING** — awaiting Operations | Operations | §6 — five-item checklist |

No item is VERIFIED yet.

---

## 2. Q1 — Historical invoice-number inventory

**Status:** PENDING — awaiting DBA execution window.

**Responsible:** DBA.

**Owner authorisation:** read-only live-DB access granted (owner-authorised DBA read-only checks).

**Queries to execute** (read-only; six queries; copy verbatim from [plan §2.3](docs/database/DENTALEASE_PAY01_EVIDENCE_CLOSURE_PLAN_V1.md)):

- Q1-A format distribution (five_digit / four_digit / malformed / empty_or_null)
- Q1-B duplicates per (clinic_id, invoice_number) — **expected zero**
- Q1-C max_seq per (clinic_id, year) — feeds M2 seed
- Q1-D malformed sample (LIMIT 200) — for operator review
- Q1-E year-drift sample (LIMIT 200) — informational
- Q1-F clinics with non-default `settings.invoicePrefix` — feeds PAY-01-D

**Required evidence capture:**
- Query output per step archived to owner-visible evidence folder.
- DBA sign-off recording run time, Postgres server identity (host, port — redacted as needed), and row counts.

**Pass / fail per plan:**
- Pass: Q1-B zero rows; Q1-C complete; Q1-D empty or owner-reviewed.
- Fail: any Q1-B duplicate → stop; any Q1-D malformed row → owner review.

**Observations:** _to be filled on execution._

---

## 3. Q2 — Stored-procedure usage

**Status:** PARTIAL.

**S-1 Repository grep for app callers (Developer — completed 2026-12-05):**

Command:
```
grep -rniE "generate_invoice_from_treatments|CALL\s+generate_invoice|SELECT\s+generate_invoice" apps/api/src/
```
Result: **no matches.** No application code path invokes the stored procedure.

**S-2 Repository grep for admin scripts / ops tools (Developer — completed 2026-12-05):**

Command:
```
grep -rniE "generate_invoice" .github/ scripts/ ops/ Makefile 2>&1
```
Result: `.github/`, `scripts/`, `ops/` and `Makefile` directories/files do not exist in the repository. **No match possible; no admin-script caller present.**

**S-3 Operations attestation (Operations — PENDING):**

Attestation template for Operations lead + owner countersign:

> I, _______________________ (Operations lead), attest that as of _______________ (date):
> - No operator invokes the PL/pgSQL stored procedure located at `database/stored_procedures.sql:200` ("Create draft invoice (number filled by trigger)") through `psql`, `pgAdmin`, or any admin tool against the DentalEase production database.
> - No external vendor integration or SaaS tool invokes this procedure.
> - No scheduled DB job, cron, or `pg_cron` entry invokes it.
> - I countersign that these conditions must remain true until the procedure is either updated (M3a) or dropped (M3b).
>
> Signature (Operations): _____________________    Date: __________
> Signature (Owner): __________________________    Date: __________

**S-4 / S-5 Optional DBA log audit:** DBA may enable `pgaudit.log = 'function'` on a staging replica for a 7–14 day observation window and check `pg_stat_user_functions` for prior invocation counts. Only triggered if owner wants extra assurance beyond S-3.

**Interim classification:** S-1 and S-2 are VERIFIED (negative); S-3 attestation outstanding. **Overall Q2 cannot be declared VERIFIED by repo grep alone.** Operations attestation is the decisive input per owner directive.

---

## 4. Q3 — Views / matviews referencing `invoices.invoice_number`

**Status:** PENDING — awaiting DBA execution.

**S-1 Repository grep (Developer — scheduled but not yet executed in this task, to stay within the sprint's declared Q4-first scope):** can be run on request; narrow inspection sufficient.

**S-2 pg_depend queries (DBA — read-only; copy verbatim from [plan §4.3](docs/database/DENTALEASE_PAY01_EVIDENCE_CLOSURE_PLAN_V1.md)):**

Three queries:
1. Dependencies on `generate_invoice_number()` function.
2. Dependencies on `trg_invoices_number` trigger.
3. Views and matviews referencing `invoice_number` via `pg_get_viewdef … ILIKE '%invoice_number%'`.

**Required evidence capture:** full query output archived.

**Pass / fail per plan:**
- Pass: no unexpected dependents.
- Fail: any dependent view/matview surfaces → block M4; expand PAY-01 scope; surface to owner.

**Observations:** _to be filled on execution._

---

## 5. Q4 — Prisma 5.20 `$queryRaw` + `ON CONFLICT RETURNING` + UUID cast

**Status:** VERIFIED (2026-12-05). Both SQL-level and Prisma-layer tests PASS.

### 5.1 Infrastructure provisioned (owner-authorised)

| Item | Value |
|---|---|
| PostgreSQL version | **18.6** (`postgres (PostgreSQL) 18.6`; `PostgreSQL 18.6 on x86_64-windows, compiled by msvc-19.44.35228, 64-bit`) |
| Binaries | `D:\Program Files\PostgreSQL\18\bin` |
| Dedicated data directory | `C:\Users\ravin\AppData\Local\DentalEase-PG18-Q4` (preserved post-test) |
| Cluster bind | `127.0.0.1:55432` only (`listen_addresses = '127.0.0.1'`, `port = 55432`) |
| Authentication | `--auth-local=trust --auth-host=trust` (local-loopback only) |
| Windows service registration | None |
| Test database | `dentalease_q4_test` |
| Node version | v24.15.0 |
| Prisma installed version | **5.22.0** (`@prisma/client` + `prisma` at `D:\ravishori\DentistAptSystem\node_modules\`; `apps/api/package.json` declares `^5.20.0`; semver-resolved to 5.22.0) |

**Production port 5432 remained untouched throughout.** Verified active before, during, and after the test.

### 5.2 Setup commands executed

```
"D:\Program Files\PostgreSQL\18\bin\initdb.exe" -D %LOCALAPPDATA%\DentalEase-PG18-Q4 \
    -U postgres --auth-local=trust --auth-host=trust -E UTF8 --no-locale
# Edit postgresql.conf: port = 55432; listen_addresses = '127.0.0.1'
"D:\Program Files\PostgreSQL\18\bin\pg_ctl.exe" -D %LOCALAPPDATA%\DentalEase-PG18-Q4 -l startup.log -w start
"D:\Program Files\PostgreSQL\18\bin\psql.exe" -h 127.0.0.1 -p 55432 -U postgres -d postgres \
    -c "CREATE DATABASE dentalease_q4_test;"
```

### 5.3 SQL-level test — PASS

**Script:** [docs/database/test-scripts/pay01_q4_sql_test.sql](docs/database/test-scripts/pay01_q4_sql_test.sql) (copy from scratchpad).

**Execution:**
```
"D:\Program Files\PostgreSQL\18\bin\psql.exe" -h 127.0.0.1 -p 55432 -U postgres \
    -d dentalease_q4_test -v ON_ERROR_STOP=1 -f <path-to-script>
```

**Results (verbatim):**

| Check | Expected | Actual | Result |
|---|---|---|---|
| Q4-A table creation | `CREATE TABLE` | `CREATE TABLE` + `TRUNCATE TABLE` | PASS |
| Q4-B seq 1 | 1 | 1 | PASS |
| Q4-B seq 2 | 2 | 2 | PASS |
| Q4-B seq 3 | 3 | 3 | PASS |
| Q4-C in-tx seq 4 | 4 | 4 | PASS |
| Q4-C rollback → `next_seq` | 4 (no gap) | **4** | PASS |
| Q4-D fresh clinic/year | 1 | 1 | PASS |
| Q4-E final state | 2 rows: (clinic1, 2026, next=4), (clinic2, 2027, next=2) | matches | PASS |

**SQL-level verdict:** `INSERT … ON CONFLICT DO UPDATE RETURNING` with explicit `::uuid` cast works correctly on PostgreSQL 18.6, including transaction rollback preserving no numbering gap.

### 5.4 Prisma-layer test — PASS

**Script:** [docs/database/test-scripts/pay01_q4_prisma_test.mjs](docs/database/test-scripts/pay01_q4_prisma_test.mjs) (copy from scratchpad).

**Execution:**
```
$env:DATABASE_URL = "postgresql://postgres@127.0.0.1:55432/dentalease_q4_test?schema=public"
node <path-to-script>
```

**Results (verbatim):**

| Check | Expected | Actual | Result |
|---|---|---|---|
| T1-seq1 | 1 | 1 | PASS |
| T1-seq2 | 2 | 2 | PASS |
| T1-seq3 | 3 | 3 | PASS |
| T2-insideTx-seq4 | 4 | 4 | PASS |
| T2-nextSeqAfterRollback | 4 (no gap) | 4 | PASS |
| T3-freshClinicYear (clinic2, 2027) | 1 | 1 | PASS |
| T4-resumeAtFour (clinic1, 2026 after rollback) | 4 | 4 | PASS |
| T5-tenConcurrent sorted seqs | [5…14] | [5, 6, 7, 8, 9, 10, 11, 12, 13, 14] | PASS |
| T5-finalNextSeq | 15 | 15 | PASS |

Final stdout line: `ALL PRISMA-LAYER CHECKS PASS` (exit code 0).

**Prisma-layer verdict:** Prisma 5.22.0 `$queryRaw` with tagged-template parameterisation (`${clinicId}::uuid`, `${year}`) correctly binds UUID and integer values; `ON CONFLICT DO UPDATE RETURNING` returns the expected integer sequence; `prisma.$transaction(async tx => …)` with thrown error rolls back the counter UPDATE, preserving no gap.

### 5.5 Reproducible test scripts (repository-controlled)

Both scripts copied to `docs/database/test-scripts/` (untracked; not committed):

- `docs/database/test-scripts/pay01_q4_sql_test.sql` (2 801 bytes)
- `docs/database/test-scripts/pay01_q4_prisma_test.mjs` (3 985 bytes)

Original scratchpad copies preserved. No credentials in either file (database user `postgres`, no password, loopback-only).

### 5.6 Prisma-version note

The installed Prisma version is **5.22.0**, resolved from `apps/api/package.json`'s `^5.20.0`. The test therefore covers 5.22.0's behaviour. 5.20.0 to 5.22.0 is a patch-plus-minor range within the same major; semver convention asserts no breaking changes, and the behaviour verified here is foundational (`$queryRaw` + `ON CONFLICT RETURNING`) which has been stable across the 5.x series per Prisma release notes. Owner should be aware that if the project pins to a specific 5.20.x point release later, a re-verification is cheap (same scripts, different node_modules).

### 5.7 Cluster lifecycle

- Started: 2026-12-05 (pg_ctl start -w succeeded; port 55432 opened).
- Both tests executed against disposable DB only.
- Stopped cleanly: `pg_ctl -D <dir> -m fast stop` → "server stopped".
- Port 55432 confirmed closed; port 5432 (production) confirmed still open.
- Data directory `%LOCALAPPDATA%\DentalEase-PG18-Q4` **preserved** per task cleanup directive (not deleted automatically).

### 5.8 Verdict

**Q4 VERIFIED** on both SQL-level and Prisma-layer. Satisfies the "Q4 may be marked VERIFIED only if BOTH SQL-level and Prisma-level tests pass" criterion.

### 5.9 Exact Prisma 5.20.0 compatibility verification (2026-12-05)

Owner asked for a third pass against **exactly 5.20.0** (not the semver-resolved 5.22.0 that `apps/api`'s `^5.20.0` pulled). Executed in an isolated test workspace **outside the repository application directories**; the DentalEase `package.json`, lockfile, `node_modules`, and generated client were **not modified**.

**Isolated workspace:**
- Path: `C:\Users\ravin\AppData\Local\Temp\claude\5765a9eb4f12394a\bfb2b3a5-e293-4626-8ed3-9a7c8759e2b1\scratchpad\pay01_q4_prisma_5_20_ws`
- `npm install --no-package-lock prisma@5.20.0 @prisma/client@5.20.0`
- Installed versions (verified from each `package.json`):
  - `prisma` → **5.20.0**
  - `@prisma/client` → **5.20.0**
- Prisma CLI self-report: `Schema Wasm: @prisma/prisma-schema-wasm 5.20.0-12.06fc58a368dc7be9fbbbe894adf8d445d208c284`.
- Minimal schema with one placeholder model to satisfy 5.20.0's "no models" refusal (5.20.0 rejects a models-free schema; 5.22.0 generates a minimal client without one). Placeholder model `ClinicInvoiceCounterProbe` is unused by the test; the test uses `$queryRaw` throughout.

**Infrastructure:** restarted the same disposable PG 18.6 cluster at `127.0.0.1:55432` against database `dentalease_q4_test`. Production port 5432 verified open and untouched throughout.

**Test:**
```
$env:DATABASE_URL = "postgresql://postgres@127.0.0.1:55432/dentalease_q4_test?schema=public"
node test.mjs
```

**Results (verbatim):**

| Check | Expected | Actual | Result |
|---|---|---|---|
| T1-seq1 | 1 | 1 | PASS |
| T1-seq2 | 2 | 2 | PASS |
| T1-seq3 | 3 | 3 | PASS |
| T2-insideTx-seq4 | 4 | 4 | PASS |
| T2-nextSeqAfterRollback | 4 (no gap) | 4 | PASS |
| T3-freshClinicYear (clinic2, 2027) | 1 | 1 | PASS |
| T4-resumeAtFour | 4 | 4 | PASS |
| T5-tenConcurrent sorted | [5…14] | [5, 6, 7, 8, 9, 10, 11, 12, 13, 14] | PASS |
| T5-finalNextSeq | 15 | 15 | PASS |

Final stdout: `ALL PRISMA 5.20.0 CHECKS PASS` (exit code 0).

**Reproducible test artefacts** copied to `docs/database/test-scripts/`:
- `pay01_q4_prisma_5_20_test.mjs` — Prisma 5.20.0 integration test (3 259 B)
- `pay01_q4_prisma_5_20_schema.prisma` — minimal schema with placeholder model (406 B)

**Repository untouched verification:**
- `apps/api/package.json` SHA-256: `7DCE1D41B159C14E2A27D2DBE5688146D0AB1BF00D67B0AAEC1DF4CA66DD3AE3` (unchanged pre- and post-test).
- `D:\ravishori\DentistAptSystem\node_modules\@prisma\client` reports version `5.22.0` (unchanged — the exact 5.20.0 install happened only in the isolated scratchpad workspace).

**Cluster lifecycle (this pass):** restarted, tests executed, stopped cleanly (`server stopped`, port 55432 closed, port 5432 still up). Data directory preserved at `%LOCALAPPDATA%\DentalEase-PG18-Q4`.

**Exact Prisma 5.20.0 compatibility verdict:** **VERIFIED**. All nine integration checks pass on `prisma@5.20.0` + `@prisma/client@5.20.0`.

### 5.10 Three-pass evidence summary

| Pass | Target | Scripts | Checks | Result |
|---|---|---|---|---|
| A | PG 18.6 SQL semantics (no Prisma) | `pay01_q4_sql_test.sql` | 8 | PASS |
| B | Prisma 5.22.0 (`^5.20.0` resolution in repo `node_modules`) | `pay01_q4_prisma_test.mjs` | 9 | PASS |
| C | Prisma **exactly 5.20.0** (isolated scratchpad install) | `pay01_q4_prisma_5_20_test.mjs` + `pay01_q4_prisma_5_20_schema.prisma` | 9 | PASS |

All three passes support the Q4 VERIFIED verdict.

---

## 6. Q5 — PAC-LG-007 backup/restore drill

**Status:** PENDING — awaiting Operations attestation.

**Checklist for Operations lead** (five items; copy verbatim from [plan §6.3](docs/database/DENTALEASE_PAY01_EVIDENCE_CLOSURE_PLAN_V1.md)):

| # | Item | Required status |
|---|---|---|
| 5a | PAC-LG-007 last successful backup verified within the last 7 days | Date-stamped backup artefact |
| 5b | Full restore drill on disposable environment within the last 90 days | Drill report |
| 5c | Restore runbook current | Operations attestation |
| 5d | On-call owner identified for migration window | Operations attestation |
| 5e | Migration-window change ticket drafted with rollback procedure attached | Change-management artefact |

**Sign-off:** Operations lead signs; owner (Ravindra) countersigns. Both signatures attached to the migration PR before execution.

**Observations:** _to be filled on execution._

---

## 7. Dependencies refresher

```
Q1 ──┬─▶ feeds PAY-01 M2 seed values
     └─▶ Q1-F feeds PAY-01-D decision

Q2 ───▶ decides PAY-01-B (M3a UPDATE vs M3b RETIRE)

Q3 ───▶ gates PAY-01 M4 (drop trigger + function)

Q4 ───▶ gates PAY-01 Stage 2 implementation PR code shape confirmation

Q5 ───▶ gates PAY-01 production migration window
```

All five must close VERIFIED before Stage 2 migration executes.

---

## 8. Outstanding evidence requests (handoff summary)

### 8.1 DBA

- **Q1 (six read-only queries)** — invoice-number inventory + per-clinic prefix usage. Permission: read-only session; owner-authorised. Target: live production DB during a scheduled window. Archive output to the evidence folder.
- **Q3 S-2 (three `pg_depend` queries)** — dependency inspection of `generate_invoice_number` function and `trg_invoices_number` trigger; plus view/matview catalog scan for `invoice_number` references. Permission: read-only. Archive output.

### 8.2 Operations

- **Q2 S-3 attestation** — sign the attestation template in §3 that no operator / external tool / scheduled job invokes the stored procedure. Owner countersigns. Return signed form to the evidence folder.
- **Q5 five-item checklist** — complete each item with date-stamped evidence; Operations lead signs; owner countersigns.

### 8.3 Developer

- **Q4 completion** (unblocked by a running disposable PG 18.6):
  1. Start a disposable PG 18.6 at a known port (e.g. 55432).
  2. Run the SQL-only test at `C:\Users\ravin\AppData\Local\Temp\claude\5765a9eb4f12394a\bfb2b3a5-e293-4626-8ed3-9a7c8759e2b1\scratchpad\pay01_q4_test.sql`.
  3. Author and run the Prisma-layer test per plan §5.3.
  4. Record results in this log §5.

---

## 9. Explicit non-actions

- No connection to production database.
- No live SQL execution.
- No application, Prisma, SQL, or migration file modified.
- No production credential inspection.
- No PAY-01 architectural approvals recorded.
- Existing financial safeguards preserved.
- F-05-03 refund workstream deferred.
- No Stage 2 initiated; no PR #4 merge.

---

## 10. Related documents

- [docs/database/DENTALEASE_PAY01_EVIDENCE_CLOSURE_PLAN_V1.md](docs/database/DENTALEASE_PAY01_EVIDENCE_CLOSURE_PLAN_V1.md) — authoritative plan (original verification procedures preserved)
- [docs/database/DENTALEASE_PAY01_OWNER_DECISION_SHEET_V1.md](docs/database/DENTALEASE_PAY01_OWNER_DECISION_SHEET_V1.md)
- [docs/database/DENTALEASE_PAY01_MIGRATION_READINESS_V1.md](docs/database/DENTALEASE_PAY01_MIGRATION_READINESS_V1.md)
- [docs/database/DENTALEASE_PAY01_INVOICE_NUMBERING_OWNER_DECISION_V1.md](docs/database/DENTALEASE_PAY01_INVOICE_NUMBERING_OWNER_DECISION_V1.md)
- [docs/database/OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md)
