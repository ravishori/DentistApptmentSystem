# DENTALEASE
# R-01 Step 5A – Implementation Evidence and G-9 Record

**Document ID:** DE-R01-IMP-001
**Version:** 1.0
**Date:** 13 December 2026
**Status:** Step 5A implemented locally (uncommitted); owner decision D-26 recorded; G-9 evidence collected; acceptance gaps listed in section 8
**Classification:** Internal – Project Governance Document
**Work package:** DE-R01-TPI-001 (Treatment Plan to Invoice Integration)
**Governing design:** DE-R01-TDS-001 version 1.8 (approved, unchanged by this record) and DE-R01-APR-002 version 0.2 (approved, unchanged)

This record is an implementation-evidence companion. It does not amend, supersede or re-approve any design document. Where it differs from a design statement, the approved design stands and the difference is stated.

## 1. Scope of Step 5A

Invoice cancellation release/hold of treatment-plan items (OC-8 Option A, D-29), the `plans:reconcile` permission (D-28), the cancellation-path-only SQLSTATE 55P03 to HTTP 409 mapping (D-30), and explicit transaction options on the cancel transaction (D-26). Steps 5B and 5C are not started and remain unauthorised.

## 2. Owner decision D-26 (final)

The owner approved, for the R-01 cancellation transaction only:

| Setting | Approved value |
|---|---|
| PostgreSQL `lock_timeout` | 5000 ms |
| Prisma `maxWait` | 5000 ms |
| Prisma transaction `timeout` | 20000 ms |

Approved qualifications:

1. The cancellation-only SQLSTATE 55P03 to 409 mapping is preserved.
2. Prisma P2028 returns HTTP 503 for connection acquisition and for transaction timeout, without changing unrelated routes or the global error classifier.
3. Cancellation, treatment-item links and audit records roll back atomically.
4. There are no automatic cancellation retries.
5. Prisma's 20-second transaction timeout is not a hard per-statement SQL execution limit (documented in section 6).
6. The settings are scoped to the approved R-01 cancellation transaction.

Status of D-26 in DE-R01-TDS-001 v1.8 (candidate values subject to G-9) is superseded by this owner decision for the values; the v1.8 text is left unchanged.

## 3. Implementation summary [V]

| Item | Location |
|---|---|
| Release/hold helper `releaseOrHoldPlanItems`, constants `CANCEL_LOCK_TIMEOUT_MS = 5000`, `CANCEL_TX_OPTIONS = { maxWait: 5000, timeout: 20000 }` | `apps/api/src/modules/billing/invoice-plan-release.ts` |
| Cancel transaction: `SET LOCAL lock_timeout` first, existing updates unchanged, then the helper, then explicit options | `apps/api/src/modules/billing/billing-ledger.service.ts` (`cancelInvoice`) |
| 55P03 to 409 `invoice_busy`, on the cancel path only; actor passed for the audit row | `apps/api/src/modules/billing/billing.service.ts` (`cancel`), `billing.controller.ts` |
| `plans:reconcile`: dentist and clinic_admin only; clinical permission; web mirror | `common/guards/permissions.guard.ts`, `common/decorators/permissions.decorator.ts`, `apps/web/src/lib/permissions.ts` |

Release rule as implemented: items are released only when paid is zero, the invoice status is not `refunded`, no refund row exists and no flagged-payment row of any kind exists (D-05, D-18, D-29). Otherwise one `items_held` audit row per plan records every applicable reason (`refunded_invoice`, `payment_held`, `unresolved_flagged_payment`). No money is read or written by the helper; the existing cancel arithmetic is unchanged. A manual invoice with no linked item takes no additional lock and writes no audit row.

No automatic retry exists in the cancel path (tested: one ledger call per request on 55P03 and on P2028). The global error classifier and every unrelated route are unchanged; negative controls prove the payment route does not receive the cancel-path 409.

## 4. Test evidence [V, local disposable database only]

Environment: PostgreSQL 18.6, `127.0.0.1:55432`, throwaway databases created and dropped by `npm run test:api:db`; port 5432 never contacted.

| Run | Result |
|---|---|
| Full API jest, no database | 123 suites passed; 3,260 tests passed; 655 skipped |
| Full database-backed run (`npm run test:api:db`) | 27 of 27 suites; 813 passed, 3 skipped (billing-ledger.int, mode-gated) |
| `treatment-invoice-cancel.int.spec.ts` | 11 scenarios passed on three consecutive runs: unpaid release and re-invoice; partial payment; flagged payment with paid 0; status `refunded`; refund row on a `sent` invoice; forced rollback after audit; three concurrent cancels; held lock beyond 5 s; cross-clinic 404; paid invoice rejected; 40-item concurrent cancels |
| `billing-cancel-lock-timeout.http.spec.ts` | 9 tests: 55P03 to 409 through the real controller, real filter and real `BillingService.cancel`; P2028 to 503; one ledger call per request; classifier and payment-route negative controls |
| `invoice-plan-release.spec.ts` | decision matrix, unchanged arithmetic, lock order, explicit options |
| Regression after G-9 exercise | database suites for billing, razorpay, refund, payment and treatment-invoicing: 23 of 23 suites, 632 passed, 3 skipped; no-database billing and treatments: 27 of 27 suites, 851 passed, 89 skipped |
| Typechecks | API `tsc --noEmit` clean; web `tsc --noEmit` clean |

## 5. G-9 measurements [V]

Harness: a temporary integration spec, run once and not kept in the repository. Server PostgreSQL 18.6, `max_connections = 100`. Local, single host, small data: timings are indicative only.

| Test | Observation |
|---|---|
| E2b: cancel behind a held invoice lock | 409 `invoice_busy` after 5,048 to 5,054 ms; nothing changed; retry succeeded |
| E1: pool of 2 held by two long transactions, then a cancel | Failed after 5,016 ms with Prisma `P2028` ("Unable to start a transaction in the given time"); classified HTTP 503 `DB_TIMEOUT`; nothing written; succeeded when the pool was free |
| E1b: pool of 2, 8 concurrent cancels | 8 of 8 succeeded in 125 ms total |
| E2: one 26 s statement in a transaction with timeout 20 s | `P2028` / 503 surfaced after 26,023 ms; the write rolled back; no query still running 8 s later |
| E2c: fourteen 2 s statements in one transaction | `P2028` / 503 after 20,120 ms with 9 of 14 completed; the write rolled back |
| E3a: 60 cancels, 60 patients | 60 of 60 in 414 ms wall; median 380 ms; maximum 414 ms |
| E3b: 20 cancels, one patient | 20 of 20 in 148 ms wall; maximum 147 ms; patient outstanding returned to 0.00 |
| E3c: 12 invoices, payment and cancel started together | 24 of 24 succeeded; all cancelled; items held (payment applied first in every case); no lock timeouts |
| Test 11 (spec): 11 concurrent cancels including one with 40 linked items | slowest 324 ms |

## 6. Documented behaviour of the transaction timeout (qualification 5)

Prisma's interactive transaction `timeout` (20,000 ms) is **not a hard per-statement SQL execution limit.** E2 shows that a single statement already running is not interrupted: the error was raised only when that statement returned, after 26,023 ms, although the timeout was 20,000 ms. The timeout is enforced between statements (E2c: cut at 20,120 ms). The transaction was rolled back in both cases and no server query remained afterwards.

Consequences recorded for the cancellation transaction:

- A lock wait is bounded by `lock_timeout` (5,000 ms), which fires first (E2b), so the 20-second timeout is not reached on a lock wait.
- The cancel transaction runs a small fixed number of short statements (observed 0.1 to 0.4 s each end to end), so the 20-second timeout is a backstop against many sequential statements, not a bound on one slow statement.
- A hard bound on a single statement would require a separate PostgreSQL `statement_timeout` decision. None was made and none is implemented.

## 7. Error handling summary

| Condition | Result | Verified by |
|---|---|---|
| Lock wait over 5 s (SQLSTATE 55P03), cancel route | HTTP 409, `invoice_busy`, retry hint, nothing changed | integration and HTTP tests |
| Connection not acquired within `maxWait` or transaction timeout (Prisma P2028) | HTTP 503 `DB_TIMEOUT` via the unchanged global classifier | HTTP test and E1, E2, E2c |
| Deadlock (40P01) | existing global mapping, unchanged | not exercised in this step |
| Any failure after the release or audit write | entire cancellation rolled back (status, balance, links, audit) | integration test 6 |
| 55P03 on the payment route | not mapped to the cancel-path 409 | HTTP negative control |

## 8. Acceptance status and remaining gaps

| Item | Status |
|---|---|
| D-26 values | **APPROVED by the owner** (5000 / 5000 / 20000) with the six qualifications above |
| G-9 evidence | **COLLECTED** (sections 4 and 5). Owner closure of G-9 is the owner's act; this record does not close it |
| Real deadlock (40P01) on the cancel path | NOT VERIFIED |
| Pooler (for example pgBouncer in transaction mode) and production pool size | NOT VERIFIED; only a pool of 2 and the default pool were tested |
| Cancel-first race under concurrent payment | covered by the earlier integration scenarios; the E3c run always applied the payment first |
| Invoice-level cancellation audit event | not part of Step 5A (WI-BILL-AUD-01, Identified – Not Authorised) |
| Real Razorpay refund and webhook paths | not exercised; existing refund code is unchanged (D-21) |
| Git state | Step 5A changes are uncommitted; nothing is staged or pushed |
| Steps 5C, 5B, frontend, end-to-end browser acceptance | NOT STARTED, not authorised |

Production readiness remains NO-GO.
