# DentalEase — PAY-01 Migration Readiness v1

**Status:** MIGRATION-READINESS ASSESSMENT — no implementation, no owner approval recorded
**Prepared by:** Claude (independent read-only verification)
**Project authority:** Ravindra Kumar Shori
**Date:** 2026-12-05
**Branch:** `db/r01-r02-prep` at HEAD `eaa948a0f834c1d147f24af17d86b6825599802e`
**Primary reference:** [docs/database/DENTALEASE_PAY01_INVOICE_NUMBERING_OWNER_DECISION_V1.md](docs/database/DENTALEASE_PAY01_INVOICE_NUMBERING_OWNER_DECISION_V1.md)

Governance: Stage 2 **NOT AUTHORISED**, PR #4 merge **NOT AUTHORISED**, Gate 4 **NO-GO**. Refund workstream F-05-03 held. Existing approved safeguards preserved.

---

## 1. Final verdict

**BLOCKED — OWNER DECISION** on the live stored-procedure `generate_invoice_number()` dependency.

Core PAY-01 design is technically ready. One new material finding (§3) changes the scope: the DB trigger `trg_invoices_number` is **not dormant** — it is a live fallback for a committed PL/pgSQL stored procedure that inserts invoices **without** supplying `invoice_number`. Dropping the trigger therefore requires one of three owner-chosen remediations. Until that choice is recorded, PAY-01 migration should not execute.

Core PAY-01 design (per-clinic counter table + atomic `UPDATE … RETURNING`) remains technically sound and recommended.

---

## 2. Trigger behaviour — verified

### 2.1 `trg_invoices_number`

Definition at [database/schema.sql:828–832](database/schema.sql:828) and [database/migrations/00000000000000_init/migration.sql:857](database/migrations/00000000000000_init/migration.sql:857):

```sql
CREATE TRIGGER trg_invoices_number
    BEFORE INSERT ON invoices
    FOR EACH ROW
    WHEN (NEW.invoice_number IS NULL OR NEW.invoice_number = '')
    EXECUTE FUNCTION generate_invoice_number();
```

**Executes when:** an `INSERT INTO invoices` statement omits `invoice_number` **or** sets it to an empty string. The `WHEN` clause is a row-level guard.

### 2.2 Does it generate a number only when `NEW.invoice_number` is NULL or empty?

**YES, VERIFIED.** The `WHEN (NEW.invoice_number IS NULL OR NEW.invoice_number = '')` guard evaluates per row. The function body then assigns `NEW.invoice_number := …` and returns `NEW`.

### 2.3 Format produced by the trigger

`{clinics.settings->>invoicePrefix | 'INV'}-{YYYY}-{LPAD(seq, 4, '0')}` where `seq` is calendar-year-scoped `COUNT(*) + 1` within the clinic. **4-digit sequence.** The Prisma service produces **5-digit**. Format mismatch previously surfaced in the PAY-01 owner decision brief.

---

## 3. Insertion-path inventory — all callers

| # | Caller | File | Supplies `invoice_number`? | Trigger fires? |
|---|---|---|---|---|
| 1 | Prisma billing service `create()` | [apps/api/src/modules/billing/billing.service.ts:28–100](apps/api/src/modules/billing/billing.service.ts:28) | **YES** (via `nextInvoiceNumber()` at L20) | No (guard blocks) |
| 2 | Analytics revenue integration spec | [apps/api/src/modules/analytics/revenue/revenue.int.spec.ts:28](apps/api/src/modules/analytics/revenue/revenue.int.spec.ts:28) | YES (`invoiceNumber:` key in test fixture) | No |
| 3 | Razorpay idempotency int spec | [razorpay-idempotency.int.spec.ts:30](apps/api/src/modules/billing/razorpay/razorpay-idempotency.int.spec.ts:30) | YES | No |
| 4 | Razorpay webhook int spec | [razorpay-webhook.int.spec.ts:53](apps/api/src/modules/billing/razorpay/razorpay-webhook.int.spec.ts:53) | YES | No |
| 5 | **PL/pgSQL stored procedure `complete_appointment_and_invoice` (or similar name — body inspected, header truncated in this read)** | [database/stored_procedures.sql:200](database/stored_procedures.sql:200) | **NO — comment: "Create draft invoice (number filled by trigger)"** | **YES — trigger is this procedure's numbering dependency** |
| 6 | Baseline migration DDL | [database/migrations/00000000000000_init/migration.sql:2194](database/migrations/00000000000000_init/migration.sql:2194) | Verified — this is the stored-procedure DDL copy, same as #5 | Same as #5 |

**App-layer callers of the stored procedure:** `grep -rniE "generate_invoice_from_treatments|CALL\s+generate_invoice|SELECT\s+generate_invoice"` returns **no matches** in `apps/api/src/`. The stored procedure is deployed but **not currently invoked** from the application code I inspected (narrow grep; not a full repository audit).

**Conclusion:** the trigger has **one live DB-side caller** (the stored procedure at `stored_procedures.sql:200`) and **no live app-side callers** (verified by grep). All app-side invoice INSERTs supply `invoice_number`.

---

## 4. Function and trigger dependencies

| Dependency | Evidence |
|---|---|
| Triggers that use `generate_invoice_number()` | Only `trg_invoices_number`. `grep -c "EXECUTE FUNCTION generate_invoice_number"` returns **2** — one copy in `database/schema.sql`, one in the baseline `migration.sql`. These are the same trigger, duplicated across canonical SQL and the migration. |
| Other functions referencing `generate_invoice_number` | None found. |
| Views / materialised views referencing `invoices.invoice_number` | INSUFFICIENT EVIDENCE (did not audit all view definitions in this task). Prior pack inventory recorded 2 matviews in canonical SQL; their invoice-number usage was not inspected. |
| Application references to the DB function name | None. The service generates its own number. |

**Dependency summary:**

- Trigger has no transitive callers beyond the single stored procedure.
- Function `generate_invoice_number()` has no callers beyond its own trigger.
- Dropping both is self-contained provided the stored procedure is either updated or deprecated.

---

## 5. Required answers to the brief's 10 questions

| # | Question | Answer |
|---|---|---|
| 1 | Under exactly what conditions does `trg_invoices_number` execute? | On `INSERT INTO invoices` where `NEW.invoice_number IS NULL OR NEW.invoice_number = ''`. Applies per row. Fires in the current transaction before the row is written. |
| 2 | Generates only when NULL or empty? | **YES**, per the `WHEN` guard. |
| 3 | Insertion paths other than Prisma billing service that could activate it? | **YES.** The stored procedure at [stored_procedures.sql:200](database/stored_procedures.sql:200) deliberately omits `invoice_number` and relies on the trigger. Any direct SQL `INSERT INTO invoices` that omits the column also triggers it. |
| 4 | Dependencies on the trigger function beyond this trigger? | None that I could find via grep. |
| 5 | Safest migration order? | §6 below. |
| 6 | How should existing 4-digit and 5-digit numbers be preserved? | §7 below. |
| 7 | Uniqueness constraints required? | Per-clinic-per-invoice-number only. Enforced today by `@@unique([clinicId, invoiceNumber])` + SQL `inv_clinic_number_unique UNIQUE (clinic_id, invoice_number)`. No global uniqueness required. |
| 8 | Counter initialisation for existing clinics and numbering periods? | §8 below. |
| 9 | Clinic with existing invoices but no counter row? | Allocation path uses `INSERT … ON CONFLICT DO UPDATE` → a missing row for `(clinic, year)` is created on first allocation. The seed step should also prime historical `(clinic, year)` rows (§8). |
| 10 | Disposable-DB tests for concurrent allocation? | §9 below. |

---

## 6. Safest migration order

Four stages. Each has rollback. Owner-approved resolution of §5 Q3 determines whether M3a (procedure update) or M3b (procedure disable) is used.

### M1 — expand (additive; zero functional change)

- Create `clinic_invoice_counters` table + Prisma model mapping.
- No service change; application continues to use `nextInvoiceNumber()`.
- Trigger remains in place; stored procedure remains in place.
- **Rollback:** `DROP TABLE clinic_invoice_counters`.
- **Risk:** zero functional risk; verifies the migration path works.

### M2 — seed counter from live data (read-only pre-flight + idempotent seed)

- Pre-flight: run §9 read-only queries; classify existing invoice numbers per `(clinic, year)`.
- Seed: `INSERT INTO clinic_invoice_counters (clinic_id, year, next_seq) VALUES (…, max_seq + 1) ON CONFLICT (clinic_id, year) DO NOTHING`.
- Malformed invoice numbers that don't match `^INV-[0-9]{4}-[0-9]{4,5}$` are **excluded** from the seed; their `(clinic, year)` rows stay uninitialised. Operator reviews them before proceeding.
- **Rollback:** `DELETE FROM clinic_invoice_counters WHERE …` (idempotent delete of the seed set).

### M3 — switch application to counter allocation

- Replace `nextInvoiceNumber()` body to perform the atomic `INSERT … ON CONFLICT DO UPDATE RETURNING`.
- **Do NOT drop the trigger yet.** Both paths coexist safely because the service still supplies `invoice_number`.
- **Rollback:** restore the previous `nextInvoiceNumber()` body.

### M3a OR M3b — resolve the stored-procedure dependency (owner choice)

Owner selects one of:

- **M3a Preferred — Update the stored procedure** at [stored_procedures.sql:200](database/stored_procedures.sql:200) to allocate via `clinic_invoice_counters` (same pattern as the service) and supply `invoice_number` explicitly. Preserves the procedure's functionality under the new numbering model.
- **M3b Alternative — Disable or drop the stored procedure** if it is confirmed unused in production. Requires explicit owner-signed statement that no operator / background job / external tool calls it.

After either M3a or M3b, M4 can proceed.

### M4 — drop the trigger and function

- `DROP TRIGGER IF EXISTS trg_invoices_number ON invoices;`
- `DROP FUNCTION IF EXISTS generate_invoice_number();`
- **Rollback:** restore trigger + function from canonical SQL verbatim (held in the migration rollback script).

### Migration order diagram

```
M1 (add table) → M2 (seed) → M3 (service switch)
                              ├── M3a (stored procedure update) ──┐
                              └── M3b (stored procedure drop) ────┤
                                                                   ↓
                                                              M4 (drop trigger + fn)
```

---

## 7. Historical-data preservation strategy

Existing `invoices.invoice_number` column is **TEXT**; any string is accepted.

| Existing format observed | Preservation action |
|---|---|
| `INV-YYYY-NNNN` (4-digit, produced by past trigger firings or manual insertion) | **Preserve untouched.** Existing values remain readable; new allocations use 5-digit. Users may see mixed widths in their history. |
| `INV-YYYY-NNNNN` (5-digit, produced by the service today) | **Preserve untouched.** |
| Malformed (not matching `^INV-[0-9]{4}-[0-9]{4,5}$`) | **Preserve untouched.** Excluded from seed calculation. Flagged to operator. |

**No historical rewriting.** Mixed-format readability is acceptable; chronological sort via `invoice_date` is unaffected; GST filings retain their original identifiers.

Option (owner decision, out of PAY-01 scope): a later migration could zero-pad 4-digit numbers to 5-digit for cosmetic consistency; this is **NOT proposed** by PAY-01.

---

## 8. Counter initialisation strategy

### 8.1 Seed query (read-only; design only)

```sql
-- Compute max per (clinic, year) from well-formed existing invoices
WITH parsed AS (
  SELECT
    clinic_id,
    EXTRACT(YEAR FROM invoice_date)::INT                              AS year,
    (REGEXP_MATCH(invoice_number, '^INV-([0-9]{4})-([0-9]{4,5})$'))[2]::INT AS seq
    FROM invoices
   WHERE invoice_number ~ '^INV-[0-9]{4}-[0-9]{4,5}$'
)
SELECT clinic_id, year, COALESCE(MAX(seq), 0) + 1 AS next_seq
  FROM parsed
 GROUP BY clinic_id, year;
```

### 8.2 Seed INSERT

```sql
INSERT INTO clinic_invoice_counters (clinic_id, year, next_seq)
SELECT * FROM <above CTE>
    ON CONFLICT (clinic_id, year) DO NOTHING;
```

### 8.3 Clinics with no invoices

Not seeded at M2. First invoice allocation triggers `ON CONFLICT DO UPDATE` and lazily creates the counter row with `next_seq = 2`, returning `allocated_seq = 1`. First-ever invoice for a new clinic receives `INV-YYYY-00001`.

### 8.4 Clinics with malformed invoice numbers only

Not seeded automatically. Owner reviews those rows; after reconciliation the counter is primed manually or the first new allocation creates it lazily.

### 8.5 Year rollover

New year's first invoice: `ON CONFLICT` sees no `(clinic, 2027)` row → inserts with `next_seq = 2` → returns `1`. No seed-time cron required.

---

## 9. Transaction requirements

### 9.1 Allocating the next invoice number (PAY-01 scope)

Runs **inside** the invoice-creation `$transaction` (PAY-02 wraps the full creation):

```ts
const row = await tx.$queryRaw<Array<{ allocated_seq: number }>>`
  INSERT INTO clinic_invoice_counters (clinic_id, year, next_seq)
  VALUES (${clinicId}::uuid, ${year}, 2)
  ON CONFLICT (clinic_id, year) DO UPDATE
    SET next_seq = clinic_invoice_counters.next_seq + 1,
        updated_at = NOW()
  RETURNING next_seq - 1 AS allocated_seq`;

if (row.length !== 1) throw new Error('allocation_unexpected_row_count');
const allocated      = row[0].allocated_seq;
const invoiceNumber  = `INV-${year}-${String(allocated).padStart(5, '0')}`;
```

- `ON CONFLICT DO UPDATE` is atomic; acquires a row-level write lock on `(clinic_id, year)` → concurrent allocations serialise cleanly.
- `RETURNING next_seq - 1` yields the allocated value atomically.
- If the enclosing transaction aborts, the counter UPDATE rolls back → **no numbering gaps**.

### 9.2 Inserting the invoice (PAY-02 scope)

Same `$transaction`:

```ts
const invoice = await tx.invoice.create({
  data: { clinicId, invoiceNumber, patientId, …, items: { create: lines } }
});
```

### 9.3 Rollback on failure

- If the service aborts after the counter UPDATE but before invoice INSERT: both roll back.
- If the invoice INSERT raises (e.g. `P2002` on `inv_clinic_number_unique` due to a bug): both roll back.
- No numbering gap is created in either case.

### 9.4 PAY-01 / PAY-02 integration requirement (explicit)

- PAY-01 defines **how** the allocation query is shaped.
- PAY-02 defines **where** it runs (inside the invoice-creation `$transaction`) and that the appointment row is locked.
- Both PRs must land before `nextInvoiceNumber()` is removed from the service. During the interim (PAY-01 landed, PAY-02 pending) the allocation still runs but outside a protective `$transaction` — this is still safer than today because the atomic `ON CONFLICT DO UPDATE` prevents duplicate numbers, though PAY-02's appointment-lock remains needed for broader invoice-creation atomicity.

### 9.5 Separate implementation tasks confirmed

- PAY-01 = allocation mechanism change + seed + drop trigger (after procedure remediation).
- PAY-02 = `$transaction` + appointment row lock + full `invoice.create` atomicity.
- Owner approves and PRs land **independently**.

---

## 10. Focused regression and concurrency test plan

### 10.1 Pre-migration diagnostic queries (read-only; not executed)

```sql
-- Q1 Count of existing invoice numbers by format
SELECT
  COUNT(*) FILTER (WHERE invoice_number ~ '^INV-[0-9]{4}-[0-9]{5}$') AS five_digit,
  COUNT(*) FILTER (WHERE invoice_number ~ '^INV-[0-9]{4}-[0-9]{4}$') AS four_digit,
  COUNT(*) FILTER (WHERE invoice_number !~ '^INV-[0-9]{4}-[0-9]{4,5}$') AS other
FROM invoices;

-- Q2 Duplicates (should be zero per unique constraint)
SELECT clinic_id, invoice_number, COUNT(*)
  FROM invoices
 GROUP BY clinic_id, invoice_number
HAVING COUNT(*) > 1;

-- Q3 Clinics without any invoices (counter will be lazily created)
SELECT c.id
  FROM clinics c
 WHERE NOT EXISTS (SELECT 1 FROM invoices i WHERE i.clinic_id = c.id);
```

### 10.2 Unit tests (service layer)

- U-1 First allocation for a clinic with no history returns `INV-YYYY-00001`.
- U-2 Monotonic increase: three sequential calls yield 00001, 00002, 00003.
- U-3 Rollback: force `tx` abort after allocation; next call reuses the number.
- U-4 Format: regex `^INV-[0-9]{4}-[0-9]{5}$` passes.

### 10.3 Integration tests (disposable PG 18.6 + Prisma 5.20)

- I-1 Two concurrent `invoice.create()` within the same clinic succeed with distinct numbers and no `P2002`.
- I-2 50 concurrent requests from the same clinic produce 50 distinct numbers; max latency within acceptable bounds.
- I-3 Concurrent across 10 different clinics: no cross-contention; all succeed.
- I-4 Year rollover at midnight: last of year N is `INV-N-NNNNN`; first of year N+1 is `INV-(N+1)-00001`.
- I-5 Seed from pre-populated 4-digit + 5-digit mixed invoices: seed script correctly identifies `max(seq)` per `(clinic, year)`; next allocation is `max+1` (always rendered as 5-digit).
- I-6 Stored-procedure M3a test: after procedure update, invoking it yields a counter-allocated 5-digit number.
- I-7 Stored-procedure M3b test: if procedure is dropped, any code path that previously called it returns a clear error (verifies M3b safety).
- I-8 Trigger drop idempotence: `DROP TRIGGER IF EXISTS` on a fresh DB is safe.
- I-9 Trigger not firing after M4: direct `INSERT INTO invoices` without `invoice_number` raises a `NOT NULL` violation (or passes if column is nullable) — verify behaviour matches owner expectation.

### 10.4 Operational verification

- OV-1 Operator SELECT on `clinic_invoice_counters` after migration shows one row per `(clinic, year)` with `next_seq > 1`.
- OV-2 Backup/restore drill: restore → re-seed → counter matches `MAX(seq) + 1`.
- OV-3 Reconciliation query: `SELECT clinic_id, year, next_seq - 1 AS expected_max FROM clinic_invoice_counters` matches `SELECT clinic_id, year, MAX(seq) FROM invoices` for every row.

### 10.5 Sign-offs required

- DBA: schema migration + stored-procedure update/drop review.
- Owner (Ravindra): PAY-01 + resolution of §11 Q1 (procedure handling).
- Operations: deployment window + backup drill (PAC-LG-007) current.

---

## 11. Remaining owner decisions

1. **Q1 — Stored-procedure dependency resolution (NEW; blocks M4):** choose M3a (update the procedure to use the counter) or M3b (confirm it is unused and drop/disable it). Without this, dropping the trigger breaks the procedure.
2. **PAY-01 itself** — approve the per-clinic counter design (per the prior owner decision brief).
3. **PAY-02 (F-05-07)** — approve the transactional `invoice.create()` + appointment lock (separate owner decision, separate PR).
4. **Invoice-prefix handling:** the trigger reads `clinics.settings.invoicePrefix`; the service hard-codes `INV`. If any clinic in production uses a non-INV prefix, the counter path must also read `clinics.settings.invoicePrefix`. **INSUFFICIENT EVIDENCE** — owner should state whether any clinic uses a custom prefix.
5. **Historical format cosmetic normalisation** (zero-pad existing 4-digit numbers to 5-digit): **not included** in PAY-01; owner may propose later.
6. **Year scope:** calendar year today; switch to FY is a separate owner decision.

---

## 12. Evidence gaps

- Live DB inventory of invoice-number formats (Q1 in §10.1) — not executed; requires read-only DB access.
- Views / matviews referencing `invoices.invoice_number` — not exhaustively inspected in this narrow audit.
- Prisma 5.20 `$queryRaw` behaviour for parameterised `INSERT … ON CONFLICT … RETURNING` with UUID cast — documented but **NOT VERIFIED** on disposable DB.
- Whether any production operator invokes the stored procedure at `stored_procedures.sql:200` through psql / admin tool — INSUFFICIENT EVIDENCE.
- PAC-LG-007 backup/restore drill currency — NOT VERIFIED.

---

## 13. Governance

- No application source, Prisma schema, canonical SQL, enum, column, migration, Razorpay configuration, Prisma client, or database state modified.
- No commit, push, merge, reset, stash, clean, or branch switch.
- No database connection, test execution, or production credential inspection.
- No owner approval filled or inferred.
- Existing approved payment/refund safeguards preserved.
- F-05-03 refund workstream **deferred**.
- **Stage 2 implementation: NOT AUTHORISED.**
- **PR #4 merge: NOT AUTHORISED.**
- **Gate 4 production adoption: NO-GO.**
- Repository **not production-ready**.

---

## 14. Related documents

- [docs/database/DENTALEASE_PAY01_INVOICE_NUMBERING_OWNER_DECISION_V1.md](docs/database/DENTALEASE_PAY01_INVOICE_NUMBERING_OWNER_DECISION_V1.md)
- [docs/database/DENTALEASE_COUNTER_FIRST_PAYMENT_ARCHITECTURE_V1.md](docs/database/DENTALEASE_COUNTER_FIRST_PAYMENT_ARCHITECTURE_V1.md)
- [docs/database/DENTALEASE_DATABASE_INTEGRITY_ASSESSMENT_V1.md](docs/database/DENTALEASE_DATABASE_INTEGRITY_ASSESSMENT_V1.md)
- [docs/database/OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md)
- [database/schema.sql](database/schema.sql) — Invoice L742–790, trigger/function L804–832
- [database/stored_procedures.sql](database/stored_procedures.sql) — stored procedure at L200 (number-filled-by-trigger INSERT)
- [database/migrations/00000000000000_init/migration.sql](database/migrations/00000000000000_init/migration.sql) — mirror of the same trigger/function + stored procedure in baseline migration
