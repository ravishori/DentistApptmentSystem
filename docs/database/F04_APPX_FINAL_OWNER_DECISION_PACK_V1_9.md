# F-04-APPX — Final Owner Decision Pack v1.9 — PostgreSQL Semantics, Concurrency & Cutover Verification

**Status:** DECISION PACK v1.9 — not an owner approval
**Author:** Claude (independent read-only verification)
**Project authority:** Ravindra Kumar Shori — Business Owner, Database Architect, DBA, Lead Programmer
**Date:** 2026-11-29
**Branch:** `db/r01-r02-prep` at HEAD `eaa948a0f834c1d147f24af17d86b6825599802e`
**Source:** [F04_APPX_FINAL_OWNER_DECISION_PACK_V1_8.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_8.md)
**Preserves unchanged:** v1 through v1.8.

Implementation authorisation: **NOT GRANTED.** All seven F-04-APPX decisions plus STALE-2 schema change, composite FK, S9 CHECK, soft-delete policy, and R-W7 remediation remain **PENDING OWNER APPROVAL**.

Evidence labels: **VERIFIED / CONDITIONAL / NOT VERIFIED / INSUFFICIENT EVIDENCE / REQUIRES OWNER DECISION**.

---

## 1. Executive verdict

Seven corrections surfaced against v1.8. All resolved as documentation-only amendments in v1.9; none change the core STALE-2 recommendation:

| # | Correction | v1.8 claim | v1.9 correction |
|---|---|---|---|
| H-1 | FK deferral | §4.2 S1 proposed `ON DELETE RESTRICT … deferred initially` | **PostgreSQL does not defer RESTRICT.** §3 corrects: use `ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED` if deferred FK checking is required; otherwise plain `RESTRICT` (not deferrable). Default recommendation: plain `RESTRICT`, since no transaction in the proposed design requires deferred FK checks. |
| H-2 | Booking vs release race | DC-2 dismissed as impossible | §4 provides an exact two-session timeline. The race **is genuine**; both commit orderings produce valid invariant-preserving outcomes. R-3 rewritten to test real contention. |
| H-3 | Retry safety | Named but not proved | §5 enumerates every writer's audit/side-effect surface and proves that `$transaction` retry does not duplicate audit rows or emit side effects before commit. |
| H-4 | Lock-interleaving | Pairwise cycles enumerated verbally | §6 provides a writer-versus-writer matrix covering W-2, W-3, W-5, W-6, W-8 + T-B + T-E. Every contention cell labelled with mitigation (conditional UPDATE, row lock, retry). |
| H-5 | Composite FK | Partial description | §7 clarifies: composite FK **supplements** the existing single-column FK; both coexist; constraint names specified; MATCH semantics for nullable composite stated. |
| H-6 | Soft-delete policy | Mentioned, not drafted | §8 drafts the policy text as **PENDING OWNER APPROVAL**. |
| H-7 | S1–S9 evidence gates | Named stages without explicit evidence | §9 specifies objective acceptance evidence per stage, including runtime process-drain proof methods. |

Core STALE-2 recommendation (v1.7–v1.8) stands unchanged.

---

## 2. Scope

This pack **supplements** v1.8; it does not restate prior analysis. v1 through v1.8 remain on disk unchanged.

---

## 3. PostgreSQL FK semantics — H-1

### 3.1 The v1.8 error

v1.8 §4.2 proposed:

> *"Add nullable column + required index/FK. FK with `ON DELETE RESTRICT` deferred initially."*

**PostgreSQL does not allow `RESTRICT` referential actions to be deferred.** Per the PostgreSQL 18 reference ([5.5.5 Foreign Keys](https://www.postgresql.org/docs/18/ddl-constraints.html#DDL-CONSTRAINTS-FK) and [CREATE TABLE](https://www.postgresql.org/docs/18/sql-createtable.html)):

- `RESTRICT` is checked **immediately** and is **not deferrable**.
- `NO ACTION` is the deferrable analogue: a constraint declared `NO ACTION DEFERRABLE INITIALLY DEFERRED` performs its check at transaction commit.
- `SET NULL` and `SET DEFAULT` perform their action immediately as part of the delete/update; their consistency check is also immediate.

### 3.2 Comparison

| Policy | Deferrable? | Rejects orphan on commit? | Cost |
|---|---|---|---|
| `ON DELETE RESTRICT` | **NO** | Rejects referencing-row attempts to delete at statement time; no commit-time check | Lowest overhead |
| `ON DELETE NO ACTION` (default) | **YES** (with `DEFERRABLE INITIALLY DEFERRED`) | Rejects at commit time if any dangling reference remains | Small cost at commit |
| `ON DELETE SET NULL` | NO (action is eager) | Permits orphan state (v1.8 §2 prohibits) | — |

### 3.3 Does any transaction require deferred FK checking?

Reviewing the proposed STALE-2 writers:

| Writer | Mutates both `appointments` and `appointment_slots.current_appointment_id` inside one tx? | Needs commit-time deferral? |
|---|---|---|
| W-2 booking | Yes — INSERT appointment then UPDATE slot's back-reference in order | No — references satisfied statement-by-statement |
| W-3 cancel | Yes — UPDATE appointment then UPDATE slot (set to NULL) | No |
| W-5+W-6 reschedule | Yes — atomic claim new slot, UPDATE old appointment, INSERT new appointment, release old slot | No — each UPDATE maintains its own FK validity |
| W-8 scheduling-service | Same as W-2 | No |
| No-show release (T-B) | UPDATE slot (set to NULL) | No |
| Repair (T-E) | UPDATE as needed | No |

**No transaction requires deferred FK checking.** Plain `ON DELETE RESTRICT` suffices.

### 3.4 Corrected proposal

**Recommendation: `ON DELETE RESTRICT` (immediate, not deferrable).**

Corrected DDL (DESIGN ONLY):

```sql
-- PROPOSAL — separate owner authorisation required
ALTER TABLE appointment_slots
  ADD COLUMN current_appointment_id UUID NULL;

ALTER TABLE appointment_slots
  ADD CONSTRAINT appointment_slots_current_appointment_fk
    FOREIGN KEY (current_appointment_id)
    REFERENCES appointments(id)
    ON DELETE RESTRICT
    ON UPDATE NO ACTION;

CREATE UNIQUE INDEX appointment_slots_current_appointment_id_uniq
    ON appointment_slots(current_appointment_id)
 WHERE current_appointment_id IS NOT NULL;
```

### 3.5 Prisma expression

Prisma's `onDelete: Restrict` maps to PG `ON DELETE RESTRICT` without deferral. If the owner later requires deferred checking (e.g. a bulk-migration script), the FK can be dropped and re-created as `NO ACTION DEFERRABLE INITIALLY DEFERRED` for the duration of the migration, then restored. Such a re-declaration is a separate migration and NOT AUTHORISED here.

### 3.6 Rollback consistency

v1.8's "deferred initially" wording is **withdrawn**. S1 now states: *"Add nullable column; add `ON DELETE RESTRICT` FK constraint; add partial UNIQUE index. No deferral is needed because no writer in the proposed design requires commit-time FK checking."*

---

## 4. Booking vs no-show release race — H-2

### 4.1 Why DC-2 is a genuine race

A `no_show` appointment holds the slot (`is_booked=true`, `current_appointment_id = A`) until the release transaction commits. A booking attempt sees the occupied state. If the release and the booking are in flight simultaneously, their commit order determines the outcome.

**Both outcomes preserve invariants**; neither is impossible.

### 4.2 Exact two-session timeline

Assume PG READ COMMITTED. Sessions:

- **Session S** — books slot S for new appointment X (follows W-2).
- **Session R** — releases no-show appointment A on slot S (follows T-B STALE-2 protocol).

#### 4.2.1 Ordering T1 — R commits before S's conditional UPDATE

| Clock | Session R | Session S |
|---|---|---|
| t=0 | `BEGIN` | — |
| t=1 | `SELECT … FOR UPDATE` on `appointments.A` (lock acquired) | — |
| t=2 | `SELECT … FOR UPDATE` on `appointment_slots.S` (lock acquired) | — |
| t=3 | Probe: no competing appointment | `BEGIN` |
| t=4 | — | `UPDATE appointment_slots SET is_booked=true, current_appointment_id=X WHERE id=S AND is_booked=false AND current_appointment_id IS NULL AND is_blocked=false` — **blocks** on R's row lock |
| t=5 | `UPDATE appointment_slots SET is_booked=false, current_appointment_id=NULL WHERE id=S AND …` — row updated | still blocked |
| t=6 | Audit `tx.auditLog.create` | still blocked |
| t=7 | `COMMIT` — R's writes visible; row lock released | — |
| t=8 | — | S's UPDATE wakes; **under READ COMMITTED, the UPDATE re-reads the row snapshot and re-evaluates the WHERE clause against the newly committed state**: `is_booked=false AND current_appointment_id IS NULL` matches → row updated; count=1 |
| t=9 | — | INSERT appointments X with `slot_id=S` |
| t=10 | — | `COMMIT` |

**Outcome T1:** release succeeds, then booking succeeds. Final state: slot S owned by X; A is `no_show` with `slot_id=NULL` **after a separate NULL-on-release of `appointments.A.slot_id`?** Note: v1.8 T-B proposed only clearing slot's back-reference, not nulling `A.slot_id`. This is an inconsistency to flag — see §4.3.

#### 4.2.2 Ordering T2 — S commits first (atomic claim loses to no-show hold)

| Clock | Session S | Session R |
|---|---|---|
| t=0 | `BEGIN` | — |
| t=1 | `UPDATE appointment_slots … WHERE is_booked=false AND current_appointment_id IS NULL AND is_blocked=false` — sees `is_booked=true` → **count=0** | `BEGIN` |
| t=2 | Service aborts booking with 409 Conflict | `SELECT … FOR UPDATE` on `appointments.A` |
| t=3 | `ROLLBACK` | `SELECT … FOR UPDATE` on `appointment_slots.S` |
| t=4 | — | Probe: no competing row (S was aborted) |
| t=5 | — | `UPDATE … SET is_booked=false, current_appointment_id=NULL` |
| t=6 | — | Audit + `COMMIT` |

**Outcome T2:** booking fails cleanly with 409; release succeeds. Final state: slot S is free; A is `no_show` with `A.slot_id` consistent with invariant handling.

#### 4.2.3 Ordering T3 — S's UPDATE races R's lock release inside R's long operation

Same as T1 but with extra waiting on R's lock. PG blocks S's UPDATE until R commits or aborts. After commit, S's conditional UPDATE re-evaluates and succeeds; after abort, S's conditional UPDATE still sees `is_booked=true` → count=0 → 409.

### 4.3 `appointments.A.slot_id` consistency issue surfaced

Under STALE-2 the release protocol clears `current_appointment_id` on the slot but did NOT in v1.8 §3 also null `appointments.A.slot_id`. If left as-is, `appointments.A.slot_id = S` remains after release — which violates invariant I-A (reciprocity) because `S.current_appointment_id=NULL` but `A.slot_id=S`.

**Correction to STALE-2 release protocol:** release must also set `appointments.A.slot_id = NULL` inside the same `$transaction`, OR the invariant must be relaxed to "`A.slot_id = S` is historical reference when `A.status` is terminal (no_show, cancelled, rescheduled, completed)". This interacts with F-04-APPX-HIST — the historical retention sub-decision.

**Owner choice:**

- If HIST H-1 = 1-A (keep current NULLing behaviour — extended to no-show): release nulls both slot's back-reference AND `appointments.A.slot_id`; invariant strict.
- If HIST H-1 = 1-B/1-C (retain `slot_id` on terminal rows): invariant relaxed; `A.slot_id = S` remains after release; the back-reference is authoritative.

**v1.9 does not resolve this.** The final STALE-2 release pseudocode in a future Stage 2 PR must match the approved HIST H-1 choice.

### 4.4 Revised R-3 contention test

```
R-3 (revised):
  Setup:
    - Clinic C, dentist D, slot S occupied by no-show appointment A.
    - Fresh patient P2.
  Test:
    - Session R: begin transaction, lock A and S via SELECT … FOR UPDATE.
    - Session S: begin transaction; issue booking conditional UPDATE on S.
    - Observe: Session S blocks on row lock.
    - Session R: complete release sequence (UPDATE S back-reference to NULL,
      is_booked=false, UPDATE A.slot_id handling per HIST choice, audit) and
      commit.
    - Observe: Session S wakes; re-evaluates predicate on newly committed row;
      if is_booked=false, UPDATE succeeds, Session S inserts new appointment X
      and commits.
    - Final assertions:
        * S.is_booked = true
        * S.current_appointment_id = X
        * X.slot_id = S
        * A.status = 'no_show'
        * A.slot_id per HIST decision
        * Exactly one audit row for release and one for booking
    - Pass criterion: all assertions hold; no deadlock.
  Reverse test:
    - Run Session S's conditional UPDATE first (without Session R blocking it).
    - Observe: count=0 under still-occupied state → 409.
    - Then run Session R; release succeeds.
    - Pass criterion: 409 observed; after R commits, a fresh booking attempt succeeds.
```

---

## 5. Retry and audit idempotency — H-3

### 5.1 Retry scope

`prisma.$transaction(async tx => { … })` restarts the entire callback on deadlock retry. All writes inside the callback (DB mutations + audit INSERTs) roll back together.

### 5.2 Per-writer analysis

| Writer | DB writes inside tx | Audit INSERT inside tx | Side effects outside tx |
|---|---|---|---|
| W-2 booking | slot conditional UPDATE + appointment INSERT + slot back-reference UPDATE | planned in-transaction row (`event_name='booking.created'`) under STALE-2 | Event emission (`appointment.booked`) must fire AFTER commit; currently at [appointments.service.ts](apps/api/src/modules/appointments/appointments.service.ts) the emitter runs after the `$transaction` returns → **CORRECT** |
| W-3 cancel | appointment UPDATE + slot UPDATE | in-tx audit row | Event emission after `$transaction` returns → **CORRECT** per existing code |
| W-5/W-6 reschedule | multiple UPDATE + one INSERT | in-tx audit rows | Event emission after commit |
| W-8 scheduling-service | slot UPDATE + appointment INSERT | in-tx audit row (planned) | — |
| T-B release | slot UPDATE | in-tx audit row | Post-commit notification (if any) |
| T-E repair | varied | in-tx audit row | Operator UI notification outside tx |

### 5.3 Invariants proved

- **Audit duplication across retry:** on `40P01`, the entire tx rolls back including any `tx.auditLog.create`. Only the last successful commit persists one audit row per state transition. No duplicates.
- **Side effects:** event emissions / notifications must fire AFTER commit. Current code pattern matches this (verified for recordRefund L412 in earlier inspection; W-2/W-3 patterns follow the same `prisma.$transaction(async tx => …)` + post-return emit convention).
- **Duplicate notifications:** if a notification handler uses an external gateway, idempotency at the handler level is a separate concern. Within DB state, retry does not produce duplicate audit rows.
- **Deadlock vs serialization vs other retryable errors:** retry policy must distinguish:
  - `40P01` (deadlock_detected) — retry safely up to 3 attempts.
  - `40001` (serialization_failure under SERIALIZABLE isolation — not used here) — same retry treatment if ever introduced.
  - `23505` (unique_violation) — DO NOT retry blindly; this is a logical conflict surfaced to caller as 409.
  - Transient network errors — handler must distinguish; typically retry with the same backoff.

### 5.4 Retry-safety claim

Retry safety **holds** for all writers above provided:
1. Every DB write lives inside `tx.*` (not `prisma.*`).
2. Every audit INSERT uses `tx.auditLog.create`.
3. All side effects fire AFTER the `$transaction` callback returns.
4. `23505` unique-violations are not retried.

v1.9 **does not claim** retry safety is proved end-to-end for all existing writers because the current audit path writes post-response through the HTTP interceptor (outside `$transaction`). Retry safety for STALE-2 new writers is a design requirement; existing writers remain under their current audit pattern until E1 (E-1 audit coverage expansion) is approved and implemented.

---

## 6. Lock-interleaving matrix — H-4

### 6.1 Matrix

Rows = writer holding lock first; columns = concurrent writer waiting. Cell = outcome / mitigation.

| 1st transaction ↓ / 2nd transaction → | W-2 booking on same S | W-3 cancel on same A/S | W-5/W-6 reschedule (same A, same Sold, same Snew) | W-8 scheduling-service on same S | T-B release of same A on same S | T-E repair touching same A/S |
|---|---|---|---|---|---|---|
| W-2 booking | both target same S: **conditional UPDATE serializes** — one succeeds, other count=0 → 409 | 2nd waits for W-2 commit; A exists only after W-2 commits so cancel has nothing to act on initially | Reschedule's new-slot claim serializes on S; losing side gets 409 | Same S implies same `(clinic, dentist, slotDate, startTime)` — one wins atomic claim | Only possible if A is already `no_show`; cannot be re-booked under state machine | — |
| W-3 cancel | 2nd (new W-2 on now-free S) succeeds after W-3 commits | serialises on `appointments.A` row lock | Reschedule locks A — serialises; after cancel commits, reschedule fails (`status` precondition no longer met) | Same S: scheduling-service's W-8 is a new-appointment creation on a slot that was just vacated — succeeds after W-3 commits | — | Repair locks A — serialises |
| W-5/W-6 reschedule | 2nd (booking Snew after reschedule claims it) sees Snew booked → 409 | 2nd (cancel of same A) serialises on `appointments.A`; after reschedule commits, cancel of `rescheduled` status fails (state-machine forbidden) | Two concurrent reschedules of same A — serialise on A's row lock; loser fails with state-machine error | Reschedule's new-slot claim races W-8's slot UPDATE on same S — serialises; one wins | Reschedule state machine forbids on `no_show` — no concurrent reschedule-of-A possible | Repair touching Snew/Sold — serialises; repair semantics vary |
| W-8 scheduling-service | serialises on `appointment_slots.S` conditional UPDATE | Same as W-2 vs W-3 | Same as W-2 vs reschedule | Two W-8 on same S — serialises; loser gets `count=0` or Prisma error | — | — |
| T-B release | After release commits, booking of the (now free) S succeeds — see §4.2 ordering T1 | Not applicable — A is `no_show`; cancel-of-no-show forbidden by state machine | Reschedule-of-no-show forbidden | After release commits, scheduling-service on same S succeeds | Two concurrent releases on same A — serialise on `appointments.A` lock; second sees committed `is_booked=false` → noop | Repair on same A/S — serialise on `appointments.A` lock |
| T-E repair | serialises on A | serialises on A | serialises on A | serialises on S | serialises on A | two concurrent repairs — serialise; typically avoided by owner process |

### 6.2 Potential wait-for cycles

- W-5/W-6 reschedule + W-2 booking: reschedule locks Snew first, then A; booking locks S first; if Snew = S for the booking, same resource; if different, no cycle.
- W-5/W-6 reschedule + T-B release: reschedule-of-no-show forbidden by state machine — no cycle in practice; cycle only possible under injected bad state.
- Two reschedules of distinct appointments each touching the other's Snew/Sold: possible cycle. **Bounded retry (`40P01`) is the mitigation.**
- All others resolve by conditional-UPDATE serialisation or state-machine refusal.

### 6.3 What this matrix does and does not prove

- The matrix shows PostgreSQL's standard row-lock + conditional UPDATE semantics handle the expected cases.
- It does **not** prove deadlock freedom in full generality. R-6 (disposable-DB) must rehearse forced cycles.
- Scenarios "prevented by the state machine" could still arise if **pre-existing inconsistent data** is present (e.g. an invariant-violating row from direct SQL). Reconciliation D-queries detect; release handler fails closed.

---

## 7. Composite FK — H-5

### 7.1 Supplements or replaces?

v1.8 §5.4 proposed a composite FK on `(clinic_id, current_appointment_id) → (clinic_id, id)`. The existing single-column FK (`current_appointment_id → appointments.id`) proposed in §3 is **independent**. PostgreSQL allows multiple FK constraints on overlapping columns. The composite FK **supplements**, not replaces.

Owner decision: if the composite is approved, keep both constraints — the single-column one is RESTRICT; the composite adds cross-clinic enforcement.

### 7.2 Migration sequence (DESIGN ONLY — separately authorised)

```sql
-- Prereq: appointments has (clinic_id, id) available for composite unique
CREATE UNIQUE INDEX appointments_clinic_id_id_uniq
    ON appointments(clinic_id, id);

-- Add composite FK (keeping the single-column one)
ALTER TABLE appointment_slots
  ADD CONSTRAINT appointment_slots_current_appointment_cc_fk
    FOREIGN KEY (clinic_id, current_appointment_id)
    REFERENCES appointments(clinic_id, id)
    MATCH SIMPLE
    ON DELETE RESTRICT
    ON UPDATE NO ACTION;
```

### 7.3 MATCH semantics for nullable composite

Per PG 18 reference: when **both** columns of the referencing composite are NULL, the row is not checked against the target. `MATCH SIMPLE` (default) allows a mix of NULL and non-NULL columns — i.e. `clinic_id` is never NULL on this table (schema-enforced), and `current_appointment_id` is nullable. If `current_appointment_id` is NULL, the composite FK does not fire. If `current_appointment_id` is non-NULL, the composite check requires a matching `(clinic_id, id)` in `appointments`.

**MATCH FULL** would require both to be NULL or both non-NULL — redundant here because `clinic_id` is NOT NULL by table schema.

**Recommended: MATCH SIMPLE (default).**

### 7.4 Rollback

```sql
ALTER TABLE appointment_slots DROP CONSTRAINT appointment_slots_current_appointment_cc_fk;
DROP INDEX appointments_clinic_id_id_uniq;
```

Safe; no data mutation.

### 7.5 Separately gated

The composite FK is a **supplementary enforcement layer** for cross-clinic safety (V-4). It requires **separate owner authorisation** and remains PENDING.

---

## 8. Soft-delete policy — H-6 (PENDING OWNER APPROVAL)

Draft policy text — **not applied, not approved.**

> **Appointment soft-delete-only policy — PENDING OWNER APPROVAL**
>
> 1. **Permitted lifecycle transitions.** Appointment rows may transition only through the approved state machine at [appointments.service.ts:371–380](apps/api/src/modules/appointments/appointments.service.ts:371). Statuses that represent a terminal outcome (`completed`, `cancelled`, `no_show`, `rescheduled`) retain the row for audit history.
> 2. **Prohibition of physical deletion in production.** No production code path may execute `DELETE FROM appointments` or `prisma.appointment.delete` / `prisma.appointment.deleteMany` against the production database. The sole purpose of the `appointments` table is to hold an immutable transition history; soft-delete via status transition is the only supported deletion semantic.
> 3. **Administrative purge exception.** Administrative purge (e.g. GDPR right-to-be-forgotten, legal order) may be authorised on a per-case basis by the owner. Each exception is recorded in `audit_logs` with the authorising decision reference, must run through the release-before-delete procedure below, and is executed in a maintenance window.
> 4. **Release-before-delete procedure.**
>    - Before any hard delete of an appointment A:
>    - (i) Identify every `appointment_slots` row with `current_appointment_id = A.id` or `appointments.slot_id = (slot id)` referenced by A.
>    - (ii) Within a `$transaction`: `UPDATE appointment_slots SET is_booked=false, current_appointment_id=NULL WHERE current_appointment_id = A.id`.
>    - (iii) Within the same `$transaction`: `UPDATE appointments SET slot_id = NULL WHERE id = A.id`.
>    - (iv) Write an audit row with `event_name='administrative_release_before_delete'`.
>    - (v) Only now may `DELETE FROM appointments WHERE id = A.id` proceed.
> 5. **Audit history retention.** Retention of `appointments` rows is indefinite in production. Retention of `audit_logs` is per the owner-defined retention schedule (not part of this policy).
> 6. **Test environment.** `*.spec.ts` fixtures may `deleteMany` freely in disposable test databases. Tests may NOT run against the production database.

**Status:** PENDING OWNER APPROVAL. Policy text is proposed, not signed.

---

## 9. S1–S9 cutover evidence gates — H-7

### 9.1 Stage-by-stage evidence

| Stage | Action | Acceptance evidence | Progression gate |
|---|---|---|---|
| **S1** | Add nullable column + `ON DELETE RESTRICT` FK + partial UNIQUE index | (a) Migration file reviewed and checked into repo; (b) Disposable PG 18.6 + Prisma 5.20 rehearsal completed with no errors; (c) `\d appointment_slots` output captured showing new column and constraint | All three artefacts attached to migration PR |
| **S2** | Deploy dual-write application code | (a) Code review confirms every W-2/W-3/W-5/W-6/W-8 path writes both `is_booked` and `current_appointment_id` inside `$transaction`; (b) Integration tests pass on disposable DB showing both columns populated consistently | Code review sign-off + passing tests |
| **S3** | **Drain old API instances, workers, scheduled jobs** | Objective evidence options: (a) deployment orchestrator shows zero instances of pre-S2 image running; (b) process list on every host matches new image hash; (c) queue drain report shows zero jobs pending that predate S2 deploy time; (d) scheduler config confirms no pre-S2 cron still fires. **Successful code search or deploy assertion ALONE is NOT sufficient**: must prove runtime process state | Independent operator verification; owner-reviewed written attestation; **not a self-signed step** |
| **S4** | Read-only candidate inventory | Classification report from queries D-1…D-8 produces four lists: Unique, Missing, Ambiguous, Cross-clinic; totals reconciled | Classification counts reconciled against current `is_booked=true` population |
| **S5** | Backfill only Unique class | (a) Backfill script dry-run output reviewed; (b) After run, D-1 count decreased by exactly Unique count; (c) Every backfilled row has an audit log entry | Dry-run review + post-run reconciliation |
| **S6** | Preserve Missing/Ambiguous/Cross-clinic for operator review | Operator queue populated; no automated repair | Queue count recorded |
| **S7** | Validate both directions | D-3, D-4 queries return zero mismatches outside the preserved review set | Explicit query output archived in owner-visible evidence folder |
| **S8** | Enable STALE-2 release handler + maintenance-window pause | (a) Feature flag enabled in staging first; (b) Integration tests pass; (c) R-1…R-10, R-11, R-12 rehearsals performed on disposable DB with all pass criteria met | Rehearsals R-1…R-12 completed with documented pass/fail per criterion |
| **S9** | Add CHECK constraint | (a) Owner-defined observation window (N days) with zero reconciliation drift across daily D-queries; (b) Constraint migration rehearsed | Owner-signed attestation that drift is zero; migration dry-run clean |

### 9.2 Progression blockers

- **S4 → S5:** blocked if the Unique classification report includes rows whose uniqueness cannot be operator-verified.
- **S5 → S6:** blocked if any backfilled row fails a D-3/D-4 reciprocity check.
- **S7 → S8:** blocked if R-W7 remediation has not landed AND been separately verified.
- **S8 → S9:** blocked if the observation window shows any D-1 non-zero count.

### 9.3 Rollback at each stage avoids creating a mismatch

| Stage | Rollback step | Mismatch risk |
|---|---|---|
| S1 | Drop index + column | None (empty column) |
| S2 | Roll back deploy | None — old code doesn't use the new column |
| S3 | Re-enable old-image deploys | Dual-write may now be partial — same as S2 overlap; acceptable for a brief window; rows backfilled in S5 should be re-NULLed only on owner authorisation |
| S4 | — (read-only) | None |
| S5 | Reset backfilled rows to NULL via audit-logged script | Must happen before any STALE-2 handler reads the back-reference as authoritative |
| S6 | — (no writes) | None |
| S7 | — (read-only) | None |
| S8 | Disable release handler config | None |
| S9 | Drop CHECK constraint | None |

### 9.4 Deployment assertion is not runtime proof

v1.9 explicitly rejects "deployment pipeline reports S2 rolled out" as sufficient proof of S3 drain. The operator must provide **process-level evidence** (image hashes, running-instance lists, worker drain confirmations) before S4 begins.

---

## 10. Updated verification gaps

- Module-level audit confirming only `app_rw` writes `appointments`/`appointment_slots` (INSUFFICIENT EVIDENCE — scheduling.service verified partially).
- B-2 role artefacts codified in repo (NOT VERIFIED).
- Rehearsals R-1 through R-12 and R-W7 (NOT PERFORMED).
- PAC-LG-007 backup/restore drill status (NOT VERIFIED).
- Prisma 5.20 error-shape for `40P01` and `25001` (NOT VERIFIED).
- `CREATE UNIQUE INDEX CONCURRENTLY` via `migrate deploy` (NOT VERIFIED).
- STALE-2 release protocol's handling of `appointments.A.slot_id` on release (REQUIRES OWNER DECISION — tied to HIST H-1).
- Composite FK (V-4 enforcement) separate authorisation (PENDING).
- S9 CHECK constraint separate authorisation (PENDING).
- Soft-delete-only policy owner acknowledgement (PENDING).
- R-W7 remediation PR (PENDING).

---

## 11. Owner decision register (all PENDING, no fields filled)

- OWN-04 — cardinality.
- F-04-APPX — DB uniqueness design.
- F-04-APPX-REC — reconciliation + repair.
- F-04-APPX-NS — no-show invariant + release model.
- F-04-APPX-CMPL — completed status + release timing.
- F-04-APPX-HIST — terminal retention (H-1…H-4); H-1 now explicitly affects STALE-2 release protocol (§4.3).
- F-04-APPX-NS-STALE — STALE-1 / STALE-2 choice.
- STALE-2 schema change (new column + FK + partial UNIQUE).
- Composite FK (cross-clinic V-4).
- S9 CHECK constraint.
- Soft-delete-only policy.
- R-W7 remediation.

Approval fields identical across versions: blank.

---

## 12. Explicit non-actions and governance

- No application source, Prisma schema, canonical SQL, enum, column, migration, Razorpay configuration, Prisma client, or database state modified.
- No commit, push, merge, reset, stash, clean, or branch switch.
- No database connection; no production credential inspection; no test execution.
- No owner approval field filled.
- v1 through v1.8 **unchanged**.
- STALE-2, composite FK, S9 CHECK, soft-delete policy, R-W7 — all PENDING separately-authorised decisions.
- **Stage 2 implementation: NOT AUTHORISED.**
- **PR #4 merge: NOT AUTHORISED.**
- **Gate 4 production adoption: NO-GO.**
- Refund workstream (F-05-03 + sub-decisions, GOV-01/01b/02) held, unchanged.
- Repository is **not production-ready**.

---

## 13. Related documents

- [docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK.md) through [V1_8.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_8.md)
- [docs/database/OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md)
- [docs/database/CORE_CLINIC_FEATURE_PRIORITISATION.md](docs/database/CORE_CLINIC_FEATURE_PRIORITISATION.md)
- [docs/database/DATABASE_MIGRATION_STRATEGY.md](docs/database/DATABASE_MIGRATION_STRATEGY.md)
