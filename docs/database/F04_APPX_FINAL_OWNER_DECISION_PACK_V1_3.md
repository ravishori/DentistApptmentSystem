# F-04-APPX — Final Owner Decision Pack v1.3

**Status:** DECISION PACK v1.3 — not an owner approval
**Author:** Claude (independent reconciliation)
**Project authority:** Ravindra Kumar Shori — Business Owner, Database Architect, DBA, Lead Programmer
**Date:** 2026-11-29
**Branch:** `db/r01-r02-prep` at HEAD `eaa948a0f834c1d147f24af17d86b6825599802e`
**Source:** [F04_APPX_FINAL_OWNER_DECISION_PACK_V1_2.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_2.md)
**Preserves unchanged:** v1 ([F04_APPX_FINAL_OWNER_DECISION_PACK.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK.md)), v1.1 ([F04_APPX_FINAL_OWNER_DECISION_PACK_V1_1.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_1.md)), v1.2 ([F04_APPX_FINAL_OWNER_DECISION_PACK_V1_2.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_2.md)).

Implementation authorisation: **NOT GRANTED.** All six owner-approval fields in §7 are **blank**.

Evidence labels: **VERIFIED / CONDITIONAL / NOT IMPLEMENTED / NOT VERIFIED / REQUIRES OWNER DECISION**.

---

## 1. Critical stale-release scenario

### 1.1 The unsafe sequence (surfaced by owner review of v1.2 §7.3)

1. Appointment **A** on slot **S** is classified `no_show`. `appointment_slots.is_booked` remains `true`.
2. A separate release operation (manual or automatic) commits `is_booked=false` on **S**.
3. Appointment **B** books slot **S**. `is_booked=true` on **S**; `appointments.slot_id = S` for row **B** with status `scheduled` (or later `confirmed`/`in_progress`).
4. A **delayed** or **retried** release operation for appointment **A** fires — for example, a late-running scheduler tick, a double-submission from the UI, or a queue retry after an earlier timeout.
5. If the release handler conditions release on `is_booked=true` alone, it will clear **B's** valid occupancy, producing a double-active-booking hole and an operational incident.

### 1.2 What the release handler must NOT do

- **Must NOT** treat `is_booked=true` on the slot as proof that appointment **A** still owns the slot.
- **Must NOT** issue `UPDATE appointment_slots SET is_booked=false WHERE id=:slot_id` without a predicate that proves **A** is the current live reason for the hold.
- **Must NOT** ignore the possibility of out-of-order delivery (manual + automatic release firing for the same appointment, or two scheduler ticks firing before the first commits).

---

## 2. Verified writers of `appointment_slots.is_booked`

Full code-level inventory ([apps/api/src/modules/appointments/appointments.service.ts](apps/api/src/modules/appointments/appointments.service.ts) and [apps/api/src/modules/clinic-management/scheduling.service.ts](apps/api/src/modules/clinic-management/scheduling.service.ts)):

| # | File / line | Operation | Direction | Context |
|---|---|---|---|---|
| W-1 | [appointments.service.ts:123](apps/api/src/modules/appointments/appointments.service.ts:123) | seed/create path initial `isBooked: false` | — | Factory default |
| W-2 | [appointments.service.ts:150–151](apps/api/src/modules/appointments/appointments.service.ts:150) | Booking atomic claim: `updateMany WHERE isBooked=false AND isBlocked=false → isBooked=true` | `false → true` | Service-layer booking; verifies `count===1` |
| W-3 | [appointments.service.ts:235](apps/api/src/modules/appointments/appointments.service.ts:235) | Cancel: sets `isBooked=false` | `true → false` | Inside `$transaction` with status change to `cancelled`, inside the specific `appt.slotId` match |
| W-4 | [appointments.service.ts:274](apps/api/src/modules/appointments/appointments.service.ts:274) | Seed default `isBooked: false` | — | Factory default |
| W-5 | [appointments.service.ts:287–288](apps/api/src/modules/appointments/appointments.service.ts:287) | Reschedule new-slot atomic claim | `false → true` | New slot; `count===1` verified |
| W-6 | [appointments.service.ts:308](apps/api/src/modules/appointments/appointments.service.ts:308) | Reschedule original-slot release | `true → false` | Inside `$transaction` on the specific `originalSlotId` |
| W-7 | [scheduling.service.ts:124](apps/api/src/modules/clinic-management/scheduling.service.ts:124) | `isBooked: true` on write | — | Scheduling / assignment path |
| W-8 | [scheduling.service.ts:160](apps/api/src/modules/clinic-management/scheduling.service.ts:160) | `isBooked: true` on chair assignment | — | Chair assignment |
| W-9 | [scheduling.service.ts:228](apps/api/src/modules/clinic-management/scheduling.service.ts:228) | `isBooked: false` | — | Scheduling release path |

Observations:
- Every current writer touches **a specific `slot.id`** context (never a slot id derived from another appointment).
- There is **no writer** today that releases a slot based solely on an appointment's `status='no_show'` — the no-show release flow is **NOT IMPLEMENTED**.
- Cancellation (W-3) releases `is_booked` only inside the cancel `$transaction`, immediately after the appointment row updates. No stale-release window because the cancel + release happen together.
- Reschedule (W-5 + W-6) similarly releases old slot and claims new slot inside one `$transaction`.

The stale-release safety concern does **not** exist in the current committed code because there is no post-classification release handler at all. It becomes a design concern **only** when the F-04-APPX-NS release handler is introduced in Stage 2.

---

## 3. Safe stale-release protocol — **design only, not implemented**

### 3.1 Design requirement

The release handler for appointment **A** must satisfy all of the following invariants:

| # | Invariant |
|---|---|
| I-1 | The release operation concerns the specific appointment **A**, identified by `appointment_id`. |
| I-2 | The handler reads **A**'s current state inside a `$transaction` and verifies it is still `status='no_show'` and has the original `slot_id`. |
| I-3 | The handler's `UPDATE appointment_slots SET is_booked=false` is conditional on **no other appointment currently occupying the slot in an active status**. |
| I-4 | The handler is idempotent: a second invocation on an already-released slot is a no-op that writes no state and no duplicate audit row. |
| I-5 | The handler is concurrency-safe: two concurrent release attempts on **A** produce exactly one `audit_logs` row and exactly one state change (or none, if the slot is already released). |
| I-6 | The handler must not touch `is_booked` of a slot now occupied by a **different** active appointment **B**. |
| I-7 | F-04-06 principle 3 is respected: the appointment-state side effect and the slot-state side effect commit together. |
| I-8 | F-04-07 Option C provisions are honoured: classification and release remain distinct events; manual (provision 2) and automatic (provisions 3–4) release are both supported. |

### 3.2 Proposed protocol — single `$transaction`

Pseudocode — **design only; no code is proposed to be written as part of this pack**:

```
await prisma.$transaction(async (tx) => {
  // Step 1 — lock appointment A's row by primary key
  const a = await tx.$queryRaw`
    SELECT id, slot_id, status, clinic_id
      FROM appointments
     WHERE id = ${appointmentId}
     FOR UPDATE`;
  if (!a || a.status !== 'no_show' || !a.slot_id) return;        // idempotent no-op

  const slotId = a.slot_id;

  // Step 2 — lock appointment_slots row by primary key
  const s = await tx.$queryRaw`
    SELECT id, is_booked, is_blocked
      FROM appointment_slots
     WHERE id = ${slotId}
     FOR UPDATE`;
  if (!s) return;                                                 // defensive

  // Step 3 — PROOF OF OWNERSHIP: is there any OTHER appointment on this slot
  //          currently in an active status? If yes, DO NOT touch is_booked;
  //          A no longer owns this slot.
  const occupied = await tx.$queryRaw`
    SELECT 1
      FROM appointments
     WHERE slot_id = ${slotId}
       AND id <> ${appointmentId}
       AND status IN ('scheduled','confirmed','in_progress')
     LIMIT 1`;
  if (occupied.length > 0) {
    // A was the earlier occupant; the slot has been released and
    // re-booked by B. Nothing to release. Write an audit row recording
    // the detected stale release.
    await tx.auditLog.create({
      data: {
        clinicId: a.clinic_id, userId: actorIdOrNull,
        action: 'update', entityType: 'appointment_slots', entityId: slotId,
        meta: {
          event_name: 'release.no_show.stale_detected',
          appointment_id: appointmentId,
          source: source,         // 'manual' | 'automatic'
          current_occupant_present: true
        }
      }
    });
    return;
  }

  // Step 4 — conditional release
  if (s.is_booked === true) {
    await tx.appointmentSlot.update({
      where: { id: slotId },
      data:  { isBooked: false }
    });
    await tx.auditLog.create({
      data: {
        clinicId: a.clinic_id, userId: actorIdOrNull,
        action: 'update', entityType: 'appointment_slots', entityId: slotId,
        meta: {
          event_name: 'release.no_show.released',
          appointment_id: appointmentId,
          source: source,
          policy_snapshot: /* F-04-07 config at time of release */ undefined
        }
      }
    });
  } else {
    // Already released; idempotent no-op
    await tx.auditLog.create({
      data: {
        clinicId: a.clinic_id, userId: actorIdOrNull,
        action: 'update', entityType: 'appointment_slots', entityId: slotId,
        meta: {
          event_name: 'release.no_show.already_released',
          appointment_id: appointmentId, source: source
        }
      }
    });
  }
});
```

### 3.3 Why this is safe against the v1.2 §7.3 scenario

- **Step 3** is the proof-of-ownership check: if any row **other than A** currently sits in an active status on slot **S**, the handler leaves `is_booked` alone. B's valid occupancy is untouched.
- **Step 1** and **Step 2** acquire ordered row locks: `appointments.A` first, then `appointment_slots.S`. Any concurrent booking attempting P-1 (`UPDATE appointment_slots WHERE is_booked=false`) on **S** will serialise against Step 2's lock; no interleaving against the proof-of-ownership check.
- **Step 4** is conditional on `s.is_booked === true` to express idempotency explicitly, though Step 3 already covers the "already released + re-booked" case.
- **Audit rows** differentiate `released`, `already_released`, and `stale_detected` events, so an operator reviewing audit logs can tell real releases from stale-release attempts.

### 3.4 Lock order and transaction boundary (consolidated)

| Transaction | Lock order | Row-lock type |
|---|---|---|
| Booking (W-2) | `appointment_slots.id` first (via conditional UPDATE which acquires a row-level lock), then `appointments` INSERT | row lock on the slot row via UPDATE's own write lock |
| Cancel (W-3) | `appointments.id` first (UPDATE), then `appointment_slots.id` (UPDATE) | UPDATE's row lock |
| Reschedule (W-5 + W-6) | new slot UPDATE (atomic claim) first, then old `appointments.id` UPDATE, then old slot UPDATE | UPDATE row locks |
| **No-show release (PROPOSED)** | `appointments.id` (`FOR UPDATE`), then `appointment_slots.id` (`FOR UPDATE`), then ownership probe on `appointments`, then conditional UPDATE | `SELECT … FOR UPDATE` row locks |

**Design observation:** the booking (W-2) acquires its slot row-lock via the atomic conditional UPDATE, whereas the proposed release handler acquires it via explicit `SELECT … FOR UPDATE`. Both variants acquire the same PostgreSQL row-level write lock, so they do not deadlock against each other on the slot row. The two transactions **do** need consistent lock ordering if they ever both touch the appointment row and the slot row — the proposed protocol locks appointment first, then slot, to match the natural dataflow (classification carries the appointment id, not the slot id).

### 3.5 Required validation before Stage 2 (not performed here)

- The ordered-lock approach must be **rehearsed on a disposable PG 18.6 + Prisma 5.20 cluster** with concurrency tests simulating the scenarios in §1 and §7. **NOT VERIFIED** in this task.
- The Step 1/2 raw SQL `SELECT … FOR UPDATE` calls must be vetted against Prisma's parameterisation to avoid SQL injection. Design assumes `$queryRaw` with parameter binding; **NOT VERIFIED** until implemented.

### 3.6 Alternative designs — recorded as owner options, not applied

If the owner determines the above protocol is operationally inadequate, three alternatives are available — **each requires separate schema-change authorisation NOT granted here**:

| Alt | Mechanism | New schema? | Trade-off |
|---|---|---|---|
| **Alt-1** — Back-reference column on `appointment_slots` | Add `appointment_slots.current_appointment_id UUID?` that tracks the currently-active owner | YES | Clean ownership proof; writers must keep the pointer current; migration required |
| **Alt-2** — Occupancy enum on slot | Replace `is_booked boolean` with `occupancy enum ('free','booked','holding_no_show')` | YES | Distinguishes hold vs booking; migration required |
| **Alt-3** — Release tracking on appointment (NS Design B) | Add `appointments.no_show_at`, `appointments.slot_released_at` | YES | Explicit release audit trail at appointment row; migration required |

The §3.2 protocol does **not** require any of Alt-1/2/3 to be safe against the §1 scenario; it achieves safety through the ownership probe (Step 3). The alternatives offer stronger auditability or simpler queries at the cost of a schema change.

### 3.7 Owner decision — **F-04-APPX-NS-STALE (NEW)**

- Options:
  - **STALE-1** — Adopt the §3.2 proof-of-ownership protocol without schema change (recommended).
  - **STALE-2** — Adopt Alt-1 (back-reference column) in addition to the §3.2 protocol.
  - **STALE-3** — Adopt Alt-2 (occupancy enum).
  - **STALE-4** — Adopt Alt-3 (Design B release-trace fields) — aligns with the earlier F-04-APPX-NS Design B.
- Selected: ______ Approved by: ______ Date: ______
- All schema-change alternatives require **separate schema-change authorisation NOT granted by this pack**.

---

## 4. Technical precision corrections (3-A through 3-D)

### 4.1 3-A — Unique violation codes

- **PostgreSQL SQLSTATE for a unique_violation: `23505`.** This is the authoritative error class any direct-SQL client will observe.
- **Prisma client representation:** a `PrismaClientKnownRequestError` with `code = 'P2002'` and `meta.target` listing the index name. Prisma maps SQLSTATE `23505` to `P2002`, but code paths that do raw SQL (e.g., `$queryRaw`) may surface the underlying `23505` directly.
- Design corollary: application code that handles unique-violations for the partial unique index must catch **both** forms: `PrismaClientKnownRequestError` with `code === 'P2002'` (typical Prisma writes) **and** raw SQLSTATE `23505` from `$executeRawUnsafe`/`$queryRaw` paths.
- Prior packs' conflation of these two labels is corrected here.

### 4.2 3-B — Locking terminology

Precise terms used in this pack:

| Term | Meaning |
|---|---|
| Ordinary `SELECT` | No row lock; MVCC snapshot read; does not block writers; does not conflict with other readers. |
| `SELECT … FOR UPDATE` | Acquires a row-level write lock; blocks concurrent `FOR UPDATE`, writes, and `FOR NO KEY UPDATE`; does not block ordinary reads. |
| `SELECT … FOR SHARE` | Row-level share lock; blocks writers; not used in this pack. |
| Conditional `UPDATE` (e.g., `UPDATE … WHERE is_booked=false`) | Acquires a row-level write lock on the matched row; returns affected-row count; concurrent conditional UPDATE serialises on the row lock. |
| `INSERT` | Acquires a row-level write lock on the new row; participates in unique-index enforcement. |

Prior wording about "long-running readers" is withdrawn as unsupported — MVCC behaviour of long readers against UPDATE writers is PG-version- and workload-dependent and is **not a claim this pack asserts without disposable-DB evidence**.

### 4.3 3-C — Direct-SQL audit coverage

- No database-level audit (no `pgaudit` extension, no custom audit trigger) is configured in the committed schema. Direct-SQL audit coverage is **NOT IMPLEMENTED** today.
- The HTTP-interceptor audit covers only paths that go through the NestJS application — not `psql` sessions, not Prisma Studio direct writes, not database-admin tools.
- If direct-SQL audit becomes a requirement, it is a **separate** owner decision (NOT surfaced here); options include enabling `pgaudit` (requires server-side extension install) or writing a trigger-based audit (requires schema change). Neither is authorised.

### 4.4 3-D — Reconciliation terminology (F-04-APPX-REC Clarification A)

Restated for precision:

> **Clarification A — Manual-only repair; read-only detection/reporting job.**
>
> - The **job** is **read-only**: it performs `SELECT` queries only; it does NOT modify any row.
> - The job **detects** discrepancies (e.g. `appointment_slots.is_booked=true` on a slot whose linked appointment is already `cancelled`, or vice versa) and **reports** them by writing `audit_logs` INSERTs and routing an alert.
> - **The job never performs a repair.**
> - **Repair** is a **separate, human-authorised** action performed by a `clinic_admin` or `super_admin` after reviewing the detection report. Repair may be a staff-driven API call or a one-off DBA-executed statement under owner approval; in either case it writes its own `audit_logs` row with `meta.event_name='reconcile.repair'` and is **not** triggered by the job.
> - This distinction protects against automation errors in the reconciliation path.

v1.2 wording that treated the detection job and the repair as a single "reconciliation operation" is corrected here.

---

## 5. Evidence inspected

| Area | File | Line / symbol | Evidence label |
|---|---|---|---|
| `is_booked` writers | [apps/api/src/modules/appointments/appointments.service.ts](apps/api/src/modules/appointments/appointments.service.ts) | 123, 150–151, 235, 274, 287–288, 308 | **VERIFIED** |
| Scheduling `is_booked` writers | [apps/api/src/modules/clinic-management/scheduling.service.ts](apps/api/src/modules/clinic-management/scheduling.service.ts) | 124, 160, 228 | **VERIFIED** |
| Cancel path (transaction boundary) | appointments.service.ts | 215–245 | **VERIFIED** |
| Reschedule path | appointments.service.ts | 253–335 | **VERIFIED** |
| State machine | appointments.service.ts | 371–380 | **VERIFIED** |
| Appointment controller routes (audit surface) | [apps/api/src/modules/appointments/appointments.controller.ts](apps/api/src/modules/appointments/appointments.controller.ts) | 65, 75, 86, 138, 153, 168 | **VERIFIED** |
| AuditInterceptor (global, out-of-transaction) | [apps/api/src/common/interceptors/audit.interceptor.ts](apps/api/src/common/interceptors/audit.interceptor.ts) | 23, 70; [apps/api/src/app.module.ts:106](apps/api/src/app.module.ts:106) | **VERIFIED** |
| No-show release handler | — | — | **NOT IMPLEMENTED** |
| F-04-07 Option C scheduler | — | — | **NOT IMPLEMENTED** |
| Reconciliation job | — | — | **NOT IMPLEMENTED** |
| pgaudit / DB-level audit | — | — | **NOT IMPLEMENTED** |
| Prisma 5.20 `CREATE INDEX CONCURRENTLY` auto-detection in `migrate deploy` | Prisma docs | — | **NOT VERIFIED** (disposable-DB rehearsal required) |
| Proposed §3.2 stale-release protocol | — | — | **NOT IMPLEMENTED; design only** |
| Existing tests | `m7-booking.spec.ts`, `m7-concurrency.int.spec.ts`, `slots-manage.*spec.ts`, `appointments-slot-routes.http.spec.ts`, `reminder-dedupe.int.spec.ts` | — | **NOT VERIFIED in this task** — files exist, tests not executed by this task |

---

## 6. Updated six-decision matrix (plus new F-04-APPX-NS-STALE)

### 6.1 Previously surfaced (unchanged from v1.2)

| ID | Decision | v1.3 recommendation | Status |
|---|---|---|---|
| OWN-04 | Cardinality (1:1 vs 1:N) | 1:N (subject to HIST caveat) | **PENDING** |
| F-04-APPX | Partial unique index design | Partial unique with predicate `slot_id IS NOT NULL AND status IN ('scheduled','confirmed','in_progress')` | **PENDING** |
| F-04-APPX-REC | Reconciliation + repair authority | Clarification A (read-only job; manual, human-authorised repair) | **PENDING** |
| F-04-APPX-NS | No-show invariant + release model | Option 2-revised + Design A | **PENDING** |
| F-04-APPX-CMPL | Completed status + slot release timing | No pre-recommendation | **PENDING** |
| F-04-APPX-HIST | Terminal retention policy (H-1…H-4) | No pre-recommendation | **PENDING** |

### 6.2 New — F-04-APPX-NS-STALE

| ID | Decision | v1.3 recommendation | Status |
|---|---|---|---|
| **F-04-APPX-NS-STALE** | Stale-release safety protocol | **STALE-1** — adopt the §3.2 proof-of-ownership protocol without schema change; Alt-1/2/3 held as separately authorised schema-change options | **PENDING** |

All approval fields blank. Owner retains final authority on all seven.

---

## 7. Implementation dependencies (unchanged, with addition)

Hard prerequisites:

1. All seven owner decisions approved (OWN-04, F-04-APPX, F-04-APPX-REC, F-04-APPX-NS, F-04-APPX-CMPL, F-04-APPX-HIST, F-04-APPX-NS-STALE).
2. If STALE-2/3/4 chosen: separate schema-change authorisation.
3. Pre-flight duplicate check returns zero rows.
4. Prisma 5.20 + PG 18.6 rehearsal confirms both the `CREATE INDEX CONCURRENTLY` migration path and the §3.2 locking protocol under concurrency tests.
5. Migration file contains **only** the single `CONCURRENTLY` statement.
6. Service-layer changes (NS release handler per STALE choice, any CMPL / HIST changes) land in a separate preceding PR.
7. In-transaction audit writes use `tx.auditLog.create` with `meta.event_name` discriminators (`release.no_show.released`, `release.no_show.already_released`, `release.no_show.stale_detected`, `reconcile.*`, etc.).
8. Three-stage DBA + owner + ops sign-off recorded.
9. Backup / restore drill current (PAC-LG-007).

---

## 8. Governance (unchanged)

- Design approval ≠ implementation authorisation.
- F-04-APPX-REC approval ≠ reconciliation exists.
- F-04 audit-contract approval ≠ audit implementation exists.
- Migration rehearsal + backup/restore remain outstanding.
- **Stage 2 implementation: NOT AUTHORISED.**
- **PR #4 merge: NOT AUTHORISED.**
- **Gate 4 production adoption: NO-GO.**
- Refund workstream (F-05-03 + sub-decisions, GOV-01/01b/02) held, unchanged.
- Repository is **not production-ready**.

---

## 9. Explicit non-actions

- No application source, Prisma schema, canonical SQL, enum, column, migration, Razorpay configuration, or database state modified by this pack.
- No commit, push, merge, reset, stash, clean, or branch switch.
- No database connection; no production credential inspection; no test execution.
- No owner approval field filled.
- v1, v1.1, v1.2 files **unchanged**.
- No schema change proposed as "already approved"; all Alt-1/2/3 schema options held as **separately authorised** — not granted here.

---

## 10. Related documents

- [docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK.md) (v1)
- [docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_1.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_1.md)
- [docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_2.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_2.md)
- [docs/database/F04_APPX_APPOINTMENT_PARTIAL_UNIQUE_INDEX_OWNER_DECISION_BRIEF.md](docs/database/F04_APPX_APPOINTMENT_PARTIAL_UNIQUE_INDEX_OWNER_DECISION_BRIEF.md)
- [docs/database/F04_APPX_TECHNICAL_CLARIFICATION_ADDENDUM.md](docs/database/F04_APPX_TECHNICAL_CLARIFICATION_ADDENDUM.md)
- [docs/database/OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md)
- [docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md](docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md)
- [docs/database/CORE_CLINIC_FEATURE_PRIORITISATION.md](docs/database/CORE_CLINIC_FEATURE_PRIORITISATION.md)
- [docs/database/DATABASE_MIGRATION_STRATEGY.md](docs/database/DATABASE_MIGRATION_STRATEGY.md)
- [database/migrations/00000000000000_init/README.md](database/migrations/00000000000000_init/README.md)
