# DentalEase — OWN-04 / OWN-05 Business Owner Decision Brief

| | |
|---|---|
| Document ID | OWN04-05-OWNER-BRIEF-v1.0 |
| Date prepared | 2026-11-29 |
| Project authority | **Ravindra Kumar Shori** — Business Owner, Database Architect, DBA, Lead Programmer |
| Prepared by | Documentation agent (independent technical analysis) |
| Status | **PENDING OWNER APPROVAL** — this brief presents analysis and recommendations only; final decisions belong to the project authority |
| Companions | [`OWNER_DECISION_REGISTER.md`](OWNER_DECISION_REGISTER.md) · [`OWN04_OWN05_FINAL_INTEGRITY_REVIEW.md`](OWN04_OWN05_FINAL_INTEGRITY_REVIEW.md) · [`OWN04_OWN05_DOCUMENTATION_CONSISTENCY_REPORT.md`](OWN04_OWN05_DOCUMENTATION_CONSISTENCY_REPORT.md) · [`PR4_DRIFT_OPERATION_REGISTER.md`](PR4_DRIFT_OPERATION_REGISTER.md) · [`DATABASE_ARCHITECTURE_MASTER_PLAN.md`](DATABASE_ARCHITECTURE_MASTER_PLAN.md) · [`DATABASE_OBJECT_INVENTORY.md`](DATABASE_OBJECT_INVENTORY.md) |

The purpose of this document is to equip the project authority to make **explicit, auditable decisions** on five outstanding appointment and invoice integrity questions, plus two partial-index proposals. Nothing in this document is self-approving. Technical recommendations are offered where defensible; approval fields are intentionally empty.

---

## Executive summary

Five decisions are presented. For each the brief provides: the business problem, the current verified state, alternatives with trade-offs, DB / service / concurrency / audit implications, and a recommendation.

| Decision | Subject | Recommendation (not approval) | Status |
|---|---|---|---|
| F-04-06 | `appointment_slots.is_booked` ownership | Option A — appointment records authoritative, flag is a transactionally maintained consistency marker | **APPROVED** (2026-11-29, Option A, by Ravindra Kumar Shori) |
| F-04-07 | No-show slot release policy | Option C — configurable hybrid with explicit authorised staff action | **APPROVED** (2026-11-29, Option C, by Ravindra Kumar Shori) |
| F-05-02 | Which invoice statuses count as "active" (for the partial unique index) | Approve the proposed predicate `NOT IN ('cancelled','refunded')` | **APPROVED** (2026-11-29, by Ravindra Kumar Shori; see `F05_02_INVOICE_LIFECYCLE_REVIEW.md` for the source-backed investigation) |
| F-05-03 | Partial-refund modelling | **Option B — Dedicated Refund Ledger** (approved; conditions apply; four sub-decisions F-05-03a/b/c/d also approved) | APPROVED — CONDITIONS APPLY (2026-11-29) |
| F-05-04 | Multiple invoices per appointment | Option B — multiple historical invoices, at most one active | PENDING OWNER APPROVAL |

Two partial unique indexes are proposed in Stage 2, each gated on an approved decision above.

---

## F-04-06 — Ownership of `appointment_slots.is_booked`

### 1. Decision ID and title

**F-04-06 — Ownership of `appointment_slots.is_booked`** (appointment slot authority model).

### 2. Business problem

Every `appointment_slots` row carries a boolean `is_booked` column. The booking service reads it when listing available slots and flips it to `true` inside the booking transaction. The flag is **not** tied to appointment rows by any DB-level invariant; a direct-SQL INSERT into `appointments` without touching `is_booked` would leave the slot appearing "free" to availability queries. A direct-SQL UPDATE of `is_booked=true` without a matching active appointment would leave the slot appearing "booked" with no owning appointment. The authority question: **which record is the source of truth** — the appointment or the slot flag?

### 3. Current verified implementation

- `database/schema.sql`: `appointment_slots.is_booked BOOLEAN NOT NULL DEFAULT false`. No FK or trigger ties it to `appointments`.
- `apps/api/src/modules/appointments/appointments.service.ts :: book()` (lines 100–165): atomic-claim pattern — `tx.appointmentSlot.updateMany({ where: { id, isBooked: false, isBlocked: false }, data: { isBooked: true } })` + `claimed.count === 1` assertion inside `prisma.$transaction`. The appointment row is created in the same transaction.
- Cancel flow (`appointments.service.ts` ~line 232): sets `appointments.status='cancelled'` and `appointment_slots.is_booked=false` inside the same tx.
- Reschedule flow (lines 254+): releases the old slot (`is_booked=false`), atomically claims the new slot, creates the new appointment.
- No-show flow: sets `appointments.status='no_show'` but **does not** currently vacate `is_booked` (see F-04-07).

### 4. Available alternatives

**Option A — Appointment records authoritative; `is_booked` is a transactionally maintained consistency flag.**
The flag exists as an optimisation for slot-availability queries; the authoritative truth is "an active appointment exists for this slot". The service maintains both inside the same transaction. The partial unique index on `appointments(slot_id) WHERE status IN ('scheduled','confirmed','in_progress')` is the DB-level guarantee; the flag is a cache.

**Option B — `is_booked` is an independent authoritative state.**
The flag can be set or cleared independently (e.g. a clinic admin "holds" a slot without an appointment, or explicitly releases a booked slot). Appointments and `is_booked` are then two independent boolean states that must be reconciled by the application.

**Option C — Remove the flag entirely.**
Availability derives from `appointments` via a `LEFT JOIN` or `NOT EXISTS` subquery: a slot is "available" iff it has no appointment with an active status. Eliminates the inconsistency risk at the cost of query complexity.

### 5. Advantages and disadvantages

| | Pros | Cons |
|---|---|---|
| **A — appointment authoritative, flag is cache** | Minimal change. Existing service already matches this model. Partial unique index on `appointments(slot_id)` is the real guarantee. Single source of truth for correctness (appointment row). Availability queries stay fast (single-table scan on `appointment_slots` with the partial index `idx_slots_available WHERE is_booked = false AND is_blocked = false`). | The flag can drift from reality if direct-SQL writes bypass the service. Operational discipline required: direct-SQL writes must use the service's helper function or respect the invariant manually. |
| **B — flag independent** | Enables "hold a slot without an appointment" as a first-class operation (e.g. dentist blocks out a slot for personal reasons without creating a pseudo-appointment). | Two sources of truth → consistency drift becomes a business-logic bug, not a data-integrity bug. Introduces semantic ambiguity: "booked without appointment" vs "appointment without booking" are both representable. |
| **C — derive availability** | Single source of truth at the DB level (appointment table). Zero drift possible. | Every availability query becomes a `JOIN`/`NOT EXISTS`. Hot path: when a receptionist lists available slots for a given day/dentist, this is called thousands of times. Partial indexes on `appointments(slot_id, status)` would mitigate. Behavioural note: a slot "held but not booked" (dentist's personal block) would need another representation — likely `is_blocked = true` (already present) with no appointment. |

### 6. Database implications

- **Option A**: no schema change. The partial unique index on `appointments(slot_id)` (from Stage 2 of OWN-04) is the authoritative constraint. The flag stays as-is.
- **Option B**: no schema change for the flag itself, but the semantic contract becomes "two sources of truth" and must be documented.
- **Option C**: `ALTER TABLE appointment_slots DROP COLUMN is_booked` plus `DROP INDEX idx_slots_available` and introduction of a replacement index on `appointments` to accelerate availability queries. Larger schema impact.

### 7. Application and service implications

- **Option A**: existing services correct. No code change required beyond documenting the contract. Direct-SQL ops scripts (admin tools, PL/pgSQL helpers) must honour the invariant; add a comment in `AGENTS.md` §6 or `database/README.md`.
- **Option B**: service code must explicitly distinguish "I want to hold the slot" from "I want to book the slot". Admin UI needs a new control (or existing `block_reason` repurposed).
- **Option C**: `appointments.service.ts :: book()` and all availability queries rewritten to use the appointment table directly. `appointment_slots` becomes a pure scheduling grid without booking state.

### 8. Security and concurrency implications

- **Option A**: concurrency protected by the existing atomic-claim pattern + the Stage 2 partial unique index. Direct-SQL writes that bypass the service are the sole remaining risk; the partial unique index catches the appointment-side; the flag can drift.
- **Option B**: two separate locks required (slot flag + appointment table). More concurrency surface, more deadlock risk.
- **Option C**: concurrency moves entirely to the appointment table; a single partial unique index handles it; no flag-write race to worry about. Potential lock-contention impact on heavy read paths from the `JOIN`.

### 9. Operational and audit implications

- **Option A**: audit trail lives in `appointments` (history preserved by 1:N audit pattern — F-04 decision). `is_booked` is not audited; it is derived state.
- **Option B**: both `appointments` and `is_booked` would ideally be audited (double the volume). Reconciliation reports needed to detect drift.
- **Option C**: cleanest audit (one table of truth). `appointment_slots` shows only generation / blocking history.

### 10. Recommended option and justification

**Option A — appointment records authoritative; `is_booked` is a transactionally maintained consistency flag.**

Justification:

- Matches the existing production-tested service implementation; zero disruption.
- The Stage 2 partial unique index on `appointments(slot_id) WHERE status IN ('scheduled','confirmed','in_progress')` is already the authoritative constraint; the flag is simply a query-optimisation cache in front of it.
- Operational discipline on direct-SQL writes is a documentation + review requirement, not a schema change.
- Option C is more architecturally pure but introduces measurable read-path cost and a larger schema change; worth revisiting post-v1.0 if the flag demonstrates persistent drift in operations. Option B invents semantic complexity for a feature (hold without booking) already covered by `is_blocked`.

### 11. Dependencies and implementation consequences

- **If Option A approved**:
  - Stage 2 partial unique index on `appointments(slot_id)` must land before this contract is relied upon in production (see OWN-04 implementation plan).
  - Add a one-line note to `database/README.md` + `AGENTS.md` §6: "direct-SQL writes against `appointments` must honour the active-slot invariant; the partial unique index enforces it at the DB layer."
  - No application-code change required.
- **If Option B approved**:
  - UI / API change to expose "hold a slot" as a distinct operation.
  - Regression tests for every combination of flag state × appointment state.
- **If Option C approved**:
  - Larger migration: DROP COLUMN, DROP INDEX, add replacement index on `appointments`, rewrite ~6 service methods and ~15 tests.

### 12. Owner decision record

- **Selected option**: **A** — appointment records authoritative, flag is a transactionally maintained consistency marker
- **Decision status**: **APPROVED**
- **Approved by**: **Ravindra Kumar Shori** (Business Owner, Database Architect, DBA, Lead Programmer)
- **Decision date**: **2026-11-29**
- **Rationale**: Appointment records must remain the single authoritative source of booking state. The operational flag improves availability-query efficiency without creating a second independent authority.
- **Approved architectural principles**:
  1. Appointment records remain authoritative.
  2. `is_booked` is not an independent source of truth.
  3. Booking, cancellation and rescheduling must maintain appointment records and `is_booked` consistently within the same database transaction.
  4. Transaction failures must not leave partially updated booking state.
  5. A reconciliation mechanism must detect and report inconsistencies and support controlled repair.
  6. The appointment partial unique index remains a separate implementation safeguard subject to its applicable approval gates (F-04-APPX).
- **Conditions / implementation notes**: Stage 2 implementation gated on landing of the appointment partial unique index (F-04-APPX), which remains PENDING OWNER APPROVAL.

---

## F-04-07 — No-show slot release policy

### 1. Decision ID and title

**F-04-07 — No-show slot release policy** (appointment lifecycle, walk-in replacement).

### 2. Business problem

When a patient is marked no-show, two actions could follow:

1. The slot is *released* — `is_booked` set to `false`, making the slot available for a walk-in replacement.
2. The slot *remains booked* against the no-show appointment — the receptionist must explicitly re-open the slot if a walk-in arrives.

Current code (`appointments.service.ts` cancel flow) **vacates `is_booked` on cancel but not on no-show**. The question: what is the business policy?

### 3. Current verified implementation

- `appointments.service.ts` status-update path: on `AppointmentStatus.cancelled` → `is_booked = false`. On `AppointmentStatus.no_show` → **no `is_booked` write**.
- `no_show` is a terminal status (no outbound transitions, per `assertValidTransition` map at line 371).
- Consequence today: a slot with a no-show appointment appears "booked" to the availability query; a walk-in replacement cannot be booked through the normal flow until a receptionist takes some action.

### 4. Available alternatives

**Option A — Automatically release the slot after a configured no-show period.**
A timer / cron flips `is_booked=false` N minutes after `no_show_at`. Walk-in replacements can then be booked without receptionist intervention.

**Option B — Require explicit authorised staff action to release the slot.**
The receptionist explicitly re-opens the slot (new UI control + API route). The no-show history stays attached to the slot.

**Option C — Configurable hybrid policy with an auditable release action.**
Clinic-level setting (e.g. `clinics.no_show_auto_release_minutes`) governs behaviour. Default off; clinics can opt into auto-release with a configurable timer. Every auto-release is written to the audit log with the originating no-show reference.

### 5. Advantages and disadvantages

| | Pros | Cons |
|---|---|---|
| **A — auto-release** | Reduces reception workload. Walk-ins never blocked by a no-show. | Could race with dentist decisions ("I want to keep that slot blocked for 10 more minutes"). No audit of intent — the system acts silently. |
| **B — explicit** | Full receptionist control. Clear audit of "re-open" decisions. | Added workload for a common scenario. Walk-ins may wait longer. |
| **C — hybrid** | Each clinic picks the policy that matches its culture. Default-off keeps new clinics on the safer explicit flow; busy clinics can opt into auto-release. Auto-release is auditable (unlike Option A). | Modestly more schema (one new column on `clinics`) and one new scheduled job. |

### 6. Database implications

- **A**: add a scheduled release function + a `no_show_at` timestamp column (if not already present) to drive it.
- **B**: no schema change; add a service method.
- **C**: add `clinics.no_show_auto_release_minutes INT NULL`; add a scheduled job + auditable release action.

### 7. Application and service implications

- **A**: new scheduled job (cron) calling `releaseNoShowSlots()`.
- **B**: new service method `reopenNoShowSlot()` + UI.
- **C**: both A and B service additions, driven by the clinic setting.

### 8. Security and concurrency implications

- **A / C**: the scheduled job must respect `prisma.$transaction` discipline and only release slots whose active appointment is still `no_show` (not some later `rescheduled` reinstatement). Race window with concurrent reception action on the same slot — resolved by the Stage 2 partial unique index on `appointments(slot_id)`.
- **B**: a single service method with a clear authorisation check (receptionist role); no scheduled component.

### 9. Operational and audit implications

- **A**: silent action, no audit event — operational blind spot.
- **B**: every re-open writes an `audit_logs` entry with the receptionist id.
- **C**: every action (auto and manual) writes an audit entry. The clinic-level setting provides a single policy toggle for support and legal/compliance queries.

### 10. Recommended option and justification

**Option C — configurable hybrid with explicit staff authorisation and configurable clinic policy.**

Justification:

- Respects the clinic's own operating culture (small clinic: explicit; busy chain: auto-release).
- Default-off preserves the safer current-behaviour path for every existing clinic until the setting is explicitly enabled.
- All release actions are auditable; no silent state change.
- Minimal additional schema (one nullable column on `clinics`) and one scheduled job.

### 11. Dependencies and implementation consequences

- **If Option C approved**:
  - Add `clinics.no_show_auto_release_minutes INT NULL` (future migration; mirror in `schema.sql` and Prisma).
  - Add `releaseNoShowSlot()` service method (explicit, receptionist-authorised).
  - Add a scheduled job (cron, via `@nestjs/schedule`) that releases no-show slots once past the configured interval.
  - Integration specs: no-show + no auto-release → slot stays booked; no-show + auto-release after N minutes → slot released + audit entry; manual re-open → audit entry.
  - Gated on OWN-04 Stage 2 partial unique index landing.
- **If Option A approved**: skip the clinic setting; just add the timer.
- **If Option B approved**: skip the cron; only the manual re-open.

### 12. Owner decision record

- **Selected option**: **C** — configurable hybrid policy (per-clinic grace period; optional automatic release; manual release by authorised staff; auditable)
- **Decision status**: **APPROVED**
- **Approved by**: **Ravindra Kumar Shori** (Business Owner, Database Architect, DBA, Lead Programmer)
- **Decision date**: **2026-11-29**
- **Rationale**: the hybrid policy provides clinics with operational flexibility while retaining staff oversight, configurable automation, appointment history and reliable booking integrity.
- **Approved policy provisions**:
  1. Each clinic may configure its own no-show grace period.
  2. Authorised clinic staff may review and manually release eligible no-show appointment slots.
  3. Automatic slot release may be enabled or disabled independently by each clinic.
  4. Automatic release must respect the clinic's configured grace period and approved eligibility conditions.
  5. Appointments already `cancelled`, `completed`, `rescheduled` or `in_progress` must not be released by the no-show process.
  6. No-show classification and slot release must remain distinguishable operations.
  7. Every manual or automatic release must be auditable: appointment id, clinic id, action, timestamp, actor or automation identity, applicable policy.
  8. Release operations must be concurrency-safe and idempotent.
  9. Appointment records remain the authoritative source of booking state (per approved decision F-04-06).
  10. `appointment_slots.is_booked` must be maintained transactionally with the appointment lifecycle.
- **Conditions / implementation notes**: Implementation status NOT IMPLEMENTED; production status NOT AUTHORISED. Stage 2 must define: (a) valid grace-period configuration bounds, (b) complete no-show eligibility state machine, (c) staff permissions + automated-job identity, (d) automatic-release configuration + audit record shape, (e) transactional consistency + concurrent-booking behaviour, (f) reconciliation and recovery procedures. Depends on landing of F-04-APPX appointment partial unique index.

---

## F-04-APPX — Appointment partial unique index (proposal; depends on OWN-04 approval)

Currently verified proposed predicate:

```sql
CREATE UNIQUE INDEX CONCURRENTLY appointments_slot_id_active_uniq
  ON appointments(slot_id)
  WHERE slot_id IS NOT NULL
    AND status IN ('scheduled', 'confirmed', 'in_progress');
```

Facts (from `OWN04_OWN05_FINAL_INTEGRITY_REVIEW.md` §2):

- The current `appointment_status` enum has values `scheduled, confirmed, in_progress, completed, cancelled, no_show, rescheduled` (schema.sql:59–67).
- There is **no `checked_in` value**; it was present in an earlier addendum draft and corrected per F-04-01.
- `completed` is terminal and has no slot-owning semantics (the appointment time has passed).
- Rev 1.1 (BR-OPEN-011 / BR-OPEN-014 / PAC-SEC-011/012) proposes a dentist-approval gate that may introduce new states (e.g. `provisional`). **The predicate above must be revisited** when those states land. Not silently added here.
- The index is a DB-level last-line defence; the service's atomic-claim already protects against races.

**Status**: PENDING OWNER APPROVAL (depends on OWN-04 being approved with option 1:N, not uniqueness).

---

## F-05-02 — Active invoice status policy

### 1. Decision ID and title

**F-05-02 — Which invoice statuses count as "active" for the partial unique index.**

### 2. Business problem

If `OWN-05` approves "at most one active invoice per appointment at any moment", the DB needs a partial unique index. The predicate determines which statuses count as "active": for which of the seven invoice statuses must the uniqueness constraint apply?

### 3. Current verified implementation

- `database/schema.sql:93–101` defines `invoice_status AS ENUM ('draft', 'sent', 'partially_paid', 'paid', 'overdue', 'cancelled', 'refunded')`.
- No partial unique index exists today; invoices currently have a global `@@unique([clinicId, invoiceNumber])` + a plain FK to `appointments` without uniqueness on `appointment_id`.
- `billing.service.ts::cancel()` moves an invoice to `status='cancelled'`.
- Refunds today: a payment moves to `payment_status='refunded'`; the invoice's own status moves to `'refunded'` only when fully refunded.

### 4. Lifecycle walk-through

| Invoice status | Meaning | Should it count as active for uniqueness? | Why |
|---|---|---|---|
| `draft` | Not yet issued; may be in composition | **Yes** | Prevents composing a second draft for the same appointment simultaneously. |
| `sent` | Issued and awaiting payment | **Yes** | Core "active" state. |
| `partially_paid` | Some payment received, balance outstanding | **Yes** | Still outstanding. |
| `paid` | Fully settled | **Yes** | Historical but not void — reissue would require explicit void first. |
| `overdue` | Past due date, unpaid | **Yes** | Must be chased, not re-invoiced. |
| `cancelled` | Voided explicitly | **No** | Historical / audit only. Reissue permitted. |
| `refunded` | Fully refunded (all payments reversed) | **No** | Void-equivalent terminal state. Reissue permitted. |

Proposed predicate: `status NOT IN ('cancelled', 'refunded')`.

### 5. Partial-refund gotcha

There is **no `partially_refunded` invoice status** today. Partial refunds are expressed at the payment level (`payments.status = 'refunded'` on one or more payment rows), while the invoice status stays `paid` or `partially_paid` depending on the net balance. Hence the predicate above correctly captures the partial-refund case: a partially-refunded invoice retains an "active" status and blocks a second active invoice (correct — only full refunds justify reissue).

If F-05-03 approves introducing a `partially_refunded` invoice status, the predicate must be revisited. Decide F-05-03 first.

### 6. Database implications

- No new enum value required (the proposed predicate uses existing values).
- The Stage 2 partial unique index applies once owner approves F-05-02 and F-05-04.

### 7. Application and service implications

- The invoice service must explicitly `UPDATE … SET status='cancelled'` before creating a reissue. It already does this (`billing.service.ts::cancel()`).
- Refund flow: full-refund path must move invoice to `status='refunded'`. Partial-refund path must leave the invoice `paid` or `partially_paid`. Decided by F-05-03.

### 8. Security and concurrency implications

Covered by OWN-05 Stage 2 (wrap `createInvoice` in `prisma.$transaction` + `SELECT … FOR UPDATE` on the appointment row). Independent of the predicate choice.

### 9. Operational and audit implications

- Historical invoices (cancelled, refunded) remain queryable for audit — the 1:N design preserves them.
- Reporting queries that count "active" invoices must use the same predicate — propose a SQL helper view `v_active_invoices` to encode the predicate once and reuse it in reports.

### 10. Recommended option and justification

**Retain the proposed predicate `NOT IN ('cancelled', 'refunded')` only if consistent with the final approved invoice lifecycle** (specifically, if F-05-03 does not introduce `partially_refunded` as an invoice status).

Justification:

- Matches the business model as inspected.
- Keeps partial refunds at the payment level (correctly), which is the current project convention.
- Enables reissue after full refund without manual void.

### 11. Dependencies and implementation consequences

- Gated on F-05-03 approval (if a new `partially_refunded` status is added, the predicate changes).
- Gated on F-05-04 approval (the partial unique index is the mechanism).
- Would land as part of the OWN-05 Stage 2 migration, not independently.

### 12. Owner decision record

- **Selected option**: **Approve the proposed predicate** — `status NOT IN ('cancelled', 'refunded')`
- **Decision status**: **APPROVED**
- **Approved by**: **Ravindra Kumar Shori** (Business Owner, Database Architect, DBA, Lead Programmer)
- **Decision date**: **2026-11-29**
- **Approved business interpretation**:
  - Active for appointment-level uniqueness: `draft`, `sent`, `partially_paid`, `paid`, `overdue`.
  - Not active: `cancelled`, `refunded`.
- **Approved architectural principles**:
  1. Cancelled and fully refunded invoices remain preserved as historical financial records.
  2. Partial refunds do not automatically release appointment-level invoice uniqueness; the invoice remains active through its `partially_paid` state.
  3. A replacement invoice may be created after the original invoice reaches an approved terminal state.
  4. Deposits with `appointment_id IS NULL` are excluded from appointment-specific uniqueness enforcement.
  5. The database partial unique index is a separate implementation safeguard, subject to F-05-APPX approval.
  6. The predicate must be revisited if future invoice statuses or lifecycle transitions are introduced.
- **Conditions / implementation notes**: Implementation status NOT IMPLEMENTED; production status NOT AUTHORISED. Implementation dependencies: implement the `overdue` transition mechanism (currently orphan — read by reports but written nowhere; see `F05_02_INVOICE_LIFECYCLE_REVIEW.md` §9.1); define and test the complete invoice state machine; populate `invoices.cancelled_at` during cancellation; add deposit workflow tests (NULL `appointment_id`); remediate invoice-numbering concurrency (F-05-06 — `nextInvoiceNumber()` COUNT(\*)+1 race, and the parallel `nextPatientCode()` race); add transactional invoice-creation safeguards (F-05-07 — `billing.service.ts::create()` wraps in `prisma.$transaction` + `SELECT … FOR UPDATE` on the appointment row); validate PostgreSQL 18.6 and Prisma 5.22 compatibility.

---

## F-05-03 — Partial refund modelling

### 1. Decision ID and title

**F-05-03 — Partial refund modelling** (schema for refund transactions).

### 2. Business problem

A payment gateway (Razorpay) can issue partial refunds; a single original payment may be refunded in multiple events over time. The DB must record each refund event, support cumulative-refund validation (the sum of refunds ≤ the original payment), enable financial reporting, and interact correctly with payment-gateway reconciliation.

### 3. Current verified implementation

- No dedicated `refunds` table today.
- `razorpay.service.ts :: recordRefund` (line 336+) and `razorpay-webhook.service.ts :: refund.processed` handler (line 225+) set `payments.status = 'refunded'` on the originating payment row.
- No refund amount column on `payments`; the refund amount equals the original `payment.amount` (full-refund assumption). Partial refunds are not modelled.
- No cumulative-refund validation at the DB level.
- `invoice_status.refunded` is used when the full invoice is refunded.

### 4. Available alternatives

**Option A — Refund metadata stored directly on payments.**
Add `payments.refunded_amount NUMERIC(12,2) DEFAULT 0`, `payments.refund_count INT DEFAULT 0`, `payments.last_refund_at TIMESTAMPTZ`. Each refund event UPDATEs these fields inside a transaction. No separate row per refund event.

**Option B — Dedicated refunds table.**
```sql
CREATE TABLE refunds (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  payment_id UUID NOT NULL REFERENCES payments(id) ON DELETE RESTRICT,
  amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  reason TEXT,
  approved_by_dentist_id UUID NOT NULL REFERENCES users(id),
  approved_at TIMESTAMPTZ NOT NULL,
  executed_by_user_id UUID NOT NULL REFERENCES users(id),
  executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  razorpay_refund_id TEXT,
  gateway_status TEXT,
  gateway_response JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_refunds_payment ON refunds(payment_id);
CREATE INDEX idx_refunds_clinic_time ON refunds(clinic_id, created_at DESC);
```
Multiple refund rows per payment are permitted. Cumulative-refund validation lives in a trigger (`sum(refunds.amount) ≤ payments.amount`) or in the service transaction.

**Option C — Hybrid design with refund ledger + payment-level summary fields.**
Combine Option B (ledger) with Option A's summary columns on `payments` (`refunded_amount`, `refund_count`), maintained by a trigger. Ledger is the source of truth; summary columns accelerate queries.

### 5. Advantages and disadvantages

| | Pros | Cons |
|---|---|---|
| **A — on payments** | Minimal schema change. Fast for simple reporting ("how much refunded total?"). | Cannot represent individual refund events (payment gateway sends multiple events; we'd lose detail). No audit of individual refund approvals. Gateway reconciliation hard (gateway has event-level records, we'd have summary-level). |
| **B — refund ledger** | First-class representation of every refund event. Full audit (who approved, when, which dentist). Aligned with Decision Record B11 (dentist-approved refunds, PAC-SEC-013). Future-proof for credit notes, retries, partial-refund scenarios. | New table + new service code + migration. Reporting queries need `SUM(refunds.amount)` joins instead of a direct read. |
| **C — hybrid** | Ledger benefits of B + reporting speed of A. Summary fields maintained by trigger (consistent with event rows). | Most schema change. Trigger logic to maintain and test. Summary fields can drift if trigger has a bug. |

### 6. Database implications

- **A**: 3 new columns on `payments`, one small migration.
- **B**: 1 new table + indexes + trigger (optional) for cumulative validation.
- **C**: 1 new table + 3 new columns on `payments` + trigger.

### 7. Application and service implications

- **A**: Razorpay webhook handler updates `payments.refunded_amount`; service refund path similar.
- **B**: `razorpay.service.ts :: recordRefund` creates a `refunds` row; webhook handler same. Reporting reads use `SUM(refunds.amount) WHERE payment_id = ?`.
- **C**: all of Option B plus the trigger-maintained summary.

### 8. Security and concurrency implications

- **A**: `UPDATE … SET refunded_amount = refunded_amount + ?` inside `prisma.$transaction` with `SELECT … FOR UPDATE` on the payment row. Correct but racy if two gateway events arrive concurrently.
- **B**: `INSERT INTO refunds` is naturally race-safe (new row, no update needed). Cumulative-refund CHECK can be enforced by a trigger that computes `sum(amount)` on INSERT and raises if it exceeds `payments.amount`.
- **C**: as B, plus trigger-maintained summary.

### 9. Operational and audit implications

- **A**: audit of refund events happens only in `audit_logs` or Razorpay — the DB itself doesn't show individual refund rows. Reconciliation with Razorpay's event log becomes a cross-system task.
- **B**: `refunds` table is the audit record. Dentist approval + receptionist execution are first-class fields (aligns with Decision Record B11).
- **C**: same as B plus the summary fields.

### 10. Recommended option and justification

**Option B — dedicated refund ledger with payment linkage and cumulative validation, subject to detailed schema design.**

Justification:

- Aligns with Rev 1.1 Decision Record B11 (dentist-approved refunds; receptionist execution) and PAC-SEC-013 (refund-approval metadata).
- First-class audit trail per refund event; satisfies financial-records retention expectations.
- Supports credit notes (future) and partial / multi-event refund scenarios natively.
- Payment-gateway reconciliation becomes row-for-row, not summary-vs-detail.
- Reporting-performance concern is addressed by a small helper view or computed column; if those prove too slow in practice, Option C becomes the easy upgrade.

### 11. Dependencies and implementation consequences

- **If Option B approved**:
  - New `refunds` table + CHECK trigger + indexes.
  - Service updates: `razorpay.service.ts::recordRefund`, webhook handler, new `billing.service.ts::executeRefund()` requiring an `approved_by_dentist_id` + `approved_at`.
  - Migration in `database/proposals/reconciliation/` as R-07 (per the proposal scaffold).
  - Integration specs covering: partial refund, multiple refunds against one payment, cumulative CHECK failure (> payment.amount), dentist-approval gate.
- **If Option A approved**: 3 columns on `payments` + simpler code; smaller audit footprint.
- **If Option C approved**: both A and B plus trigger-maintenance code.

### 12. Owner decision record

- Selected option:
- Decision status:
- Approved by:
- Decision date:
- Rationale:
- Conditions or implementation notes:

---

## F-05-04 — Multiple invoices per appointment

### 1. Decision ID and title

**F-05-04 — Multiple invoices per appointment** (invoice cardinality policy).

### 2. Business problem

Can an appointment have more than one invoice over its lifetime? And if so, how many can be simultaneously active?

### 3. Current verified implementation

- Prisma schema declares `Invoice.appointmentId @unique` → Prisma considers 1:1.
- PostgreSQL has no uniqueness on `invoices.appointment_id` → DB permits 1:N.
- No partial unique index.
- `billing.service.ts::create()` does not currently guard against duplicate invoices per appointment.
- Current practice (per code inspection): one invoice per appointment, voided then reissued on correction.

### 4. Available alternatives

**Option A — Strictly one invoice ever per appointment.**
Enforce via full uniqueness on `appointment_id`. Any reissue requires hard-delete of the original. Loses audit history.

**Option B — Multiple historical invoices, at most one active.**
Enforce via partial unique index `WHERE status NOT IN ('cancelled', 'refunded')`. Reissue = void + new invoice; both rows persist.

**Option C — Multiple simultaneously active invoices per appointment.**
No uniqueness. Business must justify (e.g. separate invoices per treatment session within one appointment; or deposit + balance as two invoices). Introduces payment-allocation complexity.

### 5. Distinction: multiple payments vs multiple invoices

The DentalEase model already supports **multiple payments against a single invoice** via the `payments` table (partial billing, deposits applied via payment rows). This is not the same as multiple invoices — it uses a single invoice as the billing contract and many payment events as the money flow.

- **Deposit before treatment**: current model allows `invoice.appointment_id = NULL` on the deposit invoice (standalone), then the appointment's invoice at service time.
- **Instalments**: current model uses one invoice + many `payments` rows.
- **Per-session billing within one appointment**: not currently supported; would require Option C or a schema extension.

### 6. Advantages and disadvantages

| | Pros | Cons |
|---|---|---|
| **A — strict 1:1** | Simplest conceptually. | Breaks void-and-reissue audit (current practice). Real business incorrect-invoice corrections lose history. Not recommended. |
| **B — 1:N historical, 1 active** | Preserves void-and-reissue audit. Matches current code practice. Supports credit-note workflow (future) naturally. Simple invoice-numbering semantics. | Requires dentist/reception discipline to void before reissue. |
| **C — multiple active** | Allows per-session invoicing inside one appointment. | Payment allocation ambiguous ("which invoice does this payment go against?"). Invoice-numbering more complex. Financial audit history more complex. Rev 1.1 scope explicitly favours one invoice per appointment + receipts per payment (PAC-SEC-016). |

### 7. Database implications

- **A**: full unique index on `appointment_id`. Pre-flight check for existing duplicates would fail today (would need reconciliation first).
- **B**: partial unique index as discussed in OWN-05 Stage 2.
- **C**: no uniqueness. Introduce `invoice_parent_id` or `invoice_series_id` if business wants to group related invoices per appointment.

### 8. Application and service implications

- **A**: `billing.service.ts` enforces 1:1 at service layer (reject if any invoice exists for the appointment). Reissue flow breaks.
- **B**: existing `void then reissue` pattern works as-is. Partial unique index catches violations.
- **C**: `billing.service.ts` needs rules for which invoice gets which payment.

### 9. Security and concurrency implications

- **A** / **B**: Stage 2 service transaction on invoice create + partial unique index protect concurrency.
- **C**: more surface for incorrect payment allocation; no DB-level protection.

### 10. Recommended option and justification

**Option B — multiple historical invoices, at most one active.**

Justification:

- Matches the current `billing.service.ts::cancel()` + `create()` pattern (void then reissue).
- Preserves full financial audit history.
- Aligns with Rev 1.1 receipts-per-payment model (PAC-SEC-016): invoices are the billing contract, receipts are the money events — no reason for multiple active invoices per appointment.
- Option A loses audit; Option C invents complexity without a business requirement.

### 11. Dependencies and implementation consequences

- **If Option B approved**:
  - OWN-05 Stage 2 partial unique index `invoices_appointment_id_active_uniq` lands (gated on F-05-02 predicate confirmation).
  - `billing.service.ts::create()` tightened to `prisma.$transaction` + `SELECT … FOR UPDATE` on the appointment row (F-05-07 remediation).
  - `nextInvoiceNumber()` race (F-05-06) + `nextPatientCode()` race remediated in the same sprint.
- **If Option A approved**: full unique index + reissue flow redesigned (large change, not recommended).
- **If Option C approved**: no uniqueness + new schema for invoice grouping.

### 12. Owner decision record

- Selected option:
- Decision status:
- Approved by:
- Decision date:
- Rationale:
- Conditions or implementation notes:

---

## F-05-APPX — Invoice partial unique index (proposal; depends on OWN-05 approval)

```sql
CREATE UNIQUE INDEX CONCURRENTLY invoices_appointment_id_active_uniq
  ON invoices(appointment_id)
  WHERE appointment_id IS NOT NULL
    AND status NOT IN ('cancelled','refunded');
```

Facts (from `OWN04_OWN05_FINAL_INTEGRITY_REVIEW.md` §3):

- Current enum `invoice_status` = `'draft', 'sent', 'partially_paid', 'paid', 'overdue', 'cancelled', 'refunded'` (`schema.sql:93–101`).
- Deposits without appointment references use `appointment_id = NULL` — excluded by the `WHERE appointment_id IS NOT NULL` clause (correct).
- Partial refunds (payment-level) preserve invoice status `paid` or `partially_paid` — correctly captured as "active" by the predicate.
- Fully refunded invoices (`invoice_status.refunded`) are void-equivalent — correctly excluded.

**Status**: PENDING OWNER APPROVAL (depends on F-05-02 and F-05-04 being approved as recommended).

### Invoice concurrency and numbering — explicit statement

The following **safeguards do not yet exist** and must land in Stage 2:

- `billing.service.ts::create()` does **not** currently wrap invoice creation in `prisma.$transaction`.
- `billing.service.ts::create()` does **not** currently acquire `SELECT … FOR UPDATE` on the appointment row.
- `nextInvoiceNumber()` at `billing.service.ts:20` uses `COUNT(*) + 1`, creating a per-clinic race that is caught only by `@@unique([clinicId, invoiceNumber])` and surfaces as a 500 error with no service-side retry.
- `nextPatientCode()` has an identical race shape (same `COUNT(*) + 1` pattern).
- Both numbering defects require remediation and regression tests before any claim of "concurrent-create safety" can be made.

None of the above is a proposed safeguard that exists today. They are **required** Stage 2 work.

---

## Consolidated decision matrix

| Decision ID | Subject | Proposed recommendation | Status |
|---|---|---|---|
| F-04-06 | `appointment_slots.is_booked` ownership | **Option A** — appointment records authoritative, flag is a transactionally maintained consistency marker | **APPROVED** (Option A, 2026-11-29, by Ravindra Kumar Shori) |
| F-04-07 | No-show slot release policy | **Option C** — configurable hybrid with explicit authorised staff action | **APPROVED** (Option C, 2026-11-29, by Ravindra Kumar Shori) |
| F-05-02 | Active invoice status policy | Approve the proposed predicate `NOT IN ('cancelled','refunded')` | **APPROVED** (2026-11-29, by Ravindra Kumar Shori) |
| F-05-03 | Partial refund modelling | **Option B — Dedicated Refund Ledger** | APPROVED — CONDITIONS APPLY (2026-11-29; see F05_03_OWNER_DECISION_BRIEF.md) |
| F-05-04 | Multiple invoices per appointment | **Option B** — multiple historical invoices, at most one active | PENDING OWNER APPROVAL |
| F-04-APPX | Appointment partial unique index | Proposed `status IN ('scheduled','confirmed','in_progress')` partial index as Stage 2 | PENDING OWNER APPROVAL (gated on OWN-04 1:N approval) |
| F-05-APPX | Invoice partial unique index | Proposed `status NOT IN ('cancelled','refunded')` partial index as Stage 2 | PENDING OWNER APPROVAL (gated on F-05-02 + F-05-04 approvals) |

---

## Implementation dependencies (engineering work after owner approval)

Independent tasks — can proceed without waiting on other approvals:

- **Documentation-only Prisma-schema alignments** (OWN-02 / OWN-03 / OWN-04 remove-@unique / OWN-05 remove-@unique) — single Prisma-schema PR per the master plan; no SQL executes. Can land immediately on approval.

Dependent chain — gated on the identified approvals:

| Task | Depends on |
|---|---|
| Appointment partial unique index (F-04-APPX) | OWN-04 approved with 1:N decision |
| Booking concurrency safeguards (verify / optionally promote atomic claim to `FOR UPDATE`) | F-04-APPX |
| `is_booked` consistency contract documented | F-04-06 |
| No-show auto-release implementation | F-04-07 (Option A or C) |
| Invoice partial unique index (F-05-APPX) | F-05-02 + F-05-04 approved |
| Invoice creation transaction + appointment locking (F-05-07 remediation) | F-05-APPX landing (uniqueness must exist before service claims concurrency safety) |
| `nextInvoiceNumber()` race remediation (F-05-06) | Bundled with Stage 2 invoice work |
| `nextPatientCode()` race remediation | Independent fix; same shape as F-05-06; can land in the same sprint |
| Refund ledger implementation | F-05-03 (Option B or C) |
| Appointment and invoice lifecycle regression tests | Follow each respective schema change |
| Migration and rollback procedures (`CREATE UNIQUE INDEX CONCURRENTLY`; `DROP INDEX CONCURRENTLY`) | Per-migration folder, per `DATABASE_MIGRATION_STRATEGY.md` |
| Prisma 5.22 compatibility | Partial unique indexes authored as raw SQL in migration folder; not emitted by Prisma schema (confirmed in F-04-09 / F-05-09) |
| PostgreSQL 18.6 validation | Rehearse on disposable PG 18.6 before each change |
| Backup and restore prerequisites | PAC-LG-007 (production-wide gate) — remains open |

All Stage 2 work is gated on the production-adoption blockers listed in `PRODUCTION_ADOPTION_READINESS.md` once the branch is adopted.

---

## Appendix — decision records

Reserved for the project authority to record approvals. Empty by design.

```
F-04-06 — `is_booked` ownership
    Selected option: A (appointment records authoritative; `is_booked` is a transactionally maintained consistency marker)
    Decision status: APPROVED
    Approved by: Ravindra Kumar Shori (Business Owner, Database Architect, DBA, Lead Programmer)
    Decision date: 2026-11-29
    Rationale: Appointment records must remain the single authoritative source of booking state. The operational flag improves availability-query efficiency without creating a second independent authority.
    Conditions or implementation notes:
      1. Appointment records remain authoritative.
      2. `is_booked` is not an independent source of truth.
      3. Booking, cancellation and rescheduling must maintain appointment records and `is_booked` consistently within the same database transaction.
      4. Transaction failures must not leave partially updated booking state.
      5. A reconciliation mechanism must detect and report inconsistencies and support controlled repair.
      6. The appointment partial unique index remains a separate safeguard subject to F-04-APPX approval.

F-04-07 — No-show slot release policy
    Selected option: C (configurable hybrid — per-clinic grace period; optional automatic release; manual release by authorised staff; auditable)
    Decision status: APPROVED
    Approved by: Ravindra Kumar Shori (Business Owner, Database Architect, DBA, Lead Programmer)
    Decision date: 2026-11-29
    Rationale: Provides clinics with operational flexibility while retaining staff oversight, configurable automation, appointment history and reliable booking integrity.
    Conditions or implementation notes:
      Approved policy provisions (10):
        1. Each clinic may configure its own no-show grace period.
        2. Authorised clinic staff may review and manually release eligible no-show appointment slots.
        3. Automatic slot release may be enabled or disabled independently by each clinic.
        4. Automatic release must respect the clinic's configured grace period and approved eligibility conditions.
        5. Appointments already cancelled, completed, rescheduled or in_progress must not be released by the no-show process.
        6. No-show classification and slot release must remain distinguishable operations.
        7. Every manual or automatic release must be auditable (appointment id, clinic id, action, timestamp, actor or automation identity, applicable policy).
        8. Release operations must be concurrency-safe and idempotent.
        9. Appointment records remain authoritative (per F-04-06).
        10. `appointment_slots.is_booked` must be maintained transactionally with the appointment lifecycle.
      Implementation status: NOT IMPLEMENTED. Production status: NOT AUTHORISED.
      Stage 2 must define grace-period bounds, eligibility state machine, staff permissions + automation identity, automatic-release audit shape, transactional consistency, reconciliation procedures.
      Gated on landing of F-04-APPX appointment partial unique index.

F-05-02 — Active invoice status policy
    Selected option: Approve the proposed predicate `status NOT IN ('cancelled', 'refunded')`.
    Decision status: APPROVED
    Approved by: Ravindra Kumar Shori (Business Owner, Database Architect, DBA, Lead Programmer)
    Decision date: 2026-11-29
    Rationale: The predicate is consistent with the verified invoice lifecycle (see F05_02_INVOICE_LIFECYCLE_REVIEW.md): draft/sent/partially_paid/paid/overdue occupy appointment-level uniqueness; cancelled and refunded are terminal void-equivalent states that permit reissue.
    Conditions or implementation notes:
      Approved architectural principles:
        1. Cancelled and fully refunded invoices remain preserved as historical financial records.
        2. Partial refunds do not automatically release appointment-level invoice uniqueness; the invoice remains active through its partially_paid state.
        3. A replacement invoice may be created after the original invoice reaches an approved terminal state.
        4. Deposits with appointment_id IS NULL are excluded from appointment-specific uniqueness enforcement.
        5. The database partial unique index is a separate implementation safeguard, subject to F-05-APPX approval.
        6. The predicate must be revisited if future invoice statuses or lifecycle transitions are introduced.
      Implementation status: NOT IMPLEMENTED. Production status: NOT AUTHORISED.
      Implementation dependencies: implement the `overdue` transition mechanism (currently an orphan enum — read by reports, written nowhere); define and test the complete invoice state machine; populate `invoices.cancelled_at` during cancellation; add deposit workflow tests (NULL appointment_id); remediate invoice-numbering concurrency (F-05-06 + parallel `nextPatientCode()` race); add transactional invoice-creation safeguards (F-05-07); validate PostgreSQL 18.6 + Prisma 5.22 compatibility.

F-05-03 — Partial refund modelling
    Selected option: B — Dedicated Refund Ledger
    Decision status: APPROVED — CONDITIONS APPLY
    Approved by: Ravindra Kumar Shori (Business Owner, Database Architect, DBA, Lead Programmer)
    Decision date: 2026-11-29
    Rationale: Rev 1.1 B11 alignment; first-class audit; native support for multiple partial refunds per payment; DB-enforceable cumulative-refund protection; row-for-row gateway reconciliation.
    Conditions or implementation notes: Mandatory conditions and the four dependent sub-decisions
      F-05-03a (Shadow backfill — additive), F-05-03b (Separate migration for payment_method
      reconciliation), F-05-03c (Nullable approver with source-specific rules), F-05-03d
      (refund.failed handling in the same Stage 2 PR) are recorded in
      docs/database/F05_03_OWNER_DECISION_BRIEF.md and in docs/database/OWNER_DECISION_REGISTER.md
      Appendix — all five APPROVED — CONDITIONS APPLY on 2026-11-29. Governance scope: owner
      decision only (Gate 1). Architecture technical verification, implementation completion,
      and production adoption remain NOT AUTHORISED. Stage 2 implementation NOT AUTHORISED.

F-05-04 — Multiple invoices per appointment
    Selected option:
    Decision status:
    Approved by:
    Decision date:
    Rationale:
    Conditions or implementation notes:

F-04-APPX — Appointment partial unique index
    Selected option:
    Decision status:
    Approved by:
    Decision date:
    Rationale:
    Conditions or implementation notes:

F-05-APPX — Invoice partial unique index
    Selected option:
    Decision status:
    Approved by:
    Decision date:
    Rationale:
    Conditions or implementation notes:
```

---

## Preservation statement

This brief is documentation-only. It does not authorise any code, schema, migration, or production action. The existing `OWNER_DECISION_REGISTER.md`, `OWN04_OWN05_FINAL_INTEGRITY_REVIEW.md`, `OWN04_OWN05_DOCUMENTATION_CONSISTENCY_REPORT.md`, `PR4_DRIFT_OPERATION_REGISTER.md`, `DATABASE_ARCHITECTURE_MASTER_PLAN.md`, and `DATABASE_OBJECT_INVENTORY.md` are unchanged. The pre-existing untracked `database/# PPMS Clinical Business Requiremen.txt` is preserved untouched.
