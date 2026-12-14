# DentalEase — F-05-02 Invoice Lifecycle Review

| | |
|---|---|
| Document ID | F05-02-INVOICE-LIFECYCLE-v1.0 |
| Date | 2026-11-29 |
| Scope | Source-backed investigation of the invoice lifecycle to support F-05-02 — Active Invoice Status Policy decision |
| Authority | Ravindra Kumar Shori (Business Owner, Database Architect, DBA, Lead Programmer) |
| Status | Investigation and documentation only. F-05-02 remains **PENDING OWNER APPROVAL**. |

Evidence sources: `database/schema.sql`, `database/schema.prisma`, `database/billing_upgrade.sql`, `apps/api/src/modules/billing/billing.service.ts`, `apps/api/src/modules/billing/razorpay/razorpay.service.ts`, `apps/api/src/modules/billing/razorpay/razorpay-webhook.service.ts`, `apps/api/src/modules/billing/reports.service.ts`, `apps/api/src/modules/analytics/revenue/revenue-analytics.service.ts`, `apps/api/src/modules/billing/invoice.entity.ts`.

Finding categories: **VERIFIED** (observed in source), **INFERRED** (likely but not directly observed), **PROPOSED** (recommended design), **FUTURE** (approved but not yet built), **NOT IMPLEMENTED** (code path or value missing).

---

## 1. Executive summary

The `invoice_status` enum has **seven values** (`draft`, `sent`, `partially_paid`, `paid`, `overdue`, `cancelled`, `refunded`). Six of them have verified entry/exit paths in the billing + Razorpay services. **`overdue` is read in reports and analytics but is never set anywhere in the application code** — it is an orphaned enum value today.

The proposed F-05-02 predicate `status NOT IN ('cancelled', 'refunded')` for the invoice partial-unique-index "active" definition:

- Correctly excludes the two terminal void-equivalent states.
- Includes `draft`, `sent`, `partially_paid`, `paid`, `overdue` — all five correctly treated as "occupies the appointment".
- Partial refunds move the invoice back to `partially_paid` (verified in `razorpay.service.ts:392`); they therefore remain "active" under the predicate — correct behaviour (partial refund does not justify reissue).
- NULL `status` is not possible — the Prisma field is `InvoiceStatus @default(draft)` (non-optional).

**Reissue workflow verified**: `billing.service.ts::cancel()` sets `status='cancelled'` and decrements `patient.outstandingBalance`; a new invoice is created fresh with its own `invoice_number`. The old row persists with `status='cancelled'` — compatible with the Option B (OWN-05 recommendation: multiple historical, at most one active).

**Deposits without appointment_id**: supported structurally (`appointment_id` is nullable in Prisma/PG); multiple NULL values permitted by PG uniqueness semantics. Not directly exercised in billing service `create()` flow but not forbidden.

**Concurrency gaps** (independent of F-05-02 but surfaced here for the owner's awareness): `billing.service.ts::create()` does not wrap in `prisma.$transaction`, `nextInvoiceNumber()` has a `COUNT(*) + 1` race (same shape as `nextPatientCode()`). Both must be remediated in the same sprint but are not F-05-02 decisions.

Recommendation (for owner): **the proposed predicate is consistent with the verified lifecycle** and can be approved as-is, with the explicit note that the `overdue` orphan state be made writeable (NOT IMPLEMENTED today) in a follow-up sprint to avoid report drift.

---

## 2. Actual invoice enum and status definitions (VERIFIED)

Source: `database/schema.sql:93–101`.

```sql
CREATE TYPE invoice_status AS ENUM (
    'draft',
    'sent',
    'partially_paid',
    'paid',
    'overdue',
    'cancelled',
    'refunded'
);
```

Mirror: `database/schema.prisma:758` — `status InvoiceStatus @default(draft)` (non-optional; default `draft`).

Count: **7 values**. No other invoice-status values exist in the repository. No `partially_refunded` value. No `voided` value. No `issued` value (the business concept of "issued" is implicit in `sent`).

**Prisma enum alias** (`apps/api/src/modules/billing/invoice.entity.ts:9`): `enum InvoiceStatus { DRAFT='draft', SENT='sent', PARTIALLY_PAID='partially_paid', PAID='paid', OVERDUE='overdue', CANCELLED='cancelled', REFUNDED='refunded' }` — matches the DB enum.

---

## 3. Invoice lifecycle matrix

Column meanings:

- **Entry**: which service writes this status? Where?
- **Exit**: which service transitions out of this status? Where?
- **Payment allowed?**: can `recordManualPayment` / Razorpay verify accept new payments in this state?
- **Refund allowed?**: can `recordRefund` accept refunds against payments in this state?
- **Cancellable / voidable?**: can `billing.service.ts::cancel()` move the invoice to `cancelled`?
- **Occupies appointment-level active uniqueness?**: should the Stage 2 partial unique index treat this status as "active"?
- **Sources**: file + line references.

| Status | Entry | Exit | Payment allowed? | Refund allowed? | Cancellable? | Active for uniqueness? | Finding class |
|---|---|---|---|---|---|---|---|
| `draft` | Default on `invoice.create()` — `billing.service.ts:28` creates every invoice with status `draft` (Prisma default in `schema.prisma:758`) | `draft → sent` on Razorpay order creation (`razorpay.service.ts:81` — `...(invoice.status === 'draft' && { status: 'sent' })`) or payment-link creation (`razorpay.service.ts:137`). `draft → cancelled` via `billing.service.ts::cancel()`. `draft → partially_paid`/`paid` via `recordManualPayment` (status is overwritten unconditionally). | Yes — `recordManualPayment` has no status guard; writes from any non-fully-paid state. | N/A (no payments yet) | Yes — `cancel()` only refuses `status='paid'` (`billing.service.ts:237`). | **Yes** — a draft occupies the appointment while being composed; blocks a concurrent second draft. | VERIFIED |
| `sent` | Entered on Razorpay order creation (`razorpay.service.ts:81, 137`). No explicit service-layer "send invoice by email" path sets `sent` today — only Razorpay-order-creation side effect does. | `sent → partially_paid` / `paid` via `recordManualPayment` + `recordPayment` (webhook). `sent → cancelled` via `cancel()`. `sent → overdue`: **NOT IMPLEMENTED** (no code path sets this). | Yes | N/A | Yes | **Yes** | VERIFIED |
| `partially_paid` | Entered when `recordManualPayment` writes a non-fully-paying amount (`billing.service.ts:193` — `newBalance <= 0 ? 'paid' : 'partially_paid'`). Also reached on partial refund of a previously `paid` invoice (`razorpay.service.ts:392` — `newPaid === 0 ? 'refunded' : 'partially_paid'`). | `partially_paid → paid` via further payments. `partially_paid → cancelled` via `cancel()`. `partially_paid → refunded` via full refund of remaining payments (webhook path). | Yes | Yes (`razorpay.recordRefund` writes a negative-amount Payment row and recomputes) | Yes | **Yes** | VERIFIED |
| `paid` | Entered on final payment that drops `balance_amount` to zero (`billing.service.ts:214` — `...(newStatus === 'paid' && { paidAt: new Date() })`). Also on Razorpay verify (`razorpay.service.ts:193+` — refuses to double-process `invoice.status === 'paid'`). | `paid → partially_paid` on partial refund (`razorpay.service.ts:392`). `paid → refunded` on full refund. `paid → cancelled`: **refused** by `billing.service.ts:237` ("Cannot cancel a paid invoice"). | No (`balanceAmount <= 0` guard at `billing.service.ts:181`) | Yes | **No** | **Yes** — historical but not void | VERIFIED |
| `overdue` | **No code path sets this status.** Read in `reports.service.ts:93` (ageing buckets) and `revenue-analytics.service.ts:63, 66` (outstanding filter). | — | — | — | — | **Yes** (would be, if ever set) | **NOT IMPLEMENTED** — orphaned enum value. Reports treat it as a valid outstanding state but nothing writes it. See §9. |
| `cancelled` | `billing.service.ts:244` — `status: 'cancelled'` inside `$transaction` + decrement patient outstanding balance. Refuses to cancel a `paid` invoice. | Terminal (no observed exit). | No | N/A | N/A (already cancelled; idempotent — service does not re-check) | **No** — void-equivalent terminal state | VERIFIED |
| `refunded` | Entered on full refund path (`razorpay.service.ts:392` — `newPaid === 0 ? 'refunded'`). Payment row is written with negative amount and `status='refunded'`. | Terminal. | No | N/A | N/A | **No** — void-equivalent terminal state | VERIFIED |

### 3.1 Service references (verbatim)

- `billing.service.ts:28` — `async create(clinicId, dto)`: writes `prisma.invoice.create({ data: { ... } })` with Prisma default `status: 'draft'`.
- `billing.service.ts:171` — `async recordManualPayment(...)`: unconditional status overwrite from any non-paid state to `paid`/`partially_paid`.
- `billing.service.ts:232–244` — `async cancel(clinicId, invoiceId)`: guards against `status === 'paid'`; transitions to `cancelled`.
- `razorpay.service.ts:81` — `data: { razorpayOrderId: order.id, ...(invoice.status === 'draft' && { status: 'sent' as const }) }`.
- `razorpay.service.ts:137` — same pattern on payment-link creation.
- `razorpay.service.ts:193+` — `async verifyPayment(...)`: refuses `invoice.status === 'paid'`.
- `razorpay.service.ts:380–396` — `async recordRefund(...)`: writes a negative-amount Payment row; `invoice.update({ ..., status: newPaid === 0 ? 'refunded' : 'partially_paid' })`.
- `razorpay.service.ts:436, 471` — further guards: `['paid', 'cancelled'].includes(invoice.status)` → refuse new payment-link creation.
- `razorpay-webhook.service.ts:127` — `if (!invoice || invoice.status === 'paid') return;` — idempotency guard.
- `razorpay-webhook.service.ts:225` — forwards refund events to `recordRefund`.

---

## 4. Partial refund behaviour (VERIFIED)

### 4.1 Do partial refunds exist?

**Yes** (VERIFIED). Implementation at `razorpay.service.ts:380–396`:

```ts
await this.prisma.$transaction([
  this.prisma.payment.create({
    data: {
      ..., amount: -params.amountRefunded, method: 'razorpay',
      status: 'refunded', razorpayPaymentId: params.razorpayRefundId, ...
    },
  }),
  this.prisma.invoice.update({
    where: { id: originalPayment.invoiceId },
    data: {
      paidAmount: newPaid,
      balanceAmount: newBalance,
      status: newPaid === 0 ? 'refunded' : 'partially_paid',
    },
  }),
  ...
]);
```

### 4.2 Can multiple refunds apply to one payment?

**Yes** (VERIFIED). Each refund creates a new `Payment` row (with negative amount and the Razorpay refund id as `razorpayPaymentId`). Idempotency is enforced by `payments.razorpay_payment_id` being `@unique` (schema.prisma:845 — `razorpayPaymentId String? @unique @map("razorpay_payment_id")`); duplicate webhook delivery returns `P2002` and is swallowed (`razorpay.service.ts:410–416`).

No cumulative-refund CHECK exists — the service computes `newPaid` and `newBalance` from the running sum. Nothing in the DB prevents `sum(refunds) > original payment amount`; the service assumes the webhook payload is well-formed.

### 4.3 How are refund amounts tracked?

Payment-level, via negative-amount Payment rows with `status='refunded'`. No dedicated `refunds` table today (F-05-03 is the related decision).

### 4.4 Do partial refunds change invoice status?

**Yes**:

- `paid → partially_paid` on partial refund (balance re-opens).
- `paid → refunded` on full refund (balance is now zero because `newPaid === 0`).
- `partially_paid → partially_paid` on a refund that leaves some paid amount — status unchanged, `balanceAmount` increases.

### 4.5 Fully refunded invoice representation

- `invoice.status = 'refunded'`.
- `paid_amount = 0`, `balance_amount` = original `total_amount`.
- One negative-amount Payment row per refund event; original positive Payment row with `status` updated by a separate code path (not shown in the refund snippet but implied by Razorpay's event model).

### 4.6 Are refund operations transactional?

**Yes** — all three writes (Payment insert, Invoice update, Patient outstanding-balance increment) wrap in `prisma.$transaction([...])` (razorpay.service.ts:372–400). Idempotency via `razorpay_payment_id` unique constraint.

### 4.7 Payment-gateway reconciliation support

Partial: refund events from Razorpay are matched by `razorpay_payment_id` (the refund id). Reconciliation reports can be built by summing the negative Payment rows per invoice, but no reconciliation job exists. The `recordRefund` log line writes an entry for each refund (`razorpay.service.ts:420`).

---

## 5. Cancellation and reissue workflow (VERIFIED)

### 5.1 Cancellation

`billing.service.ts::cancel()` (lines 232–252):

1. Finds the invoice by `(id, clinicId)`.
2. Refuses to cancel if `status === 'paid'`.
3. Inside `prisma.$transaction([...])`:
   - `invoice.update({ status: 'cancelled' })`
   - `patient.update({ outstandingBalance: { decrement: balanceAmount } })`

No audit-log entry is written by this path (the global `AuditInterceptor` captures the mutation via its HTTP interceptor per `AGENTS.md` §1a-adjacent).

### 5.2 Reissue

**No explicit `reissue()` service method exists.** The pattern is:

1. Receptionist / clinic admin calls `cancel()` on the wrong invoice.
2. Then calls `create()` with corrected line items. The new invoice gets a fresh `invoice_number` via `nextInvoiceNumber()`.

Both the cancelled and the new invoice persist in the `invoices` table. The old row's `cancelled_at` is set via `updated_at` timestamp; a dedicated `cancelled_at` column exists in schema (schema.prisma:784 — `cancelledAt DateTime?`) but is **not written by the current `cancel()` method** — the service only sets `status='cancelled'` without touching `cancelledAt`. This is a MINOR inconsistency.

### 5.3 Deposits without appointment references

**Supported structurally.** `Invoice.appointmentId` is `String?` (nullable, schema.prisma:757) with `@unique` — meaning PG permits multiple NULL values but only one non-NULL value per appointment. `billing.service.ts::create()` accepts `dto.appointmentId` optionally: `data: { ..., appointmentId: dto.appointmentId }` — writes NULL if the caller omits it. **No service-layer guard rejects deposits.** No test exercises this path in the surveyed files.

---

## 6. Appointment-level uniqueness analysis

### 6.1 Current state

- **Prisma**: `Invoice.appointmentId @unique @map("appointment_id") @db.Uuid` (schema.prisma:757) → Prisma treats it as 1:1.
- **PostgreSQL**: No UNIQUE constraint on `invoices.appointment_id` in the actual DB (verified in `drift.evidence.sql:513` — Prisma proposes to `CREATE UNIQUE INDEX "invoices_appointment_id_key"`, which would fail or succeed depending on existing data). Current DB state is 1:N.
- **Service behaviour**: `billing.service.ts::create()` does **not** guard against duplicate invoices per appointment. Two concurrent creates on the same `appointment_id` would succeed (modulo `invoice_number` collision caught by `@@unique([clinicId, invoiceNumber])`).

### 6.2 Multiple invoices today?

**Possible but not idiomatic.** The cancel-and-reissue pattern produces exactly one active invoice at any moment (old marked cancelled, new created). But nothing in the DB or service prevents an admin tool from inserting two concurrent `draft` invoices for the same appointment.

### 6.3 Payment transactions vs invoice records

**Clearly distinct in code.**

- **Invoices** are the billing contract (1 per appointment under the recommended OWN-05 Option B).
- **Payments** are money events (many per invoice). Partial payments, deposits-as-payments-against-an-invoice, Razorpay captures, cash entries, and negative-amount refund entries all live in `payments`.
- **Receipts** (Rev 1.1 OBJ-230, not yet implemented) will eventually be one per successful payment (PAC-SEC-016).

This separation is consistent with the proposed one-active-invoice-many-payments model.

---

## 7. Proposed active-invoice predicate evaluation

Proposed: `status NOT IN ('cancelled', 'refunded')`.

Applied to the 7-value enum:

| Status | Included by predicate? | Occupies uniqueness? | Correct behaviour? |
|---|:-:|:-:|:-:|
| `draft` | ✓ | ✓ | ✓ VERIFIED |
| `sent` | ✓ | ✓ | ✓ VERIFIED |
| `partially_paid` | ✓ | ✓ | ✓ VERIFIED |
| `paid` | ✓ | ✓ | ✓ VERIFIED — paid invoice blocks reissue; owner must void first |
| `overdue` | ✓ | ✓ | ✓ *(if ever written)* — see §9.1 |
| `cancelled` | ✗ | ✗ | ✓ VERIFIED |
| `refunded` | ✗ | ✗ | ✓ VERIFIED — void-equivalent; reissue permitted |

### 7.1 NULL status handling

**Not possible**. `status InvoiceStatus @default(draft)` is non-optional in Prisma; `schema.sql` declares the column `NOT NULL` (verified by inspection of the `invoices` table definition). The `WHERE status NOT IN (...)` predicate therefore never encounters NULL.

### 7.2 Partial-refunded invoices remain protected?

**Yes**. Partial refund moves the invoice to `status='partially_paid'`, which is included by the predicate. The invoice continues to occupy the appointment — correct behaviour (partial refund does not justify a second invoice).

### 7.3 Supports the reissue workflow?

**Yes**. Cancel → `status='cancelled'` (excluded by predicate; appointment free). Reissue creates a new invoice → the partial unique index permits it.

### 7.4 Consistency with the eventual approved business lifecycle

The predicate assumes the current 7-value enum is the final shape. If F-05-03 approves adding a `partially_refunded` status (currently NOT PROPOSED), the predicate must be reviewed — but the OWN-05 recommendation and the F-05-03 recommendation both keep partial refunds at the payment level, not the invoice level. If both recommendations are approved, the predicate stays correct.

---

## 8. Alternative policy options and consequences

Only alternatives supported by actual repository evidence are listed.

| Option | Predicate | Includes | Excludes | Consequence |
|---|---|---|---|---|
| **8-A (recommended)** | `status NOT IN ('cancelled', 'refunded')` | draft, sent, partially_paid, paid, overdue | cancelled, refunded | Current recommendation. Fully supports cancel-and-reissue and refund-then-reissue. |
| **8-B** | `status NOT IN ('cancelled', 'refunded', 'paid')` | draft, sent, partially_paid, overdue | cancelled, refunded, paid | Would permit reissue on a `paid` invoice without explicit void. Loses audit integrity — the paid invoice remains active in records, a new one gets created, payments split unclearly across them. **Not recommended.** |
| **8-C** | `status IN ('draft', 'sent', 'partially_paid', 'overdue')` | draft, sent, partially_paid, overdue | paid, cancelled, refunded | Allowlist instead of denylist. Same semantics as 8-A minus `paid` — same drawback as 8-B. Not recommended. |
| **8-D** | `status NOT IN ('cancelled')` | all except cancelled | cancelled | Treats fully-refunded invoices as still-active, blocking reissue. Would require the operator to cancel a refunded invoice before reissue — adds a manual step. Not recommended. |
| **8-E** | All statuses active (no partial index) | all 7 values | nothing | Matches today's behaviour (no DB uniqueness). Keeps OWN-05 unresolved. Blocks nothing; the first concurrent-create race surfaces as an unlocked bug. Not recommended. |

Option 8-A is the only predicate that matches the verified lifecycle without adding gaps or unexpected semantics.

---

## 9. Concurrency and invoice-numbering risks

### 9.1 `overdue` is orphaned (NOT IMPLEMENTED)

- Enum value exists (`schema.sql:98`, `schema.prisma` InvoiceStatus enum).
- Read by `reports.service.ts:93` (ageing) and `revenue-analytics.service.ts:63, 66` (outstanding filter).
- **No code path writes `status='overdue'`**. No cron, no scheduled job, no service method.
- Consequence: the "overdue" bucket in reports is **always empty** today. Reports silently misrepresent the overdue balance.
- Independent of F-05-02 but must be flagged. Remediation shape: a scheduled job that transitions `sent`/`partially_paid` invoices with `due_date < NOW()` to `overdue`, setting `overdue_at` (column exists at `schema.prisma:782`).

### 9.2 `nextInvoiceNumber()` race (VERIFIED, F-05-06 in integrity review)

- `billing.service.ts:20–25`: `const count = await this.prisma.invoice.count({ where: { clinicId } }); return INV-${year}-${padStart(count + 1)};`.
- Called at `billing.service.ts:34`, **outside** any `prisma.$transaction`.
- Two concurrent creates on the same clinic can produce the same number; the second INSERT fails on `@@unique([clinicId, invoiceNumber])` with SQLSTATE 23505 (P2002).
- No retry logic; surfaces as a 500 error.
- Same shape as `nextPatientCode()` in the patients module.
- Independent of F-05-02 but must be remediated in the same sprint. Three fix options available (per-clinic PG sequence, advisory lock + MAX, `clinic_counters` table).

### 9.3 `billing.service.ts::create()` is not transactional (VERIFIED, F-05-07)

- `billing.service.ts:28–165+`: no outer `prisma.$transaction`; no `SELECT … FOR UPDATE` on the appointment row.
- Partial-index addition (F-05-APPX) would catch concurrent-create races via SQLSTATE 23505 but would not retry; surfaces as a 500 error.
- Remediation is Stage 2 of OWN-05 (per `OWNER_DECISION_REGISTER.md` addendum): wrap `create()` in `prisma.$transaction` + `SELECT … FOR UPDATE` on the appointment row.

### 9.4 `cancelled_at` not written by `cancel()` (VERIFIED)

- Column `cancelled_at` exists in schema; the service's `cancel()` method writes only `status='cancelled'` without `cancelled_at`.
- `updated_at` is set by the Prisma `@updatedAt` behaviour.
- Consequence: no accurate per-row timestamp of the cancellation event; reports rely on `updated_at`, which is overwritten by any subsequent mutation.
- Minor remediation, bundled into the same sprint.

---

## 10. Evidence gaps

| # | Gap | Impact on F-05-02 |
|---|---|---|
| G-1 | `overdue` is written nowhere in the application code | Does not block F-05-02 (the predicate `NOT IN ('cancelled', 'refunded')` correctly includes `overdue` for whenever it's eventually written). Must be remediated to make reports accurate. |
| G-2 | No service-layer test suite for the full invoice lifecycle state machine (`billing.service.ts` has HTTP contract tests + Razorpay tests, but no explicit state-transition spec) | Does not block F-05-02 but should be added in the Stage 2 implementation. |
| G-3 | No evidence of the `invoices.cancelled_at` column being written by the service | Minor; log-only impact. |
| G-4 | No evidence that deposits (NULL `appointment_id`) are exercised by any test | Structural support verified; business flow coverage is a Stage 2 concern. |
| G-5 | No cumulative-refund CHECK; refund path trusts the Razorpay webhook payload | Not directly F-05-02; relevant to F-05-03. |

---

## 11. Recommended business decision for owner review

**Proposed F-05-02 predicate**: `status NOT IN ('cancelled', 'refunded')` — **retain as proposed**. Justification:

1. All five non-terminal statuses (`draft`, `sent`, `partially_paid`, `paid`, `overdue`) correctly treated as "active" per the verified lifecycle.
2. Partial refunds remain modelled at the payment level and keep the invoice `partially_paid` — the predicate preserves the uniqueness guarantee without inventing a new status.
3. Fully refunded invoices (`refunded`) are correctly treated as void-equivalent — reissue permitted without manual void.
4. Compatible with the cancel-and-reissue pattern that the codebase already uses.
5. Covers the orphan `overdue` state so a future implementation that writes it does not require a predicate change.

**Note to owner**: the predicate approval does not implement the partial unique index. Stage 2 implementation (F-05-APPX) is the separate decision gated on F-05-02 + F-05-04 both approved.

Three linked remediations are separately recommended (not part of this approval):

- Fix `overdue` orphan (implement the transition cron) — Stage 2, same sprint.
- Fix `nextInvoiceNumber()` race (F-05-06) and the parallel `nextPatientCode()` race — Stage 2.
- Fix `billing.service.ts::create()` to wrap in `$transaction` + lock the appointment (F-05-07) — Stage 2.

---

## 12. Exact source references

| Topic | File · Line |
|---|---|
| `invoice_status` enum | `database/schema.sql:93–101` |
| `InvoiceStatus` TS enum alias | `apps/api/src/modules/billing/invoice.entity.ts:9` |
| `Invoice` Prisma model | `database/schema.prisma:752–805` |
| `Invoice.status @default(draft)` | `database/schema.prisma:758` |
| `invoice.create()` service | `apps/api/src/modules/billing/billing.service.ts:28–165+` |
| `nextInvoiceNumber()` service | `apps/api/src/modules/billing/billing.service.ts:20–25` |
| `recordManualPayment()` service | `apps/api/src/modules/billing/billing.service.ts:171–227` |
| `cancel()` service | `apps/api/src/modules/billing/billing.service.ts:232–252` |
| Razorpay order → `sent` transition | `apps/api/src/modules/billing/razorpay/razorpay.service.ts:81, 137` |
| Razorpay verify guard | `apps/api/src/modules/billing/razorpay/razorpay.service.ts:193+` |
| Razorpay refund recording | `apps/api/src/modules/billing/razorpay/razorpay.service.ts:336–420` |
| Refund idempotency (P2002) | `apps/api/src/modules/billing/razorpay/razorpay.service.ts:410–416` |
| Razorpay webhook refund entry | `apps/api/src/modules/billing/razorpay/razorpay-webhook.service.ts:220–235` |
| `overdue` consumer (reports) | `apps/api/src/modules/billing/reports.service.ts:93, 104–111` |
| `overdue` consumer (analytics) | `apps/api/src/modules/analytics/revenue/revenue-analytics.service.ts:28, 63, 66` |
| Prisma `Invoice.appointmentId @unique` | `database/schema.prisma:757` |
| PG drift evidence (`invoices_appointment_id_key`) | `database/migrations/00000000000000_init/drift.evidence.sql:513` |
| `payments.razorpay_payment_id @unique` | `database/schema.prisma:845` |
| `AppointmentStatus` transition map (reference) | `apps/api/src/modules/appointments/appointments.service.ts:365–385` |

---

## Preservation statement

- No application code modified.
- No Prisma schema modified.
- No canonical SQL modified.
- No migration file modified.
- No database access.
- No production credentials inspected.
- No commits, pushes, merges, branch switches.
- Existing owner approvals (F-04-06, F-04-07) preserved verbatim.
- F-05-02 remains **PENDING OWNER APPROVAL** — this document is the owner's investigation input, not an approval.
- Pre-existing untracked `database/# PPMS Clinical Business Requiremen.txt` preserved untouched.
