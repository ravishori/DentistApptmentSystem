# F-04-APPX — Final Owner Decision Pack v1.2

**Status:** DECISION PACK v1.2 — not an owner approval
**Author:** Claude (independent reconciliation)
**Project authority:** Ravindra Kumar Shori — Business Owner, Database Architect, DBA, Lead Programmer
**Date:** 2026-11-29
**Branch:** `db/r01-r02-prep` at HEAD `eaa948a0f834c1d147f24af17d86b6825599802e`
**Source:** [F04_APPX_FINAL_OWNER_DECISION_PACK_V1_1.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_1.md)
**Preserves unchanged:** v1 ([F04_APPX_FINAL_OWNER_DECISION_PACK.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK.md)) and v1.1 ([F04_APPX_FINAL_OWNER_DECISION_PACK_V1_1.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_1.md)).

Implementation authorisation: **NOT GRANTED.** All approval fields in §7 are **blank**.

Evidence labels: **VERIFIED / CONDITIONAL / NOT IMPLEMENTED / NOT VERIFIED / REQUIRES OWNER DECISION**.

---

## 1. Change log — v1.1 → v1.2

| # | Correction | v1.1 wording | v1.2 correction |
|---|---|---|---|
| C-1 | **Design A vs Design B separated** | Design A and Design B conflated in the executive summary and §3 — Design B fields (`no_show_at`, `slot_released_at`) were referenced as if potentially available under Design A. | §2 and §3 separated. Design A uses **only** existing `appointment_slots.is_booked`; **no `no_show_at` or `slot_released_at` columns are introduced or assumed.** Design B's two new fields are labelled as a separate schema-change authorisation **not granted** by this pack. |
| C-2 | **Partial unique index guarantee** | v1.1 §3.6 implied the index closes the direct-SQL concern. | §4 corrected: the predicate indexes only `scheduled`, `confirmed`, `in_progress`. **A `no_show` row is excluded from the index.** The index does not by itself prevent a direct-SQL insert of a `scheduled` row against a slot still held by an unreleased `no_show`. The combined invariant depends on the service-layer atomic claim plus operational DBA access control. |
| C-3 | **PostgreSQL concurrency explanation** | v1.1 §4 asserted "no genuine race" but did not enumerate exactly which transaction patterns were covered and which were not. | §5 enumerates five distinct patterns with their actual locking/MVCC semantics, labels claims that require disposable-DB verification, and withdraws any claim that inserting a new appointment "locks" an existing excluded row or that the partial index "conflicts with" a row outside its predicate. |
| C-4 | **Terminal-transition audit coverage** | v1.1 §6 described HTTP-interceptor coverage but implied all terminal transitions are audited. | §6 corrected: AuditInterceptor is **globally registered via `APP_INTERCEPTOR`** ([apps/api/src/app.module.ts:106](apps/api/src/app.module.ts:106)), so HTTP mutating routes are covered **after** handler resolution — but the audit write is **outside** the service transaction, and internal / background state changes have **no audit coverage today**. Explicit evidence labels applied per path. |
| C-5 | **No-show state-transition table** | v1.1 had a lifecycle matrix but did not cover idempotent release, repeated release attempts, or the ambiguity in `is_booked` semantics. | §7 adds a step-by-step table and records the `is_booked`-overloading question as an **unresolved design issue** rather than inventing a schema change. |

No historical owner approval modified. v1 and v1.1 files preserved at the paths above.

---

## 2. Executive summary — six decisions (unchanged list; wording tightened)

| ID | Decision | v1.2 recommendation | Status |
|---|---|---|---|
| **OWN-04** | `appointments.slot_id` cardinality (1:1 vs 1:N) | **1:N** — subject to F-04-APPX-HIST caveat | **PENDING** |
| **F-04-APPX** | DB uniqueness design | **Partial unique index** with predicate `slot_id IS NOT NULL AND status IN ('scheduled','confirmed','in_progress')` | **PENDING** |
| **F-04-APPX-REC** | Reconciliation + repair authority | **Clarification A — manual-only, read-only job** | **PENDING** |
| **F-04-APPX-NS** | No-show invariant and release model | **Option 2-revised + Design A** (no new columns); **Design B** explicitly held as a separately authorised future schema change | **PENDING** |
| **F-04-APPX-CMPL** | Completed status + slot release timing | **No pre-recommendation** — owner policy question | **PENDING** |
| **F-04-APPX-HIST** | Terminal-status retention policy (four sub-decisions H-1…H-4) | **No pre-recommendation** — owner intent determines | **PENDING** |

Governance (binding):
- Design approval ≠ implementation authorisation.
- F-04-APPX-REC approval ≠ reconciliation exists.
- F-04 audit-design approval ≠ audit implementation exists.
- Migration rehearsal + backup/restore remain outstanding.
- Stage 2 implementation **NOT AUTHORISED**. PR #4 merge **NOT AUTHORISED**. Gate 4 production adoption **NO-GO**.

---

## 3. Corrected Design A and Design B definitions (Correction 1)

### 3.1 Design A — reuse existing `is_booked` as the release marker

- Classification writes `appointments.status = 'no_show'` only.
- `appointment_slots.is_booked` **remains `true`** during the grace period.
- Release is a **separate operation** — either manual (via staff action per F-04-07 provision 2) or automatic (via the F-04-07 Option C scheduler, where enabled). Either operation updates `appointment_slots.is_booked = false` inside its own `$transaction` with an in-transaction `tx.auditLog.create` row.
- **No `no_show_at` column. No `slot_released_at` column. No `occupancy` enum.** Design A uses **only** fields that already exist in the current schema ([schema.prisma AppointmentSlot L546](database/schema.prisma:546)).
- Idempotency and concurrency guarantees for the release handler are **design requirements** (§7), not features that exist today.

### 3.2 Design B — add release-trace fields (SEPARATE SCHEMA-CHANGE AUTHORISATION; NOT granted here)

- Adds two nullable columns to `appointments`:
  - `no_show_at Timestamptz(6)?` — written at classification.
  - `slot_released_at Timestamptz(6)?` — written when the slot is released.
- Enables deterministic grace-period queries, richer reporting, and a crisper audit surface than Design A.
- Requires a separate schema-change authorisation (new migration). **NOT AUTHORISED by this pack.**
- May be approved later if Design A's dependence on `is_booked` as the release marker proves insufficient operationally.

### 3.3 Design C — new `occupancy` enum on slot (NOT AUTHORISED)

- Replaces `is_booked boolean` with an enum (`free | booked | holding_no_show`). More expressive; invasive migration. NOT AUTHORISED.

---

## 4. Partial unique index — exact guarantee and limitation (Correction 2)

### 4.1 Predicate (proposed; not applied)

```sql
CREATE UNIQUE INDEX CONCURRENTLY appointments_slot_id_active_uniq
    ON appointments(slot_id)
 WHERE slot_id IS NOT NULL
   AND status IN ('scheduled','confirmed','in_progress');
```

### 4.2 Exact guarantee

- **The index guarantees:** at most one row in `appointments` per `(slot_id)` **among rows whose status is in** `{scheduled, confirmed, in_progress}` **and whose `slot_id` is non-NULL**.
- An INSERT or UPDATE that would produce a second row in that set fails with a `P2002` (unique violation).

### 4.3 Exact limitations

- A `no_show` row is **excluded from the index** (predicate does not match). The index does not block an INSERT of a `scheduled` row on the same `slot_id` while a `no_show` row sits there with `is_booked=true`.
- A `completed`, `cancelled`, `rescheduled` row with `slot_id` NULL (per current application behaviour) is excluded.
- A `completed` row with `slot_id` retained is excluded by status.
- A direct-SQL insert that bypasses the service-layer atomic claim on `appointment_slots` can introduce an active row on a slot still held by an unreleased `no_show` or `completed` appointment.

### 4.4 Composite invariant

The combined "one active booking per occupied slot" invariant is produced by **three cooperating controls**, not by the index alone:

1. **DB-level partial unique index** — blocks duplicate active rows per `slot_id` **within indexed statuses**.
2. **Service-layer atomic claim** ([appointments.service.ts:150](apps/api/src/modules/appointments/appointments.service.ts:150)) — `updateMany WHERE isBooked=false`; `count===1` or abort. Protects application booking paths against any excluded-status hold.
3. **Operational controls** — DBA access restrictions, database-role separation, access reviews, and database-level auditing (triggers or extension `pgaudit` — neither currently configured). These mitigate direct-SQL bypass but **are not equivalent to a database constraint**.

### 4.5 Correction withdrawn

v1 and v1.1 implied the index closes the direct-SQL concern. v1.2 withdraws that. The index closes it only for indexed statuses; for excluded statuses (`no_show`, `completed`, terminal NULL-slot rows), the atomic claim and operational controls are the only safeguards.

---

## 5. Accurate transaction and concurrency explanation (Correction 3)

Five distinct patterns, each with its own semantics. Repository evidence is limited to source inspection; claims requiring disposable-DB verification are labelled.

### 5.1 Pattern P-1 — Application booking: conditional UPDATE

Query shape: `UPDATE appointment_slots SET is_booked=true WHERE id=:slot AND is_booked=false AND is_blocked=false`.

Properties:
- Row lock acquired on the `appointment_slots` row at UPDATE time (READ COMMITTED).
- Returns affected-row count; service checks `count===1` and aborts otherwise ([appointments.service.ts:150](apps/api/src/modules/appointments/appointments.service.ts:150)).
- Two concurrent sessions attempting the same UPDATE — one wins, the other sees `count===0` and aborts cleanly. **VERIFIED** by source and by existing [m7-concurrency.int.spec.ts](apps/api/src/modules/appointments/m7-concurrency.int.spec.ts).

### 5.2 Pattern P-2 — Appointment INSERT within the same `$transaction` as P-1

- The same `$transaction` block then inserts into `appointments` with the claimed `slot_id` and `status='scheduled'`.
- Pre-commit state is invisible to concurrent sessions (MVCC READ COMMITTED).
- At commit, the partial unique index enforces uniqueness among active-status rows.
- **No race** between P-1-winner and the subsequent INSERT: P-1-loser has already seen `count===0` and aborted before reaching the INSERT.

### 5.3 Pattern P-3 — Partial unique index enforcement for indexed statuses

- A direct `INSERT INTO appointments (slot_id, status, …) VALUES (:slot, 'scheduled', …)` on a `slot_id` that already has a `scheduled`/`confirmed`/`in_progress` row **fails** with a unique-violation error (`P2002`).
- The index catches duplicates **inside** the indexed status set, regardless of whether the first row was written by the application or by direct SQL.
- **The index does not prevent** a `scheduled` INSERT on a `slot_id` whose only existing row is in an **excluded** status (`no_show`, `completed`, or NULL-slot terminal rows).

### 5.4 Pattern P-4 — Direct-SQL insertion bypassing the application

- A DBA session executing `INSERT INTO appointments (slot_id, status, …) VALUES (…)` does **not** run the service-layer atomic claim on `appointment_slots`.
- If the target `slot_id` has an existing `no_show` row with `is_booked=true` on the slot, the direct INSERT satisfies the partial unique index (nothing indexed for that `slot_id` yet) and succeeds.
- The result is a double-active invariant violation that neither the index nor the atomic claim catches, because neither participated in the transaction.
- Mitigations: DBA access review, restricted credentials, DB-level trigger (not approved), `pgaudit` (not approved).
- **NOT VERIFIED** on a disposable DB; this is a direct read of the existing constraint surface.

### 5.5 Pattern P-5 — Concurrent attempts using P-1 against the same slot

- Both sessions issue the P-1 conditional UPDATE. PostgreSQL row-locks the target `appointment_slots` row. The first session acquires the lock, performs the UPDATE, commits (or waits to commit).
- The second session blocks on the row lock until the first commits or rolls back. After commit, the second session's WHERE clause fails (`is_booked=true`), `count===0`, abort.
- This is the standard happy-path concurrency behaviour; confirmed by existing test coverage.

### 5.6 Claims withdrawn

- v1 and v1.1 claim that "inserting a new appointment automatically locks the no-show row" — **withdrawn.** The partial unique index does not lock an excluded row; it simply does not see it.
- v1 and v1.1 claim the partial index "conflicts with" rows outside its predicate — **withdrawn.** By definition, rows outside the predicate are not in the index.

### 5.7 Claims requiring disposable-DB verification

- Prisma 5.20's auto-detection of `CREATE INDEX CONCURRENTLY` running outside the migration transaction block (documented; **NOT VERIFIED** in this repo until rehearsal).
- The exact locking behaviour of `UPDATE appointment_slots SET is_booked=…` against a long-running read is PG-version dependent and should be rehearsed.

---

## 6. Verified audit-path coverage matrix (Correction 4)

### 6.1 How audit is wired today

- [AuditInterceptor](apps/api/src/common/interceptors/audit.interceptor.ts) registered globally via `APP_INTERCEPTOR` at [apps/api/src/app.module.ts:106](apps/api/src/app.module.ts:106).
- Fires on every `POST`/`PUT`/`PATCH`/`DELETE` HTTP request after the handler resolves.
- Writes `audit_logs` via `this.prisma.auditLog.create` — **outside** any service `$transaction`.
- `meta` stores the HTTP endpoint, status code, duration, request id. Body is sanitised and stored in `newData`.
- `entityType` is derived from URL (first path segment after version); `entityId` is UUID if present in the second segment.

### 6.2 Appointment-controller routes with HTTP audit coverage (VERIFIED)

[apps/api/src/modules/appointments/appointments.controller.ts](apps/api/src/modules/appointments/appointments.controller.ts):
- `POST /slots/generate` — L65
- `PATCH /slots/:slotId/block` — L75
- `PATCH /slots/:slotId/unblock` — L86
- `POST /` (book) — L138
- `PATCH /:id/status` (cancel, confirm, start, complete, no-show) — L153
- `POST /:id/reschedule` — L168

### 6.3 Coverage matrix per terminal transition

| Transition | HTTP route | Audit label |
|---|---|---|
| `scheduled → confirmed` via UI | `PATCH /:id/status` | **CONDITIONAL on HTTP request path** — HTTP interceptor writes a row with `meta.endpoint='/v1/appointments/:id/status'`, `action='update'`, `entityType='appointments'`. Not in-transaction. |
| `scheduled → cancelled` via UI | same | **CONDITIONAL on HTTP request path** |
| `scheduled → no_show` via UI | same | **CONDITIONAL on HTTP request path** |
| `scheduled → in_progress` via UI | same | **CONDITIONAL on HTTP request path** |
| `in_progress → completed` via UI | same | **CONDITIONAL on HTTP request path** |
| Reschedule via UI | `POST /:id/reschedule` | **CONDITIONAL on HTTP request path** |
| **Manual slot release (future F-04-07 provision 2)** | n/a — no controller today | **NOT IMPLEMENTED** |
| **Automatic slot release (F-04-07 Option C scheduler)** | n/a — no scheduler today | **NOT IMPLEMENTED** |
| **Reconciliation audit row (F-04-APPX-REC)** | n/a — no job today | **NOT IMPLEMENTED** |
| **Direct-SQL mutation** | bypasses application entirely | **NOT VERIFIED** — no DB-level audit (no `pgaudit`, no trigger) |

### 6.4 Known limitation of the current audit writer

- The audit row commits **outside** the service's `$transaction`. If the service transaction commits and the audit write subsequently fails, the state change is persisted without audit (the interceptor logs a warning but does not retry).
- There is **no event-name discrimination** today (`refund.processed` vs `refund.failed` vs `release.no_show.automatic` vs `release.no_show.manual` all collapse to `action='update'` with the endpoint in `meta`).
- For in-transaction audit writes (reconciliation job, future release handlers, future refund ledger), the Stage 2 PR must use `tx.auditLog.create` inside the `$transaction` and set `meta.event_name` discriminators. **This is a design requirement, not an implemented feature.**

### 6.5 No schema change authorised

- No AuditAction enum values added (F-04 enum expansion remains separate and design-only).
- No columns added.

---

## 7. No-show state-transition table (Correction 5)

### 7.1 Design A step-by-step

| Step | Event | `appointments.status` | `appointments.slot_id` | `appointment_slots.is_booked` | HTTP audit? | Required property |
|---|---|---|---|---|---|---|
| 1 | Booking succeeds | `scheduled` | set | `true` | **CONDITIONAL on HTTP request path** (POST /appointments) | Atomic claim P-1 enforces single occupancy; unique index enforces single active row per slot |
| 2 | No-show classification | `no_show` | retained | **still `true`** | **CONDITIONAL on HTTP request path** (PATCH /appointments/:id/status) | Row excluded from partial unique index; `is_booked=true` = unreleased hold |
| 3 | Grace-period hold in progress | `no_show` | retained | `true` | — | No state change; policy-driven duration |
| 4 | Manual release (F-04-07 provision 2) | `no_show` | retained | `false` after release | **NOT IMPLEMENTED** — would require new controller + service writing `tx.auditLog.create` inside its `$transaction` | Design requirement: idempotent; concurrency-safe |
| 4′ | Automatic release (F-04-07 provisions 3–4) | `no_show` | retained | `false` after release | **NOT IMPLEMENTED** — scheduler not present | Design requirement: eligibility-check driven; per-clinic grace period; audit row |
| 5 | Repeated release attempt on already-released slot | unchanged | unchanged | `false` (no-op) | **DESIGN REQUIREMENT** — handler must be idempotent; a second attempt must neither error nor duplicate audit rows | Idempotency expressed in handler, not in schema |
| 6 | Subsequent booking on now-free slot | NEW row `scheduled` | new row's slot_id | `true` (from new booking's P-1) | **CONDITIONAL on HTTP request path** | Partial unique index allows: previous no_show row excluded, new scheduled row within predicate; atomic claim P-1 ensured single transition |

### 7.2 Overloaded `is_booked` semantics — unresolved design issue (NOT a decision applied here)

In Design A, `appointment_slots.is_booked` carries **two distinct meanings**:
- "This slot is currently assigned to an active (`scheduled`/`confirmed`/`in_progress`) appointment", OR
- "This slot is currently held by an unreleased `no_show` appointment", OR
- (if CMPL = A) "This slot is currently held by a `completed` appointment whose status has not released the flag".

The three cases are not distinguishable from `is_booked` alone — they require consulting the linked appointment's `status`. For reporting, scheduler eligibility checks (F-04-07 provision 4), and operator tools, Design A's semantics may be sufficient (join on the appointment row) or may be insufficient (owner judgment — depends on operator UX and performance).

**This is recorded as an unresolved design issue.** It does not propose a schema change. If the owner judges `is_booked` overloading insufficient, Design B (adding `no_show_at`, `slot_released_at`) becomes the vehicle to resolve it — under its own separate schema-change authorisation.

### 7.3 Idempotency and concurrency — design requirements (not yet implemented)

- The release handler (manual or automatic) must: fetch the appointment row + slot row inside a `$transaction`; verify the appointment is still `no_show`; if the slot is already `is_booked=false`, no-op; otherwise set `is_booked=false` and write `tx.auditLog.create`. A `P2002` or other conflict path must be mapped to a safe 200 (idempotent) or 409 (conflict with fresh state).
- **No release-handler code exists today.** This is a Stage 2 design item.

---

## 8. Six owner decisions (approval fields blank)

### 8.1 OWN-04 — cardinality

- Options: 1:1 / **1:N** (recommended, subject to HIST caveat §6 of v1.1)
- Selected: ______  Approved by: ______  Date: ______

### 8.2 F-04-APPX — DB uniqueness design

- Options: **Partial unique index** (recommended) / Straight UNIQUE / Trigger / Keep current
- Selected: ______  Approved by: ______  Date: ______

### 8.3 F-04-APPX-REC — reconciliation + repair

- Options: **Clarification A** (recommended) / B / C
- Selected: ______  Approved by: ______  Date: ______

### 8.4 F-04-APPX-NS — no-show invariant (v1.2)

- Options:
  - 1 — widen predicate to include `no_show` (NOT RECOMMENDED — conflicts with F-04-07 provisions 1, 3, 4)
  - **2-revised — release as a separate event using Design A** (recommended)
  - 2-revised + **Design B** (release-trace fields; requires separate schema-change authorisation; NOT granted by this pack)
  - 3 — trigger-based
  - 4 — accept gap, delegate to F-04-07 automation
- Selected: ______  Design sub-choice (A / B / C): ______  Approved by: ______  Date: ______

### 8.5 F-04-APPX-CMPL — completed status + slot release

- Options: A keep current / B release on completion / C close-out API / D clock-aware
- **No pre-recommendation.**
- Selected: ______  Approved by: ______  Date: ______

### 8.6 F-04-APPX-HIST — terminal-status retention

- Sub-decisions H-1 (slot_id retention), H-2 (historic_slot_id column — requires separate schema-change authorisation), H-3 (sufficiency of rescheduled_from_id), H-4 (audit_logs requirement)
- Selected H-1: ______  H-2: ______  H-3: ______  H-4: ______
- Approved by: ______  Date: ______

---

## 9. Implementation dependencies and operational controls

### 9.1 Hard prerequisites (before any Stage 2 execution PR)

1. OWN-04 approved.
2. F-04-APPX approved with final predicate.
3. F-04-APPX-REC clarified.
4. F-04-APPX-NS approved (option + design sub-choice).
5. F-04-APPX-CMPL approved.
6. F-04-APPX-HIST approved (H-1…H-4).
7. If NS Design B or HIST H-2 chosen: separate schema-change authorisation.
8. Pre-flight read-only duplicate check returns zero rows.
9. Disposable PG 18.6 + Prisma 5.20 rehearsal confirms `migrate deploy` handles `CREATE INDEX CONCURRENTLY` outside the transaction block.
10. Migration file contains **only** the single `CONCURRENTLY` statement.
11. Service-layer changes (NS release handler + any CMPL / HIST changes) land in a separate preceding PR.
12. In-transaction audit writes use `tx.auditLog.create` with `meta.event_name` discriminators.
13. Three-stage DBA + owner + ops sign-off recorded.
14. Backup / restore drill current (PAC-LG-007).

### 9.2 Operational controls (to be approved separately)

- DBA credential separation: only owner-approved operators have write access to `appointments` and `appointment_slots`.
- Access review schedule: documented in migration-strategy follow-on.
- Database-level auditing: `pgaudit` or trigger-based audit NOT authorised by this pack.
- CI pipeline for migrations: `.github/workflows/` does not exist; adding one is a **separate** owner concern.

---

## 10. Explicit non-authorisation and production NO-GO (unchanged)

- No application source, Prisma schema, canonical SQL, enum, column, migration, Razorpay configuration, or database state modified by this pack.
- No commit, push, merge, reset, stash, clean, branch switch.
- No database connection; no production credential inspection; no test execution.
- No owner approval field filled.
- Historical owner approvals (F-04-06, F-04-07, F-05-02, F-05-03 + sub-decisions, F-02, F-04, F-05-03e, F-05-03f) unchanged.
- v1 and v1.1 packs **unchanged**.
- **Stage 2 implementation: NOT AUTHORISED.**
- **PR #4 merge: NOT AUTHORISED.**
- **Gate 4 production adoption: NO-GO.**
- Refund workstream (F-05-03 + children, GOV-01/01b/02) held, unchanged.
- Repository is **not production-ready**.

---

## 11. Related documents

- [docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK.md) (v1 historical)
- [docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_1.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_1.md) (v1.1 historical)
- [docs/database/F04_APPX_APPOINTMENT_PARTIAL_UNIQUE_INDEX_OWNER_DECISION_BRIEF.md](docs/database/F04_APPX_APPOINTMENT_PARTIAL_UNIQUE_INDEX_OWNER_DECISION_BRIEF.md)
- [docs/database/F04_APPX_TECHNICAL_CLARIFICATION_ADDENDUM.md](docs/database/F04_APPX_TECHNICAL_CLARIFICATION_ADDENDUM.md)
- [docs/database/OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md)
- [docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md](docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md)
- [docs/database/CORE_CLINIC_FEATURE_PRIORITISATION.md](docs/database/CORE_CLINIC_FEATURE_PRIORITISATION.md)
- [docs/database/DATABASE_MIGRATION_STRATEGY.md](docs/database/DATABASE_MIGRATION_STRATEGY.md)
- [database/migrations/00000000000000_init/README.md](database/migrations/00000000000000_init/README.md)
