# F-04-APPX — Final Owner Decision Pack v1.6

**Status:** DECISION PACK v1.6 — not an owner approval
**Author:** Claude (independent read-only verification)
**Project authority:** Ravindra Kumar Shori — Business Owner, Database Architect, DBA, Lead Programmer
**Date:** 2026-11-29
**Branch:** `db/r01-r02-prep` at HEAD `eaa948a0f834c1d147f24af17d86b6825599802e`
**Source:** [F04_APPX_FINAL_OWNER_DECISION_PACK_V1_5.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_5.md)
**Preserves unchanged:** v1 through v1.5.

Implementation authorisation: **NOT GRANTED.** All seven owner-approval fields in §9 are **blank**.

Evidence labels: **VERIFIED / CONDITIONAL / NOT VERIFIED / INSUFFICIENT EVIDENCE / REQUIRES OWNER DECISION**.

---

## 1. Change log — v1.5 → v1.6

| # | Area | v1.5 claim | v1.6 correction |
|---|---|---|---|
| F-1 | Scheduling-service W-7/W-8 co-write | **INSUFFICIENT EVIDENCE** | **VERIFIED** per §3 with line-by-line inspection of [apps/api/src/modules/clinic-management/scheduling.service.ts](apps/api/src/modules/clinic-management/scheduling.service.ts): the booking path W-8 (slot UPDATE) is co-written with an `appointments.create` inside a single `$transaction`; however, W-7 (slot CREATE with `isBooked=true`) runs **outside** that transaction. This introduces a **narrow orphan-risk edge case** where a brand-new slot could be left with `is_booked=true` and no owning appointment if the subsequent `$transaction` aborts. The earlier W-9 release-writer claim in scheduling.service is **withdrawn** — the line in question is a `findMany` WHERE clause, not a write. |
| F-2 | Ownership fail-safe pseudocode | v1.5 §4 still ran a competing-appointment query and released on empty result | §4 revised: release is permitted only when the probe **positively identifies A as the current owner** via (i) no competing active rows AND (ii) absence of orphaned-slot indicators AND (iii) operational write-boundary assertion. Where any of the three fails, the handler returns a diagnostic noop. |
| F-3 | B-2 database-role enforcement | Named as "the minimum operational control" without specification | §5 enumerates the exact privilege boundary (INSERT/UPDATE/DELETE on `appointments` and `appointment_slots`), identifies application/migration/maintenance/DBA roles, and specifies the minimum documentary evidence required before B-2 can be declared **verified** (verification is **not performed** in this task). |
| F-4 | STALE-1 vs STALE-2 | v1.5 verdict was CONDITIONAL with seven conditions | §6 provides a direct comparison and a clear technical recommendation: **STALE-1 is viable only with explicit exclusions and enforced B-2; STALE-2 (Alt-1) is technically preferable** for long-term operation and reconciliation simplicity. Neither is approved. |
| F-5 | Retry semantics | v1.4/v1.5 mixed "3 attempts" and "3 retries" wording | §7 states **three total attempts** (initial + two retries), 50 ms + 200 ms + 800 ms delays with jitter, participant list, `40P01` detection method, raw-SQL error handling, diagnostic-audit-rollback behaviour, 409 Conflict justification. Where Prisma 5.20 error shape is uncertain, it is labelled **NOT VERIFIED — requires disposable-DB rehearsal**. |
| F-6 | Rehearsal count | v1.5 oscillated between seven and eight | §8 fixes at **eight** rehearsals R-1…R-8, each with explicit expected outcomes and pass/fail criteria, and adds **R-9** (privileged maintenance operation vs active release worker) and **R-10** (ownership-ambiguous slot refusal). |
| F-7 | Final technical verdict | Phrased as "CONDITIONAL" alone | §9 answers six explicit questions and labels each. |

v1 through v1.5 preserved on disk unchanged.

---

## 2. Executive summary — seven decisions (unchanged list)

| ID | Decision | v1.6 recommendation | Status |
|---|---|---|---|
| OWN-04 | `appointments.slot_id` cardinality | 1:N (subject to HIST caveat) | **PENDING** |
| F-04-APPX | Partial unique index design | Partial unique with predicate `slot_id IS NOT NULL AND status IN ('scheduled','confirmed','in_progress')` | **PENDING** |
| F-04-APPX-REC | Reconciliation + repair authority | Clarification A | **PENDING** |
| F-04-APPX-NS | No-show invariant + release model | Option 2-revised + Design A | **PENDING** |
| F-04-APPX-CMPL | Completed status + slot release timing | No pre-recommendation | **PENDING** |
| F-04-APPX-HIST | Terminal-status retention (H-1…H-4) | No pre-recommendation | **PENDING** |
| F-04-APPX-NS-STALE | Stale-release safety protocol | **Technical recommendation: STALE-2 (Alt-1 back-reference) preferable; STALE-1 viable only with the conditions in §6** | **PENDING** |

**All approval fields blank. Owner retains final authority.**

---

## 3. Scheduling-service call-site evidence (Correction F-1)

### 3.1 Inspection of the booking path

[apps/api/src/modules/clinic-management/scheduling.service.ts](apps/api/src/modules/clinic-management/scheduling.service.ts) L100–170 (booking flow):

| Line | Operation | Transaction scope | Evidence |
|---|---|---|---|
| L104–115 | `prisma.appointmentSlot.findUnique` on `(clinicId, dentistId, slotDate, startTime)` | Standalone read | VERIFIED |
| L118–127 | **If slot not found:** `prisma.appointmentSlot.create({ data: { …, isBooked: true, chairId } })` — **W-7** | **Outside any `$transaction`** | **VERIFIED — orphan-risk window** |
| L128–130 | **Else-if branch:** reject if existing `isBooked && !isBlocked` | Standalone throw | VERIFIED |
| L133–167 | `prisma.$transaction(async tx => { … })` containing: `tx.appointment.create({ … status: 'scheduled', slotId: slot.id })` at L136–155 AND `tx.appointmentSlot.update({ where: { id: slot.id }, data: { isBooked: true, chairId } })` at L160–163 — **W-8** | Inside a single `$transaction` | **VERIFIED — W-8 co-written with appointments row** |

### 3.2 W-9 reclassification

The earlier v1.3–v1.5 catalogue flagged a "W-9 scheduling release writer at L228". The actual code at [scheduling.service.ts:228](apps/api/src/modules/clinic-management/scheduling.service.ts:228) is a WHERE clause inside `prisma.appointmentSlot.findMany({ where: { …, isBooked: false, isBlocked: false } })` — a **read-only predicate**, not a slot writer. **W-9 is withdrawn from the writers catalogue.** The authoritative writer set for `appointment_slots.is_booked` is:

| # | Location | Direction | Transaction scope |
|---|---|---|---|
| W-1 | [appointments.service.ts:123](apps/api/src/modules/appointments/appointments.service.ts:123) | seed default (false) | — |
| W-2 | [appointments.service.ts:150–151](apps/api/src/modules/appointments/appointments.service.ts:150) | `false → true` — booking atomic claim | inside `$transaction` with appointments INSERT |
| W-3 | [appointments.service.ts:235](apps/api/src/modules/appointments/appointments.service.ts:235) | `true → false` — cancel release | inside `$transaction` with appointment status update |
| W-4 | [appointments.service.ts:274](apps/api/src/modules/appointments/appointments.service.ts:274) | seed default (false) | — |
| W-5 | [appointments.service.ts:287–288](apps/api/src/modules/appointments/appointments.service.ts:287) | `false → true` — reschedule new-slot claim | inside `$transaction` |
| W-6 | [appointments.service.ts:308](apps/api/src/modules/appointments/appointments.service.ts:308) | `true → false` — reschedule old-slot release | inside `$transaction` with reschedule row writes |
| W-7 | [scheduling.service.ts:118–127](apps/api/src/modules/clinic-management/scheduling.service.ts:118) | CREATE with `isBooked=true` | **outside** the subsequent `$transaction` |
| W-8 | [scheduling.service.ts:160–163](apps/api/src/modules/clinic-management/scheduling.service.ts:160) | `false → true` on existing slot | inside `$transaction` with appointment INSERT |

### 3.3 W-7 orphan-risk analysis

Sequence under adversarial failure:
1. Scheduling-service finds no slot for `(clinic, dentist, slotDate, startTime)`.
2. W-7 creates a new `appointment_slots` row with `isBooked=true`. This commits **immediately** because it is an autocommit `prisma.appointmentSlot.create`, not inside a transaction.
3. The subsequent `prisma.$transaction(async tx => { tx.appointment.create(…); tx.appointmentSlot.update({ data: { isBooked: true, chairId } }); })` begins.
4. If the transaction aborts (validation error, tx timeout, network blip), the `appointments` INSERT rolls back. The slot from step 2 remains with `isBooked=true`, no owning appointment, no `chairId` (if the new path left it undefined).

Consequences:
- A subsequent booking attempt for the same slot key hits the else-if at L128 and is rejected with `"This slot is already booked"` — **operationally wrong**: there is no valid booking on that slot.
- A no-show release handler (STALE-1) would see no competing appointment on the slot and might incorrectly release the slot, because there is also no owning `no_show` appointment to be verified against. In fact the STALE-1 handler would simply return at Step 1 because the probe keys off an `appointmentId`, not a slot id; so orphaned slots are NOT a STALE-1 release target. **Risk here is operational (users can't book), not ownership-violation.**

**VERIFIED risk:** scheduling-service W-7 can produce an orphaned `appointment_slots` row with `isBooked=true`.
**Mitigation:** move the slot-create inside the same `$transaction` as the appointment INSERT. This is an **application-layer fix outside the scope of F-04-APPX**; the owner may wish to schedule it as a separate PR once F-04-APPX approvals land.

### 3.4 Partial resolution of v1.5 INSUFFICIENT EVIDENCE

| v1.5 concern | v1.6 resolution |
|---|---|
| Scheduling-service writes `isBooked=true` without an owning `appointments` row | **PARTIALLY RESOLVED.** Booking path's W-8 is **VERIFIED** co-written with an appointments row. W-7's slot-create is **outside** the transaction, producing a narrow orphan window on abort — operationally problematic, but does NOT create a slot with ownership attributed to a different unknown appointment. |
| Direct-SQL writes bypass the probe | **UNRESOLVED.** Requires B-2 enforcement (§5). |
| Manual DBA writes | **UNRESOLVED.** Requires B-2 + B-4. |

---

## 4. Revised STALE-1 pseudocode — fail-closed on unverified ownership (Correction F-2)

Isolation: READ COMMITTED. **Proposed design, not tested implementation.**

```
await prisma.$transaction(async (tx) => {
  // Step 1 — lock A
  const aRows = await tx.$queryRaw<
    Array<{ id: string; slot_id: string | null; status: string; clinic_id: string }>
  >`SELECT id, slot_id, status, clinic_id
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

  // Step 3 — Competing-appointment probe (Variant A: CMPL = keep-current).
  //          Status set depends on F-04-APPX-CMPL outcome; Variant B available
  //          per v1.5 §6.3 if preferred.
  const competing = await tx.$queryRaw<Array<{ id: string; status: string }>>`
    SELECT id, status
      FROM appointments
     WHERE slot_id = ${slotId}
       AND id <> ${appointmentId}
       AND status IN ('scheduled','confirmed','in_progress','no_show','completed')
     LIMIT 1`;

  // Step 4 — POSITIVE OWNERSHIP ATTRIBUTION required to proceed:
  //
  //  (i)  No competing appointment row claims the slot (competing.length === 0), AND
  //  (ii) A owns the slot via the service-layer write boundary. Because the
  //       current schema cannot prove this by itself, the application must
  //       rely on:
  //         - B-2 database-role enforcement (see §5): no non-application role
  //           may write to appointment_slots or appointments;
  //         - W-7 orphan-mitigation (see §3.3): if an orphan slot could exist,
  //           scheduling-service and no-show-release code paths must share a
  //           documented understanding that such orphans are NEVER released
  //           by STALE-1 and are repaired only through the F-04-APPX-REC
  //           manual-repair flow.
  //
  // If either (i) or (ii) is NOT established, STALE-1 fails closed: durable
  // state unchanged; a diagnostic audit row is written in the current
  // transaction (visible only on commit, but the handler will commit the
  // diagnostic even without state change).

  if (competing.length > 0) {
    await tx.auditLog.create({ data: {
      clinicId: a.clinic_id, userId: actorIdOrNull,
      action: 'update', entityType: 'appointment_slots', entityId: slotId,
      meta: {
        event_name: 'release.no_show.refused.competing_appointment',
        appointment_id: appointmentId, source,
        competing_appointment_id: competing[0].id,
        competing_status: competing[0].status
      }
    }});
    return;
  }

  // Step 5 — Attribution precondition B-2 is an OPERATIONAL guarantee, not a
  //          runtime check. The handler cannot prove at runtime that no
  //          non-application writer has touched the slot. The owner's
  //          approval of STALE-1 asserts the operational boundary.
  //
  //          If the owner has NOT asserted B-2 enforcement, or if a
  //          maintenance window is active (§5.4 tracking), the handler must
  //          refuse. The maintenance-window flag is passed to the handler by
  //          configuration; it is NOT a runtime schema check.

  if (!operationalBoundaryAsserted || maintenanceWindowActive) {
    await tx.auditLog.create({ data: {
      clinicId: a.clinic_id, userId: actorIdOrNull,
      action: 'update', entityType: 'appointment_slots', entityId: slotId,
      meta: {
        event_name: 'release.no_show.refused.operational_boundary',
        appointment_id: appointmentId, source,
        reason: maintenanceWindowActive ? 'maintenance_window' : 'boundary_not_asserted'
      }
    }});
    return;
  }

  // Step 6 — Conditional release on is_booked state
  if (s.is_booked === true && s.is_blocked === false) {
    const upd = await tx.appointmentSlot.updateMany({
      where: { id: slotId, isBooked: true, isBlocked: false },
      data:  { isBooked: false }
    });
    if (upd.count !== 1) throw new Error('stale_release_unexpected_noop');

    await tx.auditLog.create({ data: {
      clinicId: a.clinic_id, userId: actorIdOrNull,
      action: 'update', entityType: 'appointment_slots', entityId: slotId,
      meta: {
        event_name: 'release.no_show.released',
        appointment_id: appointmentId, source,
        ownership_mode: 'indirect_service_boundary_asserted',
        policy_snapshot: /* F-04-07 config snapshot */ undefined
      }
    }});
    return;
  }

  // Step 7 — slot already released or blocked (feature-flagged attempt log)
  if (OPERATIONAL_ATTEMPT_LOG_ENABLED) {
    await tx.auditLog.create({ /* release.no_show.noop … */ });
  }
});
```

### 4.1 Honest statement of what this protocol guarantees

- **Runtime guarantees:** at-most-one durable transition row under concurrency (via `FOR UPDATE` + Step 6 WHERE re-check); no release when a competing appointment exists; no release when the operational boundary flag is not asserted or a maintenance window is active.
- **Runtime limits:** the handler cannot prove at runtime that no direct-SQL writer has touched the slot. It cannot prove that W-7's orphan window is closed. Both facts are operational preconditions the owner asserts via approval of STALE-1.
- **No claim that operational policy is a runtime check.** Steps 5's `operationalBoundaryAsserted` is a configuration-time flag set by the owner's approval, not a database-level verification.

---

## 5. B-2 database-role enforcement (Correction F-3)

### 5.1 Required privilege boundary

For STALE-1, the owner must establish a database-role boundary where:

| Role | `appointments` | `appointment_slots` | Scope |
|---|---|---|---|
| `app_rw` (NestJS application) | SELECT, INSERT, UPDATE | SELECT, INSERT, UPDATE | Normal operation |
| `migration_rw` | SELECT, INSERT, UPDATE, DELETE, DDL | Same | Migrations only |
| `maintenance_rw` | SELECT, INSERT, UPDATE | Same | Maintenance windows only; audited |
| `dba_su` (superuser) | SELECT, INSERT, UPDATE, DELETE | Same | Owner-authorised emergency only |
| Any other role | SELECT only | SELECT only | Reports, observability |

### 5.2 Inherited privileges and superuser considerations

- PostgreSQL superuser bypasses all privilege checks. B-2 cannot technically prevent a superuser from writing. The boundary therefore **depends on operational policy** governing who holds superuser.
- Table ownership is a security concern: the migration role should own the tables; the application role should have minimum DML privileges only. `pg_hba.conf` + role grants enforce this.

### 5.3 Other modules requiring direct write access

**INSUFFICIENT EVIDENCE** in this task: a complete call-graph audit of every module that writes to `appointments` / `appointment_slots` is required. Spot evidence inspected: appointments.service.ts (W-1…W-6), scheduling.service.ts (W-7/W-8). Reporting modules, analytics, patient-financials, etc. appear to be read-only per their directory structure, but this is **NOT VERIFIED** at line-level.

### 5.4 Privileged maintenance windows vs automatic release

- During a maintenance window, `maintenance_rw` or `dba_su` may write to these tables. The automatic no-show release worker **must be paused** during the window (see Step 5 of §4). This is a scheduler/configuration control, not a database constraint.
- A `maintenance_window_active: boolean` flag (config-managed, not schema-stored) is asserted by operations when the window opens and cleared when it closes.

### 5.5 Technical enforcement vs operational policy

| Element | Technical enforcement | Operational policy |
|---|---|---|
| `app_rw` write privileges | `GRANT INSERT, UPDATE` | — |
| Preventing superuser direct writes | ❌ not possible | Owner-approved use only |
| Maintenance-window pause | Scheduler config check | Change-management policy |
| DBA audit | `pgaudit` (NOT AUTHORISED) | Written policy + log review |

### 5.6 Minimum documentary evidence to declare B-2 verified

Before B-2 is declared **verified**:

1. The database `GRANT` statements for `app_rw`, `migration_rw`, `maintenance_rw`, and others are captured in the repository (e.g. a committed `database/roles.sql` or an infrastructure-as-code artifact).
2. Owner has signed a policy stating that no non-`app_rw` role writes `appointments` or `appointment_slots` outside documented windows.
3. Maintenance-window procedures include a pre-window step to pause the no-show release worker and a post-window step to resume.
4. A written evidence of `pg_hba.conf` restrictions (or equivalent cloud-SQL ACL) is retained.
5. A plan to audit superuser access exists.

**None of the above is verified by this pack.** Verification requires inspection of infrastructure artefacts and operational policies outside the repository.

### 5.7 Residual exposure if B-2 cannot be enforced

If B-2 cannot be enforced (shared database with multiple writer roles, no role separation, or superuser access cannot be restricted), STALE-1 is **not safe**. The owner should adopt **STALE-2 (Alt-1)** instead, OR disable the no-show release workflow entirely until B-2 can be established.

---

## 6. STALE-1 vs STALE-2 (Correction F-4)

### 6.1 Side-by-side comparison

| Dimension | **STALE-1** (current schema + boundary) | **STALE-2** (Alt-1 back-reference column) |
|---|---|---|
| Correctness proof | Indirect via service-layer boundary + operational policy | Direct via `appointment_slots.current_appointment_id = A.id` runtime check |
| Concurrency safety | Depends on `FOR UPDATE` row lock + boundary assertion | Same + runtime equality check |
| Operational complexity | HIGH — B-2 enforcement, maintenance-window pause, policy tracking | LOWER — the schema proves ownership; runtime check is simple |
| Migration impact | Zero schema change | New column + migration; every `is_booked` writer must co-write the back-reference |
| Writers affected | None in STALE-1; W-7 orphan fix recommended separately | All of W-2, W-3, W-5, W-6, W-7, W-8 must set/clear `current_appointment_id` |
| Reconciliation requirements | REC detects drift post-hoc | REC detects drift AND can verify `current_appointment_id` consistency with `is_booked` state |
| Runtime ownership proof | ❌ NO | ✅ YES |
| Resilient to direct-SQL bypass | Only if B-2 enforced | Only if B-2 enforced OR a trigger maintains the back-reference |
| Resilient to W-7 orphan | Must be excluded operationally | Still vulnerable unless scheduling.service.ts is fixed in the same PR |
| Cost | Policy + write-boundary audits | Schema migration + service-layer updates across all is_booked writers |
| Separate owner authorisation required? | YES (approve B-2 policy + STALE-1 approval together) | YES (separate schema-change authorisation) |

### 6.2 Technical recommendation

**STALE-2 is technically preferable** for long-term operation:
- Removes the "operational policy ≠ runtime check" gap.
- Reconciliation query reduces to a one-column consistency check.
- Robust against partial automation failures and operator error.
- Scales to CMPL and HIST variations without protocol changes.

**STALE-1 is viable** only if:
- The owner can enforce B-2 (role separation + superuser policy).
- The W-7 orphan-risk fix is accepted as a separate PR.
- Maintenance-window pause of the no-show release worker is implemented.

**Technical recommendation:** proceed with STALE-2 when owner is ready to approve the schema change; otherwise STALE-1 under §9 conditions with the acknowledgement that it is a second-best design.

### 6.3 Neither is approved

STALE-1 and STALE-2 both remain **PENDING OWNER APPROVAL**.

---

## 7. Retry semantics (Correction F-5)

### 7.1 Attempt counting (unambiguous)

- **Three total attempts** = **initial attempt + two retries**.
- Delays between attempts: **50 ms, 200 ms, 800 ms** with ±25% jitter.
- If all three attempts fail with `40P01`, retry is exhausted.

### 7.2 Participants requiring transaction-level retry

| Participant | Retry required? |
|---|---|
| Booking (W-2) | YES — it holds two row locks (slot + appointments INSERT index) |
| Cancel (W-3) | YES |
| Reschedule (W-5+W-6) | YES — highest fan-out |
| Scheduling-service W-8 path | YES |
| No-show release (STALE-1 or STALE-2) | YES |
| Reconciliation (REC) | NO — read-only; it should handle statement-level retry on transient errors but does not deadlock |

### 7.3 `40P01` detection — Prisma 5.20

- Prisma maps PostgreSQL deadlock to a `PrismaClientKnownRequestError`. In Prisma 5.x, `code` is typically `'P2034'` for transaction failed to commit due to a serialisation failure or deadlock. The `meta` object may include `'code'` field with the underlying SQLSTATE `'40P01'`.
- Raw-SQL paths via `$queryRaw` may surface a `PrismaClientUnknownRequestError` or expose the SQLSTATE in the error message (`'deadlock detected'`).
- **NOT VERIFIED** — the exact Prisma 5.20 error shape for `40P01` requires a disposable-DB rehearsal (R-6). Design assumption: handler catches `PrismaClientKnownRequestError` with `code === 'P2034'` AND checks `meta?.code === '40P01'`, AND falls back to a message regex for raw-SQL paths.

### 7.4 Diagnostic audit rollback

- On deadlock, the entire `$transaction` rolls back, including any `tx.auditLog.create` within it.
- To preserve evidence, the diagnostic audit row must be written in a **new transaction** AFTER the rollback and BEFORE scheduling the retry.
- If the diagnostic audit transaction itself fails (database down, connection lost): log to the Nest logger, increment a metric counter, do NOT block the retry. The absence of a diagnostic row then becomes an operator-detectable anomaly through the metric.

### 7.5 Retry exhaustion HTTP response

- Return **HTTP 409 Conflict**.
- Technical justification: the request did not succeed due to concurrent state on the resource; the client may retry at a different time. 503 is reserved for service unavailability; 500 implies server fault. 409 accurately expresses "concurrent-state conflict after exhausting retries".
- Response body SHOULD include an idempotency-safe error code (e.g. `release_deadlock_exhausted`).

### 7.6 What requires disposable-DB rehearsal

- R-6 — forced `40P01` deadlock; verify Prisma 5.20 error shape, retry behaviour, backoff timing, diagnostic audit in new transaction.
- R-8 — audit persistence across rollback (same rehearsal verifies the two-transaction audit pattern).

---

## 8. Rehearsal and acceptance criteria (Correction F-6)

Eight rehearsals (R-1 through R-8) from v1.4/v1.5, plus two new (R-9, R-10). None performed in this task.

| ID | Scenario | Expected outcome | Pass criterion |
|---|---|---|---|
| R-1 | Direct-SQL INSERT during release probe window | B-2 role boundary prevents it | `INSERT` from non-`app_rw` role rejected |
| R-2 | Scheduling-service W-8 path concurrent with release | STALE-1 probe detects owning appointment; refuses release | `release.no_show.refused.competing_appointment` audit row |
| R-3 | Concurrent booking + release on same slot | Partial unique index + row-lock ordering serialises correctly | Exactly one booking succeeds; release either refuses (if booking landed first) or completes (if release landed first) |
| R-4 | Concurrent manual + automatic release | At-most-one durable transition row | One `release.no_show.released` row across both attempts |
| R-5 | Reschedule overlap with release | State-machine constraint blocks (reschedule of `no_show` rejected) | No deadlock; reschedule 400s |
| R-6 | Forced `40P01` deadlock | Three attempts; 409 on exhaustion; diagnostic audit in new transaction | Prisma error identified; retry policy honoured |
| R-7 | `CREATE UNIQUE INDEX CONCURRENTLY` through Prisma 5.20 `migrate deploy` | No `25001`; index becomes `indisvalid=true` | Migration applies; EXPLAIN uses the index |
| R-8 | Audit persistence across rollback | Diagnostic audit row written in new transaction | Row visible after main transaction rolled back |
| **R-9 (new)** | Privileged maintenance operation vs active release worker | Release worker paused (maintenance_window_active=true); operations proceed; worker resumes | Worker refuses with `operational_boundary` reason during window; resumes correctly |
| **R-10 (new)** | Ownership-ambiguous slot (W-7 orphan) presented to release handler | Handler does not target orphan slots (release is appointment-keyed, not slot-keyed); if simulated, fail-safe refusal | Handler returns without clearing orphan slot |

Pass/fail for each: documented expected outcome achieved.

---

## 9. Final technical verdict (Correction F-7)

### 9.1 Can STALE-1 safely release a no-show appointment slot with the verified current schema and write paths?

**Technical verdict: CONDITIONAL — viable only under explicit exclusions and enforced write boundary.**

### 9.2 Which conditions are technically enforceable?

- **Runtime:** `FOR UPDATE` row locks, competing-appointment probe, at-most-one durable transition, maintenance-window pause (via configuration), fail-closed behaviour.
- **At migration time:** partial unique index per F-04-APPX; `GRANT`/`REVOKE` role privileges per B-2.

### 9.3 Which conditions depend on operational policy?

- Superuser access restriction.
- Written DBA access policy (B-4).
- Maintenance-window procedure that pauses the no-show release worker before DBA writes.
- Scheduling-service W-7 orphan-risk mitigation (service-layer PR).
- Full module-level audit to confirm no other code paths write `appointments` or `appointment_slots` outside `app_rw`.

### 9.4 Which workflows must be excluded?

- Slots created by W-7 before its `$transaction` commits (narrow orphan window).
- Any slot known to have been touched by direct SQL outside documented windows.
- Slots during active maintenance windows.
- (CMPL-dependent) `completed` appointments whose slots are retained.

### 9.5 Is STALE-2 technically preferable?

**YES.** See §6.2. STALE-2 provides direct runtime ownership proof and reduces reliance on operational policy. Its cost is a schema migration + updates across all `is_booked` writers.

### 9.6 What exact evidence remains before owner approval?

- Module-level audit confirming `app_rw` is the only writer (INSUFFICIENT EVIDENCE — scheduling.service verified only partially).
- B-2 role privileges codified in repository (NOT VERIFIED — infrastructure-as-code artefacts may exist outside this repo).
- Rehearsals R-1 through R-10 completed on disposable PG 18.6 + Prisma 5.20 (NOT PERFORMED).
- PAC-LG-007 backup/restore drill current (NOT VERIFIED).
- Owner approval of all seven decisions (PENDING).

### 9.7 This technical verdict is not an owner approval

CONDITIONAL is a design-safety statement. Owner approval of STALE-1 or STALE-2 remains **PENDING** in §10.

---

## 10. Seven owner decisions — all approval fields blank

Identical to v1.5 §9; omitted here for brevity. Status on every decision: **PENDING OWNER APPROVAL**.

---

## 11. Governance (unchanged)

- Design approval ≠ implementation authorisation.
- F-04-APPX-REC approval ≠ reconciliation exists.
- F-04 audit-design approval ≠ audit implementation exists.
- Migration rehearsal + backup/restore remain outstanding.
- **Stage 2 implementation: NOT AUTHORISED.**
- **PR #4 merge: NOT AUTHORISED.**
- **Gate 4 production adoption: NO-GO.**
- Refund workstream (F-05-03 + sub-decisions, GOV-01/01b/02) held, unchanged.
- Repository is **not production-ready.**

---

## 12. Explicit non-actions

- No application source, Prisma schema, canonical SQL, enum, column, migration, Razorpay configuration, or database state modified.
- No commit, push, merge, reset, stash, clean, or branch switch.
- No database connection; no production credential inspection; no test execution.
- No owner approval field filled.
- v1 through v1.5 **unchanged**.
- No schema change proposed as "already approved"; STALE-2 (Alt-1) remains separately authorised and NOT granted.

---

## 13. Related documents

- [docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK.md) through [V1_5.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_5.md)
- [docs/database/F04_APPX_APPOINTMENT_PARTIAL_UNIQUE_INDEX_OWNER_DECISION_BRIEF.md](docs/database/F04_APPX_APPOINTMENT_PARTIAL_UNIQUE_INDEX_OWNER_DECISION_BRIEF.md)
- [docs/database/F04_APPX_TECHNICAL_CLARIFICATION_ADDENDUM.md](docs/database/F04_APPX_TECHNICAL_CLARIFICATION_ADDENDUM.md)
- [docs/database/OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md)
- [docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md](docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md)
- [docs/database/CORE_CLINIC_FEATURE_PRIORITISATION.md](docs/database/CORE_CLINIC_FEATURE_PRIORITISATION.md)
- [docs/database/DATABASE_MIGRATION_STRATEGY.md](docs/database/DATABASE_MIGRATION_STRATEGY.md)
- [database/migrations/00000000000000_init/README.md](database/migrations/00000000000000_init/README.md)
