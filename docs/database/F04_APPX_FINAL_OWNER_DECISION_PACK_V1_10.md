# F-04-APPX — Final Owner Decision Pack v1.10 — Booking Transaction, Retry Safety & Rollback Corrections

**Status:** DECISION PACK v1.10 — not an owner approval
**Author:** Claude (independent read-only verification)
**Project authority:** Ravindra Kumar Shori — Business Owner, Database Architect, DBA, Lead Programmer
**Date:** 2026-11-29
**Branch:** `db/r01-r02-prep` at HEAD `eaa948a0f834c1d147f24af17d86b6825599802e`
**Source:** [F04_APPX_FINAL_OWNER_DECISION_PACK_V1_9.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_9.md)
**Preserves unchanged:** v1 through v1.9.

Implementation authorisation: **NOT GRANTED.** All seven F-04-APPX decisions plus STALE-2 schema change, composite FK, S9 CHECK, soft-delete policy, and R-W7 remediation remain **PENDING OWNER APPROVAL**.

Evidence labels: **VERIFIED / CONDITIONAL / NOT VERIFIED / INSUFFICIENT EVIDENCE / REQUIRES OWNER DECISION**.

---

## 1. Executive verdict

Seven corrections surfaced against v1.9. All resolved here as documentation-only amendments; the core STALE-2 direction is unchanged.

| # | Correction | v1.9 position | v1.10 correction |
|---|---|---|---|
| J-1 | Booking sequence under immediate FK | v1.9 §3.3 sequenced "INSERT appointment, then UPDATE slot back-reference"; v1.9 §4.2 sequenced the reverse | **§3** defines a **single canonical sequence** for W-2 / W-8 / W-5/W-6: slot conditional claim → appointment INSERT → slot back-reference UPDATE. Under immediate FK the back-reference UPDATE must occur **after** the appointment INSERT returns an id |
| J-2 | Prisma auto-retry on deadlock | v1.9 §5 implied `$transaction` reruns on `40P01` | **§5 withdraws the claim.** Prisma `$transaction(callback)` does **not** auto-retry; the application must wrap in an explicit retry loop. §5 specifies the wrapper design and labels it as **NOT IMPLEMENTED** today |
| J-3 | Ambiguous commit / network error handling | v1.9 §5.3 suggested network errors use the same retry policy as `40P01` | **§6 corrects.** Confirmed rollback vs confirmed deadlock vs pre-commit network failure vs ambiguous-outcome post-commit failure are now distinct. Ambiguous outcomes require an idempotency key / reconciliation before any retry |
| J-4 | `23505` unique-violation mapping | v1.9 blanket-mapped `23505` → 409 | **§7 corrects:** constraint-name-aware mapping. Expected constraints each have a specific domain response; unexpected names surface as 500 for diagnosability |
| J-5 | Cutover rollback boundary | v1.9 §9.3 claimed stage-by-stage rollback is always safe | **§8 corrects.** Introduces the **point of no return** at S5 end. Before S5 ordinary rollback is safe; after S5 only forward-fix or an explicitly authorised reverse migration. Old-version redeployment restrictions tightened |
| J-6 | Lock matrix after canonical sequence | v1.9 §6 matrix did not consistently reflect a single sequence | **§9** refreshes the writer-versus-writer matrix using the §3 canonical sequence and makes the active-appointment partial unique index + back-reference FK explicit |
| J-7 | HIST H-1 dependency | v1.9 §4.3 surfaced but did not fully enumerate consequences | **§10** enumerates exact `A.slot_id` / back-reference / reconciliation consequences per HIST H-1 alternative, without choosing |

---

## 2. Scope

v1.10 **supplements** v1.9. v1 through v1.9 remain on disk unchanged.

---

## 3. Canonical booking transaction sequence — J-1

### 3.1 Target invariants revisited

Under immediate FK on `appointment_slots.current_appointment_id → appointments.id`:

- Any write to `appointment_slots.current_appointment_id = A.id` **must occur after** `appointments.A` has been INSERTed (and the INSERT statement has returned, even though the row is not yet committed, because the FK check is row-level within the same transaction and PG sees the uncommitted row inside the same session).
- Under PostgreSQL READ COMMITTED, an immediate FK is checked at statement time; the writing session can see its own uncommitted rows, so the FK passes as long as `appointments.A` has been INSERTed earlier in the same transaction.

### 3.2 Canonical sequence — W-2 (service-layer booking)

For each attempt inside the retry wrapper (§5):

```
BEGIN;  -- $transaction

-- Step 1: Atomic slot claim. Conditional UPDATE serialises against concurrent bookers.
UPDATE appointment_slots
   SET is_booked = true
 WHERE id = :slotId
   AND is_booked = false
   AND is_blocked = false
RETURNING id;
-- Service verifies affected rows == 1; otherwise ROLLBACK and surface 409.

-- Step 2: Appointment INSERT. New row's id is :newApptId (generated or returned).
INSERT INTO appointments (id, clinic_id, patient_id, dentist_id, slot_id, status, …)
VALUES (:newApptId, :clinicId, :patientId, :dentistId, :slotId, 'scheduled', …);

-- Step 3: Back-reference UPDATE. The FK check now passes because appointments.:newApptId
-- exists within the same transaction snapshot.
UPDATE appointment_slots
   SET current_appointment_id = :newApptId
 WHERE id = :slotId;

-- Step 4: Audit inside tx.
INSERT INTO audit_logs (…)  -- action='create', entityType='appointment', newData=…

COMMIT;
```

Key properties:

- **Step 1** acquires the slot's row-level write lock. Concurrent bookers serialise here (§9).
- **Step 2** inserts the owning appointment **before** the back-reference write. Under immediate FK this is mandatory.
- **Step 3** sets the back-reference. The FK sees the uncommitted `appointments.:newApptId` from Step 2 → passes.
- Active-appointment partial unique index on `appointments(slot_id) WHERE status IN active-set` fires at Step 2 if a competing active row already exists on `:slotId`. Under the canonical sequence, that case is prevented upstream by Step 1's atomic claim (`is_booked=false` precondition).

### 3.3 Canonical sequence — W-8 (scheduling-service booking)

Same shape as W-2 with the slot-create-if-missing step preceding, which must be moved inside the `$transaction` via R-W7 remediation:

```
BEGIN;
-- Step 0 (R-W7 remediation): if slot row does not exist, create it with is_booked=false.
INSERT INTO appointment_slots (id, clinic_id, dentist_id, chair_id, slot_date, start_time, end_time, is_booked, is_blocked)
VALUES (:slotId, …, false, false)
ON CONFLICT (clinic_id, dentist_id, slot_date, start_time) DO NOTHING;

-- Steps 1–4 as in §3.2.
COMMIT;
```

Note: R-W7 remediation is PENDING separate authorisation.

### 3.4 Canonical sequence — W-5 / W-6 (rescheduling)

```
BEGIN;

-- Step 1: Atomic claim on NEW slot (same conditional UPDATE as W-2 Step 1).
UPDATE appointment_slots SET is_booked=true WHERE id=:newSlotId AND is_booked=false AND is_blocked=false;
-- Verify count==1 else ROLLBACK.

-- Step 2: UPDATE old appointment to 'rescheduled'.
UPDATE appointments
   SET status='rescheduled', slot_id= <NULL or retained per HIST H-1>, …
 WHERE id=:oldApptId;

-- Step 3: INSERT new appointment pointing at :newSlotId.
INSERT INTO appointments (id, …, slot_id=:newSlotId, rescheduled_from_id=:oldApptId, status='scheduled', …);

-- Step 4: Release old slot's back-reference AND is_booked.
UPDATE appointment_slots
   SET is_booked=false, current_appointment_id=NULL
 WHERE id=:oldSlotId
   AND current_appointment_id = :oldApptId;   -- back-reference safety check

-- Step 5: Set new slot's back-reference.
UPDATE appointment_slots SET current_appointment_id = :newApptId WHERE id=:newSlotId;

-- Step 6: Audit INSERT.
COMMIT;
```

### 3.5 Consequences

- **Active-appointment partial unique index** fires at Step 3 only if another concurrent active row targets `:newSlotId`. Step 1's atomic claim prevents this under the canonical sequence; the partial unique index is defence-in-depth.
- **Slot conditional update** (Step 1) is serialising; see §9.
- **Immediate FK** is satisfied because the referenced appointment row exists in the same transaction before the back-reference is written.
- **Concurrent bookings on the same slot:** one wins Step 1's atomic claim; the other aborts cleanly with no INSERT.
- **Rollback:** any Step after Step 1 rolls back all writes including the slot claim.

### 3.6 Alignment across timelines and tests

All v1.10 transaction timelines (§4), lock matrix (§9), and acceptance tests use **this single canonical sequence**. Any prior pack that showed a different order is superseded for v1.10 onward.

---

## 4. Transaction timelines (refreshed with canonical sequence)

Timelines from v1.9 §4.2 are recomputed with the canonical Step 1 → 2 → 3 ordering.

### 4.1 T-B (no-show release) is unchanged

Release does not INSERT an appointment; it only updates slot back-reference and `is_booked`. FK is satisfied because it only sets `current_appointment_id = NULL`.

### 4.2 Booking vs Release — Ordering T1 (release commits first)

| Clock | Session R (release) | Session S (booking via canonical sequence) |
|---|---|---|
| t=0 | `BEGIN` | — |
| t=1 | `SELECT … FOR UPDATE` on `appointments.A` | — |
| t=2 | `SELECT … FOR UPDATE` on `appointment_slots.S` | — |
| t=3 | Probe empty | `BEGIN` |
| t=4 | — | **Step 1:** `UPDATE appointment_slots … WHERE is_booked=false AND is_blocked=false` on `:slotId=S` — **blocks** on R's write lock (Step 5 below) |
| t=5 | `UPDATE appointment_slots SET is_booked=false, current_appointment_id=NULL …` | still blocked |
| t=6 | Audit | still blocked |
| t=7 | `COMMIT` — row lock released | — |
| t=8 | — | S wakes; conditional UPDATE re-reads committed state: `is_booked=false` → count=1 → row updated |
| t=9 | — | **Step 2:** INSERT appointments.X with `slot_id=S` |
| t=10 | — | **Step 3:** `UPDATE appointment_slots SET current_appointment_id=X WHERE id=S` — FK satisfied (X exists in-tx) |
| t=11 | — | **Step 4:** Audit |
| t=12 | — | `COMMIT` |

**Outcome T1:** release then booking both succeed; invariants hold.

### 4.3 Booking vs Release — Ordering T2 (booking tries first)

Booking's Step 1 UPDATE sees `is_booked=true` (A holds it) → count=0 → ROLLBACK → service returns 409. Session R then proceeds normally. Outcome: booking failed cleanly; release succeeded; subsequent booking against S will succeed after release.

### 4.4 R-3 acceptance (restated)

- Forward: R commits first, S's canonical sequence completes; verify final state per §4.2.
- Reverse: S starts its Step 1 before R can hold the slot lock; S's atomic claim sees `is_booked=true`, aborts with 409; R then commits.

Both pass criteria are invariant-preserving.

---

## 5. Explicit retry wrapper — J-2

### 5.1 Prisma behaviour (corrected)

**Prisma 5.x `$transaction(async tx => { … })` does NOT automatically retry on deadlock.** v1.9 §5's "retry restarts the entire transaction" implied automatic rerun; this is **withdrawn**. The application must explicitly catch qualifying errors and start a new `$transaction`.

### 5.2 Retry wrapper design — DESIGN ONLY

Pseudocode:

```ts
async function withBoundedRetry<T>(
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
  options: { maxAttempts: 3, baseDelayMs: 50, backoffFactor: 4, jitter: 0.25 },
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= options.maxAttempts; attempt++) {
    try {
      return await prisma.$transaction(fn);
    } catch (err) {
      if (!isRetryable(err)) throw err;   // e.g. 23505, FK violation, business errors
      lastError = err;
      if (attempt < options.maxAttempts) {
        const baseDelay = options.baseDelayMs * Math.pow(options.backoffFactor, attempt - 1);
        const jitter = (Math.random() * 2 - 1) * options.jitter * baseDelay;
        await sleep(baseDelay + jitter);
      }
    }
  }
  throw lastError;  // retry exhausted → caller surfaces 409 + diagnostic audit (new tx)
}
```

### 5.3 Where the wrapper belongs

- In the service layer, **around every write handler** that could deadlock: W-2 (booking), W-3 (cancel), W-5/W-6 (reschedule), W-8 (scheduling-service booking), T-B (release), T-E (repair).
- The wrapper **does not** live inside the `$transaction` callback (it wraps it).
- Audit writes inside the callback use `tx.auditLog.create`. Each failed attempt rolls back its audit row. Only the successful attempt's audit row commits. **No duplicate audit rows across retries.**

### 5.4 Qualifying error codes

```ts
function isRetryable(err: unknown): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError)) return false;
  // Confirmed-deadlock retry path:
  if (err.code === 'P2034') return true;                 // Prisma: write conflict / deadlock
  if (err.meta?.['code'] === '40P01') return true;        // Postgres: deadlock_detected
  return false;
}
```

- `23505` (unique_violation) is **not retryable** — business conflict, §7.
- `23503` (foreign_key_violation) is **not retryable** — indicates a design bug.
- `40001` (serialization_failure under SERIALIZABLE) is retryable **only if** isolation is raised to SERIALIZABLE (not proposed here).
- Transient network / connection errors are **not treated as 40P01** — see §6.

### 5.5 Three-attempt limit and backoff

- Total attempts: **3** (initial + 2 retries).
- Inter-attempt delays: baseDelayMs = 50, factor = 4 → **50 ms, 200 ms** with ±25% jitter.
- After the third failure, the wrapper surfaces the error; the caller writes a **diagnostic audit row in a new transaction** and returns 409 to the API client.

### 5.6 Side effects and notifications

- Event emitters (e.g. `emitter.emit('appointment.booked', …)`) fire **after** the wrapper returns a successful result, outside the retried transaction.
- If a retry succeeds on attempt 2 or 3, only one event fires.
- If retries exhaust, no event fires; the 409 is the caller's signal.

### 5.7 Status

- Retry wrapper **NOT IMPLEMENTED** today in the repository (verified: no `isRetryable` / `withBoundedRetry` helper found via grep).
- This is a **future Stage 2 design requirement**. Owner approval required before implementation.

---

## 6. Ambiguous commit and network errors — J-3

v1.9 §5.3 is **withdrawn** where it suggested network errors use the same retry as `40P01`.

### 6.1 Four distinct outcome classes

| Class | Observable by client | Transaction state in DB | Safe retry? |
|---|---|---|---|
| **C-1** Confirmed rollback | Client receives explicit `40P01` or other rollback error after transaction has begun | Transaction rolled back; no persistent change | **Yes** — retry safely, nothing to deduplicate |
| **C-2** Confirmed deadlock | Client receives `40P01` / `P2034` before COMMIT | Rolled back | **Yes** (within attempt limit) |
| **C-3** Connection failure **before** COMMIT | Client receives a socket error during a statement inside the transaction (not during COMMIT itself) | DB side detects connection drop, rolls back the uncommitted transaction | **Yes**, but client must distinguish from C-4 |
| **C-4** Connection failure **during or after** COMMIT | Client sends COMMIT; connection drops before the ack arrives | **Outcome unknown** — the COMMIT may have succeeded on the DB, or it may have failed, from the client's side both look like an unresolved socket error | **NO retry without idempotency / reconciliation** |

### 6.2 Why C-4 is the hazard

A naive retry on C-4 could:

- Create a **second appointment row** (if Step 2 of the canonical sequence committed, a second attempt re-INSERTs with a different generated id → duplicate booking).
- Emit a **duplicate notification** if side effects follow.
- Create a **duplicate audit row** if the audit write committed with the first attempt.

### 6.3 Required idempotency / reconciliation

Before retrying on an ambiguous outcome, the caller must verify whether the first attempt's effect committed. Options:

- **Idempotency key** — pass a client-supplied idempotency key with the booking request; before retry, check whether an appointment with that key exists. If yes, treat the original attempt as successful and surface its id to the client.
- **Natural-key reconciliation** — look up by `(clinic_id, dentist_id, slot_id, patient_id)` where plausible. Risk: natural keys may be ambiguous for valid scenarios (e.g. legitimate second booking on the same slot after a release).
- **Human reconciliation** — surface C-4 outcomes to an operator queue for inspection before retry.

### 6.4 Statement to replace v1.9 §5.3

> Confirmed rollback (C-1) and confirmed deadlock (C-2 / `40P01`) are retryable under the §5 wrapper. Pre-commit connection failure (C-3) may be retried once the outcome is confirmed as rolled back by a status query; if confirmation is impossible, treat as C-4. **Ambiguous-outcome failures (C-4) must NOT be retried without an idempotency key or reconciliation**. A connection failure during or after COMMIT is NOT proof that the transaction rolled back.

### 6.5 Status

- Idempotency-key support **NOT IMPLEMENTED** today in the booking service.
- This is a **future Stage 2 design requirement** that must land with the retry wrapper. Owner approval required.

---

## 7. Unique-violation mapping — J-4

### 7.1 Blanket mapping withdrawn

v1.9 implied every `23505` becomes a 409. **Withdrawn.**

### 7.2 Constraint-aware mapping

Expected unique constraints under STALE-2:

| Constraint name (proposed / existing) | Domain meaning | HTTP response | Audit |
|---|---|---|---|
| `appointments_slot_id_active_uniq` (F-04-APPX partial UNIQUE) | A duplicate active appointment on the same slot | **409 Conflict** — "slot already booked" | `meta.event_name='booking.conflict.active_slot'` |
| `appointment_slots_current_appointment_id_uniq` (STALE-2 partial UNIQUE) | Two slots claim the same appointment as owner — indicates a writer bug | **500 Internal Server Error**; diagnostic audit; operator alert | `meta.event_name='bug.owner_duplicate'` |
| `appointments_pkey` (primary key) | Duplicate appointment id — should be impossible | **500** with full diagnostic | `meta.event_name='bug.appointment_id_collision'` |
| `appointment_slots_pkey` | Duplicate slot id | **500** | `meta.event_name='bug.slot_id_collision'` |
| `appointment_slots_clinic_dentist_slotDate_startTime_key` (existing composite unique) | Scheduling-service attempted to create a slot that already exists | **409 Conflict** — "slot already exists" or handled via `ON CONFLICT DO NOTHING` in the R-W7 remediation | `meta.event_name='scheduling.slot_exists'` |
| **Any other `23505` constraint name** | Unexpected | **500** with full diagnostic — not silently converted to 409 | `meta.event_name='unexpected.unique_violation'` |

### 7.3 Error-handler shape (DESIGN ONLY)

```ts
if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
  const target = String(err.meta?.target ?? '');
  if (target.includes('appointments_slot_id_active_uniq')) return bookingConflict(409);
  if (target.includes('appointment_slots_current_appointment_id_uniq')) return internalBug(500, …);
  if (target.includes('clinic_dentist_slotDate_startTime')) return slotExists(409);
  // unknown — do NOT silently convert to 409
  return unexpectedDbError(500, { code: err.code, target });
}
```

### 7.4 Status

Current code's P2002 handling is service-specific (e.g. refund path at [razorpay.service.ts:407–412](apps/api/src/modules/billing/razorpay/razorpay.service.ts:407)). A shared handler with constraint-name routing is **NOT IMPLEMENTED**. Future Stage 2 design requirement.

---

## 8. Cutover rollback boundary — J-5

### 8.1 Point of no return

- **Before S5 completes (backfill):** any rollback (drop column, drop index, roll back deploy) is safe. No persisted data depends on STALE-2 semantics.
- **After S5 completes:** `current_appointment_id` is populated for the Unique class. Rolling back the application deploy to a pre-S2 version exposes a writer population that cannot maintain the back-reference. Rollback requires an **explicitly authorised reverse procedure** (§8.3).
- **After S8:** the no-show release handler is live and depends on `current_appointment_id`. Rolling back must disable the handler first.
- **After S9:** the CHECK constraint is enforced. Dropping the constraint is a schema change requiring separate authorisation.

### 8.2 Stage-specific rollback semantics

| Stage completed | Rollback option | Required precondition | Risk of desync |
|---|---|---|---|
| S1 | Drop index + column | None | None |
| S2 | Roll back deploy | None | None — new column stays NULL |
| S3 | Re-enable old-version instances | None | **Minor:** dual-write partial for duration of overlap |
| S4 | — (read-only) | — | None |
| **S5 (point of no return)** | Only via reverse procedure | Owner authorisation; audit of every backfilled row | **High if naively rolled back** |
| S6 | Operator-authorised rollback of individual rows | Owner authorisation | Requires reconciliation to NULL and audit |
| S7 | — | — | None |
| S8 | Disable release handler | None | None |
| S9 | Drop CHECK — separate migration | Owner authorisation | None (data unchanged) |

### 8.3 Reverse procedure after S5

If rollback after S5 is required:

1. **Disable** STALE-2-aware writers (S8 off, deploy pre-S2 image to all instances).
2. **Pause** reconciliation workers.
3. **Drain** pending jobs.
4. Run a reverse backfill script that NULLs `current_appointment_id` on every row, audit-logging each reset.
5. Validate D-1 shows the expected orphan population matching pre-S5 state.
6. Resume operations under pre-S2 semantics.
7. Only then may the column/FK/index be dropped.

This procedure is **NOT AUTHORISED**. Owner approval required before execution.

### 8.4 Conditions requiring forward fix instead of rollback

- **Zero reconciliation drift observed in S5–S7:** prefer forward fix (patch the writer bug; redeploy).
- **Ambiguous / Cross-clinic classes grew after cutover:** indicates data-integrity issue — do not roll back; investigate and fix forward.
- **Drift limited to a single clinic:** operator-authorised repair, not rollback.

### 8.5 Conditions requiring explicitly authorised reverse migration

- Discovery of a systemic STALE-2 invariant violation that cannot be patched forward within an acceptable window.
- Owner decision to abandon STALE-2 in favour of STALE-1 or another approach.

### 8.6 Old-version redeployment rule

Old-version (pre-S2) instances **must not** be redeployed after S5 completes, because they cannot maintain `current_appointment_id` on new state transitions. Any attempt to redeploy pre-S2 code after S5 is treated as entering the reverse procedure (§8.3).

### 8.7 Reconciliation before and after any rollback

- **Before rollback:** run D-1…D-8 and record the full state; attach to the authorisation record.
- **After rollback:** re-run D-1…D-8 to verify the expected state and absence of unexpected drift.

---

## 9. Updated lock-interleaving analysis — J-6

Using the §3 canonical sequence consistently. Shared rows noted; wait-for cycles identified.

### 9.1 Lock surfaces per step

| Step | Shared row locked |
|---|---|
| Step 1 (atomic claim UPDATE) | `appointment_slots.:slotId` — row-level write lock |
| Step 2 (INSERT appointments) | New appointments row — isolated; plus unique-index entry on `(slot_id)` where predicate matches |
| Step 3 (UPDATE back-reference) | `appointment_slots.:slotId` — already locked in Step 1; reuse (idempotent lock) |
| Step 4 (audit INSERT) | New audit row — isolated |
| T-B Step: `SELECT … FOR UPDATE` on `appointments.A` and `appointment_slots.S` | Both rows locked |

### 9.2 Writer-vs-writer matrix (canonical sequence)

| ↓ holds first / → attempts | W-2 on S | W-3 on same A/S | W-5/W-6 touching same Sold/Snew | W-8 on same S | T-B of same A on S | T-E on same A/S |
|---|---|---|---|---|---|---|
| **W-2 on S** | Step 1 serialises on S; loser count=0 → 409 | 2nd blocks on A (not yet existing); after W-2 commits, cancel acquires A | Reschedule claims Snew first; if Snew=S, conflict at Step 1 | Both target same (clinic, dentist, slotDate, startTime); existing unique catches duplicates | Not applicable — A doesn't yet exist | — |
| **W-3 on A/S** | 2nd (booking of S) waits on S row lock; after W-3 commits, S is free | serialise on `appointments.A` | reschedule-cancel race: both lock A; one wins | W-8 waits on S; after W-3 commits, W-8 may proceed | not applicable | repair on A — serialise |
| **W-5/W-6 reschedule** | 2nd booking of Snew: conflict at Step 1 of W-5 | serialise on A | two reschedules on same A: serialise on A | reschedule's Snew UPDATE races W-8 on same S: serialise | state-machine forbids reschedule of no_show | repair on A/Snew/Sold — serialise |
| **W-8 scheduling-service** | serialises on S | 2nd (cancel A): same as W-2 vs W-3 | 2nd (reschedule touching S): serialise | two W-8 on same S: existing composite unique catches | not applicable | — |
| **T-B release of A on S** | §4 shows legitimate race with both orderings valid | not applicable — A is no_show | state-machine forbids | 2nd (W-8 on S): after T-B commits, W-8 may proceed | two releases on A: serialise on A; second sees committed state | repair on A — serialise |
| **T-E repair** | serialise on A/S | serialise | serialise on A | serialise on S | serialise on A | two repairs: serialise |

### 9.3 Wait-for cycles

- **Reschedule vs Reschedule on distinct appointments touching each other's Snew/Sold:** can form a cycle; bounded retry on `P2034/40P01` is mitigation.
- **Reschedule vs Booking on same Snew:** single-row contention, no cycle.
- **Reschedule vs Release:** state-machine forbids reschedule-of-no_show → cycle blocked **under valid data**. Under invalid pre-existing data, release's fail-safe refuses.
- **Booking vs Booking on different slots:** independent; no cycle.
- All other cells: single-row or state-machine-prevented; no cycle.

### 9.4 State-machine refusal is not proof

v1.10 **does not** claim deadlock freedom. Any cycle that can arise from pre-existing inconsistent data (e.g. a no_show row with `is_booked=false` after a bad script) is caught by the release/repair handlers' fail-safe refusal, not by lock ordering. R-6 (disposable-DB rehearsal) remains required.

---

## 10. HIST H-1 dependency — J-7

F-04-APPX-HIST H-1 (whether terminal rows retain `appointments.slot_id`) directly affects STALE-2 release and reconciliation. v1.10 enumerates the consequences of each alternative without choosing.

### 10.1 H-1 alternatives

| Alternative | Meaning | Effect on cancel path | Effect on release path | Effect on reschedule path |
|---|---|---|---|---|
| **1-A — Keep current NULLing (extend to no_show)** | On every terminal transition (cancel, no_show release, reschedule), set `appointments.slot_id = NULL` | W-3 already NULLs; T-B must also NULL `A.slot_id` | T-B's Step: `UPDATE appointments SET slot_id=NULL WHERE id=A` inside same `$transaction` | W-5/W-6 already NULL on old row |
| **1-B — Retain `slot_id` on terminal rows (except cancel)** | Keep historical reference on no_show/completed; NULL only on cancel/reschedule | W-3 unchanged (NULL) | T-B leaves `A.slot_id = S` after release | W-5/W-6 unchanged (NULL on old row) |
| **1-C — Retain `slot_id` universally** | Keep historical reference on all terminal rows | W-3 changed (don't NULL) | T-B leaves `A.slot_id = S` | W-5/W-6 changed (don't NULL old row) |

### 10.2 Effect on invariant I-A

I-A (reciprocity): `appointment_slots.S.current_appointment_id = A` ⇒ `appointments.A.slot_id = S`.

| H-1 | Invariant I-A holds? | Required adjustment |
|---|---|---|
| 1-A | Yes, universally | None |
| 1-B | Only for active rows; terminal rows retain `A.slot_id = S` with `S.current_appointment_id = NULL` (one-way reference) | Relax I-A to "if `A.status ∈ active-set` then `A.slot_id = S ⇔ S.current_appointment_id = A`"; for terminal rows `A.slot_id` is informational |
| 1-C | Same as 1-B but extended to cancel and reschedule | Same relaxation |

### 10.3 Effect on reconciliation D-queries

| H-1 | D-3 behaviour | D-4 behaviour |
|---|---|---|
| 1-A | Any `A.slot_id ≠ S.id` with `S.current_appointment_id = A` is drift | Same |
| 1-B / 1-C | Must restrict D-3 and D-4 to active-status appointments to avoid false positives on retained terminal `slot_id` | Add `A.status ∈ active-set` to the WHERE clause |

### 10.4 Owner must choose

Any Stage 2 implementation must match the H-1 decision. v1.10 **does not choose**. Reconciliation queries and release handler pseudocode must be finalised at Stage 2 code-review time against the approved H-1.

---

## 11. Updated verification gaps

- Module-level audit confirming only `app_rw` writes `appointments`/`appointment_slots` (INSUFFICIENT EVIDENCE).
- B-2 role artefacts (NOT VERIFIED).
- Rehearsals R-1 through R-12 + R-W7 (NOT PERFORMED).
- PAC-LG-007 backup/restore drill status (NOT VERIFIED).
- Prisma 5.20 error-shape for `P2034` + `40P01`, `25001`, `23503` (NOT VERIFIED).
- `CREATE UNIQUE INDEX CONCURRENTLY` via `migrate deploy` (NOT VERIFIED).
- **Retry wrapper (`withBoundedRetry`) not implemented; design-only (NOT IMPLEMENTED).**
- **Idempotency-key / natural-key reconciliation for C-4 (NOT IMPLEMENTED).**
- **Constraint-name-aware `23505` handler (NOT IMPLEMENTED).**
- **Reverse procedure for S5+ rollback (NOT AUTHORISED).**
- Composite FK (V-4 enforcement) separate authorisation.
- S9 CHECK constraint separate authorisation.
- Soft-delete-only policy owner acknowledgement.
- R-W7 remediation PR.
- F-04-APPX-HIST H-1 outcome (REQUIRES OWNER DECISION).

---

## 12. Owner decision register

All seven F-04-APPX decisions PENDING. Approval slots blank:

- OWN-04 — cardinality.
- F-04-APPX — DB uniqueness design.
- F-04-APPX-REC — reconciliation + repair authority.
- F-04-APPX-NS — no-show invariant + release model.
- F-04-APPX-CMPL — completed status + release timing.
- F-04-APPX-HIST — terminal retention (H-1 drives §10 consequences).
- F-04-APPX-NS-STALE — STALE-1 / STALE-2 choice.

Separately-authorised items, all PENDING:

- STALE-2 schema change (new column + FK + partial UNIQUE).
- Composite FK (cross-clinic V-4).
- S9 CHECK constraint.
- Soft-delete-only policy acknowledgement.
- R-W7 remediation PR.
- Retry wrapper + idempotency-key + constraint-aware P2002 handler as a Stage 2 implementation design bundle.
- Reverse procedure authorisation (only on owner-authorised rollback).

---

## 13. Explicit non-actions and governance

- No application source, Prisma schema, canonical SQL, enum, column, migration, Razorpay configuration, Prisma client, or database state modified.
- No commit, push, merge, reset, stash, clean, or branch switch.
- No database connection; no production credential inspection; no test execution.
- No owner approval field filled.
- v1 through v1.9 **unchanged**.
- Design claims labelled; no database-level proofs made; no rehearsals performed.
- **Stage 2 implementation: NOT AUTHORISED.**
- **PR #4 merge: NOT AUTHORISED.**
- **Gate 4 production adoption: NO-GO.**
- Refund workstream held unchanged.
- Repository **not production-ready**.

---

## 14. Related documents

- [docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK.md) through [V1_9.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_9.md)
- [docs/database/OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md)
- [docs/database/CORE_CLINIC_FEATURE_PRIORITISATION.md](docs/database/CORE_CLINIC_FEATURE_PRIORITISATION.md)
- [docs/database/DATABASE_MIGRATION_STRATEGY.md](docs/database/DATABASE_MIGRATION_STRATEGY.md)
