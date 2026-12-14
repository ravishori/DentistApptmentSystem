# F-05-03 — Gate 2 Technical Design Verification

**Assignment ID:** DENTALEASE-G2-F0503
**Phase:** Gate 2 — Technical Design Verification
**Mode:** READ-ONLY INSPECTION AND REPORTING
**Reviewer:** Claude (independent technical reviewer)
**Date:** 2026-11-29
**Branch observed:** `db/r01-r02-prep`
**Implementation authorisation:** NOT GRANTED

Evidence classifications: **VERIFIED** / **PARTIALLY VERIFIED** / **NOT VERIFIED** / **CONTRADICTED** / **REQUIRES OWNER DECISION**.
Severity levels: **CRITICAL** / **HIGH** / **MEDIUM** / **LOW** / **INFORMATIONAL**.
Review-area verdicts: **PASS** / **CONDITIONAL PASS** / **FAIL** / **NOT VERIFIED**.

---

## 1. Executive summary

Gate 2 recommendation: **CONDITIONAL PASS** with three blockers that must be closed before Stage 2 implementation planning.

| Review area | Verdict |
|---|---|
| G2-01 Refund ledger architecture | CONDITIONAL PASS |
| G2-02 Historical shadow backfill | CONDITIONAL PASS |
| G2-03 Payment method enum discrepancy | **CONTRADICTED** — the premise of F-05-03b is false (see §F-01) |
| G2-04 Refund initiation and approval semantics | CONDITIONAL PASS |
| G2-05 Refund lifecycle and state machine | CONDITIONAL PASS |
| G2-06 Financial integrity and concurrency | **FAIL** — critical gap (see §F-02) |
| G2-07 Razorpay webhook integrity | CONDITIONAL PASS — existing `refund.failed` branch is a log-only no-op (see §F-03) |
| G2-08 Payment / invoice accounting | CONDITIONAL PASS |
| G2-09 Auditability and security | CONDITIONAL PASS — no `audit_logs` write on refund today (see §F-04) |
| G2-10 Testing strategy | CONDITIONAL PASS — defined, not executed |
| G2-11 Dependencies and readiness | CONDITIONAL PASS |

Three documents in the approved F-05-03 chain contain material factual errors that must be corrected before implementation planning. These are listed as blockers in §11.

---

## 2. Scope and repository state

- Repository: local working tree at `D:\ravishori\DentistAptSystem` (ravishori/DentistAppointmentSystem).
- Git branch: `db/r01-r02-prep` (unchanged by this review).
- Working tree status (untracked only — no modifications, no staged changes beyond pre-existing session state):
  - `database/# PPMS Clinical Business Requiremen.txt`
  - `database/proposals/reconciliation/`
  - `docs/database/`
- No branch switch, reset, stash, commit, push, or merge performed.
- No database connection opened. No production credentials inspected. No Razorpay configuration touched.

---

## 3. Evidence inventory

### 3.1 Schemas
- [database/schema.prisma](database/schema.prisma) — Payment L820–870, Invoice L752–805, AuditLog L1251–1269, `PaymentMethod` L143–153, `PaymentStatus` L155+, `InvoiceStatus` (nearby).
- [database/schema.sql](database/schema.sql) — `invoice_status` L93–101, `payment_method` L103–111, `payment_status` L113–118.

### 3.2 Application code
- [apps/api/src/modules/billing/razorpay/razorpay.service.ts](apps/api/src/modules/billing/razorpay/razorpay.service.ts) — `recordRefund` L336–420, idempotency pre-check L360–363, invoice/patient update L380–406, P2002 catch L407–412.
- [apps/api/src/modules/billing/razorpay/razorpay-webhook.service.ts](apps/api/src/modules/billing/razorpay/razorpay-webhook.service.ts) — dispatcher L45–83, `refund.processed` L210–231, `refund.failed` **log-only branch** L76–78.
- [apps/api/src/modules/billing/billing.service.ts](apps/api/src/modules/billing/billing.service.ts) — `nextInvoiceNumber()` L20 (COUNT(*)+1 race), `create()` L28 (no FOR UPDATE), `cancel()` L232–252, `recordManualPayment()` L171–227.
- [apps/api/src/modules/whatsapp/whatsapp.service.ts](apps/api/src/modules/whatsapp/whatsapp.service.ts) — `@OnEvent('payment.refunded')` L545.

### 3.3 Tests
- [apps/api/src/modules/billing/razorpay/razorpay-idempotency.int.spec.ts](apps/api/src/modules/billing/razorpay/razorpay-idempotency.int.spec.ts) — 78 lines.
- [apps/api/src/modules/billing/razorpay/razorpay-webhook.int.spec.ts](apps/api/src/modules/billing/razorpay/razorpay-webhook.int.spec.ts) — 137 lines.
- [apps/api/src/modules/billing/razorpay/razorpay-webhook.spec.ts](apps/api/src/modules/billing/razorpay/razorpay-webhook.spec.ts) — 131 lines.
- [apps/api/src/modules/billing/razorpay/razorpay-security.spec.ts](apps/api/src/modules/billing/razorpay/razorpay-security.spec.ts) — 206 lines.

### 3.4 Prior documentation
- [docs/database/F05_03_PARTIAL_REFUND_ARCHITECTURE_REVIEW.md](docs/database/F05_03_PARTIAL_REFUND_ARCHITECTURE_REVIEW.md)
- [docs/database/F05_03_OWNER_DECISION_BRIEF.md](docs/database/F05_03_OWNER_DECISION_BRIEF.md)
- [docs/database/F05_02_INVOICE_LIFECYCLE_REVIEW.md](docs/database/F05_02_INVOICE_LIFECYCLE_REVIEW.md)
- [docs/database/OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md)
- [docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md](docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md)

---

## 4. Existing architecture and code trace

1. **Entry point (single).** `refund.processed` webhook arrives → [razorpay-webhook.service.ts:76](apps/api/src/modules/billing/razorpay/razorpay-webhook.service.ts:76) in dispatcher calls `onRefundProcessed` → [razorpay-webhook.service.ts:211](apps/api/src/modules/billing/razorpay/razorpay-webhook.service.ts:211) looks up `originalPayment` by `razorpayPaymentId = entity.payment_id` → calls `RazorpayService.recordRefund`.

2. **`refund.failed` branch exists but does nothing material.** [razorpay-webhook.service.ts:77](apps/api/src/modules/billing/razorpay/razorpay-webhook.service.ts:77): `this.logger.warn(…ids only…)`. No ledger write, no state transition, no alert escalation. **This is a VERIFIED CONTRADICTION of the prior documentation claim** that "no `refund.failed` handler exists" — a branch exists, but is a no-op.

3. **`recordRefund()` write path.** [razorpay.service.ts:336](apps/api/src/modules/billing/razorpay/razorpay.service.ts:336):
   - L344–351 look up original payment by `razorpayPaymentId`; returns silently on miss.
   - L353–356 validate amount range against `originalPayment.amount`.
   - L358–363 **non-transactional idempotency pre-check**: `findFirst` on the refund id; returns silently if found. Not inside the transaction — race window exists (see §F-02).
   - L365–367 fetch invoice by id; returns silently on miss.
   - L369–370 compute `newPaid` and `newBalance` **outside the transaction** from read-at-start values.
   - L372–406 single `$transaction([create, update, maybe-update])` — three statements, no row locks.
   - L407–412 catch P2002 (unique violation on `razorpay_payment_id`) and silently drop.
   - L414–419 emit `payment.refunded` event AFTER transaction. WhatsApp handler at [whatsapp.service.ts:545](apps/api/src/modules/whatsapp/whatsapp.service.ts:545).

4. **No audit log entry.** `recordRefund` does not insert into `audit_logs`. The AuditLog model exists at [schema.prisma:1251](database/schema.prisma:1251) but is unused by the refund path.

5. **Invoice/patient effect.** Invoice `status = newPaid === 0 ? 'refunded' : 'partially_paid'`, `paidAmount = newPaid`, `balanceAmount = newBalance`. Patient `outstandingBalance` incremented by refund amount.

6. **Enum ground truth.** `payment_method` **DOES include `razorpay`** in both [database/schema.sql:104](database/schema.sql:104) and [database/schema.prisma:144](database/schema.prisma:144). The prior "INSUFFICIENT EVIDENCE" classification in the architecture review and Gate 1 brief was based on incomplete grep — see §F-01.

---

## 5. Findings for G2-01 through G2-11

### G2-01 — Refund ledger architecture

**Verdict: CONDITIONAL PASS.**

The approved Option B design (dedicated `refunds` ledger) is a sound architectural direction. However, the design is **under-specified** on the following attributes that must be nailed down before implementation planning:

| Attribute | Status | Required design clarification |
|---|---|---|
| Refund→Payment FK (1:N) | PARTIALLY VERIFIED (named only) | Specify cascade policy (RESTRICT recommended; refunds must not disappear if payment is soft-deleted). |
| Positive-value refund amount | VERIFIED (design) | Add CHECK `amount > 0` at DB level. |
| Separate `razorpay_refund_id @unique` | VERIFIED (design) | Specify NULL semantics for non-gateway refunds. |
| Currency consistency | NOT VERIFIED | Payment model has no `currency` column; multi-currency support is out-of-scope today (INR assumed). Document the assumption. |
| Refund status enum | VERIFIED (design, 5 states) | See §6 transition matrix. |
| Failure details retention | PARTIALLY VERIFIED | Needs explicit column (`failure_code`, `failure_reason`, `gateway_response jsonb`). |
| Approver + approval timestamp | VERIFIED (design) | See G2-04. |
| Composite indexes | NOT VERIFIED | Needs `(clinic_id, invoice_id, created_at DESC)`, `(payment_id, status)`, `(razorpay_refund_id)` unique. |
| Cached `payments.refunded_amount` | VERIFIED (design) | See §F-02 for integrity concerns. |
| Clinic isolation | VERIFIED (design) | `clinic_id` column on refunds, with CHECK or FK ensuring it equals `payments.clinic_id`. |
| `cancelled_at` / `reversed_at` columns | NOT VERIFIED | Needed to support the `reversed` state. |

**Severity of unresolved design items: MEDIUM.** The direction is correct; the field list is incomplete. A Stage 2 implementation PR would be asked to produce the exact Prisma model, which this review deliberately does not.

### G2-02 — Historical shadow backfill

**Verdict: CONDITIONAL PASS.**

Approved F-05-03a Option 3 (additive shadow backfill) is the lowest-risk choice. Design clarifications required:

1. **Mapping confidence.** Each historical negative `Payment` row holds `razorpay_payment_id = rfnd_*` and `razorpay_order_id = order_*`, but the **original** `payment_id` is not stored on the refund row; it must be derived by matching the shared `razorpay_order_id`. Where an order resulted in multiple captures or multiple refunds, mapping becomes ambiguous — **PARTIALLY VERIFIED**; needs a reconciliation report before backfill runs.
2. **Missing gateway identifiers.** Any historical refund without a `razorpay_payment_id` (e.g. manual refunds pre-automation, if any — INSUFFICIENT EVIDENCE) cannot be backfilled without owner-approved heuristics.
3. **Origin marker.** Backfill rows must carry `source = 'backfill'` (adds a third variant to the F-05-03c `source` column) **or** a separate `backfill_batch_id` column. Decide explicitly.
4. **Duplicate detection.** Backfill must be idempotent: unique constraint on `(razorpay_refund_id)` or `(backfill_batch_id, source_payment_id)` prevents double insertion on re-run.
5. **Authoritative reporting cutover.** Day-0 reporting source: the ledger. Historical negative `Payment` rows must be **excluded** from active reporting via a documented WHERE filter (`amount >= 0`) applied at the report layer, not by mutating data.
6. **Failure recovery.** Backfill script must be chunked + resumable; a mid-run failure must leave a consistent intermediate state readable by a later retry.
7. **Reconciliation tolerances.** Total refunded amount per clinic, per invoice, per original payment — must match between legacy negatives and ledger to the paisa. Any mismatch → stop, do not cut over.

**Severity: MEDIUM.** No connection to DB performed; design is incomplete but the direction is safe.

### G2-03 — Payment method enum discrepancy — **CONTRADICTED**

**Verdict: FAIL as to the premise; the premise itself is false.**

**Finding F-01 (HIGH severity — documentation correctness, not production risk):**

- [database/schema.sql:103–111](database/schema.sql:103) lists `payment_method AS ENUM ('razorpay','cash','upi','card','netbanking','insurance','other')`. The value **`razorpay` is present, as the first enum member.**
- [database/schema.prisma:143–153](database/schema.prisma:143) defines `enum PaymentMethod { razorpay cash upi card netbanking insurance other @@map("payment_method") }`. Again, `razorpay` is present.
- Prior documents (`F05_03_PARTIAL_REFUND_ARCHITECTURE_REVIEW.md` §14 and §2.2 and `F05_03_OWNER_DECISION_BRIEF.md` §4) both classified this as **INSUFFICIENT EVIDENCE** on the assumption that `razorpay` was missing. **That classification was based on an incomplete `grep` whose output was truncated at `insurance` and did not show the first enum value.** This review supersedes that classification.

**Consequence:**
- There is **no latent `payment_method` bug**. `recordRefund` writing `method: 'razorpay'` is schema-legal in both canonical SQL and Prisma.
- Owner decision **F-05-03b (separate migration for `payment_method` widening) is therefore unnecessary** as written. The decision's **mandatory conditions still apply** as a general reconciliation discipline, but the specific migration it authorised has **no work to do**.
- **Recommendation:** owner is asked to formally **downgrade F-05-03b to "NO ACTION REQUIRED — supersedes approval of 2026-11-29"** on the grounds that the discrepancy does not exist. This is not a licence for implementation; it is a correction of the premise.

Verdict: the premise is **CONTRADICTED**. No migration is needed. The documentation trail must be corrected.

### G2-04 — Refund initiation and approval semantics

**Verdict: CONDITIONAL PASS.**

Approved F-05-03c Option 2 (nullable approver + source-specific rules) is sound. Design clarifications required:

1. **Define `source` precisely.** `source ∈ {manual, gateway, backfill}` — initiation channel, never mutated by later events. The scenario in §4 of the Gate 2 brief (dentist initiates → webhook reports success) must set `source='manual'` at insert and leave it untouched when the gateway event lands; only `status`, `processedAt`, and `gatewayResponse` move.
2. **CHECK constraint set.** Required DB-level CHECKs:
   - `source IN ('manual','gateway','backfill')`.
   - `(source = 'manual') IMPLIES (approver_user_id IS NOT NULL AND approved_at IS NOT NULL)` before `status` leaves `pending`.
   - `(source = 'gateway') ALLOWS (approver_user_id IS NULL AND approved_at IS NULL)`.
   - `(approver_user_id IS NULL) IFF (approved_at IS NULL)` — both nullable together.
3. **Processing actor is distinct.** Add `processed_by` (nullable UUID) for staff-initiated manual gateway submission; for webhook arrivals, `processed_by IS NULL` and the gateway event id is the authoritative record of what happened.
4. **No fictional system user.** Verified — design must not assign a reserved UUID.
5. **Role enforcement at API layer.** Role gate for `pending → approved`: `doctor`, `admin`, or `owner`. Route-level guard required; not decidable from DB alone.

Severity of remaining gaps: **MEDIUM.**

### G2-05 — Refund lifecycle and state machine

**Verdict: CONDITIONAL PASS.** The five-state model is adequate; transitions need the matrix in §6.

Explicit distinction required:
- **Gateway acceptance** (Razorpay accepted the refund request) is **not** successful completion. Represented by `approved → (in-flight)`; status column remains `approved` until a `refund.processed` webhook arrives.
- **Successful completion** = `status = 'processed' AND processed_at IS NOT NULL`. Only this state contributes to `payments.refunded_amount`.

See §6 for the full transition matrix.

### G2-06 — Financial integrity and concurrency — **FAIL**

**Finding F-02 (CRITICAL severity):**

The existing code and the approved design, as currently specified, do **not** guarantee `Σ(processed refunds) ≤ captured payment amount` under concurrency.

**Evidence from current code** ([razorpay.service.ts:336–420](apps/api/src/modules/billing/razorpay/razorpay.service.ts:336)):

1. **Non-transactional pre-check.** `findFirst({ where: { razorpayPaymentId: refundId } })` at L361 is outside the `$transaction` block. Two concurrent webhook deliveries of the **different refund ids against the same payment** both pass this pre-check.
2. **Read-outside-write arithmetic.** `newPaid = Math.max(0, Number(invoice.paidAmount) - params.amountRefunded)` at L369 is computed from an invoice snapshot taken **outside** the transaction. Two concurrent refunds each read `invoice.paidAmount = 1000`, each subtract their own amount, each write back — last writer wins, the other refund's accounting is lost.
3. **No row locks.** The `$transaction` is a sequence of writes, not `SELECT … FOR UPDATE` on the payment or invoice row. PostgreSQL's default REPEATABLE READ is not used here; the default is READ COMMITTED (unless configured otherwise — NOT VERIFIED).
4. **Cumulative cap is not enforced.** No CHECK, no application-side `SELECT SUM(amount) FROM refunds WHERE payment_id = …` under lock. A P2002 catches only **duplicate refund ids**, not **over-refund across distinct ids**.

**Design-level requirement before Stage 2 approval:**

The approved conditions on F-05-03 §2.12 state: "A cached aggregate or CHECK constraint alone is **not** sufficient to guarantee ledger consistency — serialisation under concurrency is required." Stage 2 implementation must therefore include **at least one** of:

| Mechanism | Scope | Strength |
|---|---|---|
| **A. `SELECT … FOR UPDATE` on `payments` row** inside the refund `$transaction`, before computing `refunded_amount` | Per-payment serialisation | Strong |
| **B. Atomic-claim pattern on `payments.refunded_amount`** — `UPDATE payments SET refunded_amount = refunded_amount + :x WHERE id = :id AND refunded_amount + :x <= amount RETURNING *` | Per-payment CAS | Strong |
| **C. Advisory lock keyed on payment id** | Per-payment serialisation | Strong, DB-portable |
| **D. CHECK `refunded_amount ≤ amount`** + reconciliation job | Belt — insufficient alone | Weak |

**Recommendation: B (atomic claim) or A (row lock), plus D as a defence-in-depth.** The design document must specify which, and name the Prisma expression that implements it.

**Additional concurrency gaps to close:**
- Deadlock analysis: two concurrent refunds against two payments on the same invoice will acquire row locks in arbitrary order → deadlock possible. Specify lock ordering (by payment id ASC).
- Retry policy on serialisation failures (`40001`): Prisma `$transaction({ isolationLevel: 'Serializable' })` with explicit retry loop.
- Idempotency key handling: the pre-check at L361 must move **inside** the transaction, or the unique constraint on `razorpay_refund_id` must be the sole gate (which is adequate for **same-id** duplicates but not for **cumulative over-refund**).

**Verdict: FAIL** until the design specifies one of A/B/C explicitly. **This is Gate 2's primary blocker.**

### G2-07 — Razorpay webhook integrity

**Verdict: CONDITIONAL PASS.**

**Verified:**
- HMAC signature validation present: [razorpay-webhook.service.ts:47](apps/api/src/modules/billing/razorpay/razorpay-webhook.service.ts:47), `verifyWebhookSignature`.
- Dispatcher known events include `refund.processed` and `refund.failed` (L29–30, dispatcher L45–83).

**Finding F-03 (HIGH severity — documentation correctness):**

Prior documents claimed "no `refund.failed` handler exists". **This is CONTRADICTED by the source.** A branch exists at [razorpay-webhook.service.ts:76–78](apps/api/src/modules/billing/razorpay/razorpay-webhook.service.ts:76) that logs ids only and returns — **no ledger write, no retry scheduling, no alert**. The correct statement is: *"A `refund.failed` branch exists as a log-only no-op; no state is recorded."*

Owner decision F-05-03d's intent (handle `refund.failed` properly in Stage 2) remains valid. The documentation wording must be corrected.

**Design clarifications required for Stage 2 webhook handling:**

1. **Event-level idempotency (not just refund-id idempotency).** Razorpay may re-deliver the **same event id** with the same payload. A unique constraint on `razorpay_refund_id` catches *distinct events referring to the same refund*, but not re-delivery of the same event. Required: a `webhook_events` table keyed by `(provider, event_id)` with INSERT-first-check pattern, inserted before dispatch.
2. **Out-of-order events.** `refund.failed` may arrive after `refund.processed` for a different gateway attempt; the ledger must not regress `processed → failed`. Required: a monotonic state policy + a `last_event_id` / `last_event_at` column that rejects stale events (`event.created_at < refund.last_event_at`).
3. **Unknown refund identifiers.** Current code returns silently on miss (L212–216 of webhook, L348 of recordRefund). Required: write to a quarantine table so operators can review, do not silently drop.
4. **Replay / signature failure.** Current code returns silently on bad signature (L49). Acceptable but must be metric-counted.
5. **Missed-webhook reconciliation.** Required: a daily Razorpay refunds-list fetch + diff against ledger, with alerts.
6. **Audit logging per webhook dispatch.** Not present today — see §G2-09.

### G2-08 — Payment and invoice accounting

**Verdict: CONDITIONAL PASS.**

Interactions with approved F-05-02 predicate (`status NOT IN ('cancelled','refunded')`):

| Scenario | Effect on invoice | F-05-02 active? |
|---|---|---|
| Partial refund, paidAmount still > 0 | `status = 'partially_paid'` | ✅ remains active |
| Full refund, paidAmount = 0 | `status = 'refunded'` | ❌ no longer active |
| Cancelled invoice | `status = 'cancelled'` | ❌ no longer active |
| Multiple payments, partial refund of one | `paidAmount` recomputed | ✅ remains active |

**Design clarifications:**
- Refunding **a payment** is not the same as refunding **the invoice**. `invoice.paidAmount` must be recomputed from `Σ(payments.amount) - Σ(processed refunds against those payments)`, not blindly adjusted by the refund arithmetic. The current code's `Number(invoice.paidAmount) - params.amountRefunded` (L369) assumes single-payment invoices and will be wrong for multi-payment invoices — PARTIALLY VERIFIED (code works today only because the multi-payment case appears uncommon; INSUFFICIENT EVIDENCE on frequency).
- Deposits (payments with `invoice.appointment_id IS NULL`): refund path unchanged, but partial unique index (F-05-APPX) interaction must be preserved.
- F-05-04 (multiple invoices per appointment) is **pending**. Stage 2 should not block on it; the refund path does not depend on appointment linkage.

### G2-09 — Auditability and security

**Verdict: CONDITIONAL PASS.**

**Finding F-04 (HIGH severity):** The existing `recordRefund` does not write to `audit_logs` ([schema.prisma:1251](database/schema.prisma:1251)). An AuditLog model exists; the refund mutation path does not use it. Stage 2 must add an audit-log insert within the refund `$transaction` for every state transition (`pending`, `approved`, `processed`, `failed`, `reversed`), recording `clinicId`, `userId` (approver or system), `entityType='refund'`, `entityId`, `oldData`, `newData`, and `meta` (gateway refund id, event id).

**Additional controls required:**

1. **Role gate** — `doctor | admin | owner` only for `pending → approved`.
2. **Maker-checker** — Stage 2 must decide whether the initiator and approver can be the same user. **REQUIRES OWNER DECISION** (not addressed by F-05-03c).
3. **Tenant isolation** — Every refund query must filter by JWT `clinicId`. Enforce `refunds.clinic_id = payments.clinic_id = invoices.clinic_id` via FK CHECK or constraint trigger.
4. **Gateway secret handling** — Razorpay HMAC key must stay in env; no sign-webhook-replay opportunity in the API.
5. **Idempotency key protection** — `razorpay_refund_id` unique; `(provider,event_id)` unique on `webhook_events`.
6. **Abuse / replay** — webhook idempotency + rate limit per IP + signature verification.

### G2-10 — Testing strategy

**Verdict: CONDITIONAL PASS (defined, not executed).**

Required test matrix is provided in §10 below. Not executed by this review.

### G2-11 — Dependencies and readiness

**Verdict: CONDITIONAL PASS.**

| Dependency | Type | Status | Gating effect |
|---|---|---|---|
| F-05-02 (active invoice predicate) | Hard | ✅ APPROVED | None — interaction handled in §G2-08 |
| F-05-04 (multiple invoices per appointment) | Non-blocking | PENDING | Refund design independent |
| F-05-06 (invoice/patient-code races) | Non-blocking | PENDING | Not on refund hot path |
| F-05-07 (invoice-row locking in `billing.service.ts::create`) | Design dependency | PENDING | Refund $transaction has its own locking need (§F-02); do not conflate |
| Existing payment transaction design | Hard | VERIFIED but flawed | §F-02 remediation required |
| Existing Razorpay webhook handling | Hard | VERIFIED partially | §F-03 remediation required |
| Existing audit/tenant mechanisms | Hard | VERIFIED (exists, unused on refund) | §F-04 remediation required |
| Maker-checker policy for refunds | **New** | **REQUIRES OWNER DECISION** | Blocks Stage 2 design sign-off |

---

## 6. Proposed refund lifecycle transition matrix

States: `pending`, `approved`, `processed`, `failed`, `reversed`.
Terminal: `processed`, `failed`, `reversed`.
Only `processed` contributes to `payments.refunded_amount`.

| # | From | To | Initiating event | Authorised actor | Financial effect | Audit requirement |
|---|---|---|---|---|---|---|
| T1 | — | `pending` | Manual refund requested (API) | doctor/admin/owner | None | `audit_logs` row with action=create, source=manual |
| T2 | — | `processed` | `refund.processed` webhook, no prior row | System (webhook) | +refunded_amount; invoice/patient recompute | `audit_logs` row, source=gateway |
| T3 | — | `backfilled-processed` | Shadow backfill script | System | None (shadow only) | `audit_logs` row, source=backfill |
| T4 | `pending` | `approved` | Dentist approval (API) | doctor/admin/owner, must differ from requester if maker-checker enforced | None | `audit_logs` row with approver id |
| T5 | `approved` | `processed` | `refund.processed` webhook | System (webhook) | +refunded_amount; invoice/patient recompute | `audit_logs` row |
| T6 | `approved` | `failed` | `refund.failed` webhook | System (webhook) | None (does not affect refunded_amount) | `audit_logs` row with failure_code, failure_reason |
| T7 | `pending` | (no state) | Cancel request by initiator | doctor/admin/owner | Delete row (or set hidden flag — owner decides) | `audit_logs` row |
| T8 | `processed` | `reversed` | Gateway reversal / chargeback | System (webhook), owner-approved | −refunded_amount (reverses the credit); invoice/patient reverse | `audit_logs` row |
| T9 | `failed` | `pending` (retry) | Manual retry | doctor/admin/owner | None | `audit_logs` row; **NEW refund row** with new id — never mutate the failed row |

**Explicit disallowed transitions:**
- `processed → failed` (no regression of successful cash movement; a reversal uses T8, not a status flip back).
- `processed → approved` / `approved → pending` / any "backwards" move.
- `failed → processed` on the same row (retries create new rows — T9).

**Stale-event protection:** every webhook-driven transition must compare `event.created_at` to `refund.last_event_at`; older events are rejected.

---

## 7. Financial-integrity and concurrency analysis

Repeating the core requirement (§G2-06 F-02): the design must prevent

```
Σ(processed refunds against P) + Σ(approved-but-in-flight refunds against P) > P.amount
```

Current code does **not** meet this. Stage 2 design must specify the concurrency control mechanism explicitly. Acceptance criterion: a test case with two concurrent `refund.processed` events for distinct refund ids against the same payment, each for 60% of `P.amount`, must result in exactly one `processed` and one `failed` (or the second request must be refused at the API layer before gateway submission).

**Reserved / in-flight amount:** approved-but-not-processed refunds must count against available-to-refund. Two options:

- **Hard reserve** — `approved` contributes to `refunded_amount` with an `approved_amount` column separate from `processed_amount`.
- **Soft reserve** — application computes `available = amount − (Σ processed + Σ approved)` before submitting to gateway.

**Owner decision needed.**

**Cached-aggregate reconciliation:** `payments.refunded_amount` must be validated against `Σ(refunds.amount WHERE status='processed' AND payment_id=P)` on a schedule. A mismatch is a bug; Stage 2 must include this job.

---

## 8. Webhook security and idempotency analysis

See §G2-07 and finding F-03. Summary of required Stage 2 design clarifications:

1. `webhook_events` table with `(provider, event_id) UNIQUE`; insert-before-dispatch.
2. Monotonic state policy; `refund.last_event_at` guard.
3. Quarantine table for unmatched refunds; no silent drops.
4. Reconciliation job diffing gateway refund-list against ledger.
5. Audit rows per event.
6. Signature failure metric counter.

**Explicit statement required in Stage 2 design:** "A unique `razorpay_refund_id` alone is NOT a complete webhook-idempotency solution — it deduplicates refunds, not events."

---

## 9. Invoice / payment accounting analysis

See §G2-08.

Key correctness statement for Stage 2:
- `invoice.paidAmount = Σ(payments.amount WHERE invoice_id = I) − Σ(refunds.amount WHERE status='processed' AND payment_id IN (…))`.
- Recomputation must occur inside the refund `$transaction`, from live DB totals, not from the pre-read snapshot.
- `invoice.status` is derived from `(paidAmount, totalAmount, refundAmount)` via the state machine, not written directly.

Interaction with F-05-02 (approved): only full-refund (paidAmount==0) transitions to `refunded`; partial refunds keep the invoice in `partially_paid`, which **is** active per F-05-02. **No change to F-05-02 is required.**

---

## 10. Required future test matrix

Unit tests:
- T-U1 Valid refund lifecycle transitions (T1–T9 in §6).
- T-U2 Rejection of every disallowed transition (`processed→failed`, `processed→approved`, …).
- T-U3 Source-specific CHECK: manual without approver rejected.
- T-U4 Source-specific CHECK: gateway without approver accepted.
- T-U5 Amount validation (`> 0`, `≤ payment.amount`, currency assumed INR).
- T-U6 Retry path creates new refund row, never mutates failed row.

Integration tests:
- T-I1 One payment, three sequential partial refunds totalling 100% → final state `payment.refunded_amount == payment.amount`, invoice `refunded`.
- T-I2 One payment, partial refunds totalling <100% → invoice `partially_paid`.
- T-I3 Full-refund path → invoice `refunded`, payment refunded_amount == amount.
- T-I4 Duplicate `razorpay_refund_id` webhook → idempotent no-op.
- T-I5 Invoice balance recomputation under multi-payment invoices.
- T-I6 Backfill script idempotency (re-run produces no new rows, no double-count).
- T-I7 Backfill reconciliation: legacy negative-amount total == new ledger processed total per clinic/invoice/payment.

Concurrency tests:
- T-C1 Two simultaneous refund requests against same payment, each 60% → exactly one processed, one rejected.
- T-C2 Concurrent `approve` + `refund.processed` → serialised; no lost state.
- T-C3 Two partial refunds whose combined value exceeds captured amount → cumulative cap enforced.
- T-C4 Duplicate webhook delivery (same `event_id`) → one write.
- T-C5 Out-of-order delivery: `refund.failed(t=10)` followed by `refund.processed(t=5)` → processed rejected as stale.
- T-C6 Deadlock scenario: two refunds against two payments on same invoice in reversed order → one succeeds, other retries cleanly.

Security tests:
- T-S1 Cross-clinic refund access denied (JWT clinicId mismatch).
- T-S2 Unauthorised approval attempt (role=staff) rejected.
- T-S3 Missing approver on `manual` refund rejected by CHECK.
- T-S4 Webhook signature failure drops event, increments counter.
- T-S5 Event replay with same `event_id` is deduplicated.
- T-S6 Maker-checker enforcement (if owner approves — see §11).

Reconciliation tests:
- T-R1 Cached `payments.refunded_amount` == `SUM(refunds WHERE status='processed')` after a workload.
- T-R2 Legacy negative Payment totals == backfilled ledger totals per clinic.
- T-R3 Gateway refund list for a date range == internal ledger for same range.

**None of these tests exist today for the proposed ledger (the model does not exist yet).**

---

## 11. Critical findings and blockers

### F-02 — CRITICAL — Cumulative refund protection not specified

The approved F-05-03 design accepts in its Option B conditions that "serialisation under concurrency is required", but neither the architecture review nor the owner-decision brief names the mechanism (row lock, atomic claim, advisory lock). Without this, Stage 2 implementation could proceed with the same read-outside-write race present in today's `recordRefund`. **BLOCKER.**

Required before Gate 3: a design addendum that names the exact concurrency mechanism (see §G2-06 options A/B/C), the deadlock-avoidance lock order, and the serialisation isolation level.

### F-01 — HIGH — F-05-03b is based on a non-existent discrepancy

`payment_method` enum includes `razorpay` in both the SQL and Prisma copies (see §G2-03). The owner-approved F-05-03b migration has no work to do. **BLOCKER** for documentation correctness.

Required: owner-approved correction note in `OWNER_DECISION_REGISTER.md`, `F05_03_OWNER_DECISION_BRIEF.md`, and `F05_03_PARTIAL_REFUND_ARCHITECTURE_REVIEW.md` stating that the premise is withdrawn and F-05-03b is marked **NO ACTION REQUIRED** (or re-scoped to the genuine `method='razorpay'` write-path audit discipline).

### F-03 — HIGH — `refund.failed` branch exists as a log-only no-op

Prior documents stated "no handler exists". Actually a branch exists at [razorpay-webhook.service.ts:76](apps/api/src/modules/billing/razorpay/razorpay-webhook.service.ts:76) that logs and returns. **BLOCKER** for documentation correctness; F-05-03d's substance (add proper handling) is unaffected.

Required: correction note in the three documents above.

### F-04 — HIGH — No audit-log entry on refund mutation

[AuditLog](database/schema.prisma:1251) model exists but `recordRefund` does not use it. Stage 2 must insert an `audit_logs` row inside every refund transaction. **BLOCKER.**

### Non-blocker gaps (MEDIUM / LOW)

- Missing CHECK constraints on amount sign, source enum, approver nullability — MEDIUM.
- No deadlock-ordering policy named — MEDIUM.
- No reconciliation job between cached aggregate and ledger — MEDIUM.
- No webhook `event_id` deduplication table — MEDIUM.
- No quarantine for unmatched refunds — LOW.
- Currency column missing on Payment (INR assumed) — LOW/INFORMATIONAL.

---

## 12. Design corrections required before implementation

1. **Correct three documents** (F-01, F-03) to reflect verified source.
2. **Add concurrency-mechanism specification** (F-02) to the Gate 1 design.
3. **Specify `audit_logs` write contract** (F-04) in the ledger design.
4. **Define full refund state machine** per §6.
5. **Define `source` / approver / processor split** per §G2-04 point 1–3.
6. **Define `webhook_events` idempotency table**.
7. **Define reconciliation job** (cached aggregate ↔ ledger; gateway ↔ ledger).
8. **Decide maker-checker policy** for refunds (**REQUIRES OWNER DECISION**).
9. **Decide reserve semantics** (hard vs soft) for approved-but-not-processed refunds (**REQUIRES OWNER DECISION**).
10. **Define backfill origin marker and reconciliation tolerances** per §G2-02.

None of these are implemented by this review.

---

## 13. Outstanding owner decisions

### Still pending from before this review
- F-05-04 — multiple invoices per appointment.
- F-04-APPX — appointment partial unique index.
- F-05-APPX — invoice partial unique index.
- OWN-01, OWN-02, OWN-03.
- F-05-06 — nextInvoiceNumber / nextPatientCode races.
- F-05-07 — invoice-row locking.

### New owner decisions surfaced by this Gate 2 review

- **F-05-03e (new) — Maker-checker for refunds.** Must initiator and approver be distinct users for manual refunds? **REQUIRES OWNER DECISION.**
- **F-05-03f (new) — Reserve semantics for `approved` refunds.** Hard reserve (contributes to refunded_amount) vs soft reserve (application-side only)? **REQUIRES OWNER DECISION.**
- **F-05-03b — correction.** Downgrade or formally close: premise contradicted. **REQUIRES OWNER DECISION.**

No decision is pre-populated in this report.

---

## 14. Gate 2 recommendation

**CONDITIONAL PASS.**

Gate 2 may be marked **PASS** only when:
1. F-02 (concurrency mechanism) is specified in a design addendum.
2. F-01 and F-03 corrections are recorded in the three prior documents.
3. F-04 (audit-log contract) is specified.
4. The two new owner decisions (F-05-03e, F-05-03f) are approved.
5. The transition matrix in §6 and the test matrix in §10 are adopted as the implementation contract.

Until then, **Stage 2 implementation remains NOT AUTHORISED** and PR #4 merge remains **NOT AUTHORISED**.

---

## 15. Governance statement

Approvals granted earlier for F-05-03, F-05-03a, F-05-03b, F-05-03c, F-05-03d cover **owner decision only (Gate 1)**. This Gate 2 review grants no additional authorisation.

- **Gate 1 — Owner decision approved**: ✅ (2026-11-29), subject to corrections in §11.
- **Gate 2 — Architecture / design technically verified**: ❌ CONDITIONAL — blockers F-01, F-02, F-03, F-04 above.
- **Gate 3 — Implementation completed and tested**: ❌ NOT STARTED.
- **Gate 4 — Production adoption authorised**: ❌ NO-GO.

No source code, Prisma schema, canonical SQL, migration, Razorpay configuration, or database state was modified or inspected beyond read-only repository files. No commit, push, merge, branch switch, worktree reset, or test execution occurred.

Prior approvals for F-04-06 (Option A), F-04-07 (Option C), F-05-02 (approved predicate) are **unchanged** by this review.

---

---

## Addendum — Remediation review (2026-11-29)

This section was appended after the original Gate 2 report was delivered. The sections above are preserved verbatim for audit traceability. See the companion document [docs/database/F05_03_GATE2_REMEDIATION_ANALYSIS.md](docs/database/F05_03_GATE2_REMEDIATION_ANALYSIS.md) for the full remediation analysis.

### A.1 Disposition of original blockers

| Blocker | Original severity | Disposition after remediation |
|---|---|---|
| F-01 — `payment_method` enum premise | HIGH (doc) | **CONTRADICTED and withdrawn**: verified `razorpay` is present in both [schema.sql:104](database/schema.sql:104) and [schema.prisma:144](database/schema.prisma:144). F-05-03b's migration has no work to do. Documentation correction recommended for separate owner review. Not a Stage 2 technical blocker. |
| F-02 — Concurrency protection | CRITICAL | **Design produced** (remediation §5): atomic conditional claim on `payments.refunded_amount` + `reserved_refund_amount` inside `$transaction`, lock order `payments.id ASC → invoices.id ASC → patients.id ASC`, isolation `ReadCommitted`, retry on `40001`. **Still blocks until owner adopts the mechanism and F-05-03f is approved.** |
| F-03 — `refund.failed` branch | HIGH (doc) | **Current state verified**: branch at [razorpay-webhook.service.ts:76–78](apps/api/src/modules/billing/razorpay/razorpay-webhook.service.ts:76) satisfies levels 1–3 of the 7-level ladder (branch, event received, signature validated); levels 4–7 (refund matched, state persisted, reservation adjusted, audit + reconciliation) not implemented. Functional acceptance checklist produced (remediation §4). Still a Stage 2 scope item. |
| F-04 — Audit contract | HIGH | **Audit contract and event matrix produced** (remediation §6). Uncovered constraint: `AuditAction` enum at [schema.prisma:245](database/schema.prisma:245) lacks `approve/reject/reverse/reconcile/refund` values. Recommendation: enum expansion (owner decision) OR encode fine-grained events into `meta.event_name`. Still blocks Stage 2 until adopted. |

### A.2 New owner decisions surfaced and briefed

- **F-05-03e — Maker-checker policy for refunds.** Brief at [F05_03e_MAKER_CHECKER_OWNER_DECISION_BRIEF.md](docs/database/F05_03e_MAKER_CHECKER_OWNER_DECISION_BRIEF.md). Recommended: **Option B** (configurable clinic-level policy). Status: PENDING OWNER APPROVAL.
- **F-05-03f — Refund reservation semantics.** Brief at [F05_03f_REFUND_RESERVATION_OWNER_DECISION_BRIEF.md](docs/database/F05_03f_REFUND_RESERVATION_OWNER_DECISION_BRIEF.md). Recommended: **Option A** (reserve on approval). Status: PENDING OWNER APPROVAL.

### A.3 Additional findings surfaced during remediation

- **A-F5 (MEDIUM)** — `AuditAction` enum coverage insufficient for refund lifecycle (see F-04 disposition above).
- **A-F6 (MEDIUM)** — `UserRole` enum uses `super_admin | clinic_admin | dentist | receptionist | assistant`. Earlier Gate 2 text referenced "doctor/admin/owner" as role names; the correct names are the Prisma enum values at [schema.prisma:39](database/schema.prisma:39). This addendum supersedes that wording; the role gate for refund approval should be expressed as `{dentist, clinic_admin, super_admin}`.
- **A-F7 (MEDIUM)** — `webhook_events` idempotency table design produced (remediation §8). Required for F-03 functional correctness.
- **A-F8 (MEDIUM)** — Reconciliation job design produced (remediation §9), covering internal (R-INT-1/2/3) and gateway (R-GW-1/2/3/4) reconciliation plus quarantine process.

### A.4 Revised blocker list

| # | Blocker | Status |
|---|---|---|
| 1 | F-02 — Concurrency mechanism adoption | Design produced; **owner adoption pending** |
| 2 | F-04 — Audit contract adoption (incl. enum decision) | Design produced; **owner adoption pending** |
| 3 | F-05-03e — Maker-checker owner approval | Brief ready; **PENDING OWNER APPROVAL** |
| 4 | F-05-03f — Reservation semantics owner approval | Brief ready; **PENDING OWNER APPROVAL** |
| 5 | F-01 — Documentation correction for F-05-03b premise | **Separate owner review** |
| 6 | F-03 — Documentation correction + Stage 2 scope acceptance | **Separate owner review** |

Blockers 5 and 6 are documentation corrections, not technical blockers; Stage 2 is still gated by blockers 1–4.

### A.5 Revised Gate 2 recommendation

**CONDITIONAL PASS — unchanged.** Three of the four original blockers now have concrete designs; one (F-01) is withdrawn as a false premise. PASS is still contingent on:

1. Owner adopting the atomic-claim concurrency mechanism (remediation §5).
2. Owner approving F-05-03e.
3. Owner approving F-05-03f.
4. Owner approving or amending the audit contract (remediation §6) including the AuditAction enum decision.
5. Owner issuing documentation corrections for F-01 and F-03 (separate review).

Documentation alone does not earn PASS — owner adoption is required.

### A.6 Governance (addendum scope)

- No source code, Prisma schema, canonical SQL, migration, Razorpay configuration, or database state modified by this addendum.
- No commit, push, merge, branch switch, or test execution.
- Prior approval records (`OWNER_DECISION_REGISTER.md`, `OWN04_OWN05_OWNER_DECISION_BRIEF.md`, `F05_03_OWNER_DECISION_BRIEF.md`, `F05_03_PARTIAL_REFUND_ARCHITECTURE_REVIEW.md`) **not modified** by this addendum.
- Stage 2 implementation and PR #4 merge remain **NOT AUTHORISED**.

---

---

## Addendum — Owner approval record and Gate 2 reassessment (2026-11-29)

This section is appended after both the original Gate 2 report and the earlier dated remediation addendum. Those sections are preserved verbatim for audit traceability.

### B.1 Formal owner approvals recorded on 2026-11-29

| Decision | Approved option | Status | Authoritative record |
|---|---|---|---|
| **F-02** — Refund concurrency protection | Option B — Atomic conditional claim | **APPROVED — CONDITIONS APPLY** | [OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md) Appendix §F-02 |
| **F-04** — Refund audit contract | Documented audit contract + AuditAction enum expansion | **APPROVED — CONDITIONS APPLY** | [OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md) Appendix §F-04 |
| **F-05-03e** — Maker-checker policy | Option B — Configurable clinic-level policy, default ON | **APPROVED — CONDITIONS APPLY** | [F05_03e_MAKER_CHECKER_OWNER_DECISION_BRIEF.md](docs/database/F05_03e_MAKER_CHECKER_OWNER_DECISION_BRIEF.md) §17 |
| **F-05-03f** — Refund reservation semantics | Option A — Reserve on approval | **APPROVED — CONDITIONS APPLY** | [F05_03f_REFUND_RESERVATION_OWNER_DECISION_BRIEF.md](docs/database/F05_03f_REFUND_RESERVATION_OWNER_DECISION_BRIEF.md) §17 |

Approver: **Ravindra Kumar Shori** (Business Owner, Database Architect, DBA, Lead Programmer). Date: **2026-11-29**.

Full conditions are recorded in the authoritative records above and are not duplicated here.

### B.2 Approved options and conditions (summary cross-reference)

- **F-02 Option B** — atomic conditional UPDATE on `payments`; invariant `refunded_amount + reserved_refund_amount ≤ amount`; affected-row count verified; `$transaction` with `ReadCommitted` + `payments → invoices → patients` lock order; retry only for genuinely retryable DB errors; CHECK constraints as defence-in-depth; reconciliation between payment aggregates and refund ledger required. May not be replaced without further owner approval.
- **F-04** — 12-event audit matrix; audit INSERT inside the same `$transaction` as the refund state mutation; actor identity, clinic identity, entity identity, old/new state, correlation ids, gateway references preserved; no fictional user identities; sensitive gateway data redacted; `AuditAction` expanded with `approve | reject | reverse | reconcile | refund`, existing values preserved; the enum migration is **future implementation work only**.
- **F-05-03e Option B** — default `maker_checker_required = true`, `self_approval_threshold_inr = null`, approver roles `{dentist, clinic_admin, super_admin}`; only `clinic_admin` edits clinic refund policy; policy changes audited; per-approval policy-snapshot captured; receptionist/assistant never approve; webhook refunds exempt; policy-change rate limiting and override-reason recording.
- **F-05-03f Option A** — new column `payments.reserved_refund_amount Decimal(12,2)`; invariant `refunded + reserved ≤ amount`; `pending → approved` reserves atomically; `approved → processed` releases + increments refunded in the same `$transaction`; `approved → failed` / `approved → cancelled` release; pending does not reserve; reservation never alters invoice `paidAmount` or `status`; gateway-originated refunds go directly to `processed`; reconcile reserved aggregate against `status='approved'`; unresolved gateway outcomes follow quarantine policy — **never auto-release on timeout**.

### B.3 Updated blocker disposition

| Original blocker | Disposition after 2026-11-29 approvals |
|---|---|
| F-02 Concurrency protection | **CLEARED** for Gate 2 design. Gate 3 implementation + tests remain NOT AUTHORISED. |
| F-04 Audit contract | **CLEARED** for Gate 2 design (incl. AuditAction expansion as future work only). Gate 3 remains NOT AUTHORISED. |
| F-05-03e Maker-checker | **CLEARED** — Option B approved. |
| F-05-03f Reservation semantics | **CLEARED** — Option A approved. |
| F-01 Enum premise | **PENDING** separate owner review (documentation correction). Non-blocker for Gate 2 design. |
| F-03 `refund.failed` wording | **PENDING** separate owner review (documentation correction). F-05-03d implementation intent preserved. |

### B.4 Remaining documentation corrections

- **F-01** — `payment_method` enum premise is CONTRADICTED. F-05-03b's specific migration has no work to do. Formal applicability clarification for F-05-03b is **pending separate owner review**. Historical F-05-03b approval record is preserved unchanged by this addendum.
- **F-03** — `refund.failed` branch exists as a log-only no-op at [razorpay-webhook.service.ts:76–78](apps/api/src/modules/billing/razorpay/razorpay-webhook.service.ts:76). Prior wording ("no handler exists") is factually incorrect. F-05-03d implementation intent is **preserved**; the correction is **pending separate owner review**.

### B.5 Remaining technical gaps and dependencies (for Gate 3)

All of the following remain **design-only** and **NOT AUTHORISED** for implementation:

- Introduction of `refunds` table + `refund_status` / `refund_method` / `refund_source` enums.
- Introduction of `payments.refunded_amount` and `payments.reserved_refund_amount` columns with CHECK constraints.
- AuditAction enum expansion (`approve | reject | reverse | reconcile | refund`) and the corresponding Prisma + SQL migration.
- `webhook_events` table design + migration (remediation §8).
- Reconciliation jobs R-INT-1/2/3 and R-GW-1/2/3/4 (remediation §9).
- Clinic refund-policy settings surface (per F-05-03e Option B).
- Backfill script for historical negative-amount `Payment` rows (per F-05-03a Option 3 — shadow backfill, additive).
- `RefundsService` implementation, controllers, DTOs, role guards.
- Updates to `RazorpayService.recordRefund` and the `refund.failed` webhook branch to produce ledger rows instead of negative-amount `Payment` rows.

Dependencies still PENDING: F-05-04 (multiple invoices per appointment), F-04-APPX, F-05-APPX, OWN-01, OWN-02, OWN-03, F-05-06, F-05-07.

### B.6 Updated Gate 2 recommendation

**PASS — Gate 2 (design).**

- The approved architecture is sufficiently specified.
- No unresolved **critical** financial-integrity issue remains at the design level — F-02 Option B is approved as the primary mechanism.
- Concurrency and cumulative-refund protection are specified (F-02 + F-05-03f).
- Refund lifecycle and webhook state transitions are specified (§6 transition matrix + remediation §4 checklist).
- Approval and audit semantics are complete (F-05-03c + F-05-03e + F-04).
- Historical shadow backfill (F-05-03a) and reporting cutover are specified; reconciliation (remediation §9) specified.
- Payment and invoice accounting consistency confirmed with F-05-02.
- Tenant isolation and authorisation adequately specified.
- Required tests are defined (§10 + remediation §5.10). None executed.

### B.7 Governance — implementation and production status

- **Gate 1 — Owner decision approved**: ✅ 2026-11-29 (F-05-03, F-05-03a, F-05-03b, F-05-03c, F-05-03d, F-05-03e, F-05-03f + F-02, F-04 as design approvals).
- **Gate 2 — Architecture / design technically verified**: ✅ PASS (this addendum).
- **Gate 3 — Implementation completed and tested**: ❌ **NOT AUTHORISED. NOT STARTED.**
- **Gate 4 — Production adoption authorised**: ❌ **NO-GO.**

No code, Prisma schema, canonical SQL, enum, column, migration, Razorpay configuration, or database state was modified or inspected beyond committed repository files. No commit, push, merge, branch switch, worktree reset, or test execution occurred. PR #4 merge remains NOT AUTHORISED.

Prior approvals (F-04-06 Option A, F-04-07 Option C, F-05-02 approved predicate, F-05-03 Option B, F-05-03a Option 3, F-05-03b Option 2, F-05-03c Option 2, F-05-03d Option 1) remain unchanged by this addendum.

---

## 16. Related documents

- [docs/database/F05_03_PARTIAL_REFUND_ARCHITECTURE_REVIEW.md](docs/database/F05_03_PARTIAL_REFUND_ARCHITECTURE_REVIEW.md)
- [docs/database/F05_03_OWNER_DECISION_BRIEF.md](docs/database/F05_03_OWNER_DECISION_BRIEF.md)
- [docs/database/F05_02_INVOICE_LIFECYCLE_REVIEW.md](docs/database/F05_02_INVOICE_LIFECYCLE_REVIEW.md)
- [docs/database/OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md)
- [docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md](docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md)
