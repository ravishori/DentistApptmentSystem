# F-04-APPX — Final Owner Decision Pack v1.8 — STALE-2 Referential Integrity & Cutover

**Status:** DECISION PACK v1.8 — not an owner approval
**Author:** Claude (independent read-only verification)
**Project authority:** Ravindra Kumar Shori — Business Owner, Database Architect, DBA, Lead Programmer
**Date:** 2026-11-29
**Branch:** `db/r01-r02-prep` at HEAD `eaa948a0f834c1d147f24af17d86b6825599802e`
**Source:** [F04_APPX_FINAL_OWNER_DECISION_PACK_V1_7.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_7.md)
**Preserves unchanged:** v1 through v1.7.

Implementation authorisation: **NOT GRANTED.** All seven F-04-APPX decisions plus STALE-2 schema change and R-W7 remediation remain **PENDING OWNER APPROVAL**.

Evidence labels: **VERIFIED / CONDITIONAL / NOT VERIFIED / INSUFFICIENT EVIDENCE / REQUIRES OWNER DECISION**.

Scope note: v1.8 resolves six technical points raised against v1.7. Prior analysis is preserved in v1–v1.7 on disk.

---

## 1. Change log — v1.7 → v1.8

| # | Area | v1.7 position | v1.8 correction |
|---|---|---|---|
| G-1 | **Non-appointment holds** | v1.7 allowed `is_booked=true AND current_appointment_id=NULL`, treating every such row as an orphan via D-1 | **VERIFIED NO legitimate non-appointment hold exists** in current application code. §2 recommends invariant tightened to prohibit `is_booked=true AND current_appointment_id=NULL` at the DB level once backfill is clean. §2 also enumerates distinct unambiguous slot states. |
| G-2 | **FK deletion semantics** | v1.7 proposed `ON DELETE SET NULL` | **VERIFIED hard-delete of `appointments` occurs only in tests**. Production cancel sets `status='cancelled'`. §3 recommends `ON DELETE RESTRICT` with a transactional release workflow + soft-delete policy, since hard deletion is not a supported production operation. |
| G-3 | **Rolling-deployment compatibility** | v1.7 claimed forward and backward compatibility during dual-write | **CORRECTED.** §4 defines a strict expand-and-contract rollout: old application versions must be **drained** before STALE-2 enforcement is enabled; invariant safety is NOT claimed during the overlap window; only dual-write is permitted during overlap. |
| G-4 | **Reciprocal integrity** | v1.7 described two FK + unique indexes without exhaustive case analysis | §5 provides a case-by-case proof against seven invariant-violation scenarios, labelling which are declaratively enforced vs transaction/trigger-dependent. |
| G-5 | **Concurrency proof** | v1.7 described lock order prose only | §6 provides transaction timelines per scenario with explicit row-lock acquisition sequences and deadlock-cycle identification. R-3 and R-5 revised to force real contention, not state-machine rejections. |
| G-6 | **W-7 separation** | Noted but not fully scoped as a separate PR | §7 restates R-W7 as a strictly separate remediation with a precise acceptance test. |

---

## 2. Appointment ownership vs non-appointment holds (Correction G-1)

### 2.1 Evidence from the application

Inspection of writers to `appointment_slots`:

| Writer | Purpose | Produces non-appointment hold? |
|---|---|---|
| W-1, W-4 | Seed `isBooked=false` on new slot | NO |
| W-2, W-5, W-8 | Booking paths — `isBooked=true` paired with an appointment INSERT inside `$transaction` | NO (always appointment-owned) |
| W-3, W-6 | Cancel / reschedule release — `isBooked=false` inside appointment-state tx | NO |
| W-7 | [scheduling.service.ts:118–127](apps/api/src/modules/clinic-management/scheduling.service.ts:118) — slot `create` with `isBooked=true` **outside** the following `$transaction` | **Only failure mode**; intended state is "slot + appointment both created"; orphan appears only on tx abort |
| Admin block path (not re-numbered) | Uses `isBlocked=true` to disable availability; **does NOT set `isBooked=true`** | NO |
| Any "reservation" path | Not found in code | — |

Search for reservation/hold patterns:
```
grep -rniE "isBooked:\s*true.*reserve|reservation|hold" apps/api/src/
```
Returns no code matches that set `is_booked=true` in a reservation or hold flow. **VERIFIED: no legitimate non-appointment hold exists.**

Hard-delete of appointments: appears only in `*.spec.ts` fixtures ([m7-concurrency.int.spec.ts:39, 50](apps/api/src/modules/appointments/m7-concurrency.int.spec.ts:39), [reminder-dedupe.int.spec.ts:57, 62, 438](apps/api/src/modules/appointments/reminder-dedupe.int.spec.ts:57)). Not a production operation.

### 2.2 Distinct unambiguous slot states (proposed canonical form)

| State | `is_booked` | `is_blocked` | `current_appointment_id` | Meaning |
|---|---|---|---|---|
| **Free** | `false` | `false` | NULL | Available for booking |
| **Blocked (admin)** | `false` | `true` | NULL | Admin unavailable (e.g. dentist leave) |
| **Appointment-owned** | `true` | `false` | the owning appointment id | A real appointment holds this slot |
| **Appointment-owned + admin block** | `true` | `true` | the owning appointment id | Edge case: slot booked, then blocked — valid temporarily |
| **Invalid orphan** | `true` | any | NULL | **Must not exist.** Produced only by W-7 tx-abort race; reconciliation D-1 flags; owner-reviewed repair |

Four canonical states; the fifth is explicitly an error state.

### 2.3 Recommendation

- **Prohibit** `is_booked=true AND current_appointment_id=NULL` as a legitimate state once backfill and R-W7 are clean. Enforce with a CHECK constraint (post-validation; see §5.4) **OR** by relying on application invariants backed by reconciliation D-1.
- Future reservation workflows, if ever introduced, must either (a) create an owning appointment row (preferred for consistency with current model), or (b) require a separately authorised schema change to introduce a distinct hold-owner column.
- **Reconciliation D-1** is correct in treating `is_booked=true AND current_appointment_id=NULL` as an orphan; the sole remediation is operator-reviewed repair plus R-W7.

---

## 3. FK deletion semantics (Correction G-2)

### 3.1 Current policy evidence

- Production `appointments` is never hard-deleted (verified via grep; only tests delete).
- Cancel sets `status='cancelled'` and NULLs `slot_id`; the row is retained.
- Retention policy: INSUFFICIENT EVIDENCE for a documented policy; inferred from code behaviour.

### 3.2 Comparison of FK deletion policies for `current_appointment_id → appointments.id`

| Policy | Behaviour on `appointments.A` hard delete | Pros | Cons |
|---|---|---|---|
| `ON DELETE RESTRICT` | Rejects the delete while any slot references A | Strongest integrity; impossible to orphan `is_booked=true` | Must explicitly release slot before delete |
| `ON DELETE NO ACTION` (deferrable) | Same as RESTRICT but can be deferred to transaction end | Flexibility during complex migrations | More complex reasoning |
| `ON DELETE SET NULL` (v1.7's proposal) | Nulls `current_appointment_id` on delete; leaves `is_booked` potentially `true` | Simple; survives accidental deletes | **Creates exactly the orphan class v1.8 §2 prohibits** |
| Soft-delete + no hard delete at all | Never hard-delete; keep row with `status='cancelled'` or a `deleted_at` marker | Preserves audit history; FK integrity trivial | Requires discipline in every code path |

### 3.3 Recommendation

**`ON DELETE RESTRICT`** combined with a **soft-delete-only policy** for appointments (status transitions, never physical delete).

- Hard delete remains possible only through administrative repair, which must first run the release workflow to NULL `current_appointment_id` (and `is_booked`) before deletion.
- Test fixtures that `deleteMany` appointments will need to also release referencing slots in the setup/teardown; owner may choose to refactor tests or use a `TRUNCATE CASCADE` fixture pattern in test schemas.
- `ON DELETE RESTRICT` provides the strongest protection against the orphan class that G-1 prohibits.

### 3.4 Effect on lifecycle operations

| Operation | Impact under `ON DELETE RESTRICT` |
|---|---|
| Hard deletion | Blocked unless slot has first been released |
| Cancellation | Unaffected — soft state change; release writes `current_appointment_id = NULL` first |
| Rescheduling | Unaffected — W-6 sets old slot `current_appointment_id = NULL` before new row claims |
| Archival | If an "archive-and-delete" policy is introduced later, must release the slot first |

### 3.5 Prisma snippet (DESIGN ONLY)

```prisma
// Proposal — do NOT apply to canonical files
model AppointmentSlot {
  // existing fields…
  currentAppointmentId String?      @unique @map("current_appointment_id") @db.Uuid
  currentAppointment   Appointment? @relation("CurrentAppointmentOwner", fields: [currentAppointmentId], references: [id], onDelete: Restrict)
}
```

Note: Prisma's `onDelete: Restrict` maps to PostgreSQL `ON DELETE RESTRICT`.

---

## 4. Rolling-deployment and backfill sequencing (Correction G-3)

### 4.1 v1.7's claim withdrawn

v1.7 §5.6 implied that old and new application versions could coexist with the new column safely because the new column is nullable. This is partially true (old app doesn't break on schema), but **invariant safety is not achieved** during the overlap window because old app writes `is_booked` without populating `current_appointment_id`.

### 4.2 Strict expand-and-contract rollout (proposed)

| Stage | Action | Invariant status during stage | Rollback |
|---|---|---|---|
| **S1 Expand schema** | Add nullable column + partial UNIQUE index; FK with `ON DELETE RESTRICT` deferred initially | STALE-2 invariant NOT YET enforced; app writes `is_booked` without `current_appointment_id` | `DROP INDEX; ALTER TABLE ... DROP COLUMN;` safe |
| **S2 Deploy dual-write** | Deploy application version that writes both `is_booked` AND `current_appointment_id` inside `$transaction` for every W-2/W-3/W-5/W-6/W-8 path | Dual-write active on new instances; old instances still in-flight | Roll back deploy; schema unchanged |
| **S3 Drain** | Wait for all old-version API instances, workers, and background jobs to finish or be terminated; verify no process is running the old handlers | Dual-write now universal | Resume old instances; schema unchanged |
| **S4 Candidate inventory (read-only)** | Run D-1…D-8 queries on existing data to classify slots by ownership state | — | Not applicable (read-only) |
| **S5 Backfill unique positive ownership** | For slots in the Unique class only, set `current_appointment_id = (unique candidate).id` with audit | Partial invariant: rows touched are now consistent | Backfill script is idempotent; rows can be reset to NULL if rollback needed |
| **S6 Preserve ambiguous/missing** | Leave Missing/Ambiguous/Cross-clinic rows for operator-reviewed repair; reconciliation D-1 reports them | — | — |
| **S7 Validate both directions** | Run reciprocal checks (D-3, D-4); confirm zero mismatches outside the preserved review set | — | — |
| **S8 Enable STALE-2 release handler** | Deploy the no-show release handler + maintenance-window pause; STALE-2 runtime check is now authoritative | STALE-2 invariant live for new transitions | Disable handler config |
| **S9 Stricter constraints** | Add CHECK `(is_booked=true AND current_appointment_id IS NOT NULL) OR (is_booked=false AND current_appointment_id IS NULL)` after an owner-defined observation window with zero reconciliation drift | Full invariant enforced at DB level | `ALTER TABLE ... DROP CONSTRAINT ...` safe |

### 4.3 Invariant safety statement — honest

- **S1–S3:** invariant NOT enforced; this is an expansion phase, acceptable because the new column is NULLable and no constraint fires.
- **S4–S7:** partial invariant for backfilled rows only.
- **S8:** invariant enforced at the application level for new transitions.
- **S9:** invariant enforced at the DB level.

**No claim** is made that full invariant safety exists during S1–S7. The window between S1 and S9 must be minimised through operational planning.

### 4.4 Rollback at each stage

- S1: drop column/index — safe.
- S2–S3: roll back deploy; schema intact.
- S4: read-only; no rollback needed.
- S5–S6: idempotent reset to NULL; audit each rollback.
- S7: read-only.
- S8: disable handler via config.
- S9: drop CHECK constraint.

No stage requires destructive data mutation for rollback.

### 4.5 Required controls

- Deploy tooling must enforce the drain before S4 begins.
- Any attempt to run S5+ while old-version writers are still reachable is a **gating failure** that the owner must authorise bypass for.

---

## 5. Reciprocal ownership integrity (Correction G-4)

### 5.1 Invariants and their enforcement surface

Using the invariants from v1.7 §1.2 (I-A, I-B, I-C, I-D):

| Invariant violation scenario | Enforcement surface |
|---|---|
| **V-1** Two slots claim the same appointment as owner (`appointment_slots.A → S1` and `S2 → A`) | **Partial UNIQUE index on `appointment_slots(current_appointment_id) WHERE current_appointment_id IS NOT NULL`** — declarative, catches at insert/update time |
| **V-2** Two active appointments claim the same slot (`appointments.A.slot_id = S` and `B.slot_id = S` both active) | **Partial UNIQUE index on `appointments(slot_id) WHERE slot_id IS NOT NULL AND status IN active-set`** (F-04-APPX core) — declarative |
| **V-3** Back-reference and `appointments.slot_id` disagree (`S.current_appointment_id = A` but `A.slot_id ≠ S.id`) | Not catchable by FK or UNIQUE; requires **CHECK with a subquery (not supported in PG)** or a **TRIGGER** (NOT AUTHORISED here) OR **transactional discipline in writers** + **reconciliation D-3/D-4** post-hoc |
| **V-4** Cross-clinic ownership (`S.clinic_id ≠ A.clinic_id`) | Not catchable by ordinary FK; requires **TRIGGER** or **composite FK** including `clinic_id` on both sides. Composite FK is possible by changing `appointment_slots.current_appointment_id` reference to a composite `(clinic_id, current_appointment_id) → (clinic_id, id)` plus a unique index on `appointments(clinic_id, id)`. **DESIGN ONLY**; requires separate authorisation |
| **V-5** Deleted/archived appointment referenced | **`ON DELETE RESTRICT`** (G-2) blocks |
| **V-6** `is_booked=true` with NULL owner | Only catchable declaratively by **CHECK constraint** (S9 stage) once R-W7 and backfill are clean |
| **V-7** `is_booked=false` with non-NULL owner | Same — **CHECK constraint** |

### 5.2 Declarative vs transactional / trigger-dependent

| Enforcement type | Invariants covered |
|---|---|
| **FK + UNIQUE** (ordinary) | V-1, V-2, V-5 |
| **Composite FK including `clinic_id`** (DESIGN ONLY) | V-4 |
| **CHECK constraint** | V-6, V-7 (after S9) |
| **TRIGGER** (NOT AUTHORISED) | V-3, V-4 (if composite FK not adopted) |
| **Application transaction + reconciliation** | V-3, V-4 (if neither trigger nor composite FK used) — relies on writer correctness + post-hoc detection |

### 5.3 Recommended enforcement mix

1. Partial UNIQUE indexes on both sides (V-1, V-2) — included in STALE-2 proposal.
2. `ON DELETE RESTRICT` (V-5) — §3.3 recommendation.
3. **Composite FK for `clinic_id`** (V-4) — **separately authorised**; proposed below.
4. **CHECK constraint** for V-6/V-7 (S9) — added only after backfill and R-W7 clean.
5. V-3 enforced by transactional writer discipline + reconciliation D-3/D-4. Owner may escalate to trigger-based enforcement if operator experience shows persistent drift.

### 5.4 Composite FK proposal (DESIGN ONLY)

```sql
-- PROPOSAL — separate authorisation required
-- First, add a composite unique on appointments:
CREATE UNIQUE INDEX appointments_clinic_id_id_uniq
    ON appointments(clinic_id, id);

-- Then, redefine the current_appointment_id FK as composite:
ALTER TABLE appointment_slots
  ADD CONSTRAINT appointment_slots_current_appointment_fk
    FOREIGN KEY (clinic_id, current_appointment_id)
    REFERENCES appointments(clinic_id, id)
    ON DELETE RESTRICT
    ON UPDATE NO ACTION;
```

This blocks V-4 declaratively. Cost: a minor schema addition.

### 5.5 Prisma expression

Prisma supports composite FKs; expressing it may require `@@index` / `@@unique` on both sides and the relation attribute `references: [clinicId, id]`. DESIGN ONLY.

---

## 6. Concurrency proof — transaction timelines (Correction G-5)

### 6.1 Lock acquisition timelines

Notation: `Lock(table, row)` = acquiring the row-level write lock. All transactions assumed READ COMMITTED.

#### T-A Booking A on slot S (W-2 / scheduling-service W-8)

1. Lock(`appointment_slots`, S) via conditional UPDATE `WHERE is_booked=false AND current_appointment_id IS NULL AND is_blocked=false`.
2. If count=1: INSERT `appointments` row A with `slot_id = S`.
3. UPDATE `appointment_slots.S SET current_appointment_id = A.id` (same `$transaction`).
4. Commit.

Row-lock order: `appointment_slots.S` → (INSERT lock on appointments.A).

#### T-B No-show release for appointment A on slot S (STALE-2)

1. Lock(`appointments`, A) via `SELECT … FOR UPDATE`.
2. Lock(`appointment_slots`, S) via `SELECT … FOR UPDATE`.
3. Probe: `SELECT 1 FROM appointments WHERE slot_id = S AND id ≠ A AND status IN owner-eligible-set` (ordinary SELECT; MVCC snapshot).
4. If probe empty AND `S.current_appointment_id = A.id`: UPDATE `S SET is_booked=false, current_appointment_id=NULL`.
5. Audit INSERT inside the transaction.
6. Commit.

Row-lock order: `appointments.A` → `appointment_slots.S`.

#### T-C Cancellation of A on slot S

1. Lock(`appointments`, A) via UPDATE (status transition).
2. Lock(`appointment_slots`, S) via UPDATE (`is_booked=false, current_appointment_id=NULL`).
3. Commit.

Row-lock order: `appointments.A` → `appointment_slots.S`.

#### T-D Reschedule A from Sold to Snew

1. Lock(`appointment_slots`, Snew) via conditional UPDATE (new-slot atomic claim).
2. Lock(`appointments`, A) via UPDATE (status → `rescheduled`, `slot_id = null`).
3. INSERT new `appointments` row A' with `slot_id = Snew`.
4. Lock(`appointment_slots`, Sold) via UPDATE (`is_booked=false, current_appointment_id=NULL`).
5. UPDATE `appointment_slots.Snew SET current_appointment_id = A'.id`.
6. Commit.

Row-lock order: `appointment_slots.Snew` → `appointments.A` → `appointment_slots.Sold` → `appointment_slots.Snew` (again, but same-row lock reentrant). Fan-out: two slot rows + one appointment row.

#### T-E Reconciliation repair (manual, inside a `$transaction`)

1. Lock(`appointments`, A) via `SELECT … FOR UPDATE`.
2. Lock(`appointment_slots`, S) via `SELECT … FOR UPDATE`.
3. UPDATE as needed.

Row-lock order: `appointments.A` → `appointment_slots.S` (matches T-B/T-C).

### 6.2 Deadlock cycles

| Cycle | Participants | How formed | Mitigation |
|---|---|---|---|
| **DC-1 Booking (T-A) vs Release (T-B)** on distinct slots and different appointments | T-A holds `appointment_slots.S1` wants nothing further on `appointments`; T-B holds `appointments.A` wants `appointment_slots.S1` | **No cycle** because T-A does not need an `appointments` lock on A | Deadlock-free pair |
| **DC-2 Booking (T-A) on slot S vs Release (T-B) of A on same slot S** | Only possible if A is already active-owner of S when release fires — but release requires A to be `no_show`, which means it is no longer actively booking. **No cycle** | — | Deadlock-free |
| **DC-3 Reschedule (T-D) vs Release (T-B)** | T-D locks `appointment_slots.Snew` then `appointments.A`; T-B locks `appointments.A` then `appointment_slots.Snew`. **Potential cycle** if the reschedule's `Snew` happens to be the slot A is being released from | State machine forbids reschedule of `no_show` rows ([appointments.service.ts:267](apps/api/src/modules/appointments/appointments.service.ts:267)) → reschedule cannot target A once A is `no_show`; **cycle blocked by state machine** |
| **DC-4 Reschedule (T-D) vs Cancel (T-C)** on the same appointment | Both lock `appointments.A`; serialise safely | No cycle |
| **DC-5 Two reschedules** touching each other's Sold/Snew | Possible in principle; rare; bounded retry resolves | Bounded retry on `40P01` |
| **DC-6 Scheduling-service booking (T-A path on W-8) vs appointment booking (T-A path on W-2) on same slot** | Only one path reaches the atomic claim first; the other fails `count==0` | No cycle; deterministic conflict |

### 6.3 Consistent lock-order strategy (proposed)

For paths that mutate an existing appointment row + its slot row: **`appointments.id` → `appointment_slots.id`** (T-B, T-C, T-E).

For paths that create a new appointment row: slot-first via the atomic claim, then INSERT, then slot UPDATE for `current_appointment_id` (T-A, T-D new-slot leg).

These orders differ because INSERT paths cannot acquire an `appointments` lock on a row that doesn't yet exist. The difference is **unavoidable**; bounded retry on `40P01` covers the rare contention that can result.

### 6.4 Retry policy

- **3 total attempts** (initial + 2 retries); inter-attempt delays 50 ms + 200 ms with ±25% jitter.
- Applies to: T-A, T-B, T-C, T-D, T-E.
- Reconciliation read-only detection does not need retry.

### 6.5 R-3 and R-5 revised

- **R-3 revised:** two concurrent transactions — Session 1 attempts booking of a free slot S (T-A path); Session 2 attempts release of a no-show appointment A on a **different** slot S'. Force both to commit near-simultaneously. **Expected:** both succeed; invariants preserved; no deadlock. Additionally test: Session 1 and Session 2 contend on the **same** slot (impossible state per §6.2 DC-2 unless race injected) — handler must refuse via back-reference check.
- **R-5 revised:** two concurrent transactions — Session 1 reschedules B from Sx to Sy; Session 2 releases A from Sa. Force contention on `appointment_slots.Sy` (if, by test setup, Sa=Sy, which state machine forbids for a valid `no_show`). Test: if Sa=Sy is forced via test scaffolding, release handler refuses (back-reference mismatch). Normal case (Sa ≠ Sy): both succeed, no deadlock.

---

## 7. W-7 remediation (Correction G-6, retained)

**R-W7** stays a strictly separate remediation item.

### 7.1 Exact acceptance test

```
Given a disposable PG 18.6 + Prisma 5.20 cluster,
When a test calls the scheduling-service booking flow and
     forces the INNER $transaction at scheduling.service.ts:133 to abort
     (e.g. by injecting an error inside the transaction callback),
Then no appointment_slots row exists with
     is_booked=true
     AND current_appointment_id IS NULL
     AND created_at >= test_start_time.
```

### 7.2 Expected behaviour pre-remediation

- The test **fails** today — W-7 slot create commits before the transaction, so an orphan row remains after abort.

### 7.3 Expected behaviour post-remediation

- Slot `create` moved inside the `$transaction`.
- If the transaction aborts, slot row is also rolled back; no orphan.
- Test passes.

### 7.4 Non-authorisation

R-W7 remains **PENDING OWNER APPROVAL** as a separate service-layer PR.

---

## 8. Final verdict

### 8.1 Does STALE-2 provide a complete ownership invariant?

**YES, with explicit caveats.** Invariants I-A, I-B, I-C, I-D are enforceable by a combination of declarative constraints (V-1, V-2, V-5, V-6, V-7 post-S9) and transactional/reconciliation enforcement (V-3). Cross-clinic (V-4) requires a composite FK (separately authorised) or trigger (not authorised here) for declarative enforcement.

### 8.2 Which invariants are enforced by database constraints?

- V-1 (two slots claiming same appointment) — partial UNIQUE on `appointment_slots.current_appointment_id`.
- V-2 (two active appointments claiming same slot) — F-04-APPX partial UNIQUE on `appointments.slot_id`.
- V-5 (deleted appointment referenced) — `ON DELETE RESTRICT`.
- V-6, V-7 (NULL/non-NULL asymmetry) — CHECK constraint at S9.

### 8.3 Which still depend on application transactions?

- V-3 (back-reference vs `slot_id` disagreement) — writer discipline + reconciliation.
- V-4 (cross-clinic) — writer discipline unless composite FK is approved.

### 8.4 Can legitimate non-appointment holds be represented safely?

**No such holds exist in the current application** (§2). The invariant can prohibit them. If the owner introduces reservation workflows in the future, the design must either (a) represent them as appointment rows or (b) re-authorise a hold-owner column.

### 8.5 Is the FK deletion policy safe?

**YES under `ON DELETE RESTRICT` + soft-delete-only policy** (§3). `ON DELETE SET NULL` from v1.7 is **withdrawn** as it creates the orphan class the invariant prohibits.

### 8.6 Is the migration and rollout sequence genuinely compatible?

**NOT during S1–S3 overlap** — honest statement. Full invariant safety only after S8–S9. The expand-and-contract rollout (§4) sequences stages so that invariant safety builds incrementally; rollback is safe at every stage.

### 8.7 Are the lock-order and deadlock risks sufficiently understood?

**YES at the design level.** §6 enumerates all pairwise cycles and shows the state machine + bounded retry prevent them in practice. **Verification requires disposable PG 18.6 + Prisma 5.20 rehearsals R-1 through R-12 and R-W7**; NOT performed.

### 8.8 What remains before owner approval?

| Item | Status |
|---|---|
| OWN-04 | **PENDING** |
| F-04-APPX | **PENDING** |
| F-04-APPX-REC | **PENDING** |
| F-04-APPX-NS | **PENDING** |
| F-04-APPX-CMPL | **PENDING** |
| F-04-APPX-HIST | **PENDING** |
| F-04-APPX-NS-STALE (choice of STALE-1 or STALE-2) | **PENDING** |
| STALE-2 schema change (new column + partial UNIQUE + FK `ON DELETE RESTRICT`) | **PENDING separate authorisation** |
| Composite FK for V-4 | **PENDING separate authorisation (optional)** |
| CHECK constraint at S9 | **PENDING separate authorisation (post-validation)** |
| R-W7 remediation PR | **PENDING separate authorisation** |
| Disposable-DB rehearsals R-1…R-12 + R-W7 | **NOT PERFORMED** |
| Soft-delete-only policy acknowledgement | **PENDING owner statement** |

---

## 9. Technical recommendation

Proceed with **STALE-2 (Alt-1 back-reference)** under the §3 FK policy (`ON DELETE RESTRICT`) and the §4 expand-and-contract rollout, subject to the pending owner approvals. STALE-1 remains viable as an interim fallback if STALE-2 schema change timing is constrained; its known limitations (operational-boundary dependence, W-7 orphan handling) remain.

This technical recommendation is **not an owner approval**. Ravindra retains final authority on every decision above.

---

## 10. Governance

- All seven F-04-APPX owner decisions remain PENDING.
- STALE-2 schema change remains PENDING separate authorisation.
- R-W7 remediation remains PENDING separate authorisation.
- Composite FK and CHECK constraint are separately authorised (NOT GRANTED).
- **Stage 2 implementation: NOT AUTHORISED.**
- **PR #4 merge: NOT AUTHORISED.**
- **Gate 4 production adoption: NO-GO.**
- No production-readiness claim.
- Refund workstream held unchanged.

---

## 11. Explicit non-actions

- No application source, Prisma schema, canonical SQL, enum, column, migration, Razorpay configuration, Prisma client, or database state modified.
- No commit, push, merge, reset, stash, clean, or branch switch.
- No database connection; no production credential inspection; no test execution.
- No owner approval field filled.
- v1 through v1.7 **unchanged**.

---

## 12. Related documents

- [docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK.md) through [V1_7.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_7.md)
- [docs/database/OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md)
- [docs/database/CORE_CLINIC_FEATURE_PRIORITISATION.md](docs/database/CORE_CLINIC_FEATURE_PRIORITISATION.md)
- [docs/database/DATABASE_MIGRATION_STRATEGY.md](docs/database/DATABASE_MIGRATION_STRATEGY.md)
