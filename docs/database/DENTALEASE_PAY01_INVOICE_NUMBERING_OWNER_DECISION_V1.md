# DentalEase — PAY-01 (F-05-06) Invoice Numbering — Owner Decision Brief v1

**Status:** DESIGN & DECISION BRIEF — no implementation, no owner approval recorded
**Prepared by:** Claude (independent read-only verification)
**Project authority:** Ravindra Kumar Shori
**Date:** 2026-12-05
**Branch:** `db/r01-r02-prep` at HEAD `eaa948a0f834c1d147f24af17d86b6825599802e`
**References:** [DENTALEASE_COUNTER_FIRST_PAYMENT_ARCHITECTURE_V1.md](docs/database/DENTALEASE_COUNTER_FIRST_PAYMENT_ARCHITECTURE_V1.md); F-05-06 / F-05-07 in [OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md)

Governance preserved: Stage 2 **NOT AUTHORISED**, PR #4 merge **NOT AUTHORISED**, Gate 4 **NO-GO**. Refund workstream F-05-03 held. PR #1 insurance-rejection preserved. No existing approved safeguard modified.

---

## 1. Executive summary

- The Prisma service's `nextInvoiceNumber()` at [billing.service.ts:20](apps/api/src/modules/billing/billing.service.ts:20) uses `COUNT(*) + 1` — classic duplicate-number race.
- **Verified new finding:** the canonical SQL *also* carries a `BEFORE INSERT` trigger `trg_invoices_number` + function `generate_invoice_number()` at [schema.sql:804, 828](database/schema.sql:804) that **also** uses `COUNT(*) + 1`. Both paths are racy; both race against each other.
- The Prisma service's output format is `INV-YYYY-NNNNN` (**5-digit** sequence). The DB trigger's output format is `INV-YYYY-NNNN` (**4-digit** sequence). **Format mismatch.**
- Today the Prisma service always sets `invoice_number` before INSERT, so the trigger's `WHEN (NEW.invoice_number IS NULL OR NEW.invoice_number = '')` guard does not fire. The DB trigger is a dormant fallback.
- Uniqueness is enforced by `@@unique([clinicId, invoiceNumber])` at [schema.prisma:799](database/schema.prisma:799) / `CONSTRAINT inv_clinic_number_unique UNIQUE (clinic_id, invoice_number)` at [schema.sql:787](database/schema.sql:787). A duplicate allocation surfaces as `P2002` / `23505` — not silently corrupted, but user-facing errors under concurrency.
- Calendar year (`new Date().getFullYear()`), per-clinic uniqueness, no financial-year logic.
- **Recommended: Option A — per-clinic counter table `clinic_invoice_counters` with atomic `UPDATE … RETURNING` inside the invoice-creation `$transaction`**. Keep format at the Prisma service's existing 5-digit width; **drop the DB trigger** as part of the same migration to remove the dormant conflicting implementation.
- PAY-01 is scoped to numbering only. PAY-02 (F-05-07) wraps `create()` in `$transaction` + appointment-row lock. The two land together operationally (PAY-01's counter UPDATE must execute inside PAY-02's transaction) but are **separate owner approvals** and separate PRs.

---

## 2. Verified current state

### 2.1 Invoice numbering today

Service layer — [billing.service.ts:20](apps/api/src/modules/billing/billing.service.ts:20):

```ts
private async nextInvoiceNumber(clinicId: string): Promise<string> {
  const year  = new Date().getFullYear();
  const count = await this.prisma.invoice.count({ where: { clinicId } });
  return `INV-${year}-${String(count + 1).padStart(5, '0')}`;
}
```

- **Year:** calendar year from `new Date().getFullYear()`.
- **Sequence source:** `COUNT(*)` over all invoices of the clinic (not restricted to the year).
- **Format:** `INV-YYYY-NNNNN` (5-digit).
- **Race:** two concurrent allocations read the same count; both compute the same next number; only one survives the unique constraint.
- **Caller:** [billing.service.ts:28](apps/api/src/modules/billing/billing.service.ts:28) `create()` — number is computed **before** the `invoice.create` call and **outside** any `$transaction` (F-05-07 is the other open issue).

### 2.2 Canonical SQL trigger — DORMANT CONFLICT

[database/schema.sql:804–832](database/schema.sql:804):

```sql
CREATE OR REPLACE FUNCTION generate_invoice_number() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE v_prefix TEXT; v_year TEXT; v_seq INT;
BEGIN
    SELECT COALESCE((settings->>'invoicePrefix'), 'INV') INTO v_prefix
    FROM clinics WHERE id = NEW.clinic_id;
    v_year := TO_CHAR(NOW(), 'YYYY');
    SELECT COUNT(*) + 1 INTO v_seq
    FROM invoices
    WHERE clinic_id = NEW.clinic_id
      AND EXTRACT(YEAR FROM invoice_date) = EXTRACT(YEAR FROM NOW());
    NEW.invoice_number := v_prefix || '-' || v_year || '-' || LPAD(v_seq::TEXT, 4, '0');
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_invoices_number BEFORE INSERT ON invoices FOR EACH ROW
WHEN (NEW.invoice_number IS NULL OR NEW.invoice_number = '')
EXECUTE FUNCTION generate_invoice_number();
```

- **Also uses `COUNT(*) + 1`** — same race as the service.
- **Year-scoped** (restricts to invoices in the same calendar year).
- **Supports per-clinic `settings.invoicePrefix`** (service does not read this setting — behavioural divergence).
- **4-digit format** `INV-YYYY-NNNN` (service is 5-digit) — **format mismatch**.
- **Dormant today** because the service always sets `invoice_number` before INSERT; the `WHEN` guard never fires.
- **Latent risk:** if the service ever skips `invoice_number`, the trigger fires with a different format and the same race.

### 2.3 Uniqueness

- Prisma: `@@unique([clinicId, invoiceNumber])` at [schema.prisma:799](database/schema.prisma:799).
- SQL: `CONSTRAINT inv_clinic_number_unique UNIQUE (clinic_id, invoice_number)` at [schema.sql:787](database/schema.sql:787).
- **Uniqueness scope: per clinic.** Not global.

### 2.4 Prisma / PG versions

- Prisma 5.20.0 — [apps/api/package.json](apps/api/package.json).
- PostgreSQL 18.6 (target).

### 2.5 Fixtures and historical records

- `grep -rniE "INV-20\d{2}-\d{4,5}"` returns no matches in `apps/api/src/` or `apps/web/src/` — no fixtures hard-code an invoice-number format.
- Seed data: INSUFFICIENT EVIDENCE — did not inspect every seed file.
- Live DB production invoice counts: NOT VERIFIED (no database access permitted).

### 2.6 Existing sequences or counter tables

`grep -nE "CREATE SEQUENCE|clinic_invoice_counter|invoice_counter|inv_seq"` returns **no matches** in `database/schema.sql`. No prior counter infrastructure exists.

---

## 3. Option A vs Option B

### 3.1 Option A — Per-clinic counter table

```sql
-- DESIGN ONLY
CREATE TABLE clinic_invoice_counters (
    clinic_id   UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
    year        INT  NOT NULL,
    next_seq    INT  NOT NULL DEFAULT 1,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (clinic_id, year)
);
```

Allocation path inside `invoice.create()` `$transaction`:

```sql
-- Atomic claim; transactional; backs off on row lock
INSERT INTO clinic_invoice_counters (clinic_id, year, next_seq) VALUES ($1, $2, 2)
ON CONFLICT (clinic_id, year) DO UPDATE
   SET next_seq = clinic_invoice_counters.next_seq + 1,
       updated_at = NOW()
RETURNING next_seq - 1 AS allocated_seq;
```

Then format `INV-${year}-${allocated_seq.padStart(5, '0')}`.

**Properties:**
- Concurrency-safe: `INSERT … ON CONFLICT … UPDATE RETURNING` is atomic; concurrent allocations serialise on the row lock.
- Transaction behaviour: on invoice-INSERT rollback, the counter's `UPDATE` **also rolls back** → number is reclaimed (no gap).
- Uniqueness: counter guarantees monotonic per-clinic-per-year allocation; `(clinic_id, invoice_number)` unique catches anomalies.
- Historical-data initialisation: seed script reads current `MAX(sequence)` per `(clinic_id, year)` from existing invoices and primes `next_seq = max + 1`.
- Multi-tenant isolation: `PRIMARY KEY (clinic_id, year)` isolates counters.
- Financial-year handling: calendar-year today; changing to FY only requires adjusting the `year` key (e.g. `fy_start_month`).
- Migration complexity: one new table, one seed, drop the dormant SQL trigger.
- Operational maintenance: rows per clinic per year; grows O(clinics × years). Trivial.
- Recovery: counter is reconstructible from `MAX(sequence)` in invoices; disaster-recovery straightforward.

### 3.2 Option B — PostgreSQL per-clinic sequence

```sql
-- One sequence per clinic (or per clinic+year)
-- Naming: inv_seq_<clinic_uuid>_<year>
CREATE SEQUENCE inv_seq_<clinic>_<year> START 1 INCREMENT 1;
```

Allocation: `nextval('inv_seq_<clinic>_<year>')`.

**Properties:**
- Concurrency-safe: PG sequences are designed for this.
- Transaction behaviour: `nextval` is **NOT rolled back** on transaction abort. **Gaps are the norm.**
- Uniqueness: guaranteed by `nextval` + unique constraint on `(clinic_id, invoice_number)`.
- Historical-data initialisation: `SELECT setval(…, max(sequence))` per clinic/year.
- Multi-tenant isolation: one sequence per clinic (and per year if year-scoped). Potentially **thousands of sequences** over time; PG supports it but operational complexity rises.
- Financial-year handling: requires creating new sequences each FY/year. Scheduler needed.
- Migration complexity: one sequence per existing clinic at install; ongoing provisioning on new clinic creation; annual provisioning for each clinic.
- Operational maintenance: catalog bloat; sequence lifecycle (drop old-year sequences); naming scheme must be consistent.
- Recovery: `pg_dump` handles sequences; on restore, set `setval` carefully.

### 3.3 Comparison

| Criterion | **Option A (counter table)** | Option B (sequences) |
|---|---|---|
| Concurrency safety | ✅ | ✅ |
| Transaction rollback preserves number | ✅ | ❌ gaps on abort |
| Unique numbers | ✅ | ✅ |
| Historical init | one UPDATE per `(clinic, year)` | one `setval` per sequence |
| Multi-tenant isolation | per-row | per-sequence (catalog) |
| Financial-year change | one code change | provision new sequences |
| Migration complexity | low | moderate (per-clinic provisioning) |
| Catalog growth | one table | N×K sequences |
| Operational maintenance | low | moderate |
| Recovery / reconciliation | reconstructible from `invoices` | reconstructible but awkward |
| Audit of allocation | easy — one table | awkward — `pg_sequences` snapshot |

### 3.4 Recommendation

**Option A — per-clinic counter table.**

Decisive factors:
- **No numbering gaps on transaction abort.** Indian invoice regulators generally require unbroken sequences per FY per clinic; `nextval` violates this.
- **Single table, auditable** — easy to reconcile with `invoices` and easy to inspect.
- **Trivial annual rollover** — new year adds a new row; no catalog churn.
- Lower operational burden for a multi-clinic SaaS.

---

## 4. Proposed schema and transaction design (Option A)

### 4.1 Schema (DESIGN ONLY)

```prisma
// DESIGN ONLY — separate schema-change authorisation required
model ClinicInvoiceCounter {
  clinicId  String   @map("clinic_id") @db.Uuid
  year      Int
  nextSeq   Int      @default(1) @map("next_seq")
  createdAt DateTime @default(now()) @map("created_at") @db.Timestamptz(6)
  updatedAt DateTime @updatedAt      @map("updated_at") @db.Timestamptz(6)

  clinic Clinic @relation(fields: [clinicId], references: [id], onDelete: Cascade)

  @@id([clinicId, year])
  @@map("clinic_invoice_counters")
}
```

### 4.2 Allocation query

Executed inside the invoice-creation `$transaction` (PAY-02 wraps the whole `create()`):

```ts
const row = await tx.$queryRaw<Array<{ allocated_seq: number }>>`
  INSERT INTO clinic_invoice_counters (clinic_id, year, next_seq)
  VALUES (${clinicId}::uuid, ${year}, 2)
  ON CONFLICT (clinic_id, year) DO UPDATE
    SET next_seq = clinic_invoice_counters.next_seq + 1,
        updated_at = NOW()
  RETURNING next_seq - 1 AS allocated_seq`;
const allocated = row[0].allocated_seq;
const invoiceNumber = `INV-${year}-${String(allocated).padStart(5, '0')}`;
```

- Counter UPDATE acquires a row-level write lock on `(clinic_id, year)`; concurrent allocations serialise.
- If the outer `$transaction` aborts, the counter UPDATE rolls back and `allocated` is reclaimed — **no gaps**.
- Prefix `INV` is a hard-coded constant for v1; the SQL trigger's `clinics.settings.invoicePrefix` support can be preserved later if owner needs per-clinic prefixes (surface as a separate decision).

### 4.3 Drop the dormant DB trigger

Part of the same migration:

```sql
DROP TRIGGER IF EXISTS trg_invoices_number ON invoices;
DROP FUNCTION IF EXISTS generate_invoice_number();
```

Removes the format conflict and the latent race path.

### 4.4 Interaction with PAY-02

- PAY-01's allocation must execute **inside** the `$transaction` PAY-02 introduces around `invoice.create`.
- PAY-01 alone (without PAY-02) is still safer than today but does not solve the broader invoice-creation atomicity issue (F-05-07).
- Best deployment: land PAY-01's counter + migration first; then PAY-02 wraps `create()` and calls the PAY-01 allocation within the transaction.

---

## 5. Migration and historical-data strategy

### 5.1 Three-stage migration PR

Stage M1 — expand (DESIGN ONLY):
- Create `clinic_invoice_counters` table.
- No functional change yet; application still uses `nextInvoiceNumber()`.
- Rollback: `DROP TABLE clinic_invoice_counters`.

Stage M2 — seed counters from live data:
- Read-only pre-flight: per `(clinic_id, year)`, compute the largest existing sequence from `invoices.invoice_number` by parsing the suffix. Classify:
  - Unique and well-formed — initialise `next_seq = max + 1`.
  - Malformed (does not match `INV-YYYY-NNNN(N)?`) — surface for operator review.
- Seed script is idempotent (uses `INSERT … ON CONFLICT DO NOTHING`) so re-runs are safe.

Stage M3 — switch application + drop trigger:
- Service-layer change: replace `nextInvoiceNumber()` body with the counter query.
- Drop the DB trigger + function.
- Rollback: restore trigger + function from the canonical SQL; service-layer reverts to `COUNT+1` (unsafe baseline).

### 5.2 Historical-data guardrail

- Existing invoice numbers are preserved untouched.
- Any mismatch between service's 5-digit format and the dormant trigger's 4-digit format is **repository-level only** — if any 4-digit numbers exist in production (from a scenario where the trigger fired in the past), they continue to be accepted because the `invoices.invoice_number` column is `TEXT`.
- The seed script classifies 4-digit numbers for owner awareness without rewriting them.

### 5.3 Pre-flight queries (read-only, NOT EXECUTED)

```sql
-- Duplicates (should be impossible per unique constraint)
SELECT clinic_id, invoice_number, COUNT(*)
  FROM invoices
 GROUP BY clinic_id, invoice_number
HAVING COUNT(*) > 1;

-- Format audit
SELECT clinic_id, invoice_number
  FROM invoices
 WHERE invoice_number !~ '^INV-[0-9]{4}-[0-9]{4,5}$';

-- Max sequence per (clinic, year) based on parsed suffix
SELECT clinic_id,
       EXTRACT(YEAR FROM invoice_date) AS year,
       MAX(CAST(SPLIT_PART(invoice_number, '-', 3) AS INT)) AS max_seq
  FROM invoices
 WHERE invoice_number ~ '^INV-[0-9]{4}-[0-9]{4,5}$'
 GROUP BY clinic_id, EXTRACT(YEAR FROM invoice_date);
```

---

## 6. PAY-01 / PAY-02 boundary

| Scope | PAY-01 (F-05-06) | PAY-02 (F-05-07) |
|---|---|---|
| New table | `clinic_invoice_counters` | — |
| Drop DB trigger | Yes (`generate_invoice_number`) | — |
| Service change | Replace `nextInvoiceNumber()` with counter query | Wrap `create()` in `$transaction`; add `SELECT … FOR UPDATE` on linked appointment row |
| Transaction design | Counter UPDATE must run inside PAY-02's `$transaction` | Full invoice creation: counter + invoice INSERT + patient balance update |
| Separate owner approval | YES | YES |
| Separate PR | YES | YES (follows PAY-01) |

**What PAY-01 does NOT include:**
- Receipt model (PAY-05).
- Idempotency key on `Payment` (PAY-03).
- Transactional invoice creation (PAY-02).
- Daily collection report (PAY-04).
- Any refund workstream change.

---

## 7. Regression and concurrency test plan

### 7.1 Unit tests
- `nextInvoiceNumber()` returns `INV-YYYY-NNNNN` for sequential calls.
- Format matches regex `^INV-[0-9]{4}-[0-9]{5}$`.
- First allocation for a new `(clinic, year)` yields `NNNNN = 00001`.
- Monotonic increase across repeated calls in the same `(clinic, year)`.

### 7.2 Integration tests (disposable PG 18.6 + Prisma 5.20)
- T-1 Sequential allocations within one clinic produce `00001, 00002, 00003, …` with no gaps.
- T-2 Two concurrent invoice creations within the **same clinic**: both commit; produce two distinct numbers; no `P2002` on `inv_clinic_number_unique`.
- T-3 Two concurrent invoice creations in **different clinics**: no cross-contention; both commit without blocking.
- T-4 Simulated transaction abort after counter UPDATE but before invoice INSERT: counter rolls back; next allocation reuses the number (no gap).
- T-5 Seed from existing data: pre-populated invoices with mixed 4/5-digit numbers; seed script correctly identifies max per `(clinic, year)`; first allocation after seed is `max + 1`.
- T-6 Year rollover: last invoice of year N is `INV-N-NNNNN`; first invoice of year N+1 is `INV-(N+1)-00001`; new counter row created via `ON CONFLICT`.
- T-7 Trigger drop idempotence: `DROP TRIGGER IF EXISTS` is safe on fresh databases where the trigger was never installed.

### 7.3 Migration rehearsal
- Disposable PG 18.6: install canonical SQL baseline → apply PAY-01 migration → re-apply canonical SQL to verify no drift re-introduced.
- Verify rollback script restores trigger and drops table cleanly.

### 7.4 Recovery and operational verification
- Simulated DB restore from backup: counter seeded from `invoices` matches post-restore state.
- Operator query: `SELECT clinic_id, year, next_seq FROM clinic_invoice_counters` allows manual inspection.

### 7.5 Sign-offs required
- DBA: schema change review + pre-flight query approval.
- Owner (Ravindra): business approval of PAY-01 + format confirmation.
- Operations: deployment window + backup drill (PAC-LG-007) current.

---

## 8. Risks and rollback

| Risk | Severity | Mitigation |
|---|---|---|
| Dormant trigger fires during migration cutover window | Medium | Drop trigger before switching service (single migration transaction) |
| Seed script miscounts max sequence due to malformed existing numbers | Medium | Classify malformed rows and refuse to seed those `(clinic, year)` until operator review |
| Service-layer caller forgets to run allocation inside PAY-02 `$transaction` | High | Code review + lint check against direct `nextInvoiceNumber()` calls outside `tx.*` scope |
| Rollback needs to restore trigger | Low | Rollback script holds original trigger body verbatim |
| Format mismatch (5-digit service vs 4-digit trigger) exposes historical records | Low | `invoice_number` is TEXT; existing records remain readable; prefix regex accepts both widths |

**Rollback plan:** restore the DB trigger from canonical SQL; service-layer reverts to `COUNT+1`; drop `clinic_invoice_counters` table **only** after confirming no new application paths depend on it. No data mutation required to roll back.

---

## 9. Owner approval section

### 9.1 PAY-01 decision wording

> **PAY-01 (F-05-06) — Invoice numbering remediation**
>
> - Selected option: **Option A — per-clinic counter table `clinic_invoice_counters` with atomic `UPDATE … RETURNING` allocation**
> - Decision status: ______ (APPROVE / REJECT)
> - Approved by: ______
> - Decision date: ______
> - Format: **`INV-YYYY-NNNNN`** (5-digit sequence; preserves current Prisma service output)
> - Uniqueness scope: per-clinic per-year
> - Year scope: **calendar year** (unchanged from current behaviour); a later decision may switch to FY (not included here)
> - Dormant DB trigger `trg_invoices_number` + function `generate_invoice_number()`: **dropped** in the same migration to remove the conflicting 4-digit format and latent `COUNT(*)+1` race path
> - Mandatory conditions:
>   1. Three-stage migration: M1 add table → M2 seed from live data → M3 switch service + drop trigger.
>   2. Pre-flight read-only queries (§5.3) verified before M2.
>   3. Any malformed existing `invoice_number` surfaces for operator review; no rewriting.
>   4. Allocation query runs inside PAY-02's `$transaction` once PAY-02 lands.
>   5. Disposable PG 18.6 + Prisma 5.20 rehearsal of T-1 through T-7 required before production.
>   6. DBA + owner + ops three-stage sign-off before production migration.
>   7. Rollback script authored and tested before production.
>
> Rationale: eliminates the `COUNT(*)+1` race in both the service and the dormant DB trigger; no numbering gaps on transaction abort; aligns with Indian invoice regulation expectation of unbroken sequences; low operational burden; reversible rollback.

Owner retains authority to select a different option (B or own design).

### 9.2 Prerequisite acknowledgements (not pre-filled)

- PAY-02 (F-05-07) will land as a separate approval and separate PR.
- Per-clinic `invoicePrefix` support (currently in the dormant trigger) is **not carried over** into PAY-01; introduce via a later decision if owner requires.
- Switching to financial-year scope is **not included** in PAY-01.

---

## 10. Outstanding questions and evidence gaps

1. **Live invoice-number inventory:** are there any historical invoices with the 4-digit trigger format? Requires permitted DB introspection — **NOT PERFORMED**.
2. **Clinic prefix usage:** does any clinic rely on `clinics.settings.invoicePrefix`? Requires inspection — not done here.
3. **FY vs calendar year:** is FY handling a near-term owner requirement? If yes, PAY-01 scope widens.
4. **Receipt numbering:** if PAY-05 adds a separate `Receipt` model with its own sequence, the pattern from PAY-01 can be reused.
5. **Prisma 5.20 `$queryRaw` return handling for parameterised `ON CONFLICT DO UPDATE RETURNING`:** low-risk but **NOT VERIFIED** on disposable DB.
6. **Backup / restore drill (PAC-LG-007)** currency: **NOT VERIFIED**.
7. Live-DB duplicate scan (§5.3 first query): **NOT PERFORMED** — must run read-only before M2.

---

## 11. Governance

- No application source, Prisma schema, canonical SQL, enum, column, migration, Razorpay configuration, Prisma client, or database state modified.
- No commit, push, merge, reset, stash, clean, or branch switch.
- No database connection, test execution, or production credential inspection.
- No owner approval filled.
- Existing approved payment/refund safeguards preserved (PR #1 insurance-rejection; F-05-02 invoice predicate; F-05-03 chain held).
- F-05-03 refund workstream **deferred**.
- **Stage 2 implementation: NOT AUTHORISED.**
- **PR #4 merge: NOT AUTHORISED.**
- **Gate 4 production adoption: NO-GO.**
- Repository **not production-ready**.

---

## 12. Related documents

- [docs/database/DENTALEASE_COUNTER_FIRST_PAYMENT_ARCHITECTURE_V1.md](docs/database/DENTALEASE_COUNTER_FIRST_PAYMENT_ARCHITECTURE_V1.md)
- [docs/database/DENTALEASE_DATABASE_INTEGRITY_ASSESSMENT_V1.md](docs/database/DENTALEASE_DATABASE_INTEGRITY_ASSESSMENT_V1.md)
- [docs/database/DENTALEASE_OWN04_PRISMA_ALIGNMENT_READINESS_V1.md](docs/database/DENTALEASE_OWN04_PRISMA_ALIGNMENT_READINESS_V1.md)
- [docs/database/OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md)
- [database/schema.prisma](database/schema.prisma) Invoice model L752–804, `@@unique([clinicId, invoiceNumber])` L799
- [database/schema.sql](database/schema.sql) Invoice table L742–790, trigger/function L804–832
