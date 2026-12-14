# F-05-03 — Partial Refund Architecture Review

**Status:** APPROVED — CONDITIONS APPLY (Option B) — recorded 2026-11-29. See [F05_03_OWNER_DECISION_BRIEF.md](docs/database/F05_03_OWNER_DECISION_BRIEF.md) and [OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md) for the full approval record and conditions. The original architecture analysis, alternatives, technical findings and risks below are preserved verbatim for audit traceability.
**Author:** Claude (read-only investigation on behalf of Ravindra Kumar Shori)
**Date:** 2026-11-29
**Scope:** Source-backed, read-only review of the existing payment and refund architecture. No code, schema, migration, or database changes are proposed in this document.

Evidence classifications used throughout:
- **VERIFIED** — observed directly in source (file + line cited).
- **INFERRED** — reasoned from verified evidence; not directly stated anywhere.
- **PROPOSED** — not implemented; recommended for Stage 2.
- **FUTURE** — explicitly out of scope for this decision.
- **NOT IMPLEMENTED** — plausible capability that does not exist in code today.
- **INSUFFICIENT EVIDENCE** — cannot be confirmed without database access, which this review deliberately does not perform.

---

## 1. Executive summary

DentalEase today represents refunds as **negative-amount rows in the `payments` table**, written only by `RazorpayService.recordRefund()` ([apps/api/src/modules/billing/razorpay/razorpay.service.ts:336](apps/api/src/modules/billing/razorpay/razorpay.service.ts:336)). There is no dedicated refunds table, no manual-refund entrypoint, and no first-class "refund event" record distinct from a payment. Idempotency is provided by `payments.razorpay_payment_id @unique` reused to store the gateway refund id.

Three architectural alternatives were evaluated:

| Option | Description | Verdict |
|---|---|---|
| **A** | Keep negative-amount `Payment` rows as the only refund record | Not recommended — fails Rev 1.1 B11 approval trail, conflates payments with refunds, loses the 1:N "many refunds per payment" relationship |
| **B** | Dedicated `refunds` ledger linked to `payments` (with cached per-payment and per-invoice totals) | **Recommended** |
| **C** | Hybrid — keep negative `Payment` rows AND add a `refunds` ledger alongside | Not recommended — doubles the write path, invites divergence between the two representations |

**Recommendation: Option B — introduce a dedicated `refunds` ledger as a first-class entity.**

This requires Stage 2 implementation: new table, migration, replacement of `recordRefund()` write path, and updates to invoice-status and patient-balance arithmetic. Owner decision is required before any schema or code work begins.

---

## 2. Existing architecture inventory

### 2.1 Payment model (VERIFIED)

Source: [database/schema.prisma:820-870](database/schema.prisma:820).

```
model Payment {
  id                String        @id @default(uuid()) @db.Uuid
  clinicId          String        @map("clinic_id") @db.Uuid
  invoiceId         String        @map("invoice_id") @db.Uuid
  patientId         String?       @map("patient_id") @db.Uuid
  recordedById      String?       @map("recorded_by_id") @db.Uuid
  amount            Decimal       @db.Decimal(12, 2)
  method            PaymentMethod
  status            PaymentStatus @default(pending)
  razorpayOrderId   String?       @map("razorpay_order_id")
  razorpayPaymentId String?       @unique @map("razorpay_payment_id")
  razorpaySignature String?       @map("razorpay_signature")
  transactionRef    String?       @map("transaction_ref")
  gatewayResponse   Json?         @map("gateway_response")
  notes             String?
  paidAt            DateTime?     @map("paid_at") @db.Timestamptz(6)
  refundedAt        DateTime?     @map("refunded_at") @db.Timestamptz(6)
  refundReason      String?       @map("refund_reason")
  createdAt         DateTime      @default(now())
  updatedAt         DateTime      @updatedAt
}
```

Indexes: `[clinicId]`, `[invoiceId]`, `[clinicId, patientId]`, `[clinicId, status]`.
Unique constraint: `razorpay_payment_id` (reused for refund idempotency — see §13).

### 2.2 Relevant enums (VERIFIED)

Source: [database/schema.sql](database/schema.sql).

- `payment_status` = `pending | success | failed | refunded`
- `payment_method` = `cash | upi | card | netbanking | cheque | insurance | other`
- `invoice_status` = `draft | sent | partially_paid | paid | overdue | cancelled | refunded`

Observations:
- `payment_method` does **not** include a `razorpay` value, yet [razorpay.service.ts:388](apps/api/src/modules/billing/razorpay/razorpay.service.ts:388) writes `method: 'razorpay'` on the refund row. This is either a Prisma-side type permissiveness, a pre-existing enum value not reflected in the SQL copy of the schema, or a runtime bug. **INSUFFICIENT EVIDENCE** — cannot be confirmed without database introspection (out of scope).
- No `refund_status` enum exists (NOT IMPLEMENTED).

### 2.3 Refund-adjacent fields on Payment

| Field | Purpose today | Limitation |
|---|---|---|
| `amount` (signed Decimal) | Negative for refunds, positive for payments | Overloads one column with two concepts |
| `status = 'refunded'` | Marker on the negative row | Cannot distinguish "payment that was later refunded" from "the refund itself" without inspecting sign of `amount` |
| `refundedAt` | Timestamp of refund | Written on the refund row, not on the original payment |
| `refundReason` | Free-text reason | Written on the refund row only |
| `razorpayPaymentId` | **Reused** to store gateway refund id (`rfnd_*`) | Collides semantically with original `pay_*` ids |

### 2.4 Absent artefacts (NOT IMPLEMENTED)

- No `refunds` table.
- No `refund_status` enum.
- No `refund_method` enum.
- No column linking a refund row back to the original payment row (the original is looked up at service-layer runtime; no FK).
- No refund approver / approval-timestamp columns.
- No dentist-approval workflow fields (required by Rev 1.1 B11 — see §5).

---

## 3. Existing refund workflow

### 3.1 Entrypoints (VERIFIED)

Only one write path reaches refunds:

1. **Webhook-triggered** — [razorpay-webhook.service.ts:225](apps/api/src/modules/billing/razorpay/razorpay-webhook.service.ts:225) handles `refund.processed` and forwards to `RazorpayService.recordRefund()`.

No other entrypoint exists:
- No controller route accepts a refund request (grep across `apps/api/src/modules/billing` returns no `@Post('refund')`).
- `billing.service.ts` has no refund method; `cancel()` only decrements outstandingBalance and sets invoice `status='cancelled'`.
- No manual-refund DTO, no admin UI endpoint.

**Implication:** All refunds are currently initiated outside DentalEase (via Razorpay dashboard or Razorpay API) and flow in through the webhook. There is no in-app "issue refund" button today (NOT IMPLEMENTED).

### 3.2 `recordRefund()` behaviour (VERIFIED)

Source: [razorpay.service.ts:336-420](apps/api/src/modules/billing/razorpay/razorpay.service.ts:336). Inside a single `prisma.$transaction([...])`:

1. Create a new `Payment` row with:
   - `amount = -params.amountRefunded` (negative)
   - `method = 'razorpay'`
   - `status = 'refunded'`
   - `razorpayPaymentId = params.razorpayRefundId` (the gateway refund id, not the original payment id)
   - `paidAt = new Date()`
2. Update `invoices` row:
   - `paidAmount = newPaid` (previous paid − refund amount)
   - `balanceAmount = newBalance`
   - `status = newPaid === 0 ? 'refunded' : 'partially_paid'`
3. Increment `patients.outstandingBalance` by the refund amount.
4. (Side effect) WhatsApp notification fires after commit — [whatsapp.service.ts:542](apps/api/src/modules/whatsapp/whatsapp.service.ts:542).

### 3.3 Idempotency contract (VERIFIED)

- Guarded by Prisma `P2002` catch on `razorpay_payment_id` unique constraint.
- A replayed webhook with the same `rfnd_*` id becomes a no-op.
- Covered by [razorpay-idempotency.int.spec.ts:67](apps/api/src/modules/billing/razorpay/razorpay-idempotency.int.spec.ts:67).

### 3.4 Partial refund behaviour today (INFERRED)

Multiple partial refunds against one original payment are **possible** in the current design because each `rfnd_*` id is distinct and produces its own negative `Payment` row. However:

- There is no cumulative-refund cap enforced in code; the service relies on Razorpay rejecting over-refund at the gateway, and on `newPaid` arithmetic being internally consistent.
- There is no FK from the negative row to the original positive row — the linkage is **implicit** (shared `invoiceId`, shared `razorpayOrderId`) rather than explicit.
- Reporting that asks "how much was refunded against payment X?" must scan all negative-amount rows with the same `razorpayOrderId` — not just `razorpayPaymentId`, since the latter now holds the refund id.

---

## 4. Architectural alternatives

### 4.1 Option A — Status quo (negative `Payment` rows only)

Keep the current design. No schema changes.

**Mechanics:**
- Refunds remain negative-amount `Payment` rows.
- `razorpay_payment_id` continues to hold either `pay_*` or `rfnd_*` depending on sign.
- Reporting logic is responsible for distinguishing payments from refunds by `amount < 0` and/or `status = 'refunded'`.

### 4.2 Option B — Dedicated `refunds` ledger (RECOMMENDED)

Introduce a first-class `refunds` table (PROPOSED — Stage 2):

```
model Refund {
  id                 String   @id @default(uuid()) @db.Uuid
  clinicId           String
  paymentId          String   // FK to payments.id
  invoiceId          String   // denormalised for reporting
  patientId          String?
  amount             Decimal  // positive; signed semantics are per-table
  method             RefundMethod   // cash | upi | card | netbanking | cheque | razorpay | other
  status             RefundStatus   // pending | approved | processed | failed | reversed
  reason             String?
  requestedById      String?  // dentist / staff who initiated
  approvedById       String?  // dentist who approved (Rev 1.1 B11)
  approvedAt         DateTime?
  razorpayRefundId   String?  @unique  // rfnd_*; idempotency
  gatewayResponse    Json?
  processedAt        DateTime?
  createdAt          DateTime @default(now())
  updatedAt          DateTime @updatedAt
}
```

Supporting changes:
- `payments` gains a cached `refunded_amount Decimal @default(0)` column (updated atomically when a refund row is added).
- `invoice_status = 'refunded'` and `'partially_paid'` transitions driven by invoice-level refund totals.
- Original `Payment.amount` stays positive; negative-amount rows are no longer written.

### 4.3 Option C — Hybrid (negative `Payment` row **and** `refunds` ledger)

Write both:
- A `Refund` row (as in Option B) for the audit ledger.
- A negative-amount `Payment` row preserved for backwards compatibility with existing reports.

Both are kept in sync inside one transaction.

---

## 5. Comparative assessment

| Criterion | Option A (status quo) | Option B (ledger) | Option C (hybrid) |
|---|---|---|---|
| Rev 1.1 B11 — dentist-approved refund trail | ❌ no approver column | ✅ approvedById/approvedAt native | ✅ |
| Auditability (who, when, why per event) | ⚠️ one row, free-text `refundReason` | ✅ first-class event | ✅ |
| Multi-event partial refunds per payment | ⚠️ implicit via shared order id | ✅ explicit `paymentId` FK | ✅ |
| Cumulative-refund cap enforceable in DB | ❌ (no total column) | ✅ via `payments.refunded_amount` CHECK | ⚠️ depends which is canonical |
| Idempotency surface | 1 unique column (overloaded) | 1 unique column (dedicated `razorpayRefundId`) | 2 unique columns (risk of divergence) |
| Reporting ergonomics | Must filter by sign | Clean separation | Choose one canonical source or risk double-counting |
| Reconciliation row-for-row with gateway | ⚠️ overloaded id column | ✅ 1:1 with gateway refund | ✅ but duplicated |
| Migration cost (one-time) | None | Moderate (new table + backfill of existing negative rows) | High (every write path forks) |
| Ongoing maintenance | Low | Low | **High** (two write paths must agree forever) |
| Fits Razorpay webhook model | Yes | Yes | Yes |
| Risk of silent arithmetic error | **High** (sign conventions scattered) | Low | Medium |

**Option B wins on 9 of 11 criteria** and matches Rev 1.1 B11 directly. Option C's only marginal advantage (backwards compatibility) is paid for every day in ongoing complexity.

---

## 6. Recommended architecture

**Option B — dedicated `refunds` ledger.**

Rationale:
1. Aligns with Rev 1.1 Decision Record B11 (dentist-approved refunds) — native `approvedById` / `approvedAt` fields.
2. First-class audit trail per refund event, including approver, reason, status transitions.
3. Natively supports multiple partial refunds against a single payment via `paymentId` FK (1:N).
4. Enables a DB-level cumulative-refund cap (`payments.refunded_amount <= payments.amount`) as a CHECK constraint.
5. Row-for-row gateway reconciliation via `razorpayRefundId @unique`.
6. Removes the sign-overloading of `payments.amount` and the id-overloading of `razorpayPaymentId`.

---

## 7. Refund lifecycle state model (PROPOSED)

Proposed `refund_status` enum and transitions:

```
pending  ──(dentist approval)──▶  approved
approved ──(gateway accepts)───▶  processed
approved ──(gateway rejects)───▶  failed
processed ──(chargeback/rev.)──▶  reversed
```

Terminal states: `processed`, `failed`, `reversed`.
Non-terminal states must not contribute to `payments.refunded_amount`.

Webhook-initiated refunds (today's only path) would be created directly in `processed` state, with `approvedById = null` (system-initiated) until the dentist-approval UI is built.

---

## 8. Cumulative refund integrity (PROPOSED)

Three layers of protection:

1. **Application layer** — `RefundService.create()` reads `payments.refunded_amount`, verifies `refunded_amount + newRefund <= payment.amount`, writes refund row and updates cache atomically inside `prisma.$transaction`.
2. **Database layer** — CHECK constraint: `payments.refunded_amount <= payments.amount AND payments.refunded_amount >= 0`.
3. **Trigger-maintained cache** (optional) — `refunds` AFTER INSERT/UPDATE trigger recomputes `payments.refunded_amount` from processed refund rows.

Only processed-state refunds contribute to the cached total.

---

## 9. Razorpay integration assessment

| Concern | Today (Option A) | Under Option B |
|---|---|---|
| Idempotency key | `payments.razorpay_payment_id @unique` (overloaded) | `refunds.razorpay_refund_id @unique` (dedicated) |
| Webhook event handled | `refund.processed` | Same + `refund.failed` (NOT IMPLEMENTED today) |
| Replay safety | P2002 catch | P2002 catch |
| Correlation to original payment | Shared `razorpay_order_id` | Explicit FK `refunds.payment_id` |
| Reconciliation query | "SELECT WHERE amount < 0" | "SELECT * FROM refunds" |

No changes to Razorpay webhook security/signature verification are required (those live in `razorpay-webhook.service.ts` and `razorpay-security.spec.ts`).

---

## 10. Invoice and payment integration (PROPOSED)

Under Option B, invoice-status transitions driven by refunds become:

```
sum(refunds.amount WHERE status='processed' AND invoice_id=I) = R
invoice.paid_amount := paid_total - R  (derived, or cached)
IF invoice.paid_amount == 0 AND R > 0 THEN invoice.status := 'refunded'
ELSE IF invoice.paid_amount < invoice.total AND R > 0 THEN invoice.status := 'partially_paid'
```

Patient `outstandingBalance` arithmetic remains additive-on-refund (as today), but is now triggered by refund-row insert rather than negative payment-row insert.

Gated predicate from F-05-02 (`status NOT IN ('cancelled','refunded')`) remains correct.

---

## 11. Security and approval controls (PROPOSED)

- **Role gate** — Only roles `owner`, `admin`, or `doctor` may create `pending` refund rows via API; role check at controller.
- **Approval gate** — Transition `pending → approved` requires `approvedById` of a user with role `doctor` or above (Rev 1.1 B11).
- **Gateway-initiated refunds** — Webhook path creates refund rows directly in `processed` state with a system marker (no approver) until the dentist-approval UI exists.
- **Clinic isolation** — `clinicId` included on every refund row; API filters by JWT clinicId as elsewhere.
- **Audit** — Refund creation and status changes written to `audit_logs` as with other sensitive mutations.

---

## 12. Reporting and reconciliation

Reports that currently need to know "refunded amount" (INFERRED from `invoice_status = 'refunded'` existing and `payments.status = 'refunded'` being filterable):

Under Option B:
- "Total refunded this month" — `SELECT SUM(amount) FROM refunds WHERE status='processed' AND processed_at BETWEEN …`.
- "Net revenue" — `SUM(payments.amount) - SUM(refunds.amount WHERE status='processed')`.
- "Refund rate per dentist" — join `refunds.approvedById → users`.

Under Option A, each of these requires sign-aware filtering over the payments table and is harder to express safely.

A one-time backfill would convert existing negative-amount payment rows into refund-ledger rows during the Stage 2 migration (PROPOSED).

---

## 13. Concurrency and idempotency

| Aspect | Today | Under Option B |
|---|---|---|
| Webhook replay | P2002 on `payments.razorpay_payment_id` | P2002 on `refunds.razorpay_refund_id` |
| Concurrent refund + payment on same invoice | No FOR UPDATE lock on invoice row (same gap as F-05-07) | Same — Stage 2 should add `SELECT … FOR UPDATE` on invoice when updating paid/balance |
| Transactional atomicity | Single `$transaction` block | Single `$transaction` block (refund insert + payment cache update + invoice update + patient balance update) |
| Race: two partial refunds racing against the cap | **Currently unprotected** | Protected by DB CHECK on `payments.refunded_amount` plus row-lock during update |

The concurrency gap on invoice rows is a pre-existing issue tracked under F-05-07 (NOT IMPLEMENTED today). Option B does not fix it on its own but makes the fix cleaner.

---

## 14. Risks and evidence gaps

1. **`method = 'razorpay'` written to `payments.method`** — [razorpay.service.ts:388](apps/api/src/modules/billing/razorpay/razorpay.service.ts:388) writes a value not present in the SQL `payment_method` enum listed in [database/schema.sql](database/schema.sql). **INSUFFICIENT EVIDENCE** whether the live DB enum includes `razorpay` or whether this is a latent bug. Database introspection is out of scope for this document; flagged for owner awareness.
2. **No manual-refund path exists** (NOT IMPLEMENTED). Any owner expectation that staff can issue refunds from within DentalEase is not met today, regardless of option chosen.
3. **No `refund.failed` webhook handler** (NOT IMPLEMENTED) — failed gateway refunds are silently ignored.
4. **No cumulative-refund cap** today (NOT IMPLEMENTED) — the service relies on Razorpay to reject over-refunds.
5. **Backfill risk** — Option B requires converting existing negative-amount `Payment` rows to `refunds` rows. Without database access the volume of existing refund rows is **INSUFFICIENT EVIDENCE**.
6. **`payment_method` enum does not include `razorpay`** in the committed schema, which may require widening before any manual-refund work regardless of A/B/C.

---

## 15. Owner decisions required

**Primary decision (this document):**
- **F-05-03** — Approve Option B (dedicated refund ledger), Option A (status quo), or Option C (hybrid)?

**Follow-up decisions gated on approving Option B:**
- **F-05-03a** — Should the Stage 2 migration backfill existing negative-amount `Payment` rows into the new `refunds` table, or leave historical data in place?
- **F-05-03b** — Should `payments.method = 'razorpay'` be added to the `payment_method` enum as part of the same migration, or treated as a separate change?
- **F-05-03c** — For webhook-initiated refunds (no dentist approver), should the refund row store a system user id, or leave `approvedById` NULL with a CHECK that `approvedById IS NULL IFF source = 'gateway'`?
- **F-05-03d** — Add handling for the `refund.failed` Razorpay webhook event?

---

## 16. Implementation dependencies

Option B Stage 2 work depends on:

1. **F-05-02** (invoice active-status predicate) — ✅ APPROVED 2026-11-29.
2. **F-05-07** (invoice-row locking during paid/balance updates) — not yet approved. Option B is functional without it but inherits the same race today.
3. **`payment_method` enum widening** — required if the existing `method: 'razorpay'` write is to remain valid (see §14 item 1).
4. **Role / RBAC extension** — dentist-approval gate presumes an `approvedById` user carries a doctor-or-above role; existing role model should suffice (INFERRED — not re-verified here).
5. **Audit logging coverage** — existing `audit_logs` writer must be extended to cover refund mutations.

None of this work is authorised by this document. Approval of F-05-03 Option B authorises only the design direction, not the Stage 2 implementation PR.

---

## 17. Exact source references

| File | Line | Purpose |
|---|---|---|
| [database/schema.prisma](database/schema.prisma:820) | 820-870 | Payment model |
| [database/schema.sql](database/schema.sql) | enum defs | `payment_status`, `payment_method`, `invoice_status` |
| [apps/api/src/modules/billing/razorpay/razorpay.service.ts](apps/api/src/modules/billing/razorpay/razorpay.service.ts:336) | 336-420 | `recordRefund()` — sole refund write path |
| [apps/api/src/modules/billing/razorpay/razorpay-webhook.service.ts](apps/api/src/modules/billing/razorpay/razorpay-webhook.service.ts:225) | 225 | Webhook forward to `recordRefund` |
| [apps/api/src/modules/billing/billing.service.ts](apps/api/src/modules/billing/billing.service.ts:232) | 232-252 | `cancel()` — no refund path |
| [apps/api/src/modules/whatsapp/whatsapp.service.ts](apps/api/src/modules/whatsapp/whatsapp.service.ts:542) | 542 | Post-refund notification |
| [apps/api/src/modules/billing/razorpay/razorpay-idempotency.int.spec.ts](apps/api/src/modules/billing/razorpay/razorpay-idempotency.int.spec.ts:67) | 67 | Refund idempotency test |
| [apps/api/src/modules/billing/razorpay/razorpay-security.spec.ts](apps/api/src/modules/billing/razorpay/razorpay-security.spec.ts:166) | 166, 172, 181 | Refund security tests |
| [apps/api/src/modules/billing/razorpay/razorpay-webhook.int.spec.ts](apps/api/src/modules/billing/razorpay/razorpay-webhook.int.spec.ts) | — | Webhook integration tests |
| [apps/api/src/modules/billing/razorpay/razorpay-webhook.spec.ts](apps/api/src/modules/billing/razorpay/razorpay-webhook.spec.ts:16) | 16 | Webhook unit tests (mocks `recordRefund`) |

Related owner documents:
- [docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md](docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md) — upstream brief, F-05-03 section
- [docs/database/F05_02_INVOICE_LIFECYCLE_REVIEW.md](docs/database/F05_02_INVOICE_LIFECYCLE_REVIEW.md) — invoice-status predicate (approved)
- [docs/database/OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md) — approval register

---

## Owner decision record

- [ ] Option A — Keep negative-amount `Payment` rows only (status quo)
- [x] **Option B — Introduce dedicated `refunds` ledger** — APPROVED — CONDITIONS APPLY
- [ ] Option C — Hybrid (negative `Payment` row + `refunds` ledger)

Approved by: **Ravindra Kumar Shori** (Business Owner, Database Architect, DBA, Lead Programmer)
Decision date: **2026-11-29**

Conditions and the four dependent sub-decisions (F-05-03a, F-05-03b, F-05-03c, F-05-03d — all approved with conditions on the same date) are recorded in [F05_03_OWNER_DECISION_BRIEF.md](docs/database/F05_03_OWNER_DECISION_BRIEF.md) §§ 2.12, 3.12, 4.12, 5.12, 6.12 and in [OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md) Appendix.

Governance scope granted: **owner-decision gate only**. Architecture technical verification, implementation completion, and production adoption remain NOT AUTHORISED. No Stage 2 implementation work is authorised.
