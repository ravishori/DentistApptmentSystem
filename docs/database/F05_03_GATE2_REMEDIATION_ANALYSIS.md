# F-05-03 — Gate 2 Remediation Analysis

**Assignment:** DENTALEASE-G2-REMEDIATION-01
**Mode:** Read-only inspection + documentation
**Branch:** `db/r01-r02-prep` (unchanged)
**Date:** 2026-11-29
**Reviewer:** Claude (independent)
**Implementation authorisation:** NOT GRANTED

Evidence labels: **VERIFIED** / **PARTIALLY VERIFIED** / **NOT VERIFIED** / **CONTRADICTED** / **REQUIRES OWNER DECISION**.
Severity: **CRITICAL** / **HIGH** / **MEDIUM** / **LOW** / **INFORMATIONAL**.

---

## 1. Executive summary

- **F-01** — CONTRADICTED and **resolved as a design-work premise.** `payment_method` enum includes `razorpay` in both canonical SQL and Prisma. F-05-03b's approved migration has no work to do. Recommend formal applicability clarification for owner review (not silent rewrite).
- **F-02** — CRITICAL — Complete concurrency-safe refund reservation design produced in §5. Recommends **Option B (atomic conditional claim on `payments.refunded_amount` and `payments.reserved_refund_amount`)** inside a `$transaction` with `SELECT … FOR UPDATE` on the parent payment row, plus a monotonic `refunds.last_event_at` guard.
- **F-03** — VERIFIED — `refund.failed` branch at [razorpay-webhook.service.ts:76–78](apps/api/src/modules/billing/razorpay/razorpay-webhook.service.ts:76) is a log-only no-op; functional acceptance checklist produced in §6.
- **F-04** — VERIFIED — `recordRefund` does not write `audit_logs`; the `AuditAction` enum ([schema.prisma:245](database/schema.prisma:245)) is limited to seven values. Audit contract produced in §7; a Stage 2 audit-action expansion may be required (PARTIALLY VERIFIED).

Two new owner decisions prepared as separate briefs:
- **F-05-03e** — Maker-checker policy for refunds (recommend **Option B** — configurable clinic-level policy).
- **F-05-03f** — Reservation semantics for approved refunds (recommend **Option A** — reserve on approval).

Revised Gate 2 recommendation: **CONDITIONAL PASS** (unchanged). Blockers reduce from four to **two** (F-02 and F-04 remain gating; F-01 and F-03 move from blocker to documentation-correction only). Owner approval of F-05-03e and F-05-03f is required before Gate 2 can be upgraded to PASS.

---

## 2. Repository and inspection state

- Repository root: `D:\ravishori\DentistAptSystem`.
- Branch: `db/r01-r02-prep`. No switch, reset, stash, commit, push, or merge.
- Untracked (preserved): `database/# PPMS Clinical Business Requiremen.txt`, `database/proposals/reconciliation/`, `docs/database/`.
- No database connection. No production credential inspection. No Razorpay configuration touched.

### Files inspected (this remediation pass)

Schema:
- [database/schema.sql](database/schema.sql) — enums L93–118 (verified payment_method contains razorpay at L104).
- [database/schema.prisma](database/schema.prisma) — `UserRole` L39–47, `AuditAction` L245–255, Invoice L752–805, Payment L820–870, AuditLog L1251–1269, PaymentMethod L143–153.

Application:
- [apps/api/src/modules/billing/razorpay/razorpay.service.ts](apps/api/src/modules/billing/razorpay/razorpay.service.ts) — `recordRefund` L336–420.
- [apps/api/src/modules/billing/razorpay/razorpay-webhook.service.ts](apps/api/src/modules/billing/razorpay/razorpay-webhook.service.ts) — dispatcher L45–83; `refund.processed` L210–231; `refund.failed` log-only L76–78; `isAuthentic` L41–43; `process` L45–83.

Tests inspected (not executed):
- `razorpay-idempotency.int.spec.ts` (78L), `razorpay-webhook.int.spec.ts` (137L), `razorpay-webhook.spec.ts` (131L), `razorpay-security.spec.ts` (206L).

Prior documentation:
- `F05_03_GATE2_TECHNICAL_VERIFICATION.md`, `F05_03_PARTIAL_REFUND_ARCHITECTURE_REVIEW.md`, `F05_03_OWNER_DECISION_BRIEF.md`, `OWNER_DECISION_REGISTER.md`.

---

## 3. F-01 — Payment method enum discrepancy — resolution

### Verified facts

| # | Fact | Evidence |
|---|---|---|
| 1 | SQL enum contains `razorpay` | [database/schema.sql:104](database/schema.sql:104) — first enum value |
| 2 | Prisma enum contains `razorpay` | [database/schema.prisma:144](database/schema.prisma:144) |
| 3 | Values are order-aligned and `@@map("payment_method")` matches | [database/schema.prisma:152](database/schema.prisma:152) |
| 4 | Application uses the value consistently | [razorpay.service.ts:388](apps/api/src/modules/billing/razorpay/razorpay.service.ts:388) writes `method: 'razorpay'` |
| 5 | Generated Prisma client reference | NOT VERIFIED directly; follows automatically from the Prisma enum, barring a stale generated client. Design-time only. |

### Remaining discrepancy

None in the committed repository. The prior "INSUFFICIENT EVIDENCE" classification in `F05_03_PARTIAL_REFUND_ARCHITECTURE_REVIEW.md` §14 and `F05_03_OWNER_DECISION_BRIEF.md` §4 was founded on a truncated grep that elided the first enum value.

### Migration necessity

| Statement | Status |
|---|---|
| A separate migration to add `razorpay` to `payment_method` is required | CONTRADICTED |
| F-05-03b's mandatory conditions (reconciliation discipline across SQL, Prisma, code, client) remain useful governance | VERIFIED |
| F-05-03b's specific migration has any work to do | NO |

### Recommendation

Prepare a one-paragraph applicability clarification for **separate owner review**, stating that:

1. The discrepancy premise is withdrawn.
2. F-05-03b stands as approved **governance discipline** (SQL/Prisma/code reconciliation before any enum change), but the particular migration it anticipated **has no work to do**.
3. The approval record in `OWNER_DECISION_REGISTER.md` and `F05_03_OWNER_DECISION_BRIEF.md` should be amended by owner action (not by this analysis) with status **MODIFIED — NO ACTION REQUIRED (premise withdrawn)**.

This analysis does **not** modify those approval records.

Severity: **HIGH** (documentation correctness). Disposition: **documentation correction only**; no implementation work.

---

## 4. F-03 — `refund.failed` branch — current state and functional acceptance checklist

### Current implementation (VERIFIED)

[razorpay-webhook.service.ts:45–83](apps/api/src/modules/billing/razorpay/razorpay-webhook.service.ts:45):

| Check | Result | Evidence |
|---|---|---|
| Signature validated | ✅ for every event (L47) | `verifyWebhookSignature(rawBody, signature)` |
| Known event dispatch | ✅ `refund.failed` is listed | `type RazorpayEvent` L29; dispatcher case L76 |
| Refund identified | ❌ ids extracted into log message only | L77: `payload.payload?.refund?.entity?.id` |
| Payment matched | ❌ no lookup | — |
| Refund state updated | ❌ no DB write | — |
| Failure reason retained | ❌ only logged | — |
| Duplicate processing prevented | ❌ no idempotency | — |
| Stale events rejected | ❌ no event-order guard | — |
| Reservations released/adjusted | ❌ no reservation concept today | — |
| Audit history preserved | ❌ no `audit_logs` write | — |
| Safe retry supported | ❌ nothing persisted | — |
| Reconciliation triggered | ❌ not implemented | — |

Rank: the branch satisfies levels 1–3 of the Gate 2 brief's 7-level ladder (branch exists; event received; signature validated at dispatcher). Levels 4–7 (refund matched, state persisted, reservation adjusted, audit + reconciliation) are not implemented.

### Functional acceptance checklist (future Stage 2 PR must satisfy all)

1. Signature validated (already present at dispatcher level — preserve).
2. Event deduplicated via `webhook_events (provider, event_id) UNIQUE` INSERT-before-dispatch — see §8.
3. Refund located by `razorpay_refund_id`.
4. If refund not found → write quarantine row (not silent drop).
5. Enforce monotonic state: reject if `event.created_at < refund.last_event_at`.
6. Transition rule: only `approved → failed` or `pending → failed` permitted. Never `processed → failed`.
7. Persist `failure_code`, `failure_reason`, gateway payload (sensitive fields redacted) inside `$transaction`.
8. Release any `reserved_refund_amount` on the parent payment inside the same `$transaction` (depends on F-05-03f).
9. Insert `audit_logs` row inside the same `$transaction`.
10. Emit `payment.refund.failed` application event after commit (for notifications / dashboards).
11. Metrics counter increments; alert routing policy documented.
12. Integration test: `refund.failed` for an unknown refund id → quarantine row written, no state change.
13. Concurrency test: concurrent `refund.failed` and `refund.processed` for the same refund id → one wins by monotonic guard.

F-05-03d Option 1 approval is **preserved**. No handler implemented here.

Severity: **HIGH** (documentation correctness + Stage 2 scope item).

---

## 5. F-02 — Cumulative refund concurrency protection (design)

### 5.1 Verified source-level race windows

[razorpay.service.ts:336–420](apps/api/src/modules/billing/razorpay/razorpay.service.ts:336):

| Line range | Operation | Race window |
|---|---|---|
| L344–351 | Read `originalPayment` | Outside `$transaction`; stale by commit |
| L353–356 | Validate amount vs `originalPayment.amount` only | Does not consider prior refunds (today's code has no cumulative view) |
| L358–363 | Non-transactional idempotency pre-check | Two concurrent **distinct** refund ids pass this |
| L365–367 | Read `invoice` | Outside `$transaction`; last-writer-wins on `paidAmount` |
| L369–370 | `newPaid = …` computed outside `$transaction` | Read-outside-write |
| L372–406 | `$transaction([create, update, maybeUpdate])` | Three writes; **no row locks**, no isolation hint |
| L407–412 | P2002 catch | Catches same-id replay only; not cumulative over-refund |

### 5.2 Mandatory accounting model

Columns required on `payments` (names illustrative; owner-approved design-only):

- `amount` — captured amount (already present, `Decimal(12,2)`).
- `refunded_amount` — successfully completed refunds. Initialised 0; monotonic non-decreasing except on T8 reversal.
- `reserved_refund_amount` — approved-but-not-processed refunds **if F-05-03f Option A or C is approved**.
- Derived `available_refundable = amount - refunded_amount - reserved_refund_amount`.

Invariant (DB-level CHECK):
```
refunded_amount >= 0
AND reserved_refund_amount >= 0
AND refunded_amount + reserved_refund_amount <= amount
```

Ledger invariant (job-reconciled, not DB-enforced):
```
payments.refunded_amount
  == SUM(refunds.amount WHERE payment_id = P AND status = 'processed')
payments.reserved_refund_amount
  == SUM(refunds.amount WHERE payment_id = P AND status IN ('pending','approved'))
```

### 5.3 Concurrency strategy comparison

| Option | Mechanism | Strength | Deadlock risk | Prisma support | Pick |
|---|---|---|---|---|---|
| A — Row lock on `payments` | `SELECT … FOR UPDATE WHERE id = :P` inside `$transaction` | Strong per-payment serialisation | Yes (ordered acquisition required) | `prisma.$queryRaw` or `$executeRaw` in a `$transaction` | Secondary |
| **B — Atomic conditional claim** | `UPDATE payments SET reserved_refund_amount = reserved_refund_amount + :x, refunded_amount = refunded_amount + :y WHERE id = :P AND refunded_amount + reserved_refund_amount + :x + :y <= amount` + check `affectedRows == 1` | **Strongest** — DB arbitrates CAS; no lock escalation | None — single UPDATE | Native `updateMany` + count check | **Primary** |
| C — Advisory lock | `pg_advisory_xact_lock(hashtext(payment_id::text))` | Strong, portable | Low (lock is held to tx end) | `$executeRaw` | Fallback |
| D — CHECK only | `refunded_amount ≤ amount` | **Weak** alone — insufficient, catches overflow after-the-fact | — | Prisma CHECK via migration SQL | Belt only |

**Recommendation: Option B (atomic conditional claim) as primary, backed by CHECK (Option D) as defence-in-depth.** Option A is acceptable if the implementation team prefers explicit row locks. Option C is kept as a cross-cutting fallback.

### 5.4 Transaction boundary

Inside a single `prisma.$transaction(async tx => { … }, { isolationLevel: 'ReadCommitted' })`:

1. Idempotency insert on `webhook_events` (unique on provider+event_id) — if conflict, abort with no error (idempotent no-op).
2. Insert `refunds` row (status `pending` or `processed` per `source`).
3. Atomic claim on `payments` via UPDATE (§5.3 Option B). Verify `affectedRows === 1`; otherwise throw `InsufficientRefundableAmount`.
4. Recompute and update `invoice.paidAmount`, `invoice.balanceAmount`, `invoice.status` (from a fresh `SELECT … FOR UPDATE` inside the same tx, or via another atomic claim).
5. Update `patient.outstandingBalance` (atomic increment).
6. Insert `audit_logs` row.
7. On commit, emit application event (`payment.refunded` / `payment.refund.failed`) for listeners.

### 5.5 Locking and ordering strategy

- Lock order: `payments.id ASC` then `invoices.id ASC` then `patients.id ASC`.
- All transactions that touch a (payment, invoice, patient) triple MUST acquire in that order.
- Document this in Stage 2 service-code comments.

### 5.6 Reservation accounting formula

Depends on F-05-03f (owner decision, see brief).

If F-05-03f Option A (reserve on approval):
- `request` → `pending` → inserts refund row; **no** reservation yet.
- `approve` → `approved` → attempts atomic claim on `reserved_refund_amount`. On success, refund `status = approved`.
- `gateway_submit` → no state change on refund.
- `refund.processed` webhook → atomic swap: `reserved_refund_amount -= amount`, `refunded_amount += amount`. Status `approved → processed`.
- `refund.failed` webhook → atomic release: `reserved_refund_amount -= amount`. Status `approved → failed`.
- `cancel` (user) → atomic release: same as failed. Only legal from `pending` or `approved`.

If F-05-03f Option B (reserve on gateway submission) or Option C (reserve on request) the T-moments shift; the underlying atomic-claim pattern is identical.

### 5.7 Failure and retry behaviour

- `refund.failed`: see §4 checklist.
- Retry: **create a new refund row** (new `id`, new eventual `razorpay_refund_id`) referencing the same `payment_id`. **Never mutate the failed row's status back**.
- Gateway timeout at submission: treat as `approved` (reservation held); reconciliation job (§9) reconciles status when webhook or reconciliation fetch confirms outcome.
- Approval expiry (if F-05-03f Option C approved): a background job releases `reserved_refund_amount` after a configurable window, inserting an `audit_logs` entry.

### 5.8 Deadlock prevention

- Fixed acquisition order (§5.5).
- Short transactions (no network calls inside `$transaction`).
- Serialisation-failure retry with exponential backoff (max 3 attempts), surfaced as 409 Conflict at API layer.

### 5.9 Reconciliation requirements

See §9.

### 5.10 Future test matrix (concurrency-focused)

- T-C1 Two concurrent `pending` refund requests, each 60% of amount → one succeeds (`pending`), one rejected at approval step by atomic-claim failure.
- T-C2 Two concurrent `approve` calls for distinct refunds whose totals ≤ 100% → both succeed.
- T-C3 Two concurrent `approve` calls whose combined reserved+refunded would exceed `amount` → one succeeds, one fails with `InsufficientRefundableAmount`.
- T-C4 Approve + concurrent `refund.processed` for different refund on same payment → both succeed, invariants hold.
- T-C5 Duplicate `refund.processed` for same `event_id` → one write (webhook_events gate).
- T-C6 Out-of-order: `refund.failed` with `event.created_at < refund.last_event_at` → rejected as stale.
- T-C7 Deadlock scenario: two sessions touching two payments on same invoice in reversed order → ordered acquisition prevents cycle.
- T-C8 Serialisation retry: forced `40001` → retry succeeds within policy.

Severity: **CRITICAL** — this gap, unspecified, would be carried into Stage 2.

---

## 6. F-04 — Refund audit contract

### 6.1 Current state (VERIFIED)

- [AuditLog](database/schema.prisma:1251): `id BigInt`, `clinicId UUID?`, `userId UUID?`, `action AuditAction`, `entityType String`, `entityId UUID?`, `oldData Json?`, `newData Json?`, `ipAddress String?`, `userAgent String?`, `meta Json?`, `occurredAt`.
- [AuditAction enum](database/schema.prisma:245): `create | update | delete | login | logout | payment | export`. **No `approve`, no `refund`, no `reconcile`, no `reverse`.**
- `recordRefund` does **not** write to `audit_logs` today.

### 6.2 Fit assessment

| Requirement | Supported today? |
|---|---|
| Append-only semantics | Yes — only INSERT path used (no delete/update of audit rows) |
| Per-tenant isolation | Yes — `clinicId` column |
| Rich payload for oldData/newData | Yes — Json fields |
| Actor identification (user) | Yes — `userId` |
| Actor type (webhook/system vs user) | PARTIAL — not modelled explicitly; conventionally `userId IS NULL` → system |
| Correlation / idempotency key | Via `meta` Json; not first-class |
| Transactional consistency | Possible — insert within the same `$transaction` |
| Action enum coverage for refund lifecycle | **INSUFFICIENT** — need `approve`, `reject`, `reverse`, `reconcile`, `refund` at minimum |

### 6.3 Required refund audit events (matrix)

| Event | Trigger | Writer | Required `meta` fields |
|---|---|---|---|
| refund.requested | API `POST /refunds` | user | source, requested_amount, reason, correlation_id |
| refund.approved | API `POST /refunds/:id/approve` | user (approver) | approver_id, approval_timestamp |
| refund.rejected | API `POST /refunds/:id/reject` | user | reason |
| refund.cancelled | API `POST /refunds/:id/cancel` | user | reason |
| refund.gateway_submitted | internal outbound call | system | gateway_request_id |
| refund.gateway_accepted | gateway sync response OK | system | gateway_refund_id (rfnd_*) |
| refund.processed | webhook `refund.processed` | system | event_id, event_at, gateway_refund_id |
| refund.failed | webhook `refund.failed` | system | event_id, failure_code, failure_reason |
| refund.retried | API | user | previous_refund_id |
| refund.reversed | webhook or API (gateway reversal / chargeback) | system or user | event_id, reason |
| refund.reconciled.auto | daily reconciliation job | system | job_run_id, discrepancies |
| refund.reconciled.manual | operator action | user | notes |

### 6.4 Required audit attributes per row

- `clinicId` — mandatory.
- `userId` — present for user actions; NULL for system / webhook actions.
- `action` — one of the expanded `AuditAction` values (see §6.5).
- `entityType` — `"refund"`.
- `entityId` — refund UUID.
- `oldData` — refund row snapshot before mutation (may be NULL for create).
- `newData` — refund row snapshot after mutation.
- `meta` — event-specific fields from the matrix above, plus `source ∈ {manual, gateway, backfill}`, `correlation_id`, `event_id` (for webhook-triggered rows).
- `occurredAt` — timestamp from `@default(now())`.
- Sensitive gateway payload fields **must be redacted** before storing in `meta` or `newData.gatewayResponse`.

### 6.5 AuditAction enum expansion — recommended

Required values to add (owner-approved via a separate decision, not here):
- `approve`
- `reject`
- `reverse`
- `reconcile`
- `refund` (distinct from the existing `payment` value)

Alternatively, reuse existing `update` / `create` / `delete` and encode fine-grained event type into `meta.event_name`. This is less discoverable but requires no schema change.

**Recommendation:** add the five values. Enum widening is low-risk (see F-05-03b's governance discipline — now purely useful here, not originally for its stated purpose).

### 6.6 Transactional consistency

- `audit_logs` INSERT must occur inside the same `$transaction` as the refund-state mutation and the atomic claim on `payments`.
- If any step fails, audit row rolls back along with state — correct.
- Duplicate-audit prevention: each row is implicitly unique by auto-id; event-level dedup is enforced upstream at `webhook_events`.

### 6.7 Retention and access controls

- Retention: indefinite (financial audit).
- Access: dedicated role (`super_admin` only) for read; no write path beyond the transactional INSERT.
- Export: restricted; use the existing `export` audit action to record that an export occurred.

Severity: **HIGH** — this is a Gate-3 contract the Stage 2 PR must implement.

---

## 7. F-01 remediation summary (for completeness)

See §3. Disposition: documentation correction recommended for separate owner review; no implementation work.

---

## 8. Webhook event idempotency design (shared with F-03)

Proposed `webhook_events` table — **design only, no migration**:

```
webhook_events
  id                  BigInt       PK, autoincrement
  provider            String       e.g. 'razorpay'
  event_id            String       gateway's event id
  event_type          String       e.g. 'refund.processed'
  event_at            DateTime     gateway's event timestamp
  received_at         DateTime     default now()
  signature_valid     Boolean
  status              Enum         pending | processing | processed | failed | quarantined
  retry_count         Int          default 0
  correlation_id      String?      refund_id or payment_id
  entity_type         String?      'refund' | 'payment' | …
  entity_id           String?      UUID
  failure_code        String?
  failure_reason      String?
  payload_ref         String?      storage key for full payload (do not inline sensitive data)
  created_at, updated_at

  UNIQUE (provider, event_id)
  INDEX  (provider, event_type, event_at)
  INDEX  (correlation_id)
  INDEX  (status, received_at)
```

**Flow:**
1. Receive webhook; verify HMAC; on failure, record a row with `signature_valid=false, status=quarantined` and return 200 (to avoid gateway retry storm).
2. INSERT `webhook_events` with `(provider, event_id)` — unique. On conflict, read existing row, return 200 (idempotent replay).
3. Dispatch handler. On success, UPDATE status → `processed`.
4. On handler failure, UPDATE status → `failed`, `retry_count += 1`; let gateway retry naturally.
5. Out-of-order protection: handlers compare `event_at` against target entity's `last_event_at`.

**Why `razorpay_refund_id @unique` alone is insufficient:** it deduplicates refunds, not events. Two different events (`refund.processed` and a later `refund.failed`) against the same refund are distinct rows at the gateway; the refund-id unique constraint does not deduplicate them, nor prevent stale-event replay.

Severity: **MEDIUM** — required for F-03 handler correctness.

---

## 9. Reconciliation design

### 9.1 Internal reconciliation jobs

| Job | Frequency | Matching keys | Action on mismatch |
|---|---|---|---|
| R-INT-1 Payment aggregate ↔ refund ledger | Hourly | `payments.refunded_amount` vs `SUM(refunds.amount WHERE status='processed')`; `payments.reserved_refund_amount` vs `SUM(refunds.amount WHERE status IN ('pending','approved'))` | Alert, write `audit_logs.action=reconcile` row, hold writes to affected payment |
| R-INT-2 Invoice balance ↔ payments/refunds | Hourly | `invoices.paidAmount` vs `Σ payments.amount − Σ processed refunds` | Alert; do **not** auto-recompute without human review |
| R-INT-3 Legacy negatives ↔ shadow refunds (pre-cutover) | Daily, pre-cutover window | count + sum per `(clinic_id, invoice_id)` | Block cutover if any variance beyond paisa |

### 9.2 Gateway reconciliation

| Job | Frequency | Matching keys | Action on mismatch |
|---|---|---|---|
| R-GW-1 Razorpay refunds list ↔ ledger | Daily | `razorpay_refund_id` | Missing in ledger → create `webhook_events` row with `status=quarantined`, NOT silent import |
| R-GW-2 Missing webhook events | Daily | — | Alert; replay via API fetch into webhook_events |
| R-GW-3 Amount mismatch | Daily | refund id + amount | Quarantine; owner review |
| R-GW-4 Gateway refund with no local payment | Daily | payment id | Quarantine; owner review |

### 9.3 Quarantine process

- A dedicated `refund_quarantine` design (owner decision later; not Stage 2 scope) OR reuse `webhook_events.status='quarantined'`.
- Manual review: `clinic_admin` or `super_admin` role.
- Audit: every quarantine action logged via `audit_logs`.
- Recovery: only owner-approved manual action; no automated unquarantine.

### 9.4 Alerting

- Threshold alerts: any discrepancy > ₹0.01 paisa.
- Channel: operator email + on-call pager (pattern tbd by ops).

Severity: **MEDIUM** — required for Gate 2 PASS.

---

## 10. Dependencies summary

| Dependency | Status | Gate 3 impact |
|---|---|---|
| F-05-02 | ✅ APPROVED | Interaction verified (§G2-08 of prior report) |
| F-05-04 | PENDING | Non-blocking for refund design |
| F-05-06 | PENDING | Non-blocking |
| F-05-07 | PENDING | Non-blocking; refund path has its own locking (§5) |
| F-05-03e Maker-checker | **REQUIRES OWNER DECISION** | Blocks Stage 2 design sign-off |
| F-05-03f Reservation semantics | **REQUIRES OWNER DECISION** | Blocks Stage 2 design sign-off |
| AuditAction enum expansion | Follow-on (see §6.5) | Depends on §6 contract |
| `webhook_events` table design | Follow-on (see §8) | Depends on F-03 fix |

---

## 10a. Owner approvals recorded on 2026-11-29

Four decisions from this analysis have been **formally approved as design-only (Gate 2 design); implementation remains NOT AUTHORISED**:

| Decision | Approved option | Status | Authoritative record |
|---|---|---|---|
| F-02 | Option B — Atomic conditional claim | **APPROVED — CONDITIONS APPLY** | [OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md) Appendix §F-02 |
| F-04 | Documented audit contract + AuditAction enum expansion | **APPROVED — CONDITIONS APPLY** | [OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md) Appendix §F-04 |
| F-05-03e | Option B — Configurable clinic-level maker-checker | **APPROVED — CONDITIONS APPLY** | [F05_03e_MAKER_CHECKER_OWNER_DECISION_BRIEF.md](docs/database/F05_03e_MAKER_CHECKER_OWNER_DECISION_BRIEF.md) §17 |
| F-05-03f | Option A — Reserve on approval | **APPROVED — CONDITIONS APPLY** | [F05_03f_REFUND_RESERVATION_OWNER_DECISION_BRIEF.md](docs/database/F05_03f_REFUND_RESERVATION_OWNER_DECISION_BRIEF.md) §17 |

Approver on all four: **Ravindra Kumar Shori**. Approval date: **2026-11-29**.

Approval scope is **Gate 2 design only**. No code, schema, enum, column, or migration is implemented, and no production adoption is authorised. Gates 3 (implementation + tests) and 4 (production) remain NOT AUTHORISED.

Internal consistency: the F-02 atomic-claim design, F-04 audit contract, F-05-03e maker-checker policy, and F-05-03f reservation semantics are mutually compatible — the F-02 mechanism is the enforcement surface for the F-05-03f reservation invariant, every F-05-03e approval and every F-02 claim writes an F-04 audit row inside the same `$transaction`, and all webhook-originated refunds (F-05-03c `source='gateway'`) bypass both maker-checker and the `pending → approved` reservation step by transitioning directly to `processed` with `reserved_refund_amount` untouched.

Pending documentation corrections (NOT approvals): **F-01** (F-05-03b applicability clarification) and **F-03** (`refund.failed` factual correction) remain for separate owner review.

---

## 11. Revised Gate 2 blockers

**Before remediation:** F-01, F-02, F-03, F-04.

**After this remediation analysis AND the 2026-11-29 owner approvals (§10a):**
- F-01 — documentation correction **pending separate owner review**; not a Stage 2 technical blocker.
- F-02 — **Gate 2 design APPROVED** (atomic conditional claim, with conditions). Gate 3 implementation + tests remain NOT AUTHORISED.
- F-03 — functional checklist produced; **pending documentation correction** and Stage 2 scope adoption.
- F-04 — **Gate 2 design APPROVED** (audit contract + AuditAction enum expansion authorised as future implementation work only). Gate 3 remains NOT AUTHORISED.
- F-05-03e — **APPROVED — CONDITIONS APPLY** (Option B).
- F-05-03f — **APPROVED — CONDITIONS APPLY** (Option A).

Design-approval backlog is closed. Remaining items are **Gate 3 (implementation + tests)** and documentation corrections (F-01, F-03).

---

## 12. Revised Gate 2 recommendation

**PASS (design-only Gate 2).**

Items 1–3 and 5 of the original CONDITIONAL-PASS checklist are satisfied by the 2026-11-29 owner approvals recorded in §10a:
1. ✅ Atomic-claim concurrency mechanism adopted (F-02 Option B).
2. ✅ F-05-03e approved (Option B).
3. ✅ F-05-03f approved (Option A).
4. ⏳ F-01 and F-03 documentation corrections remain **pending separate owner review** (non-blocking for Gate 2 design pass; blocking for documentation-correctness closure).
5. ✅ AuditAction enum expansion authorised as **future implementation work only** (F-04 approval).
6. ⏳ Stage 2 scope must explicitly include `webhook_events` table design and reconciliation jobs (§§ 8–9) — tracked as Gate 3 scope items.

Gate 2 (design) is cleared. Gate 3 (implementation + tests) and Gate 4 (production adoption) remain **NOT AUTHORISED**.

---

## 13. Related documents

- [docs/database/F05_03_GATE2_TECHNICAL_VERIFICATION.md](docs/database/F05_03_GATE2_TECHNICAL_VERIFICATION.md) — original Gate 2 report (dated remediation addendum appended there in a separate section).
- [docs/database/F05_03e_MAKER_CHECKER_OWNER_DECISION_BRIEF.md](docs/database/F05_03e_MAKER_CHECKER_OWNER_DECISION_BRIEF.md)
- [docs/database/F05_03f_REFUND_RESERVATION_OWNER_DECISION_BRIEF.md](docs/database/F05_03f_REFUND_RESERVATION_OWNER_DECISION_BRIEF.md)
- [docs/database/F05_03_PARTIAL_REFUND_ARCHITECTURE_REVIEW.md](docs/database/F05_03_PARTIAL_REFUND_ARCHITECTURE_REVIEW.md) — unchanged by this analysis
- [docs/database/F05_03_OWNER_DECISION_BRIEF.md](docs/database/F05_03_OWNER_DECISION_BRIEF.md) — unchanged by this analysis
- [docs/database/OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md) — unchanged by this analysis

---

## 14. Governance

- No source code, Prisma schema, canonical SQL, migration, Razorpay configuration, or database state modified.
- No commit, push, merge, branch switch, worktree reset, or test execution occurred.
- Stage 2 implementation and PR #4 merge remain **NOT AUTHORISED**.
- Prior approvals (F-04-06, F-04-07, F-05-02, F-05-03, F-05-03a/b/c/d) **unchanged**.
- Proposed changes to F-05-03b's status, to the three prior documents (F-01 / F-03 wording), and to AuditAction expansion are **recommendations for separate owner review**, not actions taken here.
