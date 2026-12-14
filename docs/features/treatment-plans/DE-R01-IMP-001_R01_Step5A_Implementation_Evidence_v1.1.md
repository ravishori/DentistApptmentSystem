# DENTALEASE
# R-01 Step 5A – Implementation Evidence, G-9 Closure and Residual-Risk Record

**Document ID:** DE-R01-IMP-001
**Version:** 1.1
**Date:** 13 December 2026
**Status:** Step 5A implemented locally and accepted by the product owner (implementation acceptance only); G-9 closed by the owner with documented residual risks; G-1 and G-8 evidence complete except the items deferred to Steps 5B and 5C (section 9)
**Classification:** Internal – Project Governance Document
**Work package:** DE-R01-TPI-001 (Treatment Plan to Invoice Integration)
**Governing design:** DE-R01-TDS-001 version 1.8 (approved, unchanged by this record) and DE-R01-APR-002 version 0.2 (approved, unchanged)
**Supersedes:** DE-R01-IMP-001 version 1.0 (preserved unchanged in the same folder; this version adds the sections marked "new in 1.1" and corrects the status of the real-deadlock item)

This record is an implementation-evidence companion. It does not amend, supersede or re-approve any design document. Where it differs from a design statement, the approved design stands and the difference is reported to the owner. Evidence tags: [V] verified by an executed test on the local disposable database only; [H] historical; deferred items are marked NOT RUN.

## 1. Approval status (new in 1.1)

| Decision | Status | Basis |
|---|---|---|
| Design baseline (DE-R01-TDS-001 v1.8, DE-R01-APR-002 v0.2) | APPROVED 13 December 2026 | Existing owner approval; unchanged |
| D-26 values (lock_timeout 5000 ms, Prisma maxWait 5000 ms, transaction timeout 20000 ms) | APPROVED, with the six qualifications in section 2 | Owner decision recorded in version 1.0 |
| G-9 | CLOSED by the owner with the residual risks in section 7 | Owner instruction: close G-9 with documented residual production risks |
| Step 5A implementation acceptance | ACCEPTED by the product owner | The owner's instruction of 13 December 2026 in the project session, which refers to the formal acceptance of Step 5A. No separate signed acceptance record exists in the repository; the date is the date of that instruction |

Design approval, implementation acceptance and deferred work are separate. Acceptance of Step 5A does not approve Step 5B or Step 5C, does not authorise any Git operation and is not a production-readiness decision. Production readiness remains NO-GO.

## 2. Owner decision D-26 (final)

Approved for the R-01 cancellation transaction: PostgreSQL `lock_timeout` 5000 ms, Prisma `maxWait` 5000 ms, Prisma transaction `timeout` 20000 ms. Qualifications:

1. SQLSTATE 55P03 maps to HTTP 409 on the cancellation route only; the global classifier is unchanged.
2. Prisma P2028 (connection acquisition or transaction timeout) maps to HTTP 503 `DB_TIMEOUT` through the unchanged global classifier.
3. Cancellation, treatment-item link changes and audit records roll back atomically.
4. No automatic retry of a failed cancellation.
5. The 20-second timeout is not a hard per-statement SQL execution limit (section 6).
6. The settings are scoped to the approved cancellation transaction.

## 3. Implementation summary [V]

| Item | Location |
|---|---|
| Release/hold helper `releaseOrHoldPlanItems`, constants `CANCEL_LOCK_TIMEOUT_MS = 5000`, `CANCEL_TX_OPTIONS = { maxWait: 5000, timeout: 20000 }` | `apps/api/src/modules/billing/invoice-plan-release.ts` |
| Cancel transaction: `SET LOCAL lock_timeout` first, existing updates unchanged, then the helper, then explicit options | `apps/api/src/modules/billing/billing-ledger.service.ts` (`cancelInvoice`) |
| 55P03 and (new in 1.1) 40P01 to 409 `invoice_busy`, on the cancel path only; actor passed for the audit row | `apps/api/src/modules/billing/billing.service.ts` (`cancel`), `billing.controller.ts` |
| `plans:reconcile`: dentist and clinic_admin only; clinical permission; web mirror | `common/guards/permissions.guard.ts`, `common/decorators/permissions.decorator.ts`, `apps/web/src/lib/permissions.ts` |
| New in 1.1: `removeItem` takes the patient row lock (`FOR KEY SHARE`) before the plan lock, matching the canonical order (defect D2, section 5) | `apps/api/src/modules/treatments/treatments.service.ts` |

Release rule as implemented: items are released only when paid is zero, the invoice status is not `refunded`, no refund row exists and no flagged-payment row of any kind exists (D-05, D-18, D-29). Otherwise one `items_held` audit row per plan records every applicable reason. No automatic retry exists in the cancel path. The global error classifier and every unrelated route are unchanged.

## 4. Error handling summary [V]

| Condition | Result | Verified by |
|---|---|---|
| Lock wait over 5 s (SQLSTATE 55P03), cancel route | HTTP 409 `invoice_busy`, retry hint, nothing changed | integration and HTTP tests; held-lock measurement 5,026 to 5,054 ms |
| Real deadlock (SQLSTATE 40P01), cancel route (new in 1.1) | HTTP 409 `invoice_busy`; full rollback; no retry. Prisma reports it as an unknown-request error with the SQLSTATE only in the message text, so both `meta.code` and the message are matched | 6 HTTP tests; real PostgreSQL deadlocks induced in G-1 (section 5) |
| Connection not acquired within `maxWait` or transaction timeout (Prisma P2028) | HTTP 503 `DB_TIMEOUT` via the unchanged global classifier | HTTP test; pool-exhaustion and 20 s timeout measurements |
| Any failure after the release or audit write | entire cancellation rolled back (status, balance, links, audit) | integration test 6 |
| 55P03 or 40P01 on the payment route | not mapped to the cancel-path 409 | HTTP negative controls |

## 5. Gate evidence (new in 1.1) [V, local disposable PostgreSQL 18.6 on port 55432 only]

**G-1 (concurrency)** – `r01-g1-concurrency.int.spec.ts`, 200 iterations per race, 18 of 18 tests passed in 1,105 s.

| Race | Iterations | Result |
|---|---|---|
| X-01 same key, concurrent | 200 | one invoice, one replay each time |
| X-05 / T-13 different keys same items; different batches | 200 each | exactly one invoice for the same items; distinct numbers for different batches |
| X-06 plan invoice vs manual invoice | 200 | both succeed; balance equals the sum of totals |
| X-07 cancel vs plan invoicing | 200 | both orderings seen (192 invoicing first, 8 cancel first); no deadlock; items linked at most once |
| X-08 payment vs cancel | 200 | both orderings seen (178 and 22); no negative balance; one audit row |
| X-09 full refund then cancel, with and without a concurrent duplicate refund | 400 | items stay linked; one `items_held` row |
| X-10 two refunds on one payment | 200 | exactly one applied |
| T-14 invoicing vs item removal and plan completion | 400 | zero PostgreSQL deadlocks |
| X-11 real 40P01 induced on the cancel path | 200 | 175 application-victim responses, all HTTP 409; 25 victims were the test's own transaction; full rollback; retry succeeded |
| X-11 real 40P01 induced on the invoicing path | 200 | 186 application-victim responses, all 409; 14 test-side victims; same-key retry succeeded once |

The first G-1 run (before the fixes) failed on two defects, both now corrected and re-run: D1, a real deadlock on the cancel path returned HTTP 500 (now 409); D2, item removal racing plan invoicing deadlocked (101 of 200 removals returned 500). Root cause of D2: the second update of the plan row inside `removeItem` makes PostgreSQL re-check the plan's foreign key to the patient and take a key-share lock on the patient row after the plan lock, the reverse of the canonical patient-then-plan order used by invoicing and cancellation. A deterministic lock-order test now proves the patient lock is taken first.

**G-6 (cancellation, partial-payment and refund integrity)** – `r01-g6-ledger-characterisation.int.spec.ts`, 19 of 19 passed. Rows 1, 2, 2a, 3, 4, 5, 6, 6b, 7/8 and 9 of design section 11.2 match exact paise values on a 3,540.00 invoice; rows 1, 2, 4, 5, 6 and 7/8 produce identical money to a manual-invoice control; the release step adds only the link update and the audit row. Row 2b is NOT APPLICABLE (needs the unimplemented D-14 workflow).

**G-8 (permissions, ownership, cross-clinic)** – five-role matrices for `plans:invoice` and `plans:reconcile` pass in the API and in the web mirror; cross-clinic and non-owner negatives for plan invoicing and for cancellation pass.

**Regression and typecheck** – database-backed suites (billing, razorpay, refund, payment, treatment-invoicing, tenant and PHI isolation): 27 of 27 suites, 963 passed, 3 skipped (mode-gated, pre-existing), 0 failed. Non-database run of the same areas: 31 of 31 suites, 925 passed, 114 skipped. API and web `tsc --noEmit`: clean.

## 6. G-9 measurements [V]

Harness run once and not kept in the repository. Server PostgreSQL 18.6, `max_connections = 100`. Local, single host, small data: timings are indicative only.

| Test | Observation |
|---|---|
| Cancel behind a held invoice lock | 409 `invoice_busy` after 5,026 to 5,054 ms; nothing changed; retry succeeded |
| Pool of 2 held by two long transactions, then a cancel | Prisma `P2028` after 5,016 ms; HTTP 503 `DB_TIMEOUT`; nothing written |
| Pool of 2, 8 concurrent cancels | 8 of 8 succeeded in 125 ms total |
| One 26 s statement in a transaction with timeout 20 s | `P2028` / 503 surfaced only after 26,023 ms; the write rolled back |
| Fourteen 2 s statements in one transaction | `P2028` / 503 after 20,120 ms with 9 of 14 completed; rolled back |
| 60 cancels on 60 patients | 60 of 60 in 414 ms wall |
| 20 cancels on one patient | 20 of 20 in 148 ms wall; balance returned to 0.00 |
| 12 invoices, payment and cancel started together | 24 of 24 succeeded; all cancelled; items held |

**Documented behaviour (qualification 5).** Prisma's interactive transaction `timeout` (20,000 ms) is not a hard per-statement SQL execution limit. A statement already running is not interrupted: the error was raised only when that statement returned. A lock wait is bounded by `lock_timeout` (5,000 ms), which fires first. A hard bound on a single statement would need a separate PostgreSQL `statement_timeout` decision; none was made and none is implemented.

## 7. Residual risks and limitations (explicitly NOT resolved)

| Risk | Status |
|---|---|
| A long-running single SQL statement can exceed 20 seconds; no `statement_timeout` exists | OPEN |
| Production connection-pooler behaviour (for example pgBouncer in transaction mode) and production pool size | NOT VERIFIED; only a pool of 2 and the default pool were tested |
| Production-scale load and data volume | NOT VERIFIED; all timings are local, single host, small data |
| `FOR KEY SHARE` taken by `removeItem` is verified only against the paths in section 5; other plan-mutating paths that update the plan row twice have not been audited | OPEN, low (plan completion showed zero deadlocks in 200 iterations) |
| Real Razorpay refund and webhook paths | not exercised; existing refund code is unchanged (D-21) |
| Invoice-level cancellation audit event | not part of Step 5A (WI-BILL-AUD-01, Identified – Not Authorised) |

## 8. Deferred checks (NOT RUN, not passed)

| Check | Depends on | Status |
|---|---|---|
| X-09 final step: explicit release of held items after the refund-then-cancel, succeeding exactly once | Step 5C | NOT RUN |
| T-20 reconciliation (link to an existing invoice line) | Step 5B | NOT RUN |
| Row 2b of design section 11.2 (flagged payment resolved) | D-14 workflow | NOT APPLICABLE |

G-1 and G-8 therefore carry these deferred items and are not fully closed until Steps 5C and 5B are delivered and tested.

## 9. Status summary

| Item | Status |
|---|---|
| Step 5A implementation | ACCEPTED by the product owner (section 1) |
| G-9 | CLOSED by the owner with the residual risks in section 7 |
| G-6 | PASS (19 of 19); row 2b not applicable |
| G-1 | PASS for all scenarios run; X-09 explicit-release step deferred to Step 5C |
| G-8 | PASS for Step 5A scope; T-20 deferred to Step 5B |
| Git state | Step 5A changes are uncommitted; nothing is staged or pushed |
| Steps 5C, 5B, frontend, end-to-end browser acceptance | NOT STARTED, not authorised |

Production readiness remains NO-GO.
