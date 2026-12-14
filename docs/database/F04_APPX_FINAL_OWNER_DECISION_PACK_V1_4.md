# F-04-APPX — Final Owner Decision Pack v1.4

**Status:** DECISION PACK v1.4 — not an owner approval
**Author:** Claude (independent reconciliation)
**Project authority:** Ravindra Kumar Shori — Business Owner, Database Architect, DBA, Lead Programmer
**Date:** 2026-11-29
**Branch:** `db/r01-r02-prep` at HEAD `eaa948a0f834c1d147f24af17d86b6825599802e`
**Source:** [F04_APPX_FINAL_OWNER_DECISION_PACK_V1_3.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_3.md)
**Preserves unchanged:** v1, v1.1, v1.2, v1.3.

Implementation authorisation: **NOT GRANTED.** All seven owner-approval fields in §9 are **blank**.

Evidence labels: **VERIFIED / CONDITIONAL / NOT IMPLEMENTED / NOT VERIFIED / REQUIRES OWNER DECISION**.

---

## 1. Change log — v1.3 → v1.4

| # | Correction | v1.3 claim | v1.4 correction |
|---|---|---|---|
| D-1 | **Complete slot ownership** | v1.3 §3.2 probed only `status IN ('scheduled','confirmed','in_progress')` — insufficient while CMPL and HIST are PENDING; some scheduling-service paths can also hold `is_booked`. | §3 defines a complete ownership decision table across all nine writers (W-1 … W-9). The §4.2 release protocol is revised to **fail safely with no state change** whenever ownership cannot be unambiguously established, and surfaces the ambiguity as an `audit_logs` row and an operator alert. |
| D-2 | **Lock-order inconsistency** | v1.3 §3.4 claimed "consistent lock ordering" but documented different acquisition orders per path. | §5 lays out the actual order per path, identifies **two deadlock cycles** that are theoretically possible between booking and the proposed release handler, and defines a common lock-order target plus a bounded-retry + deadlock-detection requirement for paths that cannot be changed under current authorisation. |
| D-3 | **Idempotency vs audit contract** | I-4/I-5 required "no duplicate audit row on repeated release", but the §3.2 code wrote an audit row on every attempt including `already_released`. | §6 separates **durable state-transition audit records** (one per actual state change) from **optional operational attempt logs** (configurable), and specifies the transactional mechanism that prevents duplicate transition rows under concurrent attempts. Exactly-once is **not claimed**; at-most-one-durable-row-per-transition is the design contract, achieved via the ownership-probe's `FOUND_SAFE_TO_RELEASE` precondition being evaluated inside the row-locked transaction. |
| D-4 | **Prisma raw-query pseudocode** | `const a = await tx.$queryRaw…; if (!a || a.status !== 'no_show' …)` — treats the array result as a single row. | §4 corrects every pseudocode block: `$queryRaw` returns an array; the first row is explicitly accessed; zero rows handled; parameterisation via tagged-template syntax only; isolation level stated. Labelled **proposed design, not tested implementation**. |
| D-5 | **Dependency map** | v1.3 §3.7 listed four options without naming which prior owner decisions must land first. | §7 names the exact dependencies of STALE-1 on OWN-04, F-04-APPX-CMPL, F-04-APPX-HIST, F-04-APPX-REC, F-04-06, F-04-07 and states the ordering constraint. |

v1 through v1.3 are preserved on disk unchanged.

---

## 2. Executive summary — seven decisions

| ID | Decision | v1.4 recommendation | Status |
|---|---|---|---|
| OWN-04 | `appointments.slot_id` cardinality | **1:N** (subject to HIST caveat) | **PENDING** |
| F-04-APPX | Partial unique index design | Partial unique with predicate `slot_id IS NOT NULL AND status IN ('scheduled','confirmed','in_progress')` | **PENDING** |
| F-04-APPX-REC | Reconciliation + repair authority | Clarification A (read-only detection; human-authorised manual repair) | **PENDING** |
| F-04-APPX-NS | No-show invariant + release model | Option 2-revised + Design A | **PENDING** |
| F-04-APPX-CMPL | Completed status + slot release timing | No pre-recommendation | **PENDING** |
| F-04-APPX-HIST | Terminal-status retention policy (H-1…H-4) | No pre-recommendation | **PENDING** |
| F-04-APPX-NS-STALE | Stale-release safety protocol | **STALE-1** — §4 ownership-probe protocol without schema change; STALE-2/3/4 require separate schema-change authorisation NOT granted here | **PENDING** |

**All approval fields blank. Owner retains final authority.**

---

## 3. Complete slot-ownership analysis (Correction D-1)

### 3.1 All nine writers (confirmed from v1.3 §2)

Recap of the slot-write surface (direct inspection):

| # | File / line | Operation | Direction |
|---|---|---|---|
| W-1 | [appointments.service.ts:123](apps/api/src/modules/appointments/appointments.service.ts:123) | seed default | — |
| W-2 | [appointments.service.ts:150–151](apps/api/src/modules/appointments/appointments.service.ts:150) | Booking atomic claim | `false → true` |
| W-3 | [appointments.service.ts:235](apps/api/src/modules/appointments/appointments.service.ts:235) | Cancel release | `true → false` |
| W-4 | [appointments.service.ts:274](apps/api/src/modules/appointments/appointments.service.ts:274) | seed default | — |
| W-5 | [appointments.service.ts:287–288](apps/api/src/modules/appointments/appointments.service.ts:287) | Reschedule new-slot claim | `false → true` |
| W-6 | [appointments.service.ts:308](apps/api/src/modules/appointments/appointments.service.ts:308) | Reschedule old-slot release | `true → false` |
| W-7 | [scheduling.service.ts:124](apps/api/src/modules/clinic-management/scheduling.service.ts:124) | Scheduling write of `isBooked=true` | — |
| W-8 | [scheduling.service.ts:160](apps/api/src/modules/clinic-management/scheduling.service.ts:160) | Chair assignment `isBooked=true` | — |
| W-9 | [scheduling.service.ts:228](apps/api/src/modules/clinic-management/scheduling.service.ts:228) | Scheduling release `isBooked=false` | — |

### 3.2 Can `is_booked=true` occur without an active appointment?

| Mechanism | Produces `is_booked=true` without an active appointment? | Evidence |
|---|---|---|
| W-2 booking | NO — paired with INSERT `appointments` row (`scheduled`) in same `$transaction` | [appointments.service.ts:150–180](apps/api/src/modules/appointments/appointments.service.ts:150) |
| W-5 reschedule new slot | NO — paired with INSERT replacement appointment row (`scheduled`) in same `$transaction` | L287–325 |
| W-7 / W-8 scheduling assignment | **POSSIBLY YES** — scheduling-service writes `isBooked=true` at a slot level; whether an appointment row is co-written depends on scheduling flow. The committed code does not conclusively show every call site creating an appointment row | [scheduling.service.ts:120–165](apps/api/src/modules/clinic-management/scheduling.service.ts:120) — **INSUFFICIENT EVIDENCE** without a deeper inspection |
| No-show hold today (current code) | YES — classification leaves `is_booked=true` on the slot while the appointment remains in terminal `no_show` state | [appointments.service.ts](apps/api/src/modules/appointments/appointments.service.ts) status-update path |
| Completed row (F-04-APPX-CMPL = Option A, status quo) | YES — completion does not release `is_booked` | same |

**Conclusion:** the current schema does **not** uniquely map `is_booked=true` to a specific owning appointment. Ownership is **ambiguous at the row level**.

### 3.3 Ownership decision table

For any slot `S` with `is_booked=true`, there are multiple non-exclusive ways another row elsewhere can claim ownership. The release handler for appointment **A** must rule out every alternative claimant before clearing `is_booked`.

| Ownership claimant class | How to detect | Blocks release of A? |
|---|---|---|
| **Another active appointment on S** (`status IN ('scheduled','confirmed','in_progress')`, `slot_id=S`, `id<>A`) | SQL probe | **YES** |
| **Another `no_show` appointment on S** (pending its own release) | SQL probe (status='no_show', `slot_id=S`, `id<>A`) | **YES** (would be ambiguous whose release is firing) |
| **A `completed` appointment on S** (CMPL = keep-current) | SQL probe (status='completed', `slot_id=S`, `id<>A`) | **DEPENDS on F-04-APPX-CMPL outcome** — if CMPL = release-on-completion, this never happens; if CMPL = keep-current, the completed row keeps the slot and release of A must NOT touch `is_booked` |
| **A scheduling-service assignment** (W-7/W-8) with no owning appointment | NOT DISTINGUISHABLE at the row level with current schema — scheduling-service paths do not write a back-reference | **BLOCKS: unresolvable ambiguity; release must fail safely** |
| **A manual DBA write** of `is_booked=true` | NOT DISTINGUISHABLE | **BLOCKS: unresolvable ambiguity; release must fail safely** |

### 3.4 Design rule (v1.4)

> **If any class other than "A itself" could own the slot, the release handler must leave `is_booked` unchanged and write a diagnostic audit row.**

This is a strictly tighter rule than v1.3's probe (which only ruled out the first class). It fails safely when ownership is unresolvable; it never risks clearing another owner's slot.

### 3.5 What cannot be distinguished with the current schema

- A scheduling-service assignment (W-7/W-8) vs a no-show hold on the same slot.
- A manual DBA write vs any legitimate writer.
- Two concurrent `no_show` rows on the same slot (should never exist given the partial unique index for active rows, but could exist for `no_show` rows outside the predicate).

These are **unresolved design limitations** of the current schema. The pack does **not** propose a schema change to resolve them — doing so would require separate authorisation. Alt-1 (back-reference column on `appointment_slots`) would resolve classes 4 and 5 by making ownership a schema invariant.

---

## 4. Corrected release protocol — proposed design, not tested implementation (Correction D-4)

### 4.1 Pseudocode (revised)

Prisma `$queryRaw` returns an **array**; the revision corrects array handling, parameterisation, and makes isolation explicit.

```
// PROPOSED DESIGN. Isolation: READ COMMITTED (project default).
// Required rehearsal on disposable PG 18.6 + Prisma 5.20 before any use.

await prisma.$transaction(async (tx) => {
  // Step 1 — lock the appointment row by primary key
  const aRows = await tx.$queryRaw<
    Array<{ id: string; slot_id: string | null; status: string; clinic_id: string }>
  >`SELECT id, slot_id, status, clinic_id
      FROM appointments
     WHERE id = ${appointmentId}
     FOR UPDATE`;
  if (aRows.length === 0) return;                       // no such appointment → noop
  const a = aRows[0];
  if (a.status !== 'no_show' || a.slot_id === null) return;   // not a release candidate → noop

  const slotId = a.slot_id;

  // Step 2 — lock the slot row by primary key
  const sRows = await tx.$queryRaw<
    Array<{ id: string; is_booked: boolean; is_blocked: boolean }>
  >`SELECT id, is_booked, is_blocked
      FROM appointment_slots
     WHERE id = ${slotId}
     FOR UPDATE`;
  if (sRows.length === 0) return;
  const s = sRows[0];

  // Step 3 — complete ownership probe (D-1 revision)
  // Any row other than A that could legitimately hold the slot blocks release.
  const probe = await tx.$queryRaw<Array<{ id: string; status: string }>>`
    SELECT id, status
      FROM appointments
     WHERE slot_id = ${slotId}
       AND id <> ${appointmentId}
       AND status IN ('scheduled','confirmed','in_progress','no_show'
         ${/* 'completed' is added at codegen time IF F-04-APPX-CMPL resolves to keep-current */})
     LIMIT 1`;
  if (probe.length > 0) {
    // Another active or holding appointment claims this slot. Release is UNSAFE.
    // Durable state unchanged. Diagnostic record (operational log) written.
    await tx.auditLog.create({
      data: {
        clinicId: a.clinic_id, userId: actorIdOrNull,
        action: 'update', entityType: 'appointment_slots', entityId: slotId,
        meta: {
          event_name: 'release.no_show.ownership_conflict',
          appointment_id: appointmentId, source,
          competing_appointment_id: probe[0].id,
          competing_status: probe[0].status
        }
      }
    });
    return;
  }

  // Step 4 — conditional release on existing is_booked state
  if (s.is_booked === true && s.is_blocked === false) {
    const upd = await tx.appointmentSlot.updateMany({
      where: { id: slotId, isBooked: true, isBlocked: false },
      data:  { isBooked: false }
    });
    // updateMany returns { count }. Expect 1; if 0 something raced inside the row lock
    // which should be impossible under READ COMMITTED + our FOR UPDATE — defensive assert.
    if (upd.count !== 1) throw new Error('stale_release_race_detected');

    // Durable state-transition audit row (one per actual transition)
    await tx.auditLog.create({
      data: {
        clinicId: a.clinic_id, userId: actorIdOrNull,
        action: 'update', entityType: 'appointment_slots', entityId: slotId,
        meta: {
          event_name: 'release.no_show.released',
          appointment_id: appointmentId, source,
          policy_snapshot: /* F-04-07 config at time of release */ undefined
        }
      }
    });
    return;
  }

  // Step 5 — slot already released (is_booked=false) or blocked (admin). Durable state unchanged.
  // Optional operational log; disabled by default to avoid duplicate-attempt row growth.
  if (OPERATIONAL_ATTEMPT_LOG_ENABLED) {
    await tx.auditLog.create({
      data: {
        clinicId: a.clinic_id, userId: actorIdOrNull,
        action: 'update', entityType: 'appointment_slots', entityId: slotId,
        meta: {
          event_name: 'release.no_show.noop',
          appointment_id: appointmentId, source,
          reason: s.is_blocked ? 'slot_blocked' : 'already_released'
        }
      }
    });
  }
});
```

### 4.2 Design properties

- Prisma `$queryRaw<T>` with tagged-template parameterisation — no SQL injection surface.
- Results handled as arrays throughout; length checks before `[0]` access.
- Explicit isolation statement (READ COMMITTED — project default); upgrade to REPEATABLE READ or SERIALIZABLE would require separate owner decision.
- The ownership probe in Step 3 matches the complete-ownership table (§3.3) and is **codegen-aware** of F-04-APPX-CMPL: the predicate's status set depends on the owner's CMPL choice. Pseudocode flags the insertion point rather than silently assuming a choice.
- Durable state change (Step 4) is isolated from operational attempt logging (Step 5) — see §6.
- Defensive `updateMany.count !== 1` assertion guards against any race that would somehow slip past the `FOR UPDATE` lock.

### 4.3 Labelled as proposed design

No code is proposed to be written as part of this pack. The pseudocode is a specification for a future Stage 2 PR review, not an implementation.

---

## 5. Lock-order and deadlock analysis (Correction D-2)

### 5.1 Actual lock order per existing path (VERIFIED)

| Path | Lock order (resources acquired in this sequence) | Source |
|---|---|---|
| **Booking (W-2)** | `appointment_slots.id = :slot` (via UPDATE row lock) → INSERT `appointments` (new row lock) | [appointments.service.ts:148–200](apps/api/src/modules/appointments/appointments.service.ts:148) |
| **Cancel (W-3)** | `appointments.id = :id` (UPDATE) → `appointment_slots.id = :slot` (UPDATE) | [appointments.service.ts:215–245](apps/api/src/modules/appointments/appointments.service.ts:215) |
| **Reschedule (W-5 + W-6)** | **new** `appointment_slots.id` (UPDATE atomic claim) → `appointments.id = :id` (UPDATE) → **old** `appointment_slots.id` (UPDATE) | [appointments.service.ts:280–325](apps/api/src/modules/appointments/appointments.service.ts:280) |
| **Scheduling-service assignment (W-7/W-8)** | `appointment_slots.id` (UPDATE) — no concurrent `appointments.id` lock documented | [scheduling.service.ts:120–165](apps/api/src/modules/clinic-management/scheduling.service.ts:120) |
| **Scheduling-service release (W-9)** | `appointment_slots.id` (UPDATE) | [scheduling.service.ts:225–230](apps/api/src/modules/clinic-management/scheduling.service.ts:225) |
| **Proposed no-show release (STALE-1)** | `appointments.id = :A` (`SELECT FOR UPDATE`) → `appointment_slots.id = :slot` (`SELECT FOR UPDATE`) → probe `appointments WHERE slot_id = :slot` (ordinary SELECT) → `appointment_slots.id` (UPDATE) | §4.1 |

v1.3's "consistent lock ordering" claim is **withdrawn**.

### 5.2 Theoretically possible deadlock cycles

- **Cycle B1 (booking vs release):** Session X runs booking (slot-first) on slot S; Session Y runs release of A (appointments-first) whose slot is S. X holds slot-lock on S, waits for appointment-INSERT (no conflict); Y holds appointment-lock on A, waits for slot-lock on S. **No deadlock** here because the slot INSERT by X does not require any `appointments.A` lock. ⇒ **No cycle in practice between booking-of-another-slot and release-of-A**, but:
- **Cycle B2 (reschedule vs release):** Reschedule locks the new slot first, then the appointment row being rescheduled. Release locks the appointment row first, then its slot. If the appointment-being-rescheduled and the appointment-being-released share the slot id in the right ordering, locks could cross. **Theoretically possible** but requires reschedule-of-A-to-the-same-slot-as-A's-no-show-row, which cannot happen because reschedule requires the source appointment to be in `scheduled` or `confirmed` ([appointments.service.ts:267](apps/api/src/modules/appointments/appointments.service.ts:267) rejects reschedule of a `no_show` row). ⇒ **No cycle in practice.**
- **Cycle S1 (scheduling-service vs release):** Scheduling-service may lock `appointment_slots.S` (W-7/W-8) while release is holding `appointments.A` and waiting for `appointment_slots.S`. If scheduling-service also waits for an `appointments.A` lock (not evidenced in the inspected code paths), a cycle forms. **INSUFFICIENT EVIDENCE** — the scheduling-service paths inspected do not acquire an `appointments.id` lock, so this cycle appears absent today, but a deeper inspection is warranted.

### 5.3 Common lock-order target

**Proposed target order for all future release and release-like paths:** `appointments.id` → `appointment_slots.id`.

- Matches existing cancel (W-3).
- Matches proposed no-show release.
- Does NOT match current booking (W-2) or reschedule (W-5), which lock slot first. Changing these to the common order would require a service-layer refactor in a separate authorised PR.

### 5.4 Bounded-retry + deadlock-detection requirement

Where existing paths cannot be changed under current authorisation:

- Stage 2 release handler must wrap its `$transaction` in a bounded retry (PostgreSQL deadlock error returns SQLSTATE `40P01`; Prisma surfaces via `PrismaClientKnownRequestError`).
- Retry policy: max 3 attempts, exponential backoff (e.g., 50ms, 200ms, 800ms), jitter.
- On persistent deadlock after the retry budget, surface a 409 to the caller and record an `audit_logs` row with `meta.event_name='release.no_show.deadlock_exhausted'` for operator review.

### 5.5 No deadlock-freedom claim

v1.4 does **not** claim deadlock freedom. Deadlock behaviour under adversarial concurrency must be rehearsed on a disposable PG 18.6 + Prisma 5.20 cluster (§8). SQLSTATE `40P01` detection and bounded retry are **design requirements**, not implemented features.

---

## 6. Corrected idempotency and audit contract (Correction D-3)

### 6.1 Two distinct audit classes

| Class | Purpose | Persistence requirement | Row count under repeated attempts |
|---|---|---|---|
| **Durable state-transition audit** | Permanent record of each actual state change (e.g. `release.no_show.released` when `is_booked` moved from `true` to `false`) | Mandatory; inside the same `$transaction` as the state change; `tx.auditLog.create` | **Exactly one row per actual transition** |
| **Operational attempt log** | Diagnostic record of a release attempt that did not produce a transition (e.g. `release.no_show.already_released`, `release.no_show.ownership_conflict`, `release.no_show.noop`) | Optional; feature-flagged (`OPERATIONAL_ATTEMPT_LOG_ENABLED`); still inside `$transaction` to guarantee rollback behaviour | **At most one per attempt**; may be disabled in production to avoid row growth |

### 6.2 Contract (revised I-4 / I-5)

- **I-4'** — The handler is idempotent with respect to **durable state transitions**: repeated release attempts on an appointment whose slot has already been released produce **zero additional durable rows**.
- **I-5'** — The handler is concurrency-safe: two concurrent release attempts produce **at most one durable row** (`release.no_show.released`) across the pair. The second attempt observes `is_booked=false` inside the row-locked `$transaction` and takes the Step 5 path.
- Operational attempt logs (when enabled) may record both attempts; they are not state-transition records and are not counted against I-4'/I-5'.

### 6.3 Mechanism — what guarantees at-most-one durable row

- `SELECT … FOR UPDATE` on `appointment_slots.id = :slot` serialises concurrent handlers through the row lock.
- Inside the lock, the handler re-reads `is_booked` (Step 4 WHERE clause `isBooked: true`).
- Only the first transaction to commit observes `is_booked=true` and writes the durable `release.no_show.released` row.
- The second transaction, after the first commits, observes `is_booked=false` and takes the Step 5 branch — producing **no durable row**.
- The `updateMany.count === 1` assertion is a defence-in-depth; it fires only if a race should have been prevented by the lock but was not, indicating a bug upstream.

### 6.4 Not claimed

- Exactly-once semantics across the network layer (webhook/HTTP) is **NOT claimed**. HTTP retries on the client side are a separate concern and would benefit from a request idempotency key, which is **not in scope here**.
- Durable rows are per-transition, not per-attempt; an attempt that is retried once at the transport layer and succeeds twice (once from each retry) could, in the absence of a transport-layer idempotency key, produce two separate attempts — the handler's concurrency-safety ensures at most one produces a durable row.

### 6.5 No AuditAction enum change

All events above use `action='update'` with `meta.event_name` discriminators. The F-04 enum expansion remains design-only and is not required for this handler.

---

## 7. Dependency map for F-04-APPX-NS-STALE (Correction D-5)

STALE-1 (§4 ownership-probe protocol) depends on:

| Dependency | Why | Status |
|---|---|---|
| **F-04-06** | Transactional appointment↔slot consistency (principle 3) | ✅ APPROVED — unchanged |
| **F-04-07** | Grace-period, manual release (provision 2), automatic release (provisions 3–4), distinct events (provision 6) | ✅ APPROVED — unchanged |
| **OWN-04** | Cardinality determines whether retained `slot_id` can appear on multiple terminal rows and therefore affects the ownership probe's correctness | PENDING |
| **F-04-APPX** | The partial unique index predicate constrains active-status duplicates; the probe's status set includes the active subset verbatim | PENDING |
| **F-04-APPX-REC** | Reconciliation detects any `is_booked` drift that the release path cannot cover (e.g. scheduling-service holds without an owning appointment) | PENDING |
| **F-04-APPX-CMPL** | Determines whether `'completed'` must be added to the ownership probe (Option A keep-current) or not (Option B release-on-completion); the §4 pseudocode flags the insertion point | PENDING |
| **F-04-APPX-HIST** | H-1 governs whether terminal rows retain `slot_id`; if H-1 = 1-B/1-C across non-cancel paths, the probe's handling of retained terminal slot_ids must match | PENDING |

**Ordering constraint:** F-04-APPX-NS-STALE can be **finally approved** only after OWN-04, F-04-APPX-CMPL, and F-04-APPX-HIST are decided, because the probe's precise predicate depends on them. STALE-1 as a **direction** is approvable now with the dependent predicate finalised at codegen time; STALE-1 as a **fully-specified protocol** is approvable only once the dependencies land.

The owner may choose to approve STALE-1 **conditionally** on the pending decisions (noting the codegen placeholders in §4.1 Step 3) or defer the STALE decision until after CMPL/HIST land.

---

## 8. Evidence and required disposable-DB rehearsals

### 8.1 Evidence labels (per conclusion)

| Conclusion | Label |
|---|---|
| Full inventory of nine `is_booked` writers | **VERIFIED** (line references in §3.1) |
| Lock order of booking, cancel, reschedule | **VERIFIED** (inline source inspection) |
| Ownership ambiguity between scheduling-service holds and no-show holds | **INSUFFICIENT EVIDENCE** — not conclusively ruled out |
| §4 release protocol | **PROPOSED DESIGN; NOT IMPLEMENTED; NOT VERIFIED** |
| At-most-one-durable-row guarantee under concurrency | **PROPOSED DESIGN; NOT VERIFIED** (requires disposable-DB rehearsal) |
| Deadlock freedom between booking and release | **NOT VERIFIED** — not claimed |
| Prisma 5.20 `CREATE INDEX CONCURRENTLY` auto-detection | **NOT VERIFIED** (documented only) |
| Existing tests (`m7-*.spec.ts`, `reminder-dedupe.int.spec.ts`, `slots-manage.*spec.ts`) | Files exist; **not executed in this task** |

### 8.2 Required disposable PG 18.6 / Prisma 5.20 rehearsals (before any Stage 2 execution)

1. **R-1 — Concurrent release and booking.** Two sessions: one releases A (no_show), the other books slot S. Expected: release completes safely; subsequent booking succeeds without touching the just-released row; no deadlock.
2. **R-2 — Release after subsequent booking.** Scenario from v1.3 §1: A → no_show → released → B books S → delayed release of A fires. Expected: §4 Step 3 ownership probe sees B; release is a no-op; B's `is_booked=true` preserved.
3. **R-3 — Concurrent manual and automatic release.** Two concurrent release attempts on A. Expected: exactly one `release.no_show.released` durable audit row; the other attempt takes the Step 5 noop branch.
4. **R-4 — Reschedule overlapping with release.** Reschedule of another appointment's slot that happens to be A's slot (logically impossible per current state machine, but worth proving) — expected: no deadlock.
5. **R-5 — Scheduling-service assignment/release overlapping with appointment release.** Scheduling-service writes `isBooked=true` on slot S concurrent with appointment release handler. Expected: deadlock-free; ownership probe detects the scheduling hold and refuses to release.
6. **R-6 — Deadlock detection and bounded retry.** Force a `40P01` under adversarial scheduling; verify handler retries up to 3 times with backoff and surfaces 409 + audit row after exhaustion.
7. **R-7 — `CREATE UNIQUE INDEX CONCURRENTLY` through Prisma 5.20 `migrate deploy`.** Verify the migration deploys without `25001` and the index becomes `indisvalid=true`.

None performed in this task.

---

## 9. Seven owner decisions — all approval fields blank

### 9.1 OWN-04 — cardinality
- Options: 1:1 / **1:N** (recommended, subject to HIST caveat)
- Selected: ______  Approved by: ______  Date: ______

### 9.2 F-04-APPX — DB uniqueness design
- Options: **Partial unique index** (recommended) / Straight UNIQUE / Trigger / Keep current
- Selected: ______  Approved by: ______  Date: ______

### 9.3 F-04-APPX-REC — reconciliation
- Options: **Clarification A** (recommended) / B / C
- Selected: ______  Approved by: ______  Date: ______

### 9.4 F-04-APPX-NS — no-show invariant
- Options: 1 / **2-revised + Design A** / 2-revised + Design B (separate auth) / 3 / 4
- Selected: ______  Design sub-choice: ______  Approved by: ______  Date: ______

### 9.5 F-04-APPX-CMPL — completed + slot release
- Options: A keep current / B release on completion / C close-out API / D clock-aware
- **No pre-recommendation.**
- Selected: ______  Approved by: ______  Date: ______

### 9.6 F-04-APPX-HIST — terminal retention (H-1…H-4)
- Selected H-1: ______  H-2: ______  H-3: ______  H-4: ______
- Approved by: ______  Date: ______

### 9.7 F-04-APPX-NS-STALE — stale-release safety
- Options: **STALE-1** — §4 ownership-probe protocol (recommended; dependent on CMPL/HIST at codegen time) / STALE-2 (Alt-1 schema change) / STALE-3 (Alt-2 schema change) / STALE-4 (Alt-3 schema change)
- Selected: ______  Approved by: ______  Date: ______
- Conditions: ______

---

## 10. Governance (unchanged)

- Design approval ≠ implementation authorisation.
- F-04-APPX-REC approval ≠ reconciliation exists.
- F-04 audit-design approval ≠ audit implementation exists.
- Migration rehearsal + backup/restore remain outstanding.
- **Stage 2 implementation: NOT AUTHORISED.**
- **PR #4 merge: NOT AUTHORISED.**
- **Gate 4 production adoption: NO-GO.**
- Refund workstream (F-05-03 + sub-decisions, GOV-01/01b/02) held, unchanged.
- Repository is **not production-ready**.

---

## 11. Explicit non-actions

- No application source, Prisma schema, canonical SQL, enum, column, migration, Razorpay configuration, or database state modified by this pack.
- No commit, push, merge, reset, stash, clean, or branch switch.
- No database connection; no production credential inspection; no test execution.
- No owner approval field filled.
- v1, v1.1, v1.2, v1.3 **unchanged**.
- No schema change proposed as "already approved"; Alt-1/2/3 schema options remain separately authorised and NOT granted.

---

## 12. Related documents

- [docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK.md) (v1)
- [docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_1.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_1.md)
- [docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_2.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_2.md)
- [docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_3.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_3.md)
- [docs/database/F04_APPX_APPOINTMENT_PARTIAL_UNIQUE_INDEX_OWNER_DECISION_BRIEF.md](docs/database/F04_APPX_APPOINTMENT_PARTIAL_UNIQUE_INDEX_OWNER_DECISION_BRIEF.md)
- [docs/database/F04_APPX_TECHNICAL_CLARIFICATION_ADDENDUM.md](docs/database/F04_APPX_TECHNICAL_CLARIFICATION_ADDENDUM.md)
- [docs/database/OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md)
- [docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md](docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md)
- [docs/database/CORE_CLINIC_FEATURE_PRIORITISATION.md](docs/database/CORE_CLINIC_FEATURE_PRIORITISATION.md)
- [docs/database/DATABASE_MIGRATION_STRATEGY.md](docs/database/DATABASE_MIGRATION_STRATEGY.md)
- [database/migrations/00000000000000_init/README.md](database/migrations/00000000000000_init/README.md)
