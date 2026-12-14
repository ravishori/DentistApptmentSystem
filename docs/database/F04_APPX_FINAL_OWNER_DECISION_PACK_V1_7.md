# F-04-APPX — Final Owner Decision Pack v1.7 — STALE-2 Ownership Architecture

**Status:** DECISION PACK v1.7 — not an owner approval
**Author:** Claude (independent read-only verification)
**Project authority:** Ravindra Kumar Shori — Business Owner, Database Architect, DBA, Lead Programmer
**Date:** 2026-11-29
**Branch:** `db/r01-r02-prep` at HEAD `eaa948a0f834c1d147f24af17d86b6825599802e`
**Source:** [F04_APPX_FINAL_OWNER_DECISION_PACK_V1_6.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_6.md)
**Preserves unchanged:** v1 through v1.6.

Implementation authorisation: **NOT GRANTED.** All seven owner-approval fields in §13 are **blank**. All proposed schema changes are **DESIGN ONLY** and require separate owner authorisation.

Evidence labels: **VERIFIED / CONDITIONAL / NOT VERIFIED / INSUFFICIENT EVIDENCE / REQUIRES OWNER DECISION**.

Scope note: v1.7 focuses on **STALE-2 / Alt-1** architecture — adding `appointment_slots.current_appointment_id` as the runtime ownership proof. v1 through v1.6 cover the full prior analysis; v1.7 does not repeat it.

---

## 1. Authoritative ownership semantics

### 1.1 Proposed meaning

| Field | Meaning |
|---|---|
| `appointment_slots.is_booked` (existing) | Boolean: "this slot's time window is **not currently available** for a new booking". `true` may mean a real appointment holds it, a scheduling-service hold, or a no-show awaiting release. |
| `appointment_slots.current_appointment_id` **(NEW — DESIGN ONLY)** | Nullable UUID: "the specific appointment that currently owns this slot, if any". `NULL` means the slot is either free, blocked, or held by a non-appointment writer (scheduling tool, admin). |
| `appointments.slot_id` (existing) | Nullable UUID: "the slot this appointment references". `NULL` after cancel / reschedule per current code. |
| `appointments.status` (existing) | The appointment lifecycle state. Owner-visible / ineligible-owner checks use this. |

### 1.2 Proposed invariants (design — not asserted as approved)

For every `appointment_slots` row `S`:

- **I-A (occupancy-ownership link):** `S.is_booked = true AND S.current_appointment_id = A` ⇒ `appointments.A.slot_id = S.id AND appointments.A.status IN (owner-eligible-status-set)`.
- **I-B (unbooked = no owner):** `S.is_booked = false` ⇒ `S.current_appointment_id IS NULL`.
- **I-C (owner within clinic):** `S.current_appointment_id = A` ⇒ `appointments.A.clinic_id = S.clinic_id`.

For every `appointments` row `A` with `A.slot_id = S`:

- **I-D (reciprocity when A is active):** `A.status IN (active-status-set)` AND `A.slot_id = S` ⇒ `S.current_appointment_id = A.id`.

### 1.3 Owner-eligible-status set — REQUIRES OWNER DECISION

The set depends on **F-04-APPX-CMPL** and **F-04-APPX-HIST**:

- Minimum (must own): `{scheduled, confirmed, in_progress}`.
- Add `no_show` **until released**: YES — the slot is still held during the F-04-07 grace period.
- Add `completed` **until release**: DEPENDS on F-04-APPX-CMPL choice.
- Add `cancelled / rescheduled`: NO — these release the slot today (W-3, W-6).

### 1.4 Excluded workflows (scheduling holds, blocked slots, future reservations)

- **`is_booked=false AND is_blocked=true`** (admin block): slot unavailable but has **no owning appointment**; `current_appointment_id = NULL` by I-B. Invariant preserved.
- **Scheduling-service W-7 orphan** (slot created with `isBooked=true` before the tx wrapping the appointment INSERT commits): produces `S.is_booked=true AND S.current_appointment_id=NULL` **temporarily**. Under STALE-2 this violates I-A; mitigation is to move slot-create inside the `$transaction` (W-7 remediation).
- **Future reservations (not implemented today):** if the system ever reserves slots without an appointment row, I-A would require the schema to either (a) allow `current_appointment_id=NULL AND is_booked=true` for reservation types with a separate marker, or (b) model reservations as appointment rows. v1.7 does not resolve this; it is INSUFFICIENT EVIDENCE whether future reservations are planned.

### 1.5 Slot availability, slot occupancy, appointment ownership — distinct

| Concept | Column | Meaning |
|---|---|---|
| Availability | `is_booked` AND NOT `is_blocked` | Can a new booking land here? |
| Occupancy | `is_booked` (any reason) | Is this slot currently held for a reason? |
| Appointment ownership | `current_appointment_id` | Which appointment specifically holds it? |

---

## 2. Schema and FK design (DESIGN ONLY — not applied)

### 2.1 Proposed column (illustrative DDL; do NOT apply)

```sql
-- PROPOSAL ONLY. Separate owner authorisation required before any migration.
ALTER TABLE appointment_slots
  ADD COLUMN current_appointment_id UUID
    REFERENCES appointments(id)
    ON DELETE SET NULL
    ON UPDATE NO ACTION
    DEFERRABLE INITIALLY IMMEDIATE;

CREATE UNIQUE INDEX appointment_slots_current_appointment_id_uniq
    ON appointment_slots(current_appointment_id)
 WHERE current_appointment_id IS NOT NULL;

-- Clinic cross-reference safety (enforced at write time by application; DB-level
-- cross-clinic defence would require a trigger — NOT AUTHORISED).
```

### 2.2 Proposed Prisma snippet (illustrative; do NOT apply)

```prisma
model AppointmentSlot {
  // existing fields…
  currentAppointmentId String?      @unique @map("current_appointment_id") @db.Uuid
  currentAppointment   Appointment? @relation("CurrentAppointmentOwner", fields: [currentAppointmentId], references: [id], onDelete: SetNull)
  // existing is_booked, is_blocked, etc.
}

model Appointment {
  // existing fields…
  ownedSlot AppointmentSlot? @relation("CurrentAppointmentOwner")
  // existing slot (from `slotId` FK) — relation renaming/disambiguation required
}
```

### 2.3 Design choices and rationale

| Choice | Rationale |
|---|---|
| **Nullable** | Free/blocked slots and scheduling holds must be representable without an owner |
| **Data type UUID; FK to `appointments.id`** | Direct reference; same type as `appointments.id` |
| **`ON DELETE SET NULL`** | If an appointment row is ever hard-deleted (not expected per current design), the slot keeps occupancy but loses the owner pointer; reconciliation flags the inconsistency |
| **`ON UPDATE NO ACTION`** | `id` is a UUID, immutable; no cascading update needed |
| **Partial UNIQUE index** | Enforces one owner per appointment at a time at DB level (`NULL`s allowed; nothing else) — complements F-04-APPX appointment-side partial unique |
| **Immediate constraint (not deferred)** | STALE-2 flows set/clear the back-reference in the **same `$transaction`** as `is_booked`/`slot_id`. Both sides can satisfy constraints in a single statement using `UPDATE … SET …` and `INSERT … RETURNING`; **deferrable** declared only as defence-in-depth should a future workflow need the deferred mode |
| **Cross-clinic defence at application layer** | `clinic_id` comparison is enforced in the booking/release service; DB-level cross-clinic CHECK requires a trigger (NOT AUTHORISED) |

### 2.4 Cyclic-FK consideration

The pair `appointments.slot_id → appointment_slots.id` **plus** `appointment_slots.current_appointment_id → appointments.id` creates a **two-way FK dependency**. PostgreSQL handles this safely if both columns are nullable **and** rows can be inserted + updated in a single transaction. Pattern:

1. INSERT `appointments` with `slot_id = NULL` (placeholder) if necessary — not required; the appointments row can carry `slot_id = S.id` from creation because `S` already exists.
2. UPDATE `appointment_slots.S` with `current_appointment_id = A.id`.

No deferrable constraint is strictly required under the proposed pattern. A deferrable declaration costs nothing and provides safety for exotic migration or import cases; design keeps it as a hedge.

### 2.5 Unique index justification

- Prevents the **same appointment** from being pointed at by **two slot rows** (defends against bad data during migration / direct SQL).
- Combined with F-04-APPX's `appointments(slot_id)` partial unique index, the pair of indexes enforces a bi-directional 1:1 relationship for active owners while retaining NULL for non-owners.

---

## 3. Affected writers (updated inventory with back-reference writes)

W-1 through W-8 inventory (from v1.6 §3.2, verified) plus the required additional writes for the back-reference:

| # | Path | `appointments.slot_id` | `appointment_slots.is_booked` | **`appointment_slots.current_appointment_id` (NEW)** | Transaction scope |
|---|---|---|---|---|---|
| W-1 | [appointments.service.ts:123](apps/api/src/modules/appointments/appointments.service.ts:123) | — | seed `false` | — | seed default |
| W-2 | [appointments.service.ts:150–180](apps/api/src/modules/appointments/appointments.service.ts:150) booking | set to `S.id` on INSERT | `false → true` via atomic claim | **set to `A.id` in the same tx (NEW)** | inside `$transaction` |
| W-3 | [appointments.service.ts:215–245](apps/api/src/modules/appointments/appointments.service.ts:215) cancel | set `NULL` (current) | `true → false` | **set `NULL` in same tx (NEW)** | inside `$transaction` |
| W-4 | [appointments.service.ts:274](apps/api/src/modules/appointments/appointments.service.ts:274) | — | seed `false` | — | seed default |
| W-5 | [appointments.service.ts:280–335](apps/api/src/modules/appointments/appointments.service.ts:280) reschedule, new slot | new row `slot_id = newSlot.id` | new slot: `false → true` | **new slot: set to new appointment's id (NEW)** | inside `$transaction` |
| W-6 | [appointments.service.ts:300–310](apps/api/src/modules/appointments/appointments.service.ts:300) reschedule, old slot | old row `slot_id = NULL` | old slot: `true → false` | **old slot: set `NULL` in same tx (NEW)** | inside `$transaction` |
| W-7 | [scheduling.service.ts:118–127](apps/api/src/modules/clinic-management/scheduling.service.ts:118) slot create (outside tx) | — | new slot: initial `true` | **initial `NULL` (NEW)** — **orphan-risk; see §3.1** | **outside** `$transaction` |
| W-8 | [scheduling.service.ts:160–163](apps/api/src/modules/clinic-management/scheduling.service.ts:160) slot UPDATE | appointments INSERT at L136 sets `slot_id` | `is_booked = true` | **set to `A.id` in same tx (NEW)** | inside `$transaction` |
| **W-R (NEW)** | No-show release handler (proposed, not implemented) | — | `true → false` | **set `NULL` in same tx** | inside `$transaction` |
| **W-C (NEW)** | Completed-release (if F-04-APPX-CMPL = B) | — | `true → false` | **set `NULL` in same tx** | inside `$transaction` |
| **W-X (NEW)** | Administrative repair (F-04-APPX-REC manual repair) | — | depends | explicit, with audit | inside `$transaction` |

### 3.1 W-7 is the single remaining inconsistency risk

Even under STALE-2, W-7 still creates a slot with `is_booked=true` **outside** the tx that later creates the appointment. Mitigation: move the slot-create inside the same `$transaction` as the appointment INSERT. This is a **separate service-layer PR**, flagged as:

> **Remediation item R-W7** — move `prisma.appointmentSlot.create` at [scheduling.service.ts:118](apps/api/src/modules/clinic-management/scheduling.service.ts:118) into the `prisma.$transaction` at L133. This requires a one-pass review of the else-if conflict check (L128–130) and a decision on how to express "slot didn't exist" inside the transaction. Owner approval required before implementation.

### 3.2 Paths that could leave the three values inconsistent

Under STALE-2 with all writers updated and R-W7 applied, the only remaining inconsistency sources are:

- Direct-SQL writes bypassing the application (operational policy — B-2 / B-4).
- Partial-failure mid-transaction (defeated by `$transaction`).
- Clock skew during migration (preventable by the staged migration in §5).

---

## 4. Concurrency and ownership safety

### 4.1 Scenarios and expected behaviour

| Scenario | Expected behaviour |
|---|---|
| Two appointments attempting to book the same slot | Service-layer atomic claim (W-2) + partial unique index on `appointments.slot_id` + partial unique on `appointment_slots.current_appointment_id`: exactly one wins; the loser receives a `P2002`/`P2034` mapped to 409 Conflict |
| Two release workers on the same appointment | `FOR UPDATE` on `appointments.A` first → only one worker reaches Step 4; the other observes post-commit state and no-ops |
| Release racing with booking | Lock order (appointment first for release; slot first for booking) — potential deadlock; bounded retry per v1.6 §7 catches `40P01` |
| Cancellation racing with booking | Cancel acquires `appointment` lock first; booking acquires `slot` lock first — potential deadlock; bounded retry |
| Rescheduling between two slots | Reschedule holds new slot claim lock first (W-5), then appointment, then old slot (W-6). STALE-2 adds back-reference writes within the same `$transaction` |
| Scheduling-service W-8 racing with appointment booking on another dentist/same clinic | Slots are keyed by `(clinic, dentist, slotDate, startTime)`; no contention expected on the slot row |
| Direct SQL INSERT/UPDATE/DELETE | DB constraints catch unique violations; schema does not prevent DB-role writes except via B-2 GRANT/REVOKE |
| Concurrent reconciliation (read-only) and repair (manual) | Read-only detection is MVCC-safe; manual repair uses its own `$transaction` with ordered locks |

### 4.2 Lock order (recommended common order under STALE-2)

**`appointments.id` → `appointment_slots.id`** for release, cancel, reschedule-old-slot, and reconciliation-repair paths.

**Booking and reschedule-new-slot** continue to acquire the slot row first via their atomic claim; they do NOT lock `appointments` before the slot because the appointment row is being INSERTED, not UPDATED.

Potential deadlock pairs require bounded retry (v1.6 §7).

### 4.3 Transaction isolation

- All flows run under READ COMMITTED (project default).
- `SELECT … FOR UPDATE` row locks are held to transaction end.
- The partial unique indexes catch any logical duplicates introduced by lost-update anomalies.

### 4.4 Conditional updates (defence-in-depth)

Each state-change UPDATE uses a WHERE clause that re-asserts the prior state:

- Booking: `UPDATE appointment_slots SET is_booked=true, current_appointment_id=:A WHERE id=:S AND is_booked=false AND current_appointment_id IS NULL AND is_blocked=false`.
- Release: `UPDATE appointment_slots SET is_booked=false, current_appointment_id=NULL WHERE id=:S AND is_booked=true AND current_appointment_id=:A`.
- Cancel: same release pattern.

`updateMany.count === 1` is asserted; otherwise transaction aborts with a mapped 409.

---

## 5. Migration and historical backfill strategy (staged; design only)

### 5.1 Stage 2.A — Add nullable back-reference

- Migration: `ALTER TABLE appointment_slots ADD COLUMN current_appointment_id UUID NULL REFERENCES appointments(id) ON DELETE SET NULL` + partial UNIQUE index.
- No data write. Application code continues to operate as before (new column is ignored by old application versions).
- Rollback: `DROP INDEX`; `ALTER TABLE … DROP COLUMN`. Safe.

### 5.2 Stage 2.B — Candidate inventory (read-only)

- Read-only query: list all `is_booked=true` slots and attempt to identify a candidate owning appointment based on `appointments.slot_id = S.id AND status IN (active-status-set)`.
- Classify:

| Class | Query | Backfill action |
|---|---|---|
| Unique | Exactly one candidate | Backfill |
| Missing | Zero candidates — orphan slot | **Do not backfill**; preserve for owner review |
| Ambiguous | Two or more candidates | **Do not backfill**; preserve for owner review |
| Cross-clinic | Candidate in a different clinic | **Do not backfill**; preserve for owner review |

### 5.3 Stage 2.C — Backfill only unique positive ownership

- Idempotent script: `UPDATE appointment_slots SET current_appointment_id = (…) WHERE id IN (unique-class) AND current_appointment_id IS NULL`.
- Audit each backfilled row.

### 5.4 Stage 2.D — Preserve ambiguous records for controlled reconciliation

- Missing / Ambiguous / Cross-clinic rows remain with `current_appointment_id=NULL`.
- Reconciliation surfaces them per §7 for owner-reviewed manual repair.

### 5.5 Stage 2.E — Validate both directions

- Pre-flight validation:
  - For every `appointment_slots.current_appointment_id = A`, confirm `appointments.A.slot_id = S.id` and `appointments.A.clinic_id = S.clinic_id`.
  - For every active `appointments.slot_id = S`, confirm `S.current_appointment_id = A.id`.
- Any mismatch halts cutover; owner review before resumption.

### 5.6 Stage 2.F — Enable application writes

- Deploy application version that writes `current_appointment_id` on W-2/W-3/W-5/W-6/W-8 (and W-R/W-C when those handlers land).
- Old application versions continue to write `is_booked`/`slot_id` but not the new column — the new column simply stays `NULL` on their paths; still accurate, and the next STALE-2-aware write populates it. This provides **forward and backward compatibility** during rolling deployments.

### 5.7 Stage 2.G — Add additional constraints only after validation

- Strict constraints (e.g. CHECK `(is_booked=true AND current_appointment_id IS NOT NULL) OR (is_booked=false AND current_appointment_id IS NULL)`) are **not** part of the initial STALE-2 approval — they would break backward compatibility with scheduling-service W-7 orphan slots. Add only after R-W7 is implemented and reconciliation is clean for ≥ N days (owner-defined N).

### 5.8 No destructive cleanup authorised

- No automatic reassignment.
- No deletion of ambiguous or orphan rows.
- Any historical rewriting is a **separate owner decision**.

### 5.9 Compatibility and rollback

- **Forward compatibility:** old application versions do not break (new column is NULL-able; FK ON DELETE SET NULL).
- **Backward compatibility:** new application versions continue to function if the column is temporarily absent (defensive write check).
- **Rollback:** drop new index, drop column. No historical mutation.

---

## 6. Direct-SQL and database write-boundary protection

| Mechanism | Prevents direct-SQL silent corruption? | Separately authorised? |
|---|---|---|
| **Role-based GRANT/REVOKE** (B-2 from v1.6 §5) | Prevents writes from non-`app_rw` roles | Separate owner/ops decision |
| **Database triggers** on `appointment_slots` enforcing invariant I-A/I-B | Yes, DB-level | **NOT AUTHORISED** here |
| **Constraints and indexes** (proposed partial UNIQUE on `current_appointment_id`; existing partial UNIQUE on `appointments.slot_id`) | Catches logical duplicates; does not catch inconsistent NULL states without a CHECK | Included in design (partial UNIQUE); CHECK NOT AUTHORISED |
| **Application-only enforcement** | None against direct SQL | — |

### 6.1 Recommended coherent enforcement model

1. **B-2 role boundary**: only `app_rw` writes `appointments` / `appointment_slots`.
2. **Partial UNIQUE indexes** on both sides of the 1:1 active-ownership link.
3. **Reconciliation job** (F-04-APPX-REC Clarification A) detects drift.
4. **Operational policy** (B-4) restricts superuser DBA writes to audited maintenance windows.
5. **R-W7 remediation** eliminates the orphan window.
6. **Trigger-based enforcement** (optional, separately authorised) for defence-in-depth.

### 6.2 What a PostgreSQL superuser can still bypass

- Superuser bypasses all privilege checks, row-level security, and triggers (triggers can be disabled by superuser).
- Operational mitigations only: policy, access review, pgaudit (NOT AUTHORISED here).

### 6.3 No proposed extension install

`pgaudit` or similar extensions are **NOT proposed** by this pack. Separate owner/ops decision if desired.

---

## 7. Reconciliation design (read-only detection; manual repair)

### 7.1 Detection queries (read-only; design only)

| D-ID | Query shape | Discrepancy class |
|---|---|---|
| D-1 | `appointment_slots WHERE is_booked=true AND current_appointment_id IS NULL` | Orphan booked slot |
| D-2 | `appointment_slots WHERE is_booked=false AND current_appointment_id IS NOT NULL` | Backward: free slot still pointing at an owner |
| D-3 | `appointment_slots S JOIN appointments A ON S.current_appointment_id = A.id WHERE A.slot_id <> S.id OR A.slot_id IS NULL` | Owner references a different slot |
| D-4 | `appointments A JOIN appointment_slots S ON A.slot_id = S.id WHERE A.status IN (active-set) AND S.current_appointment_id <> A.id` | Appointment active on slot but back-reference points elsewhere |
| D-5 | `appointments WHERE status IN (active-set) GROUP BY slot_id HAVING COUNT(*) > 1` | Multiple active appointments claim same slot |
| D-6 | `appointment_slots S JOIN appointments A ON S.current_appointment_id = A.id WHERE A.status NOT IN (owner-eligible-set)` | Owner appointment in ineligible status |
| D-7 | `appointment_slots S JOIN appointments A ON S.current_appointment_id = A.id WHERE S.clinic_id <> A.clinic_id` | Cross-clinic reference |
| D-8 | `appointment_slots WHERE current_appointment_id IS NOT NULL AND current_appointment_id NOT IN (SELECT id FROM appointments)` | Dangling FK (should be impossible with FK constraint; catches mid-migration states) |

### 7.2 Separation of responsibilities (unchanged from F-04-APPX-REC)

| Responsibility | Mechanism | Authority |
|---|---|---|
| Detection | Hourly read-only job runs D-1…D-8 | Automated |
| Alerting | Route non-zero result to operator channel | Automated |
| Audit logging | `tx.auditLog.create` row per discrepancy, inside the detection tx | Automated |
| Authorisation of repair | Human (`clinic_admin` or `super_admin`) reviews report | **Owner-approved** |
| Repair execution | Dedicated service-layer API; writes with ordered locks + audit; **never** automatic | Human |

### 7.3 No automatic repair

Every repair action is human-authorised and written in its own `$transaction` with `tx.auditLog.create` of `event_name='reconcile.repair'`. Reconciliation detection and repair remain **distinct events**.

---

## 8. Corrections from v1.6

### 8.1 Retry timing clarification

- **Three total attempts** = **one initial attempt + two retries**.
- **Two inter-attempt delays**: **50 ms** (after attempt 1 failure, before attempt 2) and **200 ms** (after attempt 2 failure, before attempt 3), each with ±25% jitter.
- A proposed 800 ms slot in v1.6 is **removed** because three attempts have only two inter-attempt gaps. If the owner prefers four attempts with 50/200/800 ms, that is a different retry policy and must be stated explicitly.

### 8.2 R-3 acceptance criterion (fixed)

> **R-3 — Concurrent booking + release on same slot.** Acceptance: if release lands first, the slot becomes free and the subsequent booking succeeds and sets `current_appointment_id`; if booking lands first, release observes the slot owned by B and refuses with `release.no_show.refused.competing_appointment`. **Sequential success (release → new booking)** is an expected valid outcome; the test MUST pass if the sequence completes with exactly one booked slot pointing at B.

### 8.3 R-5 strengthened

> **R-5 — Reschedule overlap with release.** Acceptance: two concurrent transactions execute — one reschedules B (state-machine allows); the other releases A (another appointment on a different slot). Must complete without deadlock and preserve invariants. Additionally test concurrency where reschedule's new slot is A's slot (edge case: current state machine forbids re-use while A is still `no_show`; release must refuse via I-A back-reference detection).

### 8.4 R-W7 atomicity acceptance (new)

> **R-W7 — Scheduling-service W-7 atomicity.** Acceptance: a disposable-DB test forces the inner `$transaction` at [scheduling.service.ts:133](apps/api/src/modules/clinic-management/scheduling.service.ts:133) to abort; after the test, no `appointment_slots` row exists with `is_booked=true AND current_appointment_id IS NULL AND created_at > test_start_time`. Requires the remediation PR to co-locate slot create inside the tx. **Failing test is the correct state today**; it becomes passing after the remediation PR.

### 8.5 Prisma 5.20 deadlock error shape

Retained as **NOT VERIFIED** pending disposable-DB rehearsal (R-6). No change.

---

## 9. STALE-1 vs STALE-2 — final comparison

(Carries forward v1.6 §6.1 with STALE-2 architecture now specified.)

| Dimension | STALE-1 (schema + boundary) | **STALE-2 (Alt-1 back-reference)** |
|---|---|---|
| Runtime ownership proof | ❌ | ✅ via `current_appointment_id` |
| Reconciliation simplicity | Moderate | **High** — direct equality check |
| Robust to W-7 orphan | ❌ unless excluded operationally | ❌ until R-W7 lands; BUT `current_appointment_id=NULL` is detectable |
| Robust to direct-SQL bypass | Only with B-2 enforced | B-2 + partial UNIQUE indexes; triggers if authorised |
| Schema change | None | **New column + indexes + migration** |
| Service-layer changes | Minimal (just the release handler) | Updates across W-2, W-3, W-5, W-6, W-8 (and W-R/W-C) |
| Migration risk | Zero schema impact | Low (additive) but requires staged rollout §5 |
| Rolling-deploy compatibility | N/A | Forward and backward compatible per §5.6 |
| Operational complexity | HIGH (B-2 + maintenance pause) | LOWER |
| Owner authorisation | Separate (STALE-1 + B-2 policy) | Separate (STALE-2 + schema change) |

### 9.1 Technical recommendation

**STALE-2 is technically preferable** for long-term operation. It replaces indirect operational attribution with a direct runtime check, simplifies reconciliation, and keeps the application resilient to operator error. STALE-1 remains viable in the interim if enabling B-2 is faster than landing the schema change.

Neither is approved.

---

## 10. Disposable PG 18.6 / Prisma 5.20 rehearsal plan

All rehearsals **NOT PERFORMED** in this task; required before Stage 2 execution.

| ID | Scenario | Pass criterion |
|---|---|---|
| R-1 | Direct-SQL INSERT during release window (B-2 enforcement) | Non-`app_rw` INSERT rejected by role policy |
| R-2 | Scheduling W-8 path concurrent with release | Owner probe + back-reference detects owning appointment; release refuses |
| R-3 | Release then new booking sequence | Exactly one booked slot pointing at B; audit shows release + booking in order |
| R-4 | Concurrent manual + automatic release | One durable `release.no_show.released` audit row |
| R-5 | Reschedule overlap with release | Deadlock-free; invariants preserved |
| R-6 | Forced `40P01` | Prisma error shape verified; retry policy honoured; 409 on exhaustion |
| R-7 | `CREATE UNIQUE INDEX CONCURRENTLY` on partial unique on `appointment_slots.current_appointment_id` | No `25001`; index `indisvalid=true` |
| R-8 | Audit persistence across rollback | Row written in new transaction |
| R-9 | Maintenance window vs release worker | Worker refuses when flag asserted |
| R-10 | Ownership-ambiguous slot refusal | Fail-safe noop |
| **R-11 (STALE-2 new)** | Staged migration end-to-end: Stage 2.A → 2.B → 2.C → 2.D → 2.E → 2.F | Pre-flight validation passes; rollback successful |
| **R-12 (STALE-2 new)** | Rolling-deploy compatibility: old + new application versions coexist for a window | No invariant violations; new column populated only by STALE-2-aware writers |
| **R-W7 (new)** | W-7 atomicity after remediation PR | No orphans created when inner tx aborts |

---

## 11. Remaining unresolved owner decisions

Seven F-04-APPX decisions, plus the STALE-2 schema-change decision:

| ID | Topic | Status |
|---|---|---|
| OWN-04 | Cardinality | **PENDING** |
| F-04-APPX | Partial unique index | **PENDING** |
| F-04-APPX-REC | Reconciliation + repair authority | **PENDING** |
| F-04-APPX-NS | No-show invariant + release model | **PENDING** |
| F-04-APPX-CMPL | Completed status + slot release timing | **PENDING** |
| F-04-APPX-HIST | Terminal retention policy | **PENDING** |
| F-04-APPX-NS-STALE | Stale-release safety (STALE-1 or STALE-2) | **PENDING** |
| **STALE-2 schema change** (NEW) | Add `appointment_slots.current_appointment_id` column + partial UNIQUE index | **PENDING** (separate authorisation required) |
| **R-W7 remediation PR** (NEW) | Move scheduling.service.ts slot create inside `$transaction` | **PENDING** (separate authorisation required) |

Plus:
- F-05-04, F-05-APPX, F-05-06, F-05-07.
- OWN-01, OWN-02, OWN-03, OWN-05.
- F-05-03-GOV-01, F-05-03-GOV-01b, F-05-03-GOV-02.

---

## 12. Verification gaps

- Module-level audit confirming only `app_rw` writes `appointments` / `appointment_slots` across all modules (INSUFFICIENT EVIDENCE; scheduling.service verified, others NOT VERIFIED).
- B-2 role grants codified in repository (NOT VERIFIED).
- Rehearsals R-1 through R-12 and R-W7 (NOT PERFORMED).
- PAC-LG-007 backup/restore drill current (NOT VERIFIED).
- Prisma 5.20 `40P01` and `25001` error-shape behaviour (NOT VERIFIED).
- `CREATE UNIQUE INDEX CONCURRENTLY` through `migrate deploy` with Prisma 5.20 (NOT VERIFIED).
- Future reservation workflows (if planned) and their interaction with invariant I-A (INSUFFICIENT EVIDENCE).

---

## 13. Seven owner decisions — all approval fields blank

Status: **PENDING OWNER APPROVAL** on every decision. Approval slots identical to v1.6; omitted here for brevity.

---

## 14. Governance

- Design recommendation is not owner approval.
- Owner approval is not implementation authorisation.
- **Stage 2 implementation: NOT AUTHORISED.**
- **PR #4 merge: NOT AUTHORISED.**
- **Gate 4 production adoption: NO-GO.**
- No production-readiness claim.
- Refund workstream (F-05-03 + sub-decisions, GOV-01/01b/02) held, unchanged.

---

## 15. Explicit non-actions

- No application source, Prisma schema, canonical SQL, enum, column, migration, Razorpay configuration, Prisma client, or database state modified.
- No commit, push, merge, reset, stash, clean, or branch switch.
- No database connection; no production credential inspection; no test execution.
- No owner approval field filled.
- v1 through v1.6 **unchanged**.
- STALE-2 schema change and R-W7 remediation remain **separately authorised** and NOT granted.

---

## 16. Related documents

- [docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK.md) through [V1_6.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_6.md)
- [docs/database/F04_APPX_APPOINTMENT_PARTIAL_UNIQUE_INDEX_OWNER_DECISION_BRIEF.md](docs/database/F04_APPX_APPOINTMENT_PARTIAL_UNIQUE_INDEX_OWNER_DECISION_BRIEF.md)
- [docs/database/F04_APPX_TECHNICAL_CLARIFICATION_ADDENDUM.md](docs/database/F04_APPX_TECHNICAL_CLARIFICATION_ADDENDUM.md)
- [docs/database/OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md)
- [docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md](docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md)
- [docs/database/CORE_CLINIC_FEATURE_PRIORITISATION.md](docs/database/CORE_CLINIC_FEATURE_PRIORITISATION.md)
- [docs/database/DATABASE_MIGRATION_STRATEGY.md](docs/database/DATABASE_MIGRATION_STRATEGY.md)
- [database/migrations/00000000000000_init/README.md](database/migrations/00000000000000_init/README.md)
