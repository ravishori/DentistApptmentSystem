# F-05-03f — Refund Reservation Semantics — Owner Decision Brief

**Status:** APPROVED — CONDITIONS APPLY (2026-11-29; owner decision only)
**Author:** Claude (independent technical recommendation)
**Project authority:** Ravindra Kumar Shori — Business Owner, Database Architect, DBA, Lead Programmer
**Date:** 2026-11-29
**Depends on:** F-05-03 Option B ✅ APPROVED
**Primary source:** [docs/database/F05_03_GATE2_REMEDIATION_ANALYSIS.md](docs/database/F05_03_GATE2_REMEDIATION_ANALYSIS.md) §5, §10.

Evidence labels: VERIFIED / PARTIALLY VERIFIED / NOT VERIFIED / CONTRADICTED / REQUIRES OWNER DECISION.

---

## 0. Executive summary

When a refund is **approved but not yet successfully processed by Razorpay**, should its amount **reserve** part of the parent payment's refundable balance?

Explicit distinction preserved throughout:
- **Requested amount** — refund in `pending`.
- **Approved amount** — refund in `approved`, awaiting gateway outcome.
- **Reserved amount** — portion of `payment.amount` set aside against future approved/processed refunds (a cached aggregate).
- **Gateway-accepted amount** — Razorpay has acknowledged the request (non-persistent state in our ledger; distinct from "approved" on our side).
- **Successfully refunded amount** — refund in `processed`.

Candidate invariant (DB-level CHECK):
```
successful_refunds + active_reservations <= captured_amount
```

| Option | When reservation locks the amount | Recommended? |
|---|---|---|
| A | On refund **approval** (`pending → approved`) | **Recommended** |
| B | On **gateway submission** (`approved → gateway_submitted`) | — |
| C | On refund **request** (`— → pending`) with approval expiry + release | — |

**Recommendation: Option A.** Reserving on approval closes the concurrency window between two approvals racing to take the same remaining balance, without inflating reservations with requests that may never be approved.

---

## 1. Business problem

Two legitimate concurrent approvals must not collectively exceed the captured amount. A reservation mechanism gives the DB a single row to arbitrate.

Without reservations, two approvals can both read `refunded_amount = 0`, each check their individual amount against `payment.amount`, and both commit. The invariant `Σ processed ≤ amount` would then be violated the moment both webhooks arrive as `processed`.

---

## 2. Current verified implementation

- No reservation column, no reservation concept (NOT IMPLEMENTED).
- `recordRefund` reads `invoice.paidAmount` outside the transaction and mutates it directly — see remediation §5.1.

---

## 3. Mandatory accounting model (shared across options)

New column on `payments` (design only):

- `reserved_refund_amount Decimal(12,2) @default(0)` — currently-reserved amount for approved-but-not-processed refunds.

Invariant:
```
CHECK (refunded_amount >= 0)
CHECK (reserved_refund_amount >= 0)
CHECK (refunded_amount + reserved_refund_amount <= amount)
```

Derived (not stored):
```
available_refundable = amount - refunded_amount - reserved_refund_amount
```

All three options share this schema; they differ only on **when** `reserved_refund_amount` moves.

---

## 4. Alternatives

### 4.1 Option A — Reserve on approval (RECOMMENDED)

State machine effect:

| Transition | `reserved_refund_amount` | `refunded_amount` |
|---|---|---|
| `— → pending` (request) | — | — |
| `pending → approved` | `+= amount` (atomic claim) | — |
| `approved → processed` (webhook) | `-= amount` | `+= amount` |
| `approved → failed` (webhook) | `-= amount` | — |
| `pending → cancelled` (user) | — | — |
| `approved → cancelled` (user, before gateway submission) | `-= amount` | — |

### 4.2 Option B — Reserve on gateway submission

State machine effect:

| Transition | `reserved` | `refunded` |
|---|---|---|
| `— → pending` | — | — |
| `pending → approved` | — | — |
| `approved → gateway_submitted` (new sub-state) | `+= amount` | — |
| `gateway_submitted → processed` | `-= amount` | `+= amount` |
| `gateway_submitted → failed` | `-= amount` | — |

### 4.3 Option C — Reserve on request + approval expiry

State machine effect:

| Transition | `reserved` | `refunded` |
|---|---|---|
| `— → pending` | `+= amount` | — |
| `pending → approved` | — | — |
| `approved → processed` | `-= amount` | `+= amount` |
| `approved → failed` | `-= amount` | — |
| `pending → cancelled` | `-= amount` | — |
| Approval timeout (scheduler) | `-= amount`, status `pending → expired` | — |

Option C requires a scheduler and an `expired` state.

---

## 5. Financial invariant per option

All three options enforce `refunded_amount + reserved_refund_amount ≤ amount` at DB CHECK.

Option B leaves a **race window** between `pending → approved` and `approved → gateway_submitted`: two approvals can both pass policy checks before either submits. Option A closes that window at `pending → approved`.

Option A is strictly safer than Option B for the invariant.
Option C is strictly safer than Option A but at the cost of over-reserving against requests that may be rejected.

---

## 6. Concurrent-request behaviour

Scenario: `payment.amount = 100`, two concurrent approvals of ₹60 each.

- **Option A:** first approve wins via atomic claim (`reserved_refund_amount = 60`); second fails because `60 + 60 > 100`. User sees `InsufficientRefundableAmount` immediately.
- **Option B:** both `pending → approved` succeed (nothing is claimed yet). Only at gateway submission does the second fail. In the meantime, business state is inconsistent — two approvers believe they succeeded.
- **Option C:** two requests at ₹60 each — the second fails at request time (`60 + 60 > 100`). Approval never gets to race.

---

## 7. User-visible remaining refundable balance

- **A:** `available = amount - refunded - reserved`. Excludes `pending` refunds, includes `approved`.
- **B:** `available = amount - refunded - reserved`. Excludes both `pending` and `approved` until gateway submission — potentially misleading for an operator who just approved.
- **C:** `available = amount - refunded - reserved`. Excludes `pending`, `approved` — most conservative.

Option C's view can **block** operators from recording cash refunds because an in-flight request is tying up the reserve. Option A is a middle ground.

---

## 8. Failed and rejected refunds

- **A:** reservation released at `approved → failed`. Clean.
- **B:** reservation released at `gateway_submitted → failed`. Clean.
- **C:** reservation released at any terminal non-processed state. Clean. Must also release on `expired`.

---

## 9. Gateway timeout and retry

- **A:** reservation remains held while gateway status unknown. Reconciliation job (§9 of remediation) confirms eventual state and releases.
- **B:** reservation held similarly from submission onward.
- **C:** reservation held from request onward; longest exposure.

In all cases, a **reconciliation timeout policy** must exist (recommended: 7 days of unknown state → owner-reviewed quarantine; no auto-release past that).

---

## 10. Approval expiry (Option C only)

Required if Option C is approved:
- `approval_expires_at DateTime` column.
- Scheduler job (hourly) transitions expired `pending` rows to `expired`, releases reservation.
- Owner decision: expiry window length (24h? 72h?) — **REQUIRES OWNER DECISION** nested inside Option C.

---

## 11. Reservation release

Summary:
- A: on `failed`, `cancelled` (from approved).
- B: on `failed`, `cancelled` (from gateway_submitted).
- C: on `failed`, `cancelled` (from any pre-processed state), `expired`.

---

## 12. Operational reconciliation

Cached-aggregate reconciliation (§9 of remediation):
```
payments.reserved_refund_amount
  == SUM(refunds.amount WHERE payment_id = P AND status IN (… per option …))
```

- A: `IN ('approved')`
- B: `IN ('gateway_submitted')` (if sub-state is modelled) or uses a transient flag — **less testable**.
- C: `IN ('pending','approved')`

Option A has the cleanest reconciliation query. Option B needs an extra sub-state.

---

## 13. Impact on payment and invoice accounting

Reservation does **not** affect `invoice.paidAmount` or `invoice.status`. Only `processed` refunds do. The reservation is an internal integrity mechanism, not a customer-visible accounting change.

Per F-05-02 interaction: `partially_paid` is still determined by `paid vs total`; approved-not-processed refunds leave the invoice state untouched.

---

## 14. Testing implications

All three options require tests T-C1–T-C8 from the remediation analysis §5.10. Option C adds expiry tests:
- T-C9: approval timeout scheduler releases reservation.
- T-C10: expired refund cannot be approved.

---

## 15. Dependencies

- F-05-03 Option B ✅
- F-05-03e (maker-checker) — doesn't block but informs whether one or two approvers must act within the reservation window.
- F-04 audit contract — audit rows per state transition must include reservation deltas.

---

## 16. Recommendation

**Option A — Reserve on approval.**

Rationale:
- Closes the primary concurrency race (two approvers vs one balance) at the earliest point where business intent is firm.
- Does not over-reserve against unapproved requests (Option C risk).
- Does not under-reserve across the approval→submission gap (Option B risk).
- Cleanest reconciliation query (`status = 'approved'`).
- No scheduler or expiry sub-state needed.
- Compatible with the atomic-claim concurrency mechanism in §5 of the remediation analysis.

Mandatory conditions if Option A is approved:

1. New column `payments.reserved_refund_amount Decimal(12,2) @default(0)` with CHECK constraints per §3.
2. State transitions `pending → approved`, `approved → processed`, `approved → failed`, `approved → cancelled` each perform an atomic claim/release inside the refund `$transaction` (per remediation §5.3 Option B).
3. Reservation never affects `invoice.paidAmount` or `invoice.status`.
4. Reconciliation job verifies `payments.reserved_refund_amount == SUM(refunds.amount WHERE status='approved')` hourly, alerts on mismatch.
5. 7-day limit on unresolved `approved` refunds — past that, owner-review quarantine; no automatic release.
6. Gateway-originated refunds (`source='gateway'`) go directly to `processed` without passing `approved`; no reservation held transiently.
7. Audit log row on every reservation delta.
8. Stage 2 implementation PR must include a concurrency test (T-C3) proving the invariant under adversarial parallelism.

---

## 17. Owner decision record

- Selected option: **A — Reserve on approval**
- Decision status: **APPROVED — CONDITIONS APPLY**
- Approved by: **Ravindra Kumar Shori** (Business Owner, Database Architect, DBA, Lead Programmer)
- Decision date: **2026-11-29**
- Rationale: Closes the primary concurrency race at the earliest firm business intent; cleanest reconciliation query (`status='approved'`); no scheduler/expiry sub-state required; compatible with the F-02 atomic-claim concurrency mechanism.
- Mandatory conditions (as approved):
  1. Additive design requirement: `payments.reserved_refund_amount Decimal(12,2)`.
  2. Maintain invariant `refunded_amount + reserved_refund_amount <= amount`.
  3. `pending → approved` atomically reserves the approved refund amount.
  4. `approved → processed` releases reservation and increases successfully refunded amount **in the same `$transaction`**.
  5. `approved → failed` releases reservation.
  6. `approved → cancelled` releases reservation where cancellation is permitted.
  7. Pending requests do **not** reserve funds.
  8. Reservation must **not** alter invoice `paidAmount` or invoice `status`.
  9. Gateway-originated refunds may transition directly to `processed` under the approved F-05-03c source-specific rules.
  10. Reconcile the reserved aggregate against refunds in `approved` status.
  11. Unresolved gateway outcomes must follow the documented quarantine and owner-review policy; **never release a reservation merely because a timeout elapsed**.
- Approval scope: **owner decision only**. Implementation status: **NOT IMPLEMENTED**. Production adoption: **NOT AUTHORISED**.
- Implementation dependencies: F-05-03 Option B ✅; F-02 atomic-claim mechanism ✅ (design); F-04 audit contract ✅ (design).

Original alternatives and technical analysis in §§ 1–16 are preserved for audit traceability.

---

## 18. Related documents

- [docs/database/F05_03_GATE2_REMEDIATION_ANALYSIS.md](docs/database/F05_03_GATE2_REMEDIATION_ANALYSIS.md)
- [docs/database/F05_03_GATE2_TECHNICAL_VERIFICATION.md](docs/database/F05_03_GATE2_TECHNICAL_VERIFICATION.md)
- [docs/database/F05_03_OWNER_DECISION_BRIEF.md](docs/database/F05_03_OWNER_DECISION_BRIEF.md)
- [docs/database/F05_03e_MAKER_CHECKER_OWNER_DECISION_BRIEF.md](docs/database/F05_03e_MAKER_CHECKER_OWNER_DECISION_BRIEF.md)
