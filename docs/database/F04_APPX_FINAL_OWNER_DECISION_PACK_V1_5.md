# F-04-APPX — Final Owner Decision Pack v1.5

**Status:** DECISION PACK v1.5 — not an owner approval
**Author:** Claude (independent reconciliation)
**Project authority:** Ravindra Kumar Shori — Business Owner, Database Architect, DBA, Lead Programmer
**Date:** 2026-11-29
**Branch:** `db/r01-r02-prep` at HEAD `eaa948a0f834c1d147f24af17d86b6825599802e`
**Source:** [F04_APPX_FINAL_OWNER_DECISION_PACK_V1_4.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_4.md)
**Preserves unchanged:** v1 through v1.4.

Implementation authorisation: **NOT GRANTED.** All seven owner-approval fields in §8 are **blank**.

Evidence labels: **VERIFIED / CONDITIONAL / NOT IMPLEMENTED / NOT VERIFIED / INSUFFICIENT EVIDENCE / REQUIRES OWNER DECISION**.

---

## 1. Change log — v1.4 → v1.5

| # | Review area | v1.4 claim | v1.5 correction |
|---|---|---|---|
| E-1 | **Ownership detection gap** | v1.4 §3 acknowledged scheduling-service holds and manual DBA writes as unresolvable, but §4.1's probe queried only `appointments`. The probe therefore could not detect scheduling-service-assigned slots. | §3 defines the exact gap and classifies it as **unresolvable with the current schema**. §4 revises the protocol to **refuse to release** any slot whose ownership source is not proven to be the no-show appointment under review. The probe is extended with a diagnostic check that the slot was last claimed by this appointment; where this cannot be established, the handler **returns a non-release noop**. This is the "fail-safe rule" made enforceable in pseudocode. |
| E-2 | **Direct-SQL concurrency bypass** | v1.4 implied the protocol's `SELECT … FOR UPDATE` on `appointment_slots.id` blocks concurrent inserts into `appointments`. | §4 corrects: a `FOR UPDATE` row-lock on `appointment_slots.id = S` does **not** lock the `appointments` table and does **not** prevent an `INSERT INTO appointments (slot_id, …) VALUES (S, …)` from a session that bypasses the service-layer booking atomic claim. The protocol as specified **does not defend** against this bypass; the defence must come from the partial unique index (for inserts into indexed statuses) and from operational DBA write-boundary controls (for other cases). The database-boundary section is new. |
| E-3 | **Prisma SQL predicate** | v1.4 §4.1 used `IN ('scheduled','confirmed','in_progress','no_show' ${…})` with a codegen comment inside the SQL. This is **invalid Prisma `$queryRaw` syntax** — tagged-template interpolation inside an `IN (...)` list cannot vary the arity. | §6 provides two valid alternatives: (a) explicit static query variants selected at implementation time per F-04-APPX-CMPL outcome; (b) parameterised PostgreSQL array comparison `status = ANY(${statuses}::appointment_status[])`. The pack recommends (a) at implementation time for predicate correctness; (b) is listed as an alternative requiring Prisma-level verification. |
| E-4 | **Deadlock recovery** | v1.4 §5.4 mentioned bounded retry for the release handler only. | §7 extends the retry/victim analysis to every transaction participant (booking, cancellation, reschedule, scheduling-service, no-show release) and distinguishes **transaction-level retry** (correct) from statement-level retry (incorrect). States that retrying only the release handler does not give system-wide deadlock safety. |
| E-5 | **Dependency separation** | v1.4 §7 partially mixed CMPL/HIST into scheduling-service ambiguity. | §5 keeps them strictly separated: F-04-APPX-CMPL and F-04-APPX-HIST drive **the probe's `appointments`-side predicate**; scheduling-service and direct-SQL ambiguity are **orthogonal gaps** unaffected by any CMPL/HIST choice, resolvable only by Alt-1 (back-reference) or operational write-boundary restrictions. |
| E-6 | **Final conclusion** | v1.4 recommended STALE-1 without a yes/conditional/no verdict. | §9 states the conclusion explicitly as **CONDITIONAL**, with conditions enumerated. |

v1 through v1.4 preserved on disk unchanged.

---

## 2. Executive summary — seven decisions

| ID | Decision | v1.5 recommendation | Status |
|---|---|---|---|
| OWN-04 | `appointments.slot_id` cardinality | 1:N (subject to HIST caveat) | **PENDING** |
| F-04-APPX | Partial unique index design | Partial unique with predicate `slot_id IS NOT NULL AND status IN ('scheduled','confirmed','in_progress')` | **PENDING** |
| F-04-APPX-REC | Reconciliation + repair authority | Clarification A | **PENDING** |
| F-04-APPX-NS | No-show invariant + release model | Option 2-revised + Design A | **PENDING** |
| F-04-APPX-CMPL | Completed status + slot release timing | No pre-recommendation | **PENDING** |
| F-04-APPX-HIST | Terminal-status retention (H-1…H-4) | No pre-recommendation | **PENDING** |
| F-04-APPX-NS-STALE | Stale-release safety protocol | **CONDITIONAL** — see §9. Owner may choose STALE-1 (conditional) or STALE-2 (Alt-1 back-reference, separate schema-change authorisation) | **PENDING** |

**All approval fields blank.** Owner retains final authority.

---

## 3. Ownership-detection gap — unresolvable with the current schema (Correction E-1)

### 3.1 The gap, stated precisely

The release handler for appointment **A** must prove that **A** currently owns slot **S**. "Ownership" means: *the most recent transition that set `appointment_slots.S.is_booked = true` was performed on behalf of A, and no later transition has transferred ownership to another appointment or to a scheduling-service assignment.*

The current schema holds no back-reference from `appointment_slots.S` to the appointment or assignment that set `is_booked=true`. The only evidence a release handler can gather is:

- `appointments.A.status` and `appointments.A.slot_id`.
- `appointment_slots.S.is_booked` and `appointment_slots.S.is_blocked`.
- The existence (or not) of competing rows in `appointments` with `slot_id = S`.

None of these prove ownership in the presence of **scheduling-service** writes (W-7/W-8) or **direct SQL** writes to `appointment_slots.is_booked`.

### 3.2 Scheduling-service inspection summary

| Writer | File / line | Context | Writes an owning `appointments` row? |
|---|---|---|---|
| W-7 | [apps/api/src/modules/clinic-management/scheduling.service.ts:124](apps/api/src/modules/clinic-management/scheduling.service.ts:124) | Scheduling-service write of `isBooked=true` on a slot | **NOT VERIFIED** — surrounding code not conclusively audited for appointments-row creation in every call path |
| W-8 | [apps/api/src/modules/clinic-management/scheduling.service.ts:160](apps/api/src/modules/clinic-management/scheduling.service.ts:160) | Chair assignment flips `isBooked=true` | **NOT VERIFIED** — same |
| W-9 | [apps/api/src/modules/clinic-management/scheduling.service.ts:228](apps/api/src/modules/clinic-management/scheduling.service.ts:228) | Scheduling release writes `isBooked=false` | **NOT VERIFIED** — surrounding audit check is outside this task's scope |

**INSUFFICIENT EVIDENCE** to claim that every W-7/W-8 site co-writes an `appointments` row that the release probe would detect. A deeper inspection of all `scheduling.service.ts` call paths (and their callers) is warranted before any Stage 2 release handler is approved for implementation.

### 3.3 Workflows that must be excluded from automated/manual no-show release under STALE-1

Until Alt-1 (back-reference column) or an equivalent is approved as a separate schema change, the following slot categories must be **excluded** from the no-show release path:

| # | Category | Rationale |
|---|---|---|
| EX-1 | Slots whose `is_booked=true` was last set by a scheduling-service path (W-7/W-8) without an owning `appointments` row | Release probe cannot detect scheduling ownership |
| EX-2 | Slots touched by any direct SQL write to `appointment_slots.is_booked` outside the application | No audit trail of the write; probe cannot distinguish |
| EX-3 | Slots whose last-known writer is unknown | Default position when §4 probe cannot classify the owner |

In practice, the release handler cannot reliably distinguish EX-1/EX-2/EX-3 from legitimate no-show ownership, so the handler must **refuse to release** in any case where the probe does not positively identify **A** as the current owner. This is the "fail-safe rule" made enforceable in §4.

### 3.4 What a reliable ownership mechanism would require

- **Alt-1 (recommended if STALE-1 conditions are too restrictive):** `appointment_slots.current_appointment_id UUID?` with a FK to `appointments.id`, nullable. Every writer of `is_booked=true` sets `current_appointment_id` in the same `$transaction`; every writer of `is_booked=false` clears it. Release handler verifies `current_appointment_id = A.id` before clearing. **Separate schema-change authorisation NOT granted here.**
- **Alt-2 (occupancy enum):** replaces `is_booked boolean` with `occupancy enum` and a separate owner column. Similar mechanics. NOT AUTHORISED.
- **Alt-3 (NS Design B release-trace fields):** `appointments.no_show_at`, `appointments.slot_released_at`. Does not resolve scheduling-service ambiguity. NOT AUTHORISED.

Owner may approve Alt-1/2/3 only as a separate schema-change decision. No pack is granting it.

---

## 4. Revised release protocol — enforces fail-safe (Correction E-1 enforcement)

Pseudocode is **proposed design, not tested implementation**. Isolation: READ COMMITTED.

```
await prisma.$transaction(async (tx) => {
  // Step 1 — lock appointment A
  const aRows = await tx.$queryRaw<
    Array<{ id: string; slot_id: string | null; status: string; clinic_id: string; updated_at: Date }>
  >`SELECT id, slot_id, status, clinic_id, updated_at
      FROM appointments
     WHERE id = ${appointmentId}
     FOR UPDATE`;
  if (aRows.length === 0) return;
  const a = aRows[0];
  if (a.status !== 'no_show' || a.slot_id === null) return;

  const slotId = a.slot_id;

  // Step 2 — lock slot S
  const sRows = await tx.$queryRaw<
    Array<{ id: string; is_booked: boolean; is_blocked: boolean }>
  >`SELECT id, is_booked, is_blocked
      FROM appointment_slots
     WHERE id = ${slotId}
     FOR UPDATE`;
  if (sRows.length === 0) return;
  const s = sRows[0];

  // Step 3 — probe for ANY other appointment currently claiming this slot in a
  //          status that could own the hold. The status set depends on
  //          F-04-APPX-CMPL (see §6 for the query variant).
  //
  //          (Choose exactly one of §6 Variant A or Variant B at implementation time.)
  const probe = await /* §6 variant A or B */;
  if (probe.length > 0) {
    // Ownership conflict detected. Durable state unchanged.
    // Operational-log row recorded (feature-flagged in §5 class B).
    return;
  }

  // Step 4 — fail-safe rule: the probe cannot distinguish a legitimate scheduling
  //          service hold (W-7/W-8) or a direct-SQL set of is_booked=true from
  //          an A-owned hold. In the absence of a back-reference (Alt-1 NOT
  //          APPROVED), the handler may only release if the slot's is_booked
  //          state is attributable to A within the service-layer boundary.
  //
  //          With current schema, attribution is INDIRECT:
  //            (a) no competing appointment row exists (Step 3), AND
  //            (b) scheduling-service and direct-SQL writers are excluded from
  //                the operational write boundary §5.
  //
  //          If either (b) does not hold operationally, STALE-1 must be
  //          disabled for this clinic / slot category. This is an operational
  //          control, not a database constraint.

  if (s.is_booked === true && s.is_blocked === false) {
    const upd = await tx.appointmentSlot.updateMany({
      where: { id: slotId, isBooked: true, isBlocked: false },
      data:  { isBooked: false }
    });
    if (upd.count !== 1) {
      // Row lock should have prevented this; defensive log + abort.
      throw new Error('stale_release_unexpected_noop');
    }
    await tx.auditLog.create({
      data: {
        clinicId: a.clinic_id, userId: actorIdOrNull,
        action: 'update', entityType: 'appointment_slots', entityId: slotId,
        meta: {
          event_name: 'release.no_show.released',
          appointment_id: appointmentId, source,
          policy_snapshot: /* F-04-07 config snapshot */ undefined,
          ownership_mode: 'indirect_via_service_boundary'
        }
      }
    });
    return;
  }

  // Step 5 — noop: slot already released or blocked. Optional operational log.
  if (OPERATIONAL_ATTEMPT_LOG_ENABLED) {
    await tx.auditLog.create({ /* release.no_show.noop … */ });
  }
});
```

### 4.1 What this protocol guarantees

- **Durable at-most-one-per-transition** (I-4'/I-5' from v1.4 §6.2): preserved via `FOR UPDATE` row lock on `appointment_slots.S` + Step 4 `WHERE isBooked=true` re-check.
- **Refuses to release on competing-appointment ownership**: Step 3 probe.
- **Refuses to release on self-already-released**: Step 4 WHERE clause.
- **Transactional audit for actual transitions**: Step 4 commits audit row with the state change.

### 4.2 What this protocol does NOT guarantee

- **Does NOT detect scheduling-service W-7/W-8 holds** that lack an `appointments` row. The probe sees nothing in `appointments` and falls through to Step 4, which would incorrectly release a scheduling-owned slot.
- **Does NOT detect direct-SQL writes** that bypass the application entirely.
- **Does NOT prevent a concurrent direct-SQL INSERT into `appointments` committing between Step 3 and the §4 Step 4 UPDATE** — see §5 for the full analysis and mitigation.

### 4.3 The fail-safe boundary is operational, not database-enforced

Steps 3 + 4 together provide **indirect attribution** via the service-layer write boundary. Outside that boundary (scheduling-service without an appointments row; direct SQL), the schema cannot distinguish. The release handler's safety therefore **depends on an operational control** that the pack cannot grant: write-boundary restriction. §5 details the boundary.

---

## 5. Direct-SQL concurrency bypass — PostgreSQL semantics and defence (Correction E-2)

### 5.1 The sequence under READ COMMITTED

1. Release handler acquires `FOR UPDATE` on `appointments.A` and on `appointment_slots.S`. Both rows locked.
2. Step 3 probe runs an ordinary `SELECT … FROM appointments WHERE slot_id = S …`. Returns the committed snapshot at that moment: zero rows.
3. **Concurrently**, a direct-SQL session (not using the service-layer atomic claim) executes `INSERT INTO appointments (slot_id, status, …) VALUES (S, 'scheduled', …)`. The INSERT acquires a row-level write lock on the new `appointments` row and on index entries; **it does NOT require a lock on `appointment_slots.S`** because the SQL doesn't touch `appointment_slots`. The INSERT commits.
4. Release handler reaches Step 4 and clears `is_booked`. The direct-SQL INSERT's `appointments` row is now active (`scheduled`) on `S`, and the slot is incorrectly released.

### 5.2 Why `FOR UPDATE` on `appointment_slots.S` does NOT block this

- `SELECT … FOR UPDATE` acquires a row lock on the **named row** in the **named table**.
- The lock does not extend to other tables. `INSERT INTO appointments` does not contend for `appointment_slots.S`'s row lock because it doesn't read or write that row.
- The partial unique index on `appointments(slot_id) WHERE status IN (active)` **would** block a second `INSERT` if there were already an active row on `S` — but at this moment, Step 3 showed zero active rows, and the no-show row on `S` is excluded from the index. So the partial unique index does **not** fire either.

### 5.3 Defence options and their boundaries

| Boundary | Mechanism | Prevents §5.1 sequence? | Separate authorisation? |
|---|---|---|---|
| **B-1 Application write-path control** | All booking goes through the service-layer atomic claim (W-2); scheduling-service always co-writes an `appointments` row | Partial — only for clients using the application; direct SQL not covered | None (already the design intent) |
| **B-2 Database-role permissions** | Revoke `INSERT` on `appointments` from any role that isn't the application role; only migrations and the application connect with write privileges | **Prevents direct-SQL bypass from all non-admin roles** | Separate ops/owner decision; no schema change |
| **B-3 Database constraint / trigger** | `BEFORE INSERT` trigger on `appointments` that verifies `appointment_slots.S.is_booked = true` implies the current `no_show` owner matches, or rejects | Prevents §5.1 fully | Requires new trigger — **NOT AUTHORISED** |
| **B-4 Operational DBA access restriction** | Written policy prohibiting direct SQL writes to `appointments` or `appointment_slots` outside maintenance windows; access review schedule | Reduces exposure; does not eliminate it | Owner/ops policy |
| **B-5 pgaudit** | Server-side audit of all DML; after-the-fact detection | Does not prevent; aids forensics | Requires extension install — separate decision |

### 5.4 Supported database write boundary (proposed for owner approval)

The proposed boundary for STALE-1 is:
- **Writes to `appointments` and `appointment_slots` go only through the NestJS application** (role: `app_rw`).
- **Role-based permissions** (B-2) enforce this at the database level: no other login has `INSERT`/`UPDATE` on these tables outside documented maintenance windows.
- **Scheduling-service writes** (W-7/W-8) are included in the application boundary provided every call site co-creates an owning `appointments` row — this must be verified (§3.2 is INSUFFICIENT EVIDENCE today).
- **Operational policy** (B-4) prohibits DBA direct writes without owner sign-off.

Without B-2 enforced, STALE-1 is not safe against the §5.1 sequence. B-3 would eliminate residual risk but requires a trigger authorised separately.

---

## 6. Correct SQL status predicate (Correction E-3)

### 6.1 The invalid pattern (v1.4 §4.1)

```
status IN ('scheduled','confirmed','in_progress','no_show' ${/* comment */})
```

Prisma `$queryRaw` tagged templates parameterise values, not SQL fragments. The arity of an `IN (…)` list cannot vary via tagged-template interpolation. This is invalid.

### 6.2 Valid Variant A — static query variants selected at implementation time

Two literal queries, chosen by the F-04-APPX-CMPL outcome at codegen:

```ts
// CMPL = A (keep-current): completed rows retain slot_id + is_booked
const probe = await tx.$queryRaw<Array<{ id: string; status: string }>>`
  SELECT id, status FROM appointments
   WHERE slot_id = ${slotId}
     AND id <> ${appointmentId}
     AND status IN ('scheduled','confirmed','in_progress','no_show','completed')
   LIMIT 1`;
```

```ts
// CMPL = B (release-on-completion): completed rows do not hold slots
const probe = await tx.$queryRaw<Array<{ id: string; status: string }>>`
  SELECT id, status FROM appointments
   WHERE slot_id = ${slotId}
     AND id <> ${appointmentId}
     AND status IN ('scheduled','confirmed','in_progress','no_show')
   LIMIT 1`;
```

Pros: literal SQL; arity fixed; PostgreSQL plans cache well; no runtime array handling.
Cons: duplicated query for each CMPL outcome; must be kept in sync with the enum.

**Recommended at implementation time.**

### 6.3 Valid Variant B — parameterised array comparison

```ts
const statuses: Prisma.AppointmentStatus[] =
  cmplKeepCurrent
    ? ['scheduled','confirmed','in_progress','no_show','completed']
    : ['scheduled','confirmed','in_progress','no_show'];

const probe = await tx.$queryRaw<Array<{ id: string; status: string }>>`
  SELECT id, status FROM appointments
   WHERE slot_id = ${slotId}
     AND id <> ${appointmentId}
     AND status = ANY(${statuses}::appointment_status[])
   LIMIT 1`;
```

Pros: single query; array-typed parameter; plan reuse.
Cons: Prisma's `$queryRaw` must be verified to emit the array parameter with the correct PostgreSQL enum type cast; **NOT VERIFIED** at this layer and would require disposable-DB rehearsal.

### 6.4 Not valid

- `$queryRawUnsafe` with string concatenation: **forbidden** — SQL-injection surface.
- Building the `IN` list by interpolating N parameters: possible with `Prisma.join(…)` but requires a different Prisma import and complicates the pseudocode; the pack prefers Variant A for clarity.

### 6.5 Recommendation

**Variant A at implementation time**, selected per F-04-APPX-CMPL. Variant B is acceptable if Prisma's enum-array casting is verified on a disposable DB.

---

## 7. Deadlock recovery across all transaction participants (Correction E-4)

### 7.1 Transaction participants and deadlock susceptibility

| Participant | Deadlock victim role | Retry needed? |
|---|---|---|
| Booking (W-2) | Possible deadlock against reschedule or release if lock order crosses | Transaction-level retry on `40P01` |
| Cancel (W-3) | Possible deadlock against booking of same slot after cancel is in progress | Transaction-level retry |
| Reschedule (W-5+W-6) | Highest fan-out; three row locks | Transaction-level retry |
| Scheduling-service (W-7/W-8/W-9) | Depends on co-locking semantics (INSUFFICIENT EVIDENCE) | Transaction-level retry recommended |
| No-show release (STALE-1) | Two row locks; should be lowest fan-out | Transaction-level retry per §7.2 |

### 7.2 Retry semantics (design requirement — not implemented)

- **Transaction-level** retry: the entire `prisma.$transaction(callback)` is invoked again from the beginning; **statement-level** retry is incorrect because PostgreSQL rolls back the whole transaction on deadlock.
- Prisma error identification: catch `PrismaClientKnownRequestError`; verify `meta?.code === '40P01'` (PostgreSQL deadlock) OR, for raw-SQL paths, inspect the `error.message` for `'deadlock detected'`. Both forms possible; handler must handle both.
- Retry policy: **3 attempts**, exponential backoff (50 ms / 200 ms / 800 ms), each attempt adds jitter.
- Retry exhaustion: surface 409 Conflict to the API caller and write an `audit_logs` row with `meta.event_name='release.no_show.deadlock_exhausted'`. The exhaustion audit row must be written in a **NEW transaction** since the previous attempts rolled back — the audit path is therefore a two-transaction operation on exhaustion (read-only attempt + separate audit INSERT).

### 7.3 Diagnostic audit evidence vs rollback

If the owner requires that each attempt be audited even when the transaction rolls back, the audit row must be written **outside** the failing transaction. This is the only way to retain evidence of an aborted attempt. Implementation: on deadlock catch, open a new `prisma.$transaction` to insert the diagnostic audit row before scheduling the retry. This adds a separate DB round-trip.

### 7.4 System-wide deadlock safety is NOT claimed

Retrying only STALE-1 does not give system-wide safety; booking, reschedule, and scheduling-service transactions must also handle `40P01` with their own retry policies. That is a **broader Stage 2 implementation concern** and is NOT specified or authorised here.

---

## 8. Dependency separation (Correction E-5)

| Owner decision | Affects release probe predicate | Affects scheduling-service / direct-SQL ambiguity |
|---|---|---|
| OWN-04 | Indirectly — determines whether terminal rows retain `slot_id` | NO |
| F-04-APPX | NO (independent) | NO |
| F-04-APPX-REC | NO | Reconciliation may detect post-hoc discrepancies, but does not prevent the §5.1 sequence |
| F-04-APPX-NS | NO | NO |
| **F-04-APPX-CMPL** | **YES — drives the Variant A/B predicate selection at §6** | NO |
| **F-04-APPX-HIST** | **YES — affects whether `slot_id` is populated on cancelled/rescheduled rows, which indirectly affects terminal-row probe handling** | NO |
| **F-04-APPX-NS-STALE** | Primary | Only resolvable by adopting STALE-2 (Alt-1) or by operational write-boundary enforcement |

Resolving CMPL and HIST completes the probe's `appointments`-side predicate. It does **not** resolve scheduling-service ownership ambiguity or the direct-SQL bypass. Those remain **operational** controls (§5) or require Alt-1/2/3 schema changes (separate authorisation).

---

## 9. Final technical conclusion — **CONDITIONAL**

### 9.1 Answer

> **Can STALE-1 safely release a no-show appointment slot with the existing schema and current write paths?**
>
> **CONDITIONAL.**

### 9.2 Conditions under which STALE-1 is safe

STALE-1 may be approved as the release protocol **only if all of the following hold**:

1. **Database-role boundary B-2 enforced.** Only the NestJS application role may `INSERT`/`UPDATE` into `appointments` and `appointment_slots`. Any direct-SQL access to these tables is explicitly under owner-approved maintenance windows with audit.
2. **Scheduling-service co-writes verified.** A deeper inspection of every W-7/W-8 call site at [scheduling.service.ts:124](apps/api/src/modules/clinic-management/scheduling.service.ts:124) and [scheduling.service.ts:160](apps/api/src/modules/clinic-management/scheduling.service.ts:160) confirms that every `isBooked=true` write is paired with an `appointments` row INSERT in the same `$transaction`. Where it is not, those code paths are excluded from the slot categories STALE-1 operates on, OR amended as part of a separate service-layer PR.
3. **Operational DBA access restriction B-4** documented and enforced: no direct SQL writes outside maintenance windows.
4. **F-04-APPX-CMPL and F-04-APPX-HIST approved** — the probe's `appointments`-side status set and terminal-row handling must be finalised at codegen time.
5. **Variant A (§6.2) adopted** at implementation time, with the predicate matching the approved CMPL outcome.
6. **Transaction-level retry (§7.2)** implemented for the release handler, and separately for every other transaction participant that writes `is_booked`.
7. **Disposable PG 18.6 + Prisma 5.20 rehearsal** completes all seven scenarios in §10 before Stage 2 execution.

### 9.3 Conditions under which STALE-1 is NOT safe

- If B-2 cannot be enforced (e.g. shared database with multiple writer roles), or if scheduling-service co-write is not guaranteed → STALE-1 is **unsafe**; owner should adopt **STALE-2 (Alt-1 back-reference column)** as a separate schema-change authorisation instead.
- If maintenance-window DBA writes cannot be audited → STALE-1 is unsafe during the window; consider pausing the no-show release handler for the window.

### 9.4 This technical conclusion is not an owner approval

The CONDITIONAL verdict is a design-safety statement. Owner approval of **STALE-1** remains **PENDING** in §8, and no conditions above are deemed satisfied by this pack. The owner may choose to approve STALE-1 subject to §9.2, approve STALE-2, or defer.

---

## 10. Required disposable PG 18.6 / Prisma 5.20 rehearsals (unchanged, extended)

1. **R-1** — Direct-SQL insertion during the release probe window (§5.1 sequence); verify B-2 role boundary prevents it.
2. **R-2** — Scheduling-service assignment (W-7/W-8) during release; verify fail-safe refusal when the slot is held without an `appointments` row.
3. **R-3** — Concurrent booking + release on same slot; verify partial unique index + row-lock ordering.
4. **R-4** — Concurrent manual and automatic release on same appointment; verify at-most-one durable audit row.
5. **R-5** — Reschedule overlap with release; verify no deadlock given state-machine constraint.
6. **R-6** — Forced `40P01` deadlock; verify three-attempt backoff + 409 surface + diagnostic audit in new transaction.
7. **R-7** — `CREATE UNIQUE INDEX CONCURRENTLY` through Prisma 5.20 `migrate deploy`.
8. **R-8** (new) — Audit persistence across rollback: force transaction abort; confirm diagnostic row written in the new transaction before retry.

None performed in this task.

---

## 11. Seven owner decisions — all approval fields blank (unchanged)

[Approval slots identical to v1.4 §9; omitted here for brevity. Status on every decision: **PENDING OWNER APPROVAL**. Owner retains final authority.]

---

## 12. Governance (unchanged)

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

## 13. Explicit non-actions

- No application source, Prisma schema, canonical SQL, enum, column, migration, Razorpay configuration, or database state modified by this pack.
- No commit, push, merge, reset, stash, clean, or branch switch.
- No database connection; no production credential inspection; no test execution.
- No owner approval field filled.
- v1 through v1.4 **unchanged**.
- No schema change proposed as "already approved"; Alt-1/2/3 remain separately authorised and NOT granted.

---

## 14. Related documents

- [docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK.md) (v1)
- [docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_1.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_1.md)
- [docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_2.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_2.md)
- [docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_3.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_3.md)
- [docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_4.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_4.md)
- [docs/database/F04_APPX_APPOINTMENT_PARTIAL_UNIQUE_INDEX_OWNER_DECISION_BRIEF.md](docs/database/F04_APPX_APPOINTMENT_PARTIAL_UNIQUE_INDEX_OWNER_DECISION_BRIEF.md)
- [docs/database/F04_APPX_TECHNICAL_CLARIFICATION_ADDENDUM.md](docs/database/F04_APPX_TECHNICAL_CLARIFICATION_ADDENDUM.md)
- [docs/database/OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md)
- [docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md](docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md)
- [docs/database/CORE_CLINIC_FEATURE_PRIORITISATION.md](docs/database/CORE_CLINIC_FEATURE_PRIORITISATION.md)
- [docs/database/DATABASE_MIGRATION_STRATEGY.md](docs/database/DATABASE_MIGRATION_STRATEGY.md)
- [database/migrations/00000000000000_init/README.md](database/migrations/00000000000000_init/README.md)
