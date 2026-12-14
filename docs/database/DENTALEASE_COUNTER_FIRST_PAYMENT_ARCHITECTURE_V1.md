# DentalEase — Counter-First Payment Architecture v1

**Status:** ASSESSMENT ONLY — no owner approvals, no implementation
**Prepared by:** Claude (independent read-only verification)
**Project authority:** Ravindra Kumar Shori — Business Owner, Database Architect, DBA, Lead Programmer
**Date:** 2026-12-05
**Branch:** `db/r01-r02-prep` at HEAD `eaa948a0f834c1d147f24af17d86b6825599802e`

Governance preserved: Stage 2 **NOT AUTHORISED**, PR #4 merge **NOT AUTHORISED**, Gate 4 **NO-GO**. Refund workstream F-05-03 held. Existing approved financial safeguards (F-04-06, F-04-07, F-05-02, F-05-03 + sub-decisions, F-02 design, F-04 design, F-05-03e, F-05-03f) preserved. PR #1 approved insurance-rejection stands.

Scope: billing + payment + receipt architecture under a **counter-first product strategy** where primary collection happens at the clinic desk; online portal/advance payments are deferred.

---

## 1. Business requirement (owner-stated)

- Primary payment methods at the clinic counter: **cash, UPI (apps + QR), card via POS, split/partial payments**.
- Online patient-portal payments and advance-booking online payments: **deferred**.
- Razorpay integration remains in the codebase (paid checkout + webhook refund) but is **not** the primary flow for v1 counter operation.
- Existing refund path via Razorpay webhook remains held under Gate 2.

---

## 2. Existing implementation — verified snapshot

### 2.1 Billing / invoice

- `Invoice` [schema.prisma:752](database/schema.prisma:752); 1:N items; 1:N payments. `invoice_status`: `draft | sent | partially_paid | paid | overdue | cancelled | refunded`.
- Create: [billing.service.ts:28](apps/api/src/modules/billing/billing.service.ts:28) — computes subtotal/CGST/SGST/IGST, `status='draft'`, sets `paidAmount=0`, `balanceAmount=totalAmount`, increments patient outstanding balance.
- Cancel: [billing.service.ts:232](apps/api/src/modules/billing/billing.service.ts:232) — inside `$transaction`, status→`cancelled`, decrements patient outstanding balance; refuses to cancel `paid` invoices.

### 2.2 Payment model

- `Payment` [schema.prisma:820](database/schema.prisma:820). `method PaymentMethod` enum (`razorpay | cash | upi | card | netbanking | insurance | other` — verified in both SQL and Prisma). `status PaymentStatus` (`pending | success | failed | refunded`). Gateway fields: `razorpay_order_id`, `razorpay_payment_id` (unique), `razorpay_signature`, `gateway_response`, `transaction_ref`, `notes`. Refund fields: `refundedAt`, `refundReason`. Indexes include `(clinicId, status)`, `(clinicId, patientId)`.
- **No dedicated `Receipt` model** (grep-verified: no `model Receipt` in schema.prisma).

### 2.3 Payment recording — manual counter path

- `recordManualPayment` [billing.service.ts:171](apps/api/src/modules/billing/billing.service.ts:171): used for cash/UPI/card/etc. collected at the counter.
- Guards: invoice exists, `balanceAmount > 0`, `amount ≤ balanceAmount`.
- Writes inside `$transaction`: Payment row + Invoice update (`paidAmount`, `balanceAmount`, new status).
- DTO: [manual-payment.dto.ts](apps/api/src/modules/billing/dto/manual-payment.dto.ts). Spec: [manual-payment.dto.spec.ts](apps/api/src/modules/billing/dto/manual-payment.dto.spec.ts). Per PR #1, `insurance` is **rejected** as a manual-payment method.

### 2.4 Razorpay (online checkout + webhook)

- `createOrder`, `verifyPayment`, `recordSuccessfulPayment`, `recordRefund` in [razorpay.service.ts](apps/api/src/modules/billing/razorpay/razorpay.service.ts).
- Webhook handler [razorpay-webhook.service.ts](apps/api/src/modules/billing/razorpay/razorpay-webhook.service.ts) dispatches `payment.captured`, `payment.failed`, `payment_link.paid`, `payment_link.partially_paid`, `refund.processed`, `refund.failed` (log-only).
- Idempotency via `razorpay_payment_id @unique`.

### 2.5 Known defects (unchanged)

- **F-05-06:** `nextInvoiceNumber()` [billing.service.ts:20](apps/api/src/modules/billing/billing.service.ts:20) uses `COUNT(*) + 1` with no row-lock — classic duplicate-number race under concurrency.
- **F-05-07:** `create()` [billing.service.ts:28](apps/api/src/modules/billing/billing.service.ts:28) is **not** wrapped in `$transaction`; does **not** lock the appointment row.
- **Refund workstream held** under Gate 2 (F-05-03 chain).

### 2.6 Implementation-maturity classification

| Capability | Classification |
|---|---|
| Invoice CRUD + line items + GST + status machine | **IMPLEMENTED** |
| Manual counter payment (cash/UPI/card/netbanking/cheque/other) | **IMPLEMENTED** |
| Invoice-numbering concurrency safety | **PARTIALLY IMPLEMENTED** (F-05-06 race present) |
| Transactional invoice creation with appointment-row lock | **PARTIALLY IMPLEMENTED** (F-05-07 open) |
| Razorpay order + capture + manual verify | **IMPLEMENTED** |
| Razorpay webhook replay safety | **IMPLEMENTED** (unique gateway payment id) |
| Receipt generation | **NOT DESIGNED** (no `Receipt` model; no number sequence) |
| Daily collection report (cash/UPI/card totals per dentist/counter/shift) | **NOT DESIGNED** |
| POS terminal transaction reference | **PARTIAL** (`transactionRef` field exists; no capture protocol) |
| UPI QR payment verification (customer-presented QR, dynamic QR) | **NOT DESIGNED** |
| Split / partial payments across multiple methods for one invoice | **IMPLEMENTED** (multiple `Payment` rows allowed) |
| Duplicate-payment prevention at counter | **PARTIAL** (service-level `$transaction` + balance guard; no idempotency key) |
| Refund ledger (partial/multi-event) | **DESIGNED, NOT AUTHORISED** (F-05-03 Option B held) |

---

## 3. Recommended counter-first payment architecture

Five separable layers. Each can be designed / approved / implemented independently.

### Layer A — Billing and invoicing (existing)

- Keep current `Invoice` + `InvoiceItem` schema. No structural change.
- **Must fix before counter-first production:** F-05-06 invoice numbering race + F-05-07 transactional invoice creation. Design approved as pending items; implementation NOT AUTHORISED.

### Layer B — Payment recording and ledger management

Two refinements proposed (DESIGN ONLY):

- **B-1 Idempotency key on `Payment`.** New nullable column `idempotency_key String?` with `@unique` to prevent duplicate counter recordings on retried submits.
- **B-2 Payer attribution.** Current `Payment.recordedById` captures user; add `collected_at` (clinic-time timestamp distinct from `createdAt`) and `counter_id` / `shift_id` if a shift-management model is added later. Not strictly required for v1; flagged for owner awareness.
- **B-3 Separate `success` vs `pending` writes.** Manual payment should always commit as `status='success'` (money is in hand). Gateway payments stay `pending` until webhook confirms. Current code implicitly does this; make explicit in DTO contract.

### Layer C — Physical counter-payment methods

- **Cash:** `method='cash'`. No external verification. Receipt number is the critical audit anchor.
- **UPI (patient initiates via app):** `method='upi'`; counter captures UPI transaction reference (`transactionRef`). No automated verification — counter staff sees successful UPI confirmation on patient's phone.
- **UPI QR (counter-presented QR, dynamic):** `method='upi'` with `transactionRef` populated by polling a UPI aggregator (future P2). For v1, treat as manual verification.
- **Card via POS:** `method='card'`; `transactionRef` is the POS slip's ARN/authorisation code. For v1, manual entry.
- **Cheque:** `method='cheque'` with `transactionRef` = cheque number; status stays `pending` until clearance; separate clearance workflow not in scope.
- **Netbanking:** `method='netbanking'`; manually entered reference.
- **Insurance:** **blocked** per PR #1 — approved. Insurance is routed via separate claim flow (out of scope here).
- **Other:** `method='other'`; free-form `notes`.

### Layer D — External payment gateway integration

- Existing Razorpay path for online checkout and webhook refund **remains in codebase** but is a secondary path for v1 counter operation.
- No new gateway integration proposed for v1.
- POS integration (hardware terminals' direct API) and UPI aggregator polling: P2.

### Layer E — Payment reconciliation and audit logging

- **E-1 Daily collection report** (new): sum of payments by method, by dentist, by counter (future), by shift (future), per clinic per day. Read-only.
- **E-2 Audit for every payment** — today's HTTP interceptor covers API calls; manual counter recording via `recordManualPayment` goes through the HTTP path → **CONDITIONAL VERIFIED** via interceptor. In-transaction audit (F-04 approved design, enum expansion NOT AUTHORISED) remains a future improvement.
- **E-3 Reconciliation with external records:** POS batch close-out reconciliation and UPI aggregator reconciliation are P2/P3.

---

## 4. Database implications

### 4.1 No new schema required for v1 counter-first

Existing `Invoice` + `Payment` support v1 counter workflows as-is. Two optional additions improve durability:

| Change | Scope | Separately authorised? |
|---|---|---|
| `Payment.idempotency_key String? @unique` | one nullable column + partial unique index | Yes |
| `Receipt` model (separate numbering sequence; one receipt per payment or per invoice) | new model | Yes |
| `payment_method` enum extensions (e.g. `wallet`, `gift_card`) | enum migration | Yes; **not needed for v1** |

### 4.2 Existing schema fitness

- `Payment.method` enum covers v1 methods.
- `Payment.transactionRef` supports POS ARN / UPI tx id / cheque number.
- `Payment.notes` supports free-form.
- `(clinicId, status)` index supports reporting.

### 4.3 Receipt handling — open question for owner

- v1 could reuse the `Invoice` + `Payment` rows and print a receipt from them on the fly (no new table).
- Dedicated `Receipt` model (separate sequence number per clinic, FY-scoped) is cleaner for GST invoice-vs-receipt separation but adds a workstream.
- **No pre-recommendation.** Defer to owner.

---

## 5. API and frontend requirements

### 5.1 API

- `POST /v1/invoices` — already exists.
- `POST /v1/invoices/:id/payments` — already exists (manual payment).
- `GET /v1/reports/daily-collection` — **new** (Layer E-1); read-only.
- Idempotency-key support — **new** on payment POST.
- POS / UPI-aggregator endpoints — **deferred** (P2).

### 5.2 Frontend (apps/web)

- Counter-first UI for recording payment per invoice: method picker + amount + optional reference — existing `apps/web/src/components/billing` likely supports this; needs verification.
- Daily collection report view — new.
- No online patient-portal payment UI for v1.

---

## 6. Security and audit requirements

- **Role-gated payment recording:** only `clinic_admin` / `receptionist` / `dentist` can record counter payments; `assistant` read-only. Existing `@RequirePermission('billing:write')` presumed — verify at Stage 2.
- **Tenant isolation:** `@ClinicId()` enforced.
- **Audit trail:** HTTP interceptor captures `POST /v1/invoices/:id/payments`. Expansion to in-tx audit awaits F-04 enum migration.
- **Idempotency key:** required on payment POSTs to prevent double-charge on network retry.
- **Reconciliation:** daily totals reconciled against physical cash register / POS batch close-out via operator process (not database).
- **PCI considerations:** card details must never be stored. Current schema does not store PAN; `transactionRef` holds non-sensitive ARN. Verify no accidental PII leakage in `gatewayResponse` payload before release.

---

## 7. Provider integration considerations

- **Razorpay:** retained in codebase; secondary role in v1.
- **POS terminals:** no vendor selected. Common Indian POS integrations (Pine Labs, Innoviti, Mswipe) use direct device APIs or batch files. P2 workstream.
- **UPI aggregators (Razorpay UPI QR, PayU, Cashfree):** dynamic QR generation + polling. P2.
- **Cheque clearance bank integration:** P3.

**Provider-independence principle:** `Payment.transactionRef` + `Payment.method` + optional `Payment.gatewayResponse` are generic; any future integration slots into this surface without schema change.

---

## 8. Prioritisation (P0 → P3)

### P0 — must land before v1 counter-first launch

- **P0-1 — F-05-06 fix:** replace `nextInvoiceNumber() COUNT+1` with a safe per-clinic sequence (table or UPDATE-RETURNING counter).
- **P0-2 — F-05-07 fix:** wrap `billing.service.ts::create()` in `$transaction` and lock the appointment row.
- **P0-3 — Idempotency key on `Payment` POST** (Layer B-1).
- Dependencies: F-05-06 + F-05-07 owner approval; Prisma migration for idempotency column.

### P1 — counter payment recording and reconciliation foundations

- **P1-1 — Daily collection report** (Layer E-1).
- **P1-2 — In-transaction audit for manual payments** (gated on F-04 enum expansion; alternatively use `action='update'` + `meta.event_name='billing.payment.manual'` with existing enum values).
- **P1-3 — Receipt handling decision** (reuse Invoice+Payment, or add `Receipt` model).

### P2 — POS and dynamic UPI QR

- **P2-1 — POS terminal integration** (vendor TBD).
- **P2-2 — UPI QR dynamic payment with aggregator polling.**
- **P2-3 — POS batch close-out reconciliation.**

### P3 — online patient portal + advance-booking payments

- **P3-1 — Online patient portal payment page** (customer-facing).
- **P3-2 — Advance online booking payment** (deposit flow).
- **P3-3 — Online refund flow** (ties to F-05-03 refund workstream when that unlocks).

### Implementation sequence

```
P0-1 (F-05-06) ──┬── P0-2 (F-05-07) ──┬── P0-3 (idempotency)
                 │                     │
                 └── enables ──────────┴── P1-1 (daily collection)
                                            P1-2 (audit)
                                            P1-3 (receipt decision)
                                                   │
                                                   └── P2-1/P2-2/P2-3 (POS + UPI QR)
                                                           │
                                                           └── P3-1/P3-2/P3-3 (online)
```

P0 lands first; P1 can proceed in parallel with any chosen P2 workstream; P3 is deferred.

---

## 9. Explicitly deferred functionality

- Online patient portal payment flow (P3-1).
- Advance online booking deposits (P3-2).
- Online refund initiation (held under F-05-03 Gate 2).
- POS hardware vendor selection + integration (P2-1).
- UPI aggregator integration for dynamic QR (P2-2).
- Cheque clearance bank integration (P3).
- `Receipt` model (pending owner decision; may stay deferred if receipts are printed from `Invoice + Payment`).
- `AuditAction` enum expansion to `refund / approve / reject / reverse / reconcile` (F-04 design approved; migration deferred).

---

## 10. Owner decisions required (new)

| ID | Decision | Dependencies |
|---|---|---|
| **PAY-01** | Approve F-05-06 remediation design (per-clinic sequence table or UPDATE-RETURNING counter) | None |
| **PAY-02** | Approve F-05-07 remediation (wrap `create()` in `$transaction` + lock appointment row) | None |
| **PAY-03** | Approve `Payment.idempotency_key` column + partial UNIQUE index | None; separate schema migration |
| **PAY-04** | Approve daily collection report scope + SQL design | PAY-01/02 landed |
| **PAY-05** | Receipt handling — reuse Invoice+Payment, or introduce `Receipt` model | None; policy choice |
| **PAY-06** | Confirm P2/P3 deferral is acceptable for v1 launch | None |

Previously approved and preserved: PR #1 (insurance rejection); F-05-02 (invoice active status predicate); F-05-03 chain (refund workstream, held).

---

## 11. Governance

- No application source, Prisma schema, canonical SQL, enum, column, migration, Razorpay configuration, Prisma client, or database state modified.
- No commit, push, merge, reset, stash, clean, or branch switch.
- No database connection; no production credential inspection; no test execution.
- No owner approval filled.
- Existing approved financial safeguards preserved.
- F-05-03 refund governance **deferred** (PR #1 approved; Gate 2 governance proposals GOV-01/01b/02 remain PENDING).
- Razorpay decisions remain preserved pending architecture review.
- **Stage 2 implementation: NOT AUTHORISED.**
- **PR #4 merge: NOT AUTHORISED.**
- **Gate 4 production adoption: NO-GO.**
- Repository **not production-ready**.

---

## 12. Related documents

- [docs/database/DENTALEASE_DATABASE_INTEGRITY_ASSESSMENT_V1.md](docs/database/DENTALEASE_DATABASE_INTEGRITY_ASSESSMENT_V1.md)
- [docs/database/OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md)
- [docs/database/F05_02_INVOICE_LIFECYCLE_REVIEW.md](docs/database/F05_02_INVOICE_LIFECYCLE_REVIEW.md)
- [docs/database/F05_03_PARTIAL_REFUND_ARCHITECTURE_REVIEW.md](docs/database/F05_03_PARTIAL_REFUND_ARCHITECTURE_REVIEW.md) (held; informational only)
- [docs/database/DENTALEASE_OWN04_F04_APPX_OWNER_DECISION_BRIEF_V1.md](docs/database/DENTALEASE_OWN04_F04_APPX_OWNER_DECISION_BRIEF_V1.md)
