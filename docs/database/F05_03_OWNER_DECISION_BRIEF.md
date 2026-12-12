# F-05-03 — Partial Refund Owner Decision Brief

**Status:** APPROVED — CONDITIONS APPLY (all five sub-decisions; owner-decision gate only)
**Author:** Claude (independent technical recommendation)
**Project authority:** Ravindra Kumar Shori — Business Owner, Database Architect, DBA, Lead Programmer
**Date:** 2026-11-29
**Primary source:** [docs/database/F05_03_PARTIAL_REFUND_ARCHITECTURE_REVIEW.md](docs/database/F05_03_PARTIAL_REFUND_ARCHITECTURE_REVIEW.md)
**Scope:** Documentation only. No code, schema, SQL, migration, or database changes are proposed.

Evidence classifications: **VERIFIED** / **INFERRED** / **PROPOSED** / **FUTURE** / **NOT IMPLEMENTED** / **INSUFFICIENT EVIDENCE**.

---

## 0. Executive summary

The completed architecture review (F-05-03) recommends **Option B — a dedicated `refunds` ledger**. Approving Option B opens four dependent sub-decisions:

| ID | Decision | Recommended | Status |
|---|---|---|---|
| F-05-03 (primary) | Refund architecture: A / B / C | Option B | **APPROVED — CONDITIONS APPLY (Option B)** |
| F-05-03a | Backfill historical negative-amount Payment rows into refunds? | — | **APPROVED — CONDITIONS APPLY (Option 3 — shadow backfill)** |
| F-05-03b | Widen `payment_method` enum to include `razorpay` in same migration? | Separate migration | **APPROVED — CONDITIONS APPLY (Option 2 — separate migration)** |
| F-05-03c | Webhook-initiated refund approver semantics | Nullable + source rules | **APPROVED — CONDITIONS APPLY (Option 2 — nullable w/ source rules)** |
| F-05-03d | Add `refund.failed` webhook handler? | Same PR | **APPROVED — CONDITIONS APPLY (Option 1 — same PR)** |

Approver: **Ravindra Kumar Shori** — Business Owner, Database Architect, DBA, Lead Programmer. Approval date: **2026-11-29**. Governance scope granted: owner-decision gate only. Architecture technical verification, implementation completion, and production adoption remain NOT AUTHORISED.

Preserved prior approvals (unchanged): F-04-06 (Option A), F-04-07 (Option C), F-05-02 (predicate `status NOT IN ('cancelled','refunded')`).
Still pending separately: F-05-04 (multiple invoices per appointment), F-04-APPX / F-05-APPX (partial unique indexes).

---

## 1. The four sub-decisions

Extracted verbatim from §15 of [F05_03_PARTIAL_REFUND_ARCHITECTURE_REVIEW.md](docs/database/F05_03_PARTIAL_REFUND_ARCHITECTURE_REVIEW.md).

- **F-05-03a** — Should the Stage 2 migration backfill existing negative-amount `Payment` rows into the new `refunds` table, or leave historical data in place?
- **F-05-03b** — Should `payments.method = 'razorpay'` be added to the `payment_method` enum as part of the same migration, or treated as a separate change?
- **F-05-03c** — For webhook-initiated refunds (no dentist approver), should the refund row store a system user id, or leave `approvedById` NULL with a CHECK that `approvedById IS NULL IFF source = 'gateway'`?
- **F-05-03d** — Add handling for the `refund.failed` Razorpay webhook event?

---

## 2. Decision F-05-03 (primary) — Refund architecture direction

### 2.1 Business problem
Refunds today share the `payments` table with payments, encoded by negative `amount` and an overloaded `razorpay_payment_id`. Rev 1.1 B11 requires a dentist-approved refund trail; today none exists. The business needs partial refunds, cumulative caps, approval history, and reconciliation parity with Razorpay.

### 2.2 Current verified implementation
- Only write path: `RazorpayService.recordRefund()` at [apps/api/src/modules/billing/razorpay/razorpay.service.ts:336](apps/api/src/modules/billing/razorpay/razorpay.service.ts:336).
- Writes a negative-amount `Payment` row inside `prisma.$transaction`.
- Idempotency via `payments.razorpay_payment_id @unique` (overloaded with `rfnd_*`).
- `method: 'razorpay'` is written although it is not visible in the committed `payment_method` SQL enum — **INSUFFICIENT EVIDENCE** (§4 below).
- No manual-refund entrypoint. No cumulative-refund cap. No `refund.failed` handler. No dentist-approver column.

### 2.3 Alternatives
- **Option A** — Keep negative-amount `Payment` rows only (status quo).
- **Option B** — Dedicated `refunds` ledger (FK to payments, 1:N; approver + status fields; dedicated `razorpay_refund_id @unique`).
- **Option C** — Hybrid (write both a negative `Payment` row AND a refund-ledger row).

### 2.4 Advantages / disadvantages
| Criterion | A | B | C |
|---|---|---|---|
| Rev 1.1 B11 approver trail | ❌ | ✅ | ✅ |
| Explicit `payment → refund` 1:N | ❌ | ✅ | ✅ |
| DB-level cumulative cap | ❌ | ✅ | ⚠️ |
| Idempotency surface | Overloaded | Dedicated | Duplicated |
| Reporting ergonomics | Sign-filter | Clean | Double-source risk |
| One-time migration cost | None | Moderate | High |
| Ongoing maintenance | Low | Low | **High** (two writers) |

### 2.5 Financial-integrity implications
- A conflates "net paid" arithmetic (two rows must sum correctly in every report).
- B lets the DB enforce `refunded_amount ≤ amount` via CHECK.
- C risks silent double-counting if one writer fails inside the transaction and reports read the other table.

### 2.6 Database / Prisma implications
- A — no change.
- B — new `refunds` model + `refund_status` + `refund_method` enums + cached `payments.refunded_amount`; migration + backfill (F-05-03a).
- C — all of B plus retention of the negative-row writer; more surface area to maintain.

### 2.7 NestJS service implications
- B — new `RefundsService` with `create()`, `approve()`, `markProcessed()`, `markFailed()`; `recordRefund()` rewritten to produce ledger rows.
- Patient `outstandingBalance` arithmetic triggered on refund-row commit instead of negative payment-row commit.
- Invoice-status transitions driven by sum of processed refunds.

### 2.8 Razorpay integration implications
- Idempotency moves from `payments.razorpay_payment_id` to `refunds.razorpay_refund_id`.
- Webhook handler in [razorpay-webhook.service.ts:225](apps/api/src/modules/billing/razorpay/razorpay-webhook.service.ts:225) reroutes to `RefundsService.processGatewayEvent()`.
- Reconciliation becomes row-for-row against gateway refund list.

### 2.9 Security, audit, concurrency
- Role gate for `pending → approved` under B (doctor-or-above).
- `audit_logs` rows written per refund mutation.
- Concurrency gap on invoice row (F-05-07) is pre-existing and inherited by every option; Option B does not fix it alone but makes the fix cleaner.
- Idempotency under B covers replay + out-of-order webhook arrivals via P2002.

### 2.10 Recommendation — **Option B**
Aligns with Rev 1.1 B11, provides first-class audit and reconciliation, enables DB-level cumulative-refund protection, removes two overloaded columns (`payments.amount` sign and `razorpay_payment_id`), and avoids the ongoing dual-write tax of Option C.

### 2.11 Dependencies
- Depends on F-05-02 (invoice active-status predicate) — ✅ APPROVED.
- Interacts with F-05-07 (invoice row locking) — not required for approval, but Stage 2 implementation should coordinate.
- Does **not** depend on F-05-04 or F-05-APPX.

### 2.12 Owner decision record
- Selected option: **B — Dedicated Refund Ledger**
- Decision status: **APPROVED — CONDITIONS APPLY**
- Approved by: **Ravindra Kumar Shori** (Business Owner, Database Architect, DBA, Lead Programmer)
- Decision date: **2026-11-29**
- Rationale: Rev 1.1 B11 alignment, first-class audit, native support for multiple partial refunds per payment, DB-enforceable cumulative-refund protection, row-for-row gateway reconciliation.
- Mandatory conditions:
  1. Payments and refunds remain distinct financial records.
  2. Refund amounts are positive values in the refund ledger.
  3. Multiple partial refunds per payment must be supported.
  4. Gateway refund identifiers are stored separately from payment identifiers.
  5. Refund request, approval, gateway acceptance, processing, successful completion and failure are distinct lifecycle events.
  6. Only successfully processed refunds affect refunded totals and invoice/payment accounting.
  7. Cumulative refund limits must be protected against concurrent requests.
  8. A cached aggregate or CHECK constraint alone is **not** sufficient to guarantee ledger consistency — serialisation under concurrency is required.
  9. Auditability and reconciliation are mandatory.
- Implementation dependencies: F-05-02 ✅; coordinate with F-05-07; Stage 2 implementation NOT AUTHORISED.
- Governance scope granted: owner decision only.

---

## 3. Decision F-05-03a — Backfill of historical refund rows

### 3.1 Business problem
If Option B is approved, existing negative-amount `Payment` rows represent historical refunds. Reports after the migration must see a consistent picture.

### 3.2 Current verified implementation
Negative `Payment` rows are the only historical representation of refunds. Volume **INSUFFICIENT EVIDENCE** (no DB access in this review).

### 3.3 Alternatives
1. **Backfill** — one-time migration converts each negative `Payment` row into a `refunds` row (status `processed`), deletes/inactivates the negative row.
2. **Leave in place** — historical negatives remain; reports union two sources; new refunds use ledger only.
3. **Backfill as read-only shadow** — insert ledger rows mirroring historical negatives but keep negatives untouched (reporting reads ledger only).

### 3.4 Advantages / disadvantages
| | Backfill (1) | Leave (2) | Shadow (3) |
|---|---|---|---|
| Single source of truth | ✅ | ❌ | ✅ |
| Migration risk | Moderate (destructive) | None | Low (additive) |
| Reporting complexity post-migration | Low | High | Low |
| Rollback cost | High | Trivial | Low |

### 3.5 Financial-integrity implications
Option 2 forces every money report to union two schemas forever — real risk of discrepancy. Option 3 removes that risk while preserving an untouched audit copy.

### 3.6 Database / Prisma implications
- Option 1: destructive DML in migration.
- Option 3: additive-only DML; reversible by truncating the new table.

### 3.7 NestJS service implications
- Options 1 & 3: no runtime-code difference post-migration.
- Option 2: `RefundsService` must read legacy negative rows alongside ledger.

### 3.8 Razorpay integration implications
None — gateway integration unaffected.

### 3.9 Security, audit, concurrency
Backfill should run inside a single transaction (or well-fenced batch). `audit_logs` entries should mark backfilled refunds with a system actor and a `source='backfill'` marker.

### 3.10 Recommendation — **Option 1 (Backfill)**
Clean single source of truth with low ongoing cost. If owner is risk-averse about destructive DML, Option 3 (shadow) is an acceptable alternative.

### 3.11 Dependencies
F-05-03 Option B approval.

### 3.12 Owner decision record
- Selected option: **3 — Read-only shadow backfill (additive)**
- Decision status: **APPROVED — CONDITIONS APPLY**
- Approved by: **Ravindra Kumar Shori**
- Decision date: **2026-11-29**
- Rationale: Preserves historical financial rows unchanged; eliminates destructive-DML risk; provides a single authoritative reporting source via additive ledger.
- Mandatory conditions:
  1. Preserve original negative Payment records unchanged.
  2. Do not delete, rewrite, deactivate or mutate historical financial rows.
  3. Backfilled refund ledger rows must be identifiable as historical/backfill-originated.
  4. Reconcile source and shadow records by count, amount, payment reference and available identifiers.
  5. Define a single authoritative reporting source and prevent double-counting.
  6. Any later archival or removal of historical negative Payment rows requires **separate owner approval**.
- Implementation dependencies: F-05-03 Option B approval ✅; Stage 2 implementation NOT AUTHORISED.
- Governance scope granted: owner decision only.

---

## 4. Decision F-05-03b — `payment_method` enum widening

### 4.1 Business problem
[razorpay.service.ts:388](apps/api/src/modules/billing/razorpay/razorpay.service.ts:388) writes `method: 'razorpay'`, but the committed [database/schema.sql](database/schema.sql) `payment_method` enum lists only `cash, upi, card, netbanking, cheque, insurance, other`. **INSUFFICIENT EVIDENCE** whether the live production enum already includes `razorpay` or whether this is a latent bug. (Verification requires permitted DB introspection, which this review does not perform.)

### 4.2 Current verified implementation
- SQL copy of schema does not list `razorpay` as a valid `payment_method`.
- Prisma enum (if string-based at runtime) may be silently accepting the value.

### 4.3 Alternatives
1. **Same migration** — widen `payment_method` enum in the same migration as the refund ledger.
2. **Separate migration** — treat enum widening as its own small, reviewable change before the refund ledger migration.
3. **No widening** — drop `method: 'razorpay'`; refund rows use existing values (e.g. map from original payment's method).

### 4.4 Advantages / disadvantages
| | Same (1) | Separate (2) | None (3) |
|---|---|---|---|
| Blast radius per migration | Larger | Small | None |
| Review clarity | Mixed concerns | Clean separation | Requires code rewrite |
| Pre-flight verification against live DB | Harder | Easier | N/A |
| Fixes latent bug independently | ⚠️ coupled | ✅ | ✅ (via code) |

### 4.5 Financial-integrity implications
If the live enum lacks `razorpay`, every current refund insert is already failing or silently falling through — the actual state is **INSUFFICIENT EVIDENCE** and must be verified before Stage 2 begins.

### 4.6 Database / Prisma implications
Enum widening in PostgreSQL is a single `ALTER TYPE ADD VALUE` — low risk, but historically cannot be rolled back inside a transaction on some PG versions; **INSUFFICIENT EVIDENCE** for current target PG 18.6 behaviour in this review.

### 4.7 NestJS service implications
- Options 1 & 2: `method: 'razorpay'` becomes legal going forward; refund row gets a specific method.
- Option 3: refund row inherits original payment's method (requires reading the parent).

### 4.8 Razorpay integration implications
No gateway contract change.

### 4.9 Security, audit, concurrency
Standalone enum widening is low-risk and auditable.

### 4.10 Recommendation — **Option 2 (Separate migration)**
Isolates the latent-bug fix from the larger ledger introduction. Owner should authorise a brief verification pass against the DB (read-only `SELECT enumlabel FROM pg_enum`) before choosing between widening and dropping the `'razorpay'` value in code.

### 4.11 Dependencies
Independent. Precedes or runs alongside F-05-03 Option B.

### 4.12 Owner decision record
- Selected option: **2 — Separate migration**
- Decision status: **APPROVED — CONDITIONS APPLY**
- Approved by: **Ravindra Kumar Shori**
- Decision date: **2026-11-29**
- Rationale: Isolates the latent `payment_method` discrepancy from the larger ledger introduction; smaller reviewable blast radius; cleaner rollback envelope.
- Mandatory conditions:
  1. First reconcile the committed SQL enum vs application code discrepancy around `razorpay`.
  2. Review committed schema, migration DDL, Prisma schema, application code and generated client as part of that reconciliation.
  3. Do not access production databases or credentials.
  4. If production introspection becomes necessary, obtain **separate explicit owner approval** first.
  5. Do not widen the enum on an unverified assumption.
  6. Validate chosen resolution and PostgreSQL 18.6 migration behaviour on a disposable database.
  7. This migration is **separate** from the refund-ledger migration.
- Implementation dependencies: owner-approved reconciliation pass over schema + code + Prisma client; disposable-DB validation.
- Governance scope granted: owner decision only.

---

## 5. Decision F-05-03c — Webhook-initiated refund approver semantics

### 5.1 Business problem
Rev 1.1 B11 requires dentist approval for refunds. Webhooks arrive asynchronously, with no in-app approver. The refund row needs a defensible approver representation.

### 5.2 Current verified implementation
No approver column exists today (NOT IMPLEMENTED).

### 5.3 Alternatives
1. **System user** — provision a reserved `system` user; webhook refunds set `approvedById` to that user id.
2. **NULL + CHECK by source** — add `source` column (`manual | gateway`); allow `approvedById IS NULL IFF source = 'gateway'`.
3. **Deferred approval** — webhook refunds enter `pending` and block until a dentist approves retrospectively.

### 5.4 Advantages / disadvantages
| | System user (1) | NULL + CHECK (2) | Deferred (3) |
|---|---|---|---|
| Honest about who acted | ⚠️ (fiction) | ✅ | ✅ |
| Simple FK semantics | ✅ | ⚠️ (nullable) | ✅ |
| Blocks money movement until approval | ❌ | ❌ | ✅ (but money is already returned by gateway) |
| Reconciliation clarity | Medium | **High** | Confusing (status lags reality) |

### 5.5 Financial-integrity implications
Option 3 is misleading: the money has already left the gateway by the time a webhook fires. Marking it `pending` misrepresents the ledger. Options 1 and 2 reflect reality; Option 2 is more honest.

### 5.6 Database / Prisma implications
- Option 1: seed row required; FK stays NOT NULL.
- Option 2: nullable FK + CHECK constraint.
- Option 3: additional status transitions.

### 5.7 NestJS service implications
Minor — one branch at refund creation choosing approver semantics.

### 5.8 Razorpay integration implications
None.

### 5.9 Security, audit, concurrency
Option 2 is easiest to audit — queries can group by `source` cleanly.

### 5.10 Recommendation — **Option 2 (NULL + CHECK by source)**
Honest ledger. Avoids a fictional system user. Clean reporting.

### 5.11 Dependencies
F-05-03 Option B approval.

### 5.12 Owner decision record
- Selected option: **2 — Nullable approver with source-specific rules**
- Decision status: **APPROVED — CONDITIONS APPLY**
- Approved by: **Ravindra Kumar Shori**
- Decision date: **2026-11-29**
- Rationale: Honest ledger; no fictional system user; clean audit and reconciliation; honours Rev 1.1 B11 approver trail for manual refunds while permitting NULL approver for gateway-originated events per policy.
- Mandatory conditions:
  1. `source` represents refund **initiation** source, not the channel through which later gateway events arrive.
  2. A manually initiated refund requiring dentist approval must retain its dentist approver identity and approval timestamp when a Razorpay webhook later reports processing or completion.
  3. A gateway-originated refund may have a NULL dentist approver where business policy permits.
  4. Consistency between initiation source, approver identity and approval timestamp must be defined and enforced.
  5. Gateway event identity and processing-actor records are kept **separate** from initiation source and approval record.
  6. Do **not** create a fictional system user to satisfy an approver requirement.
- Implementation dependencies: F-05-03 Option B approval ✅; Stage 2 implementation NOT AUTHORISED.
- Governance scope granted: owner decision only.

---

## 6. Decision F-05-03d — `refund.failed` webhook handler

### 6.1 Business problem
Razorpay emits `refund.failed` when a refund cannot be completed. Today, [razorpay-webhook.service.ts:225](apps/api/src/modules/billing/razorpay/razorpay-webhook.service.ts:225) handles only `refund.processed`. A failed refund **does not** return money; ignoring it means the ledger silently reflects a non-event as a success candidate upstream, or misses the failure entirely.

### 6.2 Current verified implementation
No `refund.failed` branch exists (NOT IMPLEMENTED).

### 6.3 Alternatives
1. **Add in same Stage 2 PR** — new handler writes `refund_status = 'failed'` (or no row if none created yet).
2. **Defer to later PR** — ship ledger first; add `refund.failed` afterwards.
3. **Skip** — rely on operator inspection of Razorpay dashboard.

### 6.4 Advantages / disadvantages
| | Same PR (1) | Later (2) | Skip (3) |
|---|---|---|---|
| Ledger correctness at launch | ✅ | ❌ | ❌ |
| Scope of Stage 2 PR | Larger | Smaller | Smallest |
| Operator burden | None | Medium | High |

### 6.5 Financial-integrity implications
Option 3 is unsafe: operators would manually reconcile. Option 2 leaves a known gap for an undefined window.

### 6.6 Database / Prisma implications
No additional schema beyond what Option B already introduces.

### 6.7 NestJS service implications
One additional handler method on `RefundsService` + webhook router branch.

### 6.8 Razorpay integration implications
Subscribe to `refund.failed` in Razorpay webhook configuration (operational step).

### 6.9 Security, audit, concurrency
Same P2002 idempotency on `razorpay_refund_id` applies to both events.

### 6.10 Recommendation — **Option 1 (same PR)**
The marginal implementation cost is small; the correctness benefit is significant. A ledger shipped without failure handling is incomplete on day one.

### 6.11 Dependencies
F-05-03 Option B approval.

### 6.12 Owner decision record
- Selected option: **1 — `refund.failed` handling in the same Stage 2 refund-ledger PR**
- Decision status: **APPROVED — CONDITIONS APPLY**
- Approved by: **Ravindra Kumar Shori**
- Decision date: **2026-11-29**
- Rationale: Ledger shipped without failure handling is incomplete on day one; marginal implementation cost is small; correctness benefit is significant.
- Mandatory conditions:
  1. Webhook signature validation.
  2. Reliable payment/refund matching.
  3. Duplicate event and delivery handling.
  4. Out-of-order event handling.
  5. Valid state-transition enforcement.
  6. Protection against stale events overwriting later authoritative states.
  7. Retention of failure details and controlled retry semantics.
  8. Event-level idempotency and reconciliation.
  9. A unique refund id alone is **not** a complete webhook-idempotency solution.
  10. Gateway acceptance must **not** be treated as successful cash movement.
- Implementation dependencies: F-05-03 Option B approval ✅; Stage 2 implementation NOT AUTHORISED.
- Governance scope granted: owner decision only.

---

## 7. Dedicated Refund Ledger — architectural separation (Option B)

Under Option B, Payment and Refund become orthogonal first-class entities. The separation covers:

| Concern | Payment | Refund |
|---|---|---|
| Original gateway id | `razorpay_payment_id` (`pay_*`) | `razorpay_refund_id` (`rfnd_*`) |
| Sign convention | Always positive | Always positive |
| Lifecycle status | `pending / success / failed / refunded` (payment-side) | `pending / approved / processed / failed / reversed` |
| Approval history | — | `approvedById`, `approvedAt`, `source` |
| Processing history | `paidAt` | `processedAt` |
| Cached totals | `refunded_amount` (per payment, CHECK ≤ `amount`) | — |
| Reconciliation key | `razorpay_payment_id` | `razorpay_refund_id` |
| FK linkage | — | `paymentId → payments.id` (1:N) |

No Prisma model or SQL is proposed here. Field names above are illustrative; exact design belongs to the Stage 2 implementation PR.

---

## 8. Critical financial-integrity requirements

Each requirement below is mapped to how Option B honours it (PROPOSED unless noted).

| Requirement | Handled by |
|---|---|
| Multiple partial refunds against one payment | `refunds.payment_id` FK (1:N) |
| Cumulative successful refunds ≤ captured payment amount | CHECK `payments.refunded_amount ≤ payments.amount`; application-level verification inside `$transaction` |
| Pending refunds and reserved amounts | `refund_status IN ('pending','approved')` rows do NOT contribute to `refunded_amount` |
| Failed refund retries | New refund row with a new `razorpay_refund_id`; previous row retains `status='failed'` for audit |
| Duplicate requests / webhook delivery | P2002 on `razorpay_refund_id @unique` |
| Gateway timeouts / out-of-order events | Status machine permits `pending → approved → processed/failed`; webhook replay idempotent |
| Idempotency | Dedicated unique column; single `$transaction` for all side-effects |
| Payment and invoice status transitions | Invoice `status` recomputed from `invoices.paid_amount − Σ(processed refunds)`; interacts with F-05-02 predicate (see §9) |
| Approval / maker-checker (Rev 1.1 B11) | `approvedById`, `approvedAt`, role gate on `pending → approved` |
| Financial reporting and reconciliation | Dedicated table; row-for-row with gateway |

**Explicit distinction preserved throughout:**
- **Refund requested** = row inserted with `status='pending'`, `source='manual'`.
- **Gateway accepted** = response acknowledged; no money movement yet.
- **Processing** = `status='approved'`, gateway in flight.
- **Successfully completed** = `status='processed'` **and** `processedAt IS NOT NULL`.
- **Failed** = `status='failed'`.

Only **successfully completed** refunds decrement paid totals or alter invoice status. Pending or failed refunds do not.

---

## 9. Preserved verified findings (unchanged from the architecture review)

These gaps are **not** resolved by this brief:

1. Existing refunds are negative-amount `Payment` records.
2. `razorpay_payment_id` is overloaded to store refund identifiers (`rfnd_*`).
3. No cumulative refund cap currently exists.
4. No `refund.failed` webhook handler currently exists.
5. No dentist-approver trail is currently implemented for Rev 1.1 B11.
6. The `payment_method = 'razorpay'` discrepancy remains **INSUFFICIENT EVIDENCE** pending permitted DB verification.

Each is addressed by a specific decision above, but remediation is only authorised by a Stage 2 implementation PR, which is **out of scope** for this brief.

---

## 10. Interaction with prior approvals

**Unchanged and preserved:**
- **F-04-06** (appointment / booking consistency contract) — Option A approved 2026-11-29. No interaction with refunds.
- **F-04-07** (no-show slot release policy) — Option C approved 2026-11-29. No interaction with refunds.
- **F-05-02** (active invoice status predicate) — `status NOT IN ('cancelled', 'refunded')` approved 2026-11-29.

### 10.1 Partial-refund interaction with F-05-02's `partially_paid`

Under Option B, when a processed refund reduces `invoices.paid_amount` without taking it to zero:
- `paid_amount > 0` and `paid_amount < total` → invoice status becomes `partially_paid`.
- `partially_paid` is **inside** F-05-02's active predicate (`NOT IN ('cancelled','refunded')`), so partially refunded invoices remain **active** and visible in active-invoice reports.
- Only a full refund (`paid_amount == 0` after refund) transitions status to `refunded`, which F-05-02's predicate excludes.

This matches the owner-approved semantics for F-05-02. No change to F-05-02 is required or proposed.

### 10.2 Pending separately
- **F-05-04** — multiple invoices per appointment — PENDING. Independent of F-05-03.
- **F-04-APPX** — appointment partial unique index — PENDING, gated on OWN-04.
- **F-05-APPX** — invoice partial unique index — PENDING, gated on F-05-02 ✅ + F-05-04.

---

## 11. Consolidated decision matrix

| ID | Category | Decision | Recommended | Status | Depends on |
|---|---|---|---|---|---|
| F-05-03 | Architectural direction | Refund model: A / B / C | **B — Dedicated Refund Ledger** | APPROVED — CONDITIONS APPLY | F-05-02 ✅ |
| F-05-03a | Implementation design | Historical refund backfill | **3 — Shadow backfill (additive)** | APPROVED — CONDITIONS APPLY | F-05-03 B ✅ |
| F-05-03b | Implementation design | `payment_method` enum reconciliation | **2 — Separate migration** | APPROVED — CONDITIONS APPLY | Reconciliation pass; disposable-DB validation |
| F-05-03c | Business policy + Security approval | Webhook approver semantics | **2 — Nullable w/ source-specific rules** | APPROVED — CONDITIONS APPLY | F-05-03 B ✅ |
| F-05-03d | Production readiness | `refund.failed` handler | **1 — Same Stage 2 PR** | APPROVED — CONDITIONS APPLY | F-05-03 B ✅ |

Categorisation:
- **Architectural direction** — F-05-03.
- **Business policy** — F-05-03c (maker-checker / approver semantics).
- **Security approval requirements** — F-05-03c (role gate for `pending → approved`).
- **Implementation design** — F-05-03a, F-05-03b.
- **Production readiness** — F-05-03d.

---

## 12. Owner approval record (consolidated)

| Decision | Selected option | Status | Approved by | Date |
|---|---|---|---|---|
| F-05-03 | B — Dedicated Refund Ledger | APPROVED — CONDITIONS APPLY | Ravindra Kumar Shori | 2026-11-29 |
| F-05-03a | 3 — Shadow backfill (additive) | APPROVED — CONDITIONS APPLY | Ravindra Kumar Shori | 2026-11-29 |
| F-05-03b | 2 — Separate migration | APPROVED — CONDITIONS APPLY | Ravindra Kumar Shori | 2026-11-29 |
| F-05-03c | 2 — Nullable w/ source-specific rules | APPROVED — CONDITIONS APPLY | Ravindra Kumar Shori | 2026-11-29 |
| F-05-03d | 1 — Same Stage 2 PR | APPROVED — CONDITIONS APPLY | Ravindra Kumar Shori | 2026-11-29 |

Status values permitted: **PENDING OWNER APPROVAL**, **APPROVED**, **APPROVED — CONDITIONS APPLY**, **REJECTED**, **MODIFIED**, **DEFERRED**.

Full rationale and the mandatory conditions for each decision are in §§ 2.12, 3.12, 4.12, 5.12, 6.12 respectively.

### Governance gates (apply to every F-05-03* approval above)

| Gate | Status |
|---|---|
| 1. Owner decision approved | ✅ APPROVED — CONDITIONS APPLY (2026-11-29) |
| 2. Architecture / design technically verified | ❌ NOT AUTHORISED |
| 3. Implementation completed and tested | ❌ NOT AUTHORISED |
| 4. Production adoption authorised | ❌ NOT AUTHORISED (NO-GO) |

Only Gate 1 is granted. No Stage 2 implementation work is authorised by this document. PR #4 merge remains NOT AUTHORISED.

---

## 13. Strict preservation confirmation

This document introduces:
- No application code changes.
- No Prisma schema changes.
- No canonical SQL changes.
- No migrations.
- No database access.
- No production credential inspection.
- No commits, pushes, merges, or branch switches.
- No modification of pre-existing untracked files.
- No modification of prior approvals (F-04-06, F-04-07, F-05-02).
- No modification of PR #4.
- No authorisation of Stage 2 implementation.

---

## 14. Related documents

- [docs/database/F05_03_PARTIAL_REFUND_ARCHITECTURE_REVIEW.md](docs/database/F05_03_PARTIAL_REFUND_ARCHITECTURE_REVIEW.md) — primary source
- [docs/database/F05_02_INVOICE_LIFECYCLE_REVIEW.md](docs/database/F05_02_INVOICE_LIFECYCLE_REVIEW.md) — approved predicate reference
- [docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md](docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md) — upstream owner brief
- [docs/database/OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md) — approval register
