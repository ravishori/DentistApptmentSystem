# DentalEase — PAY-01 Evidence Closure Plan v1

**Status:** PLAN — no execution, no owner approvals
**Prepared by:** Claude (independent read-only verification)
**Project authority:** Ravindra Kumar Shori
**Date:** 2026-12-05
**Reference:** [docs/database/DENTALEASE_PAY01_OWNER_DECISION_SHEET_V1.md](docs/database/DENTALEASE_PAY01_OWNER_DECISION_SHEET_V1.md)

Governance preserved: Stage 2 **NOT AUTHORISED**, PR #4 merge **NOT AUTHORISED**, Gate 4 **NO-GO**. F-05-03 held. Existing approved safeguards preserved.

---

## 1. Verification matrix

| Q | Topic | Method class | Responsible | Live DB required? | Blocks |
|---|---|---|---|---|---|
| Q1 | Historical invoice-number inventory | DBA-authorised live DB read-only + repository-only cross-check | **DBA** + Developer | **Yes** (read-only) | PAY-01 M2 seed |
| Q2 | Stored-procedure usage | Repository inspection + Operations attestation + Disposable-DB observation | **Developer** (repo) + **Operations** (attestation) | No — if attestation covers all callers; otherwise live log audit | PAY-01-B choice between M3a and M3b |
| Q3 | Views / matviews referencing `invoices.invoice_number` | Repository inspection + DBA-authorised `pg_depend` query | **Developer** (repo) + **DBA** (pg_depend) | Yes (read-only pg_depend) for exhaustive coverage | PAY-01 M4 drop-trigger safety |
| Q4 | Prisma 5.20 `$queryRaw` + `ON CONFLICT RETURNING` with UUID cast | Disposable PG 18.6 + Prisma 5.20 integration test | **Developer** | No | PAY-01 Stage 2 implementation |
| Q5 | PAC-LG-007 backup/restore drill currency | Operations attestation | **Operations** | No — attestation only | PAY-01 production migration window |

**Principle:** use the least-privileged, least-production-exposed method that establishes the evidence. Live DB access is required only where SQL diagnostics on production data are the only path (Q1, Q3 pg_depend).

---

## 2. Q1 — Historical invoice-number inventory

### 2.1 Objective

Catalogue existing `invoices.invoice_number` values across the live DB to determine:
- Count of **5-digit** (`INV-YYYY-NNNNN`) vs **4-digit** (`INV-YYYY-NNNN`) vs **malformed** formats.
- Any duplicates per `(clinic_id, invoice_number)` (should be zero).
- Any cross-year collisions after parsing the suffix.
- The `MAX(seq)` per `(clinic_id, year)` needed to seed `clinic_invoice_counters`.

### 2.2 Required permissions

- DBA-authorised **read-only** connection to the live DB.
- Owner-signed authorisation for the DBA to run the queries during a scheduled window.
- No write access, no superuser.

### 2.3 Queries (read-only; DO NOT execute from this task)

```sql
-- Q1-A Format distribution
SELECT
  COUNT(*)                                                        AS total,
  COUNT(*) FILTER (WHERE invoice_number ~ '^INV-[0-9]{4}-[0-9]{5}$')       AS five_digit,
  COUNT(*) FILTER (WHERE invoice_number ~ '^INV-[0-9]{4}-[0-9]{4}$')       AS four_digit,
  COUNT(*) FILTER (WHERE invoice_number !~ '^INV-[0-9]{4}-[0-9]{4,5}$')    AS malformed,
  COUNT(*) FILTER (WHERE invoice_number IS NULL OR invoice_number = '')    AS empty_or_null
FROM invoices;

-- Q1-B Duplicates (expected count: 0)
SELECT clinic_id, invoice_number, COUNT(*)
  FROM invoices
 GROUP BY clinic_id, invoice_number
HAVING COUNT(*) > 1;

-- Q1-C Max sequence per (clinic, year) from well-formed numbers
SELECT
  clinic_id,
  EXTRACT(YEAR FROM invoice_date)::INT AS year,
  MAX(CAST((REGEXP_MATCH(invoice_number, '^INV-[0-9]{4}-([0-9]{4,5})$'))[1] AS INT)) AS max_seq,
  COUNT(*) AS invoice_count
  FROM invoices
 WHERE invoice_number ~ '^INV-[0-9]{4}-[0-9]{4,5}$'
 GROUP BY clinic_id, EXTRACT(YEAR FROM invoice_date)
 ORDER BY clinic_id, year;

-- Q1-D Malformed sample (for operator review, limited)
SELECT id, clinic_id, invoice_number, invoice_date, created_at
  FROM invoices
 WHERE invoice_number !~ '^INV-[0-9]{4}-[0-9]{4,5}$'
    OR invoice_number IS NULL
 LIMIT 200;

-- Q1-E Year drift check: invoice_date year vs embedded year in invoice_number
SELECT clinic_id, invoice_number, invoice_date,
       (REGEXP_MATCH(invoice_number, '^INV-([0-9]{4})-'))[1] AS embedded_year,
       EXTRACT(YEAR FROM invoice_date)::INT                    AS date_year
  FROM invoices
 WHERE invoice_number ~ '^INV-[0-9]{4}-[0-9]{4,5}$'
   AND (REGEXP_MATCH(invoice_number, '^INV-([0-9]{4})-'))[1]::INT <> EXTRACT(YEAR FROM invoice_date)::INT
 LIMIT 200;

-- Q1-F Per-clinic prefix usage (feeds PAY-01-D)
SELECT id, name, settings->>'invoicePrefix' AS invoice_prefix
  FROM clinics
 WHERE settings ? 'invoicePrefix';
```

### 2.4 Expected evidence

- Q1-A: counts captured.
- Q1-B: zero rows (any hit is a prior data integrity breach to be surfaced to owner).
- Q1-C: full table of `(clinic_id, year, max_seq, invoice_count)` — feeds M2 seed.
- Q1-D: list of malformed rows, each flagged for operator review; excluded from seed.
- Q1-E: list of year-drift rows (embedded year ≠ invoice_date year) — informational; helps diagnose any historical trigger inconsistencies.
- Q1-F: list of clinics with non-default invoice prefixes — directly feeds PAY-01-D.

### 2.5 Pass / fail criteria

- **Pass (M2 seed proceeds):** Q1-B returns zero; Q1-C is complete; Q1-D is empty or owner-reviewed before M2.
- **Fail:** any Q1-B duplicate → stop and escalate; any malformed row → owner review before M2.

### 2.6 Dependencies and stop conditions

- Owner authorisation to run queries on production in a scheduled window.
- DBA runs queries; archives output to a non-public evidence folder.
- Stop condition: if the DBA cannot gain read-only authorisation, M2 is blocked.

---

## 3. Q2 — Stored-procedure usage

### 3.1 Objective

Determine whether the PL/pgSQL stored procedure at [database/stored_procedures.sql:200](database/stored_procedures.sql:200) (which inserts into `invoices` without supplying `invoice_number`, relying on `trg_invoices_number`) is actually invoked in production. Drives PAY-01-B (M3a update vs M3b retire).

### 3.2 Required permissions

- Developer: repository grep (already done; no app-code callers found).
- Operations: operator attestation.
- DBA (optional): live log audit for CALL invocations.

### 3.3 Verification steps

| Step | Method | Expected evidence |
|---|---|---|
| S-1 | Repository grep for app callers: `grep -rniE "generate_invoice_from_treatments\|CALL\s+generate_invoice\|SELECT\s+generate_invoice" apps/api/src/` | VERIFIED empty in this audit |
| S-2 | Repository grep for admin scripts / ops tools / Postgres jobs: `grep -rniE "generate_invoice" .github/ scripts/ ops/ Makefile 2>&1` (narrow directories) | Developer runs; archives result |
| S-3 | Operations attestation: owner-signed statement that no operator, external vendor integration, or scheduled DB job invokes the stored procedure | Signed statement |
| S-4 (optional) | DBA-authorised log audit: enable `log_min_duration_statement = 0` or `pgaudit.log = 'function'` on a staging replica for an observation window (7–14 days) and grep for the procedure's CREATE name in the log | Report of CALL frequency |
| S-5 (optional) | DBA-authorised `pg_stat_user_functions` snapshot (if `track_functions = pl` is enabled) to count prior invocations since last PG restart | Call count |

### 3.4 Pass / fail criteria

- **M3b viable** (retire the procedure): S-1 + S-2 empty AND S-3 attestation signed by owner AND (S-4 or S-5 evidence shows zero invocations if the owner wants extra assurance).
- **M3a required** (update the procedure): any of S-1 / S-2 / S-4 / S-5 shows evidence of invocation; or owner declines to sign S-3.

### 3.5 Dependencies and stop conditions

- S-1 is the lightest check; already done.
- S-3 is the decisive non-technical input; if the owner is unwilling to attest, default to M3a.
- S-4 / S-5 require DBA access and are optional defence-in-depth.

---

## 4. Q3 — Views / matviews referencing `invoices.invoice_number`

### 4.1 Objective

Confirm that dropping the DB trigger + function (and possibly the stored procedure under M3b) does not break any committed or live-DB view, matview, or function that depends on either.

### 4.2 Required permissions

- Developer: repository inspection (already performed in narrow scope; two matviews exist in canonical SQL; their bodies were not line-audited in this task).
- DBA: read-only `pg_depend` query on live DB for exhaustive coverage.

### 4.3 Verification steps

**S-1 Repository grep (Developer):**

```
grep -nE "CREATE\s+(OR\s+REPLACE\s+)?(MATERIALIZED\s+)?VIEW" database/schema.sql database/matviews.sql database/views.sql 2>&1
```

For each matched view/matview, inspect the body for `invoice_number`, `generate_invoice_number`, `trg_invoices_number` references.

**S-2 pg_depend query (DBA, read-only):**

```sql
-- All dependencies on the trigger function
SELECT
  dep.deptype,
  cls.relname        AS dependent_relation,
  pg_get_userbyid(cls.relowner) AS owner,
  pg_get_functiondef(f.oid)     AS function_def
FROM pg_proc f
JOIN pg_depend dep ON dep.refobjid = f.oid
LEFT JOIN pg_class cls ON cls.oid = dep.objid
WHERE f.proname = 'generate_invoice_number';

-- All dependencies on the trigger
SELECT
  dep.deptype,
  cls.relname AS referrer,
  pg_get_userbyid(cls.relowner) AS owner
FROM pg_trigger t
JOIN pg_depend dep ON dep.objid = t.oid
LEFT JOIN pg_class cls ON cls.oid = dep.refobjid
WHERE t.tgname = 'trg_invoices_number';

-- Views and matviews referencing invoices.invoice_number
SELECT
  n.nspname AS schema_name,
  c.relname AS view_name,
  c.relkind
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind IN ('v', 'm')
  AND pg_get_viewdef(c.oid, true) ILIKE '%invoice_number%';
```

### 4.4 Pass / fail criteria

- **Pass (M4 safe):** S-1 returns no view/matview referencing the trigger or function; S-2 returns no unexpected dependents.
- **Fail:** any dependent view/matview surfaces — requires owner-reviewed update of the view or scope expansion of M3a/M3b.

### 4.5 Dependencies and stop conditions

- S-1 is low-cost; developer can complete today.
- S-2 requires DBA read-only access; blocks M4 until completed.
- Stop condition: any unexpected dependency → do not drop the trigger; update PAY-01 scope and surface to owner.

---

## 5. Q4 — Prisma 5.20 `$queryRaw` + `ON CONFLICT RETURNING` + UUID cast

### 5.1 Objective

Verify that the proposed PAY-01 allocation query works as expected under the project's Prisma version and PG target.

### 5.2 Required permissions

- Developer: local workstation with Node, Prisma 5.20, and a disposable PostgreSQL 18.6 instance (Docker or local). No production credentials; no live DB access.

### 5.3 Minimal reproducible test (DESIGN ONLY; NOT EXECUTED here)

Create a disposable project (or use the existing test harness) and run:

```ts
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  // Create a disposable table that mirrors clinic_invoice_counters
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS clinic_invoice_counters (
      clinic_id UUID NOT NULL,
      year INT NOT NULL,
      next_seq INT NOT NULL DEFAULT 1,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (clinic_id, year)
    );
  `);

  const clinicId = '00000000-0000-0000-0000-000000000001';
  const year = 2026;

  // Verify three sequential allocations
  for (let i = 1; i <= 3; i++) {
    const rows = await prisma.$queryRaw<Array<{ allocated_seq: number }>>`
      INSERT INTO clinic_invoice_counters (clinic_id, year, next_seq)
      VALUES (${clinicId}::uuid, ${year}, 2)
      ON CONFLICT (clinic_id, year) DO UPDATE
        SET next_seq = clinic_invoice_counters.next_seq + 1,
            updated_at = NOW()
      RETURNING next_seq - 1 AS allocated_seq`;
    console.assert(rows[0].allocated_seq === i, `expected ${i}, got ${rows[0].allocated_seq}`);
  }

  // Verify rollback preserves no gap
  await prisma.$transaction(async (tx) => {
    const r = await tx.$queryRaw<Array<{ allocated_seq: number }>>`
      INSERT INTO clinic_invoice_counters (clinic_id, year, next_seq)
      VALUES (${clinicId}::uuid, ${year}, 2)
      ON CONFLICT (clinic_id, year) DO UPDATE
        SET next_seq = clinic_invoice_counters.next_seq + 1,
            updated_at = NOW()
      RETURNING next_seq - 1 AS allocated_seq`;
    throw new Error('forced abort');  // rolls back the tx
  }).catch(() => {});
  const after = await prisma.$queryRaw<Array<{ next_seq: number }>>`
    SELECT next_seq FROM clinic_invoice_counters WHERE clinic_id = ${clinicId}::uuid AND year = ${year}`;
  console.assert(after[0].next_seq === 4, 'rollback should keep next_seq at 4');

  // Verify concurrent allocations (two sessions)
  await Promise.all(
    Array.from({ length: 10 }, () =>
      prisma.$queryRaw`
        INSERT INTO clinic_invoice_counters (clinic_id, year, next_seq)
        VALUES (${clinicId}::uuid, ${year}, 2)
        ON CONFLICT (clinic_id, year) DO UPDATE
          SET next_seq = clinic_invoice_counters.next_seq + 1,
              updated_at = NOW()
        RETURNING next_seq - 1 AS allocated_seq`
    )
  );
  const final = await prisma.$queryRaw<Array<{ next_seq: number }>>`
    SELECT next_seq FROM clinic_invoice_counters WHERE clinic_id = ${clinicId}::uuid AND year = ${year}`;
  // After 3 initial + 10 concurrent = 13 allocations; next_seq should be 14
  console.assert(final[0].next_seq === 14, `expected 14, got ${final[0].next_seq}`);
}
main().catch(e => { console.error(e); process.exit(1); });
```

### 5.4 Expected evidence

- All three assertions pass.
- No Prisma type errors; no `UUID cannot be converted` errors.
- Concurrent run produces exactly 10 distinct `allocated_seq` values with `next_seq` landing at 14.

### 5.5 Pass / fail criteria

- **Pass:** the test runs to completion and all assertions hold.
- **Fail (any):** record the exact error and adjust the query shape (e.g. explicit `::uuid` cast placement; alternative binding mechanism; or fall back to `prisma.$executeRawUnsafe` + separate `SELECT RETURNING` — undesirable).

### 5.6 Dependencies and stop conditions

- Local Node + Prisma 5.20 + PG 18.6 container.
- No production credentials.
- Stop condition: if Prisma 5.20's tagged-template parameterisation does not accept `${clinicId}::uuid`, PAY-01 implementation must use a different pattern — surface to owner.

---

## 6. Q5 — PAC-LG-007 backup/restore drill

### 6.1 Objective

Confirm that the production backup/restore procedure (PAC-LG-007) has been rehearsed recently enough to be relied upon as the rollback envelope for any PAY-01 migration.

### 6.2 Required permissions

- Operations attestation; no technical access required by the developer for this evidence.

### 6.3 Verification checklist (Operations)

| # | Item | Status required |
|---|---|---|
| 5a | PAC-LG-007 last successful backup verified within the last 7 days | Date-stamped backup artefact recorded |
| 5b | Full restore drill on a disposable environment within the last 90 days | Drill report attached to the evidence folder |
| 5c | Restore runbook current (points at current infrastructure; credentials valid) | Operations attestation |
| 5d | On-call owner identified for the migration window | Operations attestation |
| 5e | Migration-window change ticket drafted with rollback procedure attached | Change-management artefact |

### 6.4 Pass / fail criteria

- **Pass:** all five items signed off by Operations lead and acknowledged by owner.
- **Fail:** any item outstanding → production migration window cannot open; reschedule after remediation.

### 6.5 Sign-off requirement

Operations lead signs; owner (Ravindra) countersigns. Both signatures attached to the migration PR before execution.

---

## 7. Dependencies between the five items

```
Q1 ──┬─▶ Feeds PAY-01 M2 seed values
     └─▶ Q1-F feeds PAY-01-D decision

Q2 ───▶ Decides PAY-01-B (M3a or M3b)

Q3 ───▶ Gates PAY-01 M4 (drop trigger + function)

Q4 ───▶ Gates PAY-01 Stage 2 implementation PR (code shape confirmed)

Q5 ───▶ Gates PAY-01 production migration window
```

**All five must close before the Stage 2 migration executes.** Q1–Q4 can proceed in parallel. Q5 is operational and can be initiated at any time.

---

## 8. Role responsibilities summary

| Role | Responsibilities |
|---|---|
| **Developer** | Repository greps (Q2 S-1/S-2, Q3 S-1); author and run Q4 test on disposable DB; prepare the Q1 queries for DBA execution. |
| **DBA** | Execute read-only queries Q1-A…Q1-F and Q3 S-2 against the live DB in an owner-authorised window; archive results. |
| **Operations** | Q2 S-3 attestation; Q2 S-4/S-5 log audit if owner requests; Q5 complete checklist with sign-off. |
| **Owner (Ravindra)** | Authorise DBA access; accept or reject attestations; make PAY-01-B choice between M3a and M3b; countersign Q5. |

---

## 9. What this plan does NOT do

- No SQL executed against any live database by this task.
- No code, Prisma, SQL, migration, or DB state modified.
- No owner approval filled or inferred.
- No production credentials inspected.
- No Stage 2 initiated.
- No PR #4 merge.

---

## 10. Governance

- No application source, Prisma schema, canonical SQL, enum, column, migration, Razorpay configuration, Prisma client, or database state modified.
- No commit, push, merge, reset, stash, clean, or branch switch.
- No database connection, test execution, or production credential inspection.
- No owner approval filled.
- Existing approved safeguards preserved.
- F-05-03 refund workstream **deferred**.
- **Stage 2 implementation: NOT AUTHORISED.**
- **PR #4 merge: NOT AUTHORISED.**
- **Gate 4 production adoption: NO-GO.**
- Repository **not production-ready**.

---

## 11. Related documents

- [docs/database/DENTALEASE_PAY01_OWNER_DECISION_SHEET_V1.md](docs/database/DENTALEASE_PAY01_OWNER_DECISION_SHEET_V1.md)
- [docs/database/DENTALEASE_PAY01_MIGRATION_READINESS_V1.md](docs/database/DENTALEASE_PAY01_MIGRATION_READINESS_V1.md)
- [docs/database/DENTALEASE_PAY01_INVOICE_NUMBERING_OWNER_DECISION_V1.md](docs/database/DENTALEASE_PAY01_INVOICE_NUMBERING_OWNER_DECISION_V1.md)
- [docs/database/OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md)
