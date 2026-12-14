# DentalEase — PAY-01 Consolidated Owner Decision Sheet v1

**Status:** DECISION SHEET — no approvals recorded
**Prepared by:** Claude (independent read-only verification)
**Project authority:** Ravindra Kumar Shori
**Date:** 2026-12-05

**Source documents (full detail):**
- [docs/database/DENTALEASE_PAY01_INVOICE_NUMBERING_OWNER_DECISION_V1.md](docs/database/DENTALEASE_PAY01_INVOICE_NUMBERING_OWNER_DECISION_V1.md)
- [docs/database/DENTALEASE_PAY01_MIGRATION_READINESS_V1.md](docs/database/DENTALEASE_PAY01_MIGRATION_READINESS_V1.md)
- [docs/database/DENTALEASE_COUNTER_FIRST_PAYMENT_ARCHITECTURE_V1.md](docs/database/DENTALEASE_COUNTER_FIRST_PAYMENT_ARCHITECTURE_V1.md)

Governance preserved: Stage 2 **NOT AUTHORISED**, PR #4 merge **NOT AUTHORISED**, Gate 4 **NO-GO**. Refund workstream F-05-03 held. PR #1 insurance-rejection preserved. F-05-02 invoice predicate approved and preserved.

---

## 1. One-page summary

PAY-01 replaces the racy `COUNT(*)+1` invoice-numbering (in both the Prisma service and the dormant DB trigger) with an atomic per-clinic counter table. Six independent decisions below. Each must be approved, rejected, or deferred on its own. No decision is pre-filled.

| ID | Decision | Recommended |
|---|---|---|
| PAY-01-A | Numbering architecture | **Approve Option A** (per-clinic counter table) |
| PAY-01-B | Stored-procedure resolution | **M3a** (update procedure) — unless M3b evidence is established |
| PAY-01-C | Numbering period | **Calendar year** (matches current behaviour) |
| PAY-01-D | Invoice prefix | **Preserve `clinics.settings.invoicePrefix` if any clinic uses it** — verification required |
| PAY-01-E | Historical invoices | **Preserve untouched** (no automatic renumbering) |
| PAY-01-F | Transaction boundary | **Required** (allocation + insert in same `$transaction`) |

---

## 2. PAY-01-A — Numbering architecture

### Decision

Approve or reject **Option A — per-clinic counter table `clinic_invoice_counters` using atomic `INSERT … ON CONFLICT (clinic_id, year) DO UPDATE SET next_seq = next_seq + 1, updated_at = NOW() RETURNING next_seq - 1`**.

### Rationale

- Eliminates the `COUNT(*)+1` race in the Prisma service and the dormant DB trigger.
- `INSERT … ON CONFLICT DO UPDATE RETURNING` is atomic in PostgreSQL; concurrent allocations serialise on the per-`(clinic, year)` row lock.
- **No numbering gaps on transaction abort** — the counter rolls back with the invoice INSERT.
- Alternative (PG sequences) produces gaps on abort and generates catalog growth (one sequence per clinic per year).
- Single table, low operational overhead, trivial reconciliation.

### Approval wording (blank)

> **PAY-01-A — Invoice-numbering architecture**
> - Selected option: **Option A (per-clinic counter table)**
> - Decision status: ______ (APPROVE / REJECT)
> - Approved by: ______
> - Decision date: ______
> - Conditions: pre-flight read-only queries clean; disposable PG 18.6 + Prisma 5.20 rehearsal; DBA + owner + ops three-stage sign-off before production.

---

## 3. PAY-01-B — Stored-procedure dependency resolution

### Decision

The DB trigger `trg_invoices_number` + function `generate_invoice_number()` have **one live caller**: a PL/pgSQL stored procedure at [database/stored_procedures.sql:200](database/stored_procedures.sql:200) that inserts invoices without supplying `invoice_number`. Dropping the trigger breaks that procedure. Owner must choose:

- **M3a — Update the stored procedure** to allocate via `clinic_invoice_counters` (same pattern as the service). Preserves the procedure's functionality.
- **M3b — Retire the stored procedure** on an owner-signed statement that no operator, external tool, or background job invokes it. Then drop the procedure, the trigger, and the function.

### Rationale

- No app-code callers found via `grep -rniE "generate_invoice_from_treatments|CALL\s+generate_invoice|SELECT\s+generate_invoice"` across `apps/api/src/`. INSUFFICIENT EVIDENCE as to psql / admin-tool / background-job use.
- M3a is the safer choice unless operational evidence establishes the procedure is unused.
- M3b is cheaper but irreversible without re-authoring the procedure.

### Approval wording (blank)

> **PAY-01-B — Stored-procedure dependency**
> - Selected: ______ (M3a UPDATE / M3b RETIRE)
> - Decision status: ______ (APPROVE / REJECT)
> - Approved by: ______
> - Decision date: ______
> - If M3b: I confirm no operator, external tool, or background job invokes the stored procedure.

---

## 4. PAY-01-C — Numbering period

### Decision

Choose the period boundary:

- **Calendar year** — `INV-YYYY-NNNNN` reset at midnight 31 December. Matches current service and trigger behaviour.
- **Indian financial year (1 April – 31 March)** — e.g. `INV-FY2627-NNNNN` reset at midnight 31 March. Aligns with GST filings and typical Indian accounting.

### Impact on format and counter keys

| Choice | Invoice format | Counter key |
|---|---|---|
| Calendar year | `INV-YYYY-NNNNN` (unchanged) | `(clinic_id, year)` |
| Financial year | `INV-FY<yy><yy>-NNNNN` or `INV-<YYYY>-<YYYY>-NNNNN` (owner picks) | `(clinic_id, fy_start_year)` |

### Rationale

- Calendar year is the current behaviour; no format change; no user-visible disruption.
- FY is operationally more accurate for GST filings, but changes the format and requires either (a) owner-accepted format change or (b) migrating historical calendar-year numbers (not recommended; see PAY-01-E).
- Hybrid: keep calendar-year for invoice numbering; GST reports aggregate by FY independently. **This is the status quo and is recommended unless owner identifies a compelling FY requirement.**

### Approval wording (blank)

> **PAY-01-C — Numbering period**
> - Selected: ______ (Calendar year / Financial year)
> - If Financial year: format = ______
> - Decision status: ______
> - Approved by: ______
> - Decision date: ______

---

## 5. PAY-01-D — Invoice prefix

### Decision

The DB trigger reads `clinics.settings.invoicePrefix` (default `INV`). The Prisma service hard-codes `INV`. If any clinic in production has set `invoicePrefix` to something other than `INV`, the service is already silently overriding the trigger-based behaviour.

Owner must verify:

- Is `clinics.settings.invoicePrefix` actively used by any clinic?
- If YES: PAY-01 service allocation must read the prefix the same way, else per-clinic branding is lost.
- If NO: the hard-coded `INV` in the counter path is safe; feature can be dropped as dead code in a later cleanup.

### Rationale

- INSUFFICIENT EVIDENCE today. `grep` of the codebase shows the trigger reading `settings->>'invoicePrefix'`, but no evidence of any clinic setting it.
- The safe default (per the task directive) is to **preserve** existing clinic-specific behaviour if verification confirms it.

### Approval wording (blank)

> **PAY-01-D — Invoice prefix handling**
> - Verification result: ______ (clinics using custom prefix: YES / NO / NOT VERIFIED)
> - Selected: ______ (PRESERVE `clinics.settings.invoicePrefix` / HARD-CODE `INV`)
> - Decision status: ______
> - Approved by: ______
> - Decision date: ______

---

## 6. PAY-01-E — Historical invoices

### Decision

Approve **preserving historical 4-digit and 5-digit invoice numbers without automatic renumbering**.

### Rationale

- `invoices.invoice_number` is `TEXT`; mixed widths remain readable.
- Chronological sort by `invoice_date` is unaffected.
- GST filings retain their original identifiers.
- Zero-padding 4-digit numbers to 5-digit is cosmetic only; requires a separate migration and owner authorisation.
- Malformed rows (not matching `^INV-[0-9]{4}-[0-9]{4,5}$`) are **excluded** from seed calculation and flagged for operator review.

### Approval wording (blank)

> **PAY-01-E — Historical invoice preservation**
> - Decision status: ______ (APPROVE preservation / REJECT)
> - Approved by: ______
> - Decision date: ______
> - Note: cosmetic renumbering of historical 4-digit numbers is not included in PAY-01; may be proposed separately.

---

## 7. PAY-01-F — Transaction boundary

### Decision

Confirm that invoice number allocation and invoice insertion **must execute inside the same `prisma.$transaction`** before production release.

### Rationale

- Atomic rollback: if the invoice INSERT fails, the counter's `next_seq` increment rolls back, and no numbering gap is created.
- PAY-02 (F-05-07) is the companion decision that wraps the full `create()` in `$transaction` and adds the appointment-row lock. PAY-01 and PAY-02 are **independent approvals** but the integration requirement is explicit.
- If PAY-01 lands before PAY-02, the counter allocation runs outside a protective transaction. This is **still safer** than today (atomic `ON CONFLICT` prevents duplicates), but gap-free semantics only hold once PAY-02 lands.

### Approval wording (blank)

> **PAY-01-F — Transaction boundary requirement**
> - Decision status: ______ (APPROVE / REJECT)
> - Approved by: ______
> - Decision date: ______
> - Explicit acknowledgement: counter allocation and invoice INSERT run inside the same `$transaction` before production release; PAY-02 is the companion decision.

---

## 8. Dependencies

| Dependency | Scope |
|---|---|
| PAY-01 → PAY-02 | PAY-02 wraps `invoice.create()` in `$transaction` + locks appointment row. PAY-01's allocation must run inside that transaction for gap-free semantics. |
| PAY-01-A → PAY-01-B | Dropping the trigger (M4) requires resolving the stored-procedure dependency first. |
| Shared numbering mechanism | Stored procedure (if kept via M3a) must use the same counter path as the Prisma service. |
| Migration order | M1 add table → M2 seed → M3 switch service → M3a/M3b resolve procedure → M4 drop trigger + function. |
| Historical-data verification | PAY-01-E depends on §9 Q1 evidence (live format inventory) being read; pre-flight queries defined in the migration-readiness report §10.1. |
| Disposable-DB rehearsal | PAY-01 Stage 2 PR is blocked until rehearsal on PG 18.6 + Prisma 5.20 completes all tests in migration-readiness §10.2–§10.4. |
| OWN-04 / F-04-APPX | Independent; PAY-01 does not interact with appointment uniqueness. |
| F-05-07 | PAY-02 is formally the F-05-07 remediation. Approval of PAY-01 does not grant F-05-07 approval. |

---

## 9. Evidence gaps — NOT VERIFIED

The following remain explicitly **NOT VERIFIED** as of this sheet. Owner should NOT convert these into assumptions when approving.

| ID | Item | Verification path |
|---|---|---|
| Q1 | Live DB invoice-number format inventory (count of 4-digit vs 5-digit vs malformed per clinic per year) | Owner-authorised read-only query on production (not permitted today) |
| Q2 | Stored-procedure use by DB operators or external tools | Operator attestation; or logging of procedure invocations over an observation window |
| Q3 | Views / materialised views referencing `invoices.invoice_number` | Full catalog audit; the two matviews in canonical SQL have not been inspected line-by-line for invoice-number references |
| Q4 | Prisma 5.20 `$queryRaw` behaviour for `INSERT … ON CONFLICT … RETURNING` with UUID cast and tagged-template parameters | Disposable PG 18.6 + Prisma 5.20 rehearsal |
| Q5 | PAC-LG-007 backup/restore drill currency | Operations attestation |

Owner approval of PAY-01-A through PAY-01-F does **not** waive these verifications. Each must be closed before the Stage 2 migration PR executes.

---

## 10. Consolidated approval block (all fields blank)

| Decision | Selected option | Status | Approver | Date |
|---|---|---|---|---|
| PAY-01-A | Option A — per-clinic counter | ______ | ______ | ______ |
| PAY-01-B | M3a / M3b | ______ | ______ | ______ |
| PAY-01-C | Calendar year / FY | ______ | ______ | ______ |
| PAY-01-D | Preserve prefix / Hard-code INV | ______ | ______ | ______ |
| PAY-01-E | Preserve historical | ______ | ______ | ______ |
| PAY-01-F | Transaction boundary required | ______ | ______ | ______ |

Owner retains authority to select, reject, or defer each decision independently.

---

## 11. Governance

- No application source, Prisma schema, canonical SQL, enum, column, migration, Razorpay configuration, Prisma client, or database state modified.
- No commit, push, merge, reset, stash, clean, or branch switch.
- No database connection, test execution, or production credential inspection.
- No owner approval filled or inferred.
- Existing approved financial safeguards preserved (PR #1 insurance-rejection; F-05-02; F-05-03 chain held).
- F-05-03 refund workstream **deferred**.
- **Stage 2 implementation: NOT AUTHORISED.**
- **PR #4 merge: NOT AUTHORISED.**
- **Gate 4 production adoption: NO-GO.**
- Repository **not production-ready**.

---

## 12. Related documents

- [docs/database/DENTALEASE_PAY01_INVOICE_NUMBERING_OWNER_DECISION_V1.md](docs/database/DENTALEASE_PAY01_INVOICE_NUMBERING_OWNER_DECISION_V1.md) — primary design
- [docs/database/DENTALEASE_PAY01_MIGRATION_READINESS_V1.md](docs/database/DENTALEASE_PAY01_MIGRATION_READINESS_V1.md) — migration order + stored-procedure dependency verification
- [docs/database/DENTALEASE_COUNTER_FIRST_PAYMENT_ARCHITECTURE_V1.md](docs/database/DENTALEASE_COUNTER_FIRST_PAYMENT_ARCHITECTURE_V1.md) — counter-first payment strategy
- [docs/database/OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md) — authoritative approval register
