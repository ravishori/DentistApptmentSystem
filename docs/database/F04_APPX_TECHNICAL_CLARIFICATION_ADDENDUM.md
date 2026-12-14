# F-04-APPX — Technical Clarification Addendum

**Status:** TECHNICAL ADDENDUM — not an owner approval
**Author:** Claude (independent read-only verification)
**Project authority:** Ravindra Kumar Shori — Business Owner, Database Architect, DBA, Lead Programmer
**Date:** 2026-11-29
**Branch:** `db/r01-r02-prep` at HEAD `eaa948a0f834c1d147f24af17d86b6825599802e`
**Companion to:** [F04_APPX_APPOINTMENT_PARTIAL_UNIQUE_INDEX_OWNER_DECISION_BRIEF.md](docs/database/F04_APPX_APPOINTMENT_PARTIAL_UNIQUE_INDEX_OWNER_DECISION_BRIEF.md)

Evidence labels: VERIFIED / PARTIALLY VERIFIED / NOT VERIFIED / CONTRADICTED / REQUIRES OWNER DECISION.
Implementation authorisation: **NOT GRANTED.** This addendum changes no historical owner decision.

---

## 1. Executive summary

Three investigations against the actual repository state surface **three material corrections** to the F-04-APPX owner decision brief:

- **Inv-1 (CRITICAL).** The current service layer does **not** release `is_booked` on `no_show` transitions. Under the proposed partial unique index predicate, a `no_show` row is excluded from the index while `is_booked` remains `true` on the slot. The index therefore **does not** fully enforce "one active booking per slot" at the DB level for the `no_show` lifecycle state; it defends only against status values `('scheduled','confirmed','in_progress')`. A supplementary safeguard is required, and this interacts with F-04-07 Option C's configurable automation. **Requires owner decision F-04-APPX-NS.**
- **Inv-2 (LOW — confirms design-brief wording).** `AuditLog.meta` field name is correct; the existing audit writer uses `prisma.auditLog.create` and `AuditAction.update`. `entityType` is a plain `String`, so `'appointment_slots'` is valid. No schema change required for reconciliation audit rows. One **convention correction**: for in-transaction audit writes, use `tx.auditLog.create` (not `this.prisma.auditLog.create`) so the audit row rolls back with the state change.
- **Inv-3 (MEDIUM).** The repository runs **Prisma 5.20** with `prisma migrate deploy` as the sole deploy command. Prisma ≥5.9 auto-detects top-level `CREATE INDEX CONCURRENTLY`/`DROP INDEX CONCURRENTLY`/`REINDEX CONCURRENTLY` and executes them **outside a transaction**, so `migrate deploy` is technically capable. **However**, no `.github/workflows/` directory exists — there is no CI pipeline gating this behaviour, and the Prisma auto-detection must be verified on a disposable DB running the exact pinned version. The migration file must contain **only** the single `CONCURRENTLY` statement. These are additional procedural constraints, not blockers.

The F-04-APPX decision brief's technical direction stands. Three amendments are required (§7).

---

## 2. Evidence inspected

| Area | File | Lines |
|---|---|---|
| Appointment status transitions | [apps/api/src/modules/appointments/appointments.service.ts](apps/api/src/modules/appointments/appointments.service.ts) | `assertValidTransition` L367–383; update/cancel path L215–245; reschedule path L253–335 |
| `AppointmentStatus` enum | [apps/api/src/modules/appointments/appointment.entity.ts](apps/api/src/modules/appointments/appointment.entity.ts) | L10 (`NO_SHOW = 'no_show'`) |
| Booking atomic claim | appointments.service.ts | L141 (`notIn: ['cancelled','no_show']`), L150 atomic `updateMany` |
| Audit writer | [apps/api/src/common/interceptors/audit.interceptor.ts](apps/api/src/common/interceptors/audit.interceptor.ts) | L23, L70 (`this.prisma.auditLog.create`) |
| AuditLog schema | [database/schema.prisma](database/schema.prisma) | AuditLog L1251–1269 (`meta Json?` L1262); `AuditAction` enum L245–255 |
| Prisma version | [apps/api/package.json](apps/api/package.json) | `"prisma": "^5.20.0"`, `"@prisma/client": "^5.20.0"` |
| Migration deploy script | apps/api/package.json | `"db:migrate": "prisma migrate deploy --schema=../../database/schema.prisma"` |
| Migration folder | [database/migrations/](database/migrations/) | Only `00000000000000_init/` present; `migration_lock.toml` |
| Migration policy | [database/migrations/00000000000000_init/README.md](database/migrations/00000000000000_init/README.md) | L11–L13, L62, L124, L198–L203, L210, L223 |
| CI workflows | `.github/workflows/` | **Not present** — directory does not exist |
| Existing tests (not executed) | `m7-booking.spec.ts`, `m7-concurrency.int.spec.ts`, `slots-manage.*spec.ts`, `appointments-slot-routes.http.spec.ts`, `reminder-dedupe.int.spec.ts` | referenced |

Repository state: branch `db/r01-r02-prep`, HEAD `eaa948a0`. `git status --short` shows only pre-existing untracked paths.

---

## 3. Investigation 1 — No-show, slot occupancy, and the partial unique index

### 3.1 Verified facts

**Appointment-status transition matrix** (VERIFIED, [appointments.service.ts:371–380](apps/api/src/modules/appointments/appointments.service.ts:371)):

| From | Permitted To |
|---|---|
| `scheduled` | `confirmed`, `cancelled`, `no_show`, `in_progress` |
| `confirmed` | `in_progress`, `cancelled`, `no_show` |
| `in_progress` | `completed`, `cancelled` |
| `completed` | — |
| `cancelled` | — |
| `no_show` | — |
| `rescheduled` | — |

Four statuses are terminal from the state-machine perspective: `completed`, `cancelled`, `no_show`, `rescheduled`.

**`is_booked` release behaviour on status changes** (VERIFIED, [appointments.service.ts](apps/api/src/modules/appointments/appointments.service.ts)):

| Transition | Code path | `is_booked` on slot? | `slot_id` on appointment? |
|---|---|---|---|
| `scheduled → cancelled` | L215–245; `data.slot = { disconnect: true }` + `tx.appointmentSlot.update({ data: { isBooked: false } })` at L234 | **false** (released) | **NULL** (detached) |
| `confirmed → cancelled` | same | **false** | **NULL** |
| `in_progress → cancelled` | same | **false** | **NULL** |
| `in_progress → completed` | status-only update path | **unchanged** (remains `true`) | unchanged |
| `scheduled → confirmed` | status-only | unchanged | unchanged |
| `scheduled → in_progress` | status-only | unchanged | unchanged |
| **`scheduled → no_show`** | status-only; **no `is_booked` write** | **true (NOT RELEASED)** | **retained** |
| **`confirmed → no_show`** | status-only; **no `is_booked` write** | **true (NOT RELEASED)** | **retained** |
| reschedule (via `reschedule()` method) | L286–335; old row `status='rescheduled'`, `slotId=null`; old slot `is_booked=false`; new slot claimed | **old slot released; new slot claimed** | **old row NULL; new row set to new slot** |

Additionally: booking atomic-claim query at [appointments.service.ts:141](apps/api/src/modules/appointments/appointments.service.ts:141) explicitly **ignores** both `cancelled` and `no_show` when determining active-booking count for a patient (`status: { notIn: ['cancelled', 'no_show'] }`). So the service treats `no_show` as already "done" from a booking-authority view, even though it has **not** released the slot.

Note: the cancel path at L220 and reschedule at ~L295 explicitly set `slotId = null` on the retired row. The code comment there — `"appointments.slot_id is UNIQUE: detach so the freed slot can be booked again"` — confirms that the **current Prisma schema state treats `slot_id` as `@unique`** (consistent with the OWN-04 "1:1 Prisma / 1:N SQL" mismatch documented in the decision brief).

### 3.2 The scenario the task brief named

> *"An appointment is classified as `no_show`, but the slot has not yet been released. The appointment row is excluded from the proposed partial unique index, while `is_booked` may remain true."*

This is the **standard outcome** of the current code, not an edge case. Every `no_show` transition today leaves `is_booked=true` on the slot.

Under the proposed partial unique index predicate `slot_id IS NOT NULL AND status IN ('scheduled','confirmed','in_progress')`:

| Question | Answer |
|---|---|
| Is the `no_show` row excluded from the index? | **YES** — `no_show` not in predicate statuses |
| Could another active appointment with the same `slot_id` be inserted at the DB level? | **YES** — the index does not cover `no_show` rows, so a new row with status `scheduled` on the same `slot_id` satisfies the unique predicate |
| Is normal application booking blocked by the atomic claim? | **YES** — `updateMany WHERE isBooked=false` returns `count=0` because `is_booked` is still `true` from the no-show row |
| Does the index still provide DB-level protection against double-active bookings? | **PARTIAL** — it enforces uniqueness only among `('scheduled','confirmed','in_progress')` rows. For the `no_show` state, **the atomic claim on `is_booked` is the only safeguard** |

### 3.3 Risk characterisation

- **Through the application:** safe. The atomic claim on `is_booked` blocks the second booking.
- **Direct SQL insert** (DBA tool, data-repair script, an operational query bypassing the service layer): the partial unique index would permit the row; the service-level atomic claim is not in the SQL path. **The intended "one active booking per slot" invariant is not enforced at the DB layer for the `no_show` lifecycle state.**
- **F-04-07 Option C interaction:** the approved configurable policy includes optional automation that **may** release the slot on `no_show`. If a clinic has automation **enabled**, `is_booked` is released by the automation; if **disabled**, the gap above persists until manual release.

### 3.4 Options to close the gap

| Option | Mechanism | Trade-off |
|---|---|---|
| **1 — Tighten predicate to include `no_show`** | `WHERE slot_id IS NOT NULL AND status IN ('scheduled','confirmed','in_progress','no_show')` | Blocks any rebooking of the same slot while the `no_show` row exists. Breaks the current "no_show is treated as freed" conceptual model and conflicts with F-04-07 Option C's configurable grace-period semantics. |
| **2 — Service-layer invariant: always release `is_booked` on `no_show`** | Modify `appointments.service.ts` status-update path so transitioning to `no_show` also writes `is_booked=false` inside the same `$transaction` | Simple, consistent with F-04-06; **does not solve the direct-SQL bypass** (no DB-level enforcement); subject to F-04-07's "configurable grace period" — may violate operator expectation if the policy says "hold the slot during the grace period". |
| **3 — Status + is_booked composite constraint** | Partial unique index on `(slot_id)` with predicate `(slot_id IS NOT NULL AND is_booked_for_slot) OR status IN (…)` — not expressible without a computed view; would need a trigger | Stronger DB-level enforcement but requires a trigger, adds schema complexity. |
| **4 — Accept current limitation and document it** | Treat Option 1's predicate as "good enough" and rely on the atomic claim + F-04-07 policy to cover the `no_show` gap | Honest. Does not close the direct-SQL hole. |

**No option is approved here.** Each requires owner decision.

### 3.5 Requires owner decision — **F-04-APPX-NS**

> **F-04-APPX-NS — No-show predicate and slot-release policy at index-landing**
>
> - Selected option: ______ (1 / 2 / 3 / 4 / other)
> - Decision status: **PENDING OWNER APPROVAL**
> - Approved by: ______ Date: ______
> - Interaction with F-04-07 Option C: owner must state whether `no_show` always releases `is_booked` or does so only under the automation policy. The two are not independent.
> - Does **not** modify F-04-06 or F-04-07.

### 3.6 Does F-04-APPX need redesign?

Not in its uniqueness-key form — the chosen key `(slot_id)` and the active-status predicate remain the right first layer of defence. The **predicate value** and the **companion service-layer or F-04-07 behaviour** need the owner clarification above.

---

## 4. Investigation 2 — AuditLog compatibility

### 4.1 Verified facts

From [schema.prisma:1251–1269](database/schema.prisma:1251) and [audit.interceptor.ts:52–87](apps/api/src/common/interceptors/audit.interceptor.ts:52):

| Field (Prisma name) | DB column | Type | Nullable | Notes |
|---|---|---|---|---|
| `id` | `id` | BigInt | PK | autoincrement |
| `clinicId` | `clinic_id` | UUID | yes | tenant marker |
| `userId` | `user_id` | UUID | yes | NULL for system actions |
| `action` | `action` | `AuditAction` enum | no | `create\|update\|delete\|login\|logout\|payment\|export` |
| `entityType` | `entity_type` | String | no | free-form string |
| `entityId` | `entity_id` | UUID | yes | |
| `oldData` | `old_data` | Json | yes | |
| `newData` | `new_data` | Json | yes | |
| `ipAddress` | `ip_address` | String | yes | |
| `userAgent` | `user_agent` | String | yes | |
| **`meta`** | `meta` | Json | yes | **Prisma field is `meta`, not `metadata`** |
| `occurredAt` | `occurred_at` | Timestamptz(6) | default(now) | |

**Existing convention** (from the AuditInterceptor): `this.prisma.auditLog.create({ data: { userId, clinicId, action, entityType, entityId, newData, ipAddress, userAgent, meta: { … } } })`. `AuditAction` is imported from `@prisma/client`.

### 4.2 Compatibility of the proposed reconciliation audit row

The decision brief proposed:
> `action='update'`, `entityType='appointment_slots'`, `meta.event_name='reconcile.appointment_slots'`, `meta.job_run_id`, `meta.discrepancy_class`.

| Proposed | Status | Evidence |
|---|---|---|
| `action='update'` | VALID | `AuditAction` enum includes `update`; used by the existing interceptor for PATCH/PUT |
| `entityType='appointment_slots'` | VALID | Column is a free-form String, no enum; precedent in interceptor uses URL path segments (`patients`, etc.) |
| `meta.event_name`, `meta.job_run_id`, `meta.discrepancy_class` | VALID | `meta` is `Json?`; arbitrary JSON content accepted |
| Audit written **inside** the same transaction as the state change | **CONVENTION CORRECTION** | The existing interceptor uses `this.prisma.auditLog.create` **outside** a transaction. For in-transaction writes, use `tx.auditLog.create({ data: … })` so rollback is atomic with the state change. This is a usage-pattern correction, not a schema change. |

### 4.3 Corrections required to the decision brief

- **No schema change required.** Field names and enum coverage are sufficient today.
- **One wording correction:** in [F04_APPX_APPOINTMENT_PARTIAL_UNIQUE_INDEX_OWNER_DECISION_BRIEF.md §5.5 and §13.2](docs/database/F04_APPX_APPOINTMENT_PARTIAL_UNIQUE_INDEX_OWNER_DECISION_BRIEF.md), audit-write code examples must use `tx.auditLog.create` inside the reconciliation job's `$transaction`, not `prisma.auditLog.create`. See §7 amendment (A-2).

### 4.4 What is NOT authorised by this addendum

- No AuditAction enum values added (F-04 enum-expansion remains a separate future migration).
- No columns added.
- No audit-writer refactor.

---

## 5. Investigation 3 — Prisma migration + `CREATE INDEX CONCURRENTLY`

### 5.1 Verified facts

| Element | Observed value | Evidence |
|---|---|---|
| Prisma CLI version pin | `^5.20.0` | [apps/api/package.json](apps/api/package.json) |
| Prisma client version | `^5.20.0` | same |
| Migration deploy command | `prisma migrate deploy --schema=../../database/schema.prisma` | apps/api/package.json `db:migrate` script |
| Migration folder | `database/migrations/00000000000000_init/` only | [database/migrations/](database/migrations/) |
| `migration_lock.toml` | present | database/migrations/migration_lock.toml |
| CI workflows | **not present** | `.github/workflows/` directory does not exist |
| Baseline-adoption model | `prisma migrate resolve --applied` on `dentalease_db` | [migrations/00000000000000_init/README.md:62, L124, L184](database/migrations/00000000000000_init/README.md:62) |
| Production policy | "Do NOT run `migrate deploy` on production; `migrate resolve --applied` is the only command needed." | README L184 |

### 5.2 PostgreSQL behaviour

`CREATE INDEX CONCURRENTLY` **cannot** run inside a transaction block (PG error 25001). `prisma migrate deploy` historically wrapped each migration file in a single `BEGIN`/`COMMIT`, which would cause this error.

### 5.3 Prisma 5.9+ auto-detection (PARTIALLY VERIFIED — needs confirmation on disposable DB)

Per Prisma's documented behaviour in 5.9 and later, `prisma migrate deploy` detects top-level `CREATE INDEX CONCURRENTLY`, `DROP INDEX CONCURRENTLY`, and `REINDEX CONCURRENTLY` statements and runs them **outside** the transaction wrapping the rest of the migration file. The repository's pinned Prisma 5.20 is within this range, so `migrate deploy` should support the proposed statement **when the migration file contains only that statement**.

- **VERIFIED:** Prisma version is 5.20.
- **PARTIALLY VERIFIED:** Prisma's auto-detection exists per documentation; behaviour must be confirmed on a disposable PG 18.6 + Prisma 5.20 cluster before relying on it for production.
- **NOT VERIFIED without disposable-DB validation:** the exact behaviour when the migration file contains **additional statements** alongside the concurrent-index creation.

### 5.4 Required migration procedure

For the F-04-APPX migration to execute safely through the existing deploy path:

1. Place the single `CREATE UNIQUE INDEX CONCURRENTLY appointments_slot_id_active_uniq …` statement in **its own** migration folder with **no other DDL**. If data reconciliation or ALTER TABLE statements are needed, they ride in a **separate preceding** migration folder.
2. The migration folder contains:
   - `migration.sql` — the single concurrent-index statement.
   - `rollback.sql` — `DROP INDEX IF EXISTS appointments_slot_id_active_uniq;` (safe inside a transaction; no CONCURRENTLY needed on rollback at this table size, but see Option §5.5).
   - `README.md` — folder-local gate with `INTENDED-CHANGES-ALLOWLIST` per the three-stage policy in `00000000000000_init/README.md` §"Future migration-generation policy".
3. On a disposable PG 18.6 cluster with Prisma 5.20 installed:
   - `createdb` + `prisma migrate deploy` (verify no "transaction block" error).
   - Re-run `prisma migrate diff --from-url=<disposable> --to-schema-datamodel=…` and confirm no new drift introduced.
   - Capture `EXPLAIN` output for a representative active-booking lookup to confirm index usage.
4. Production procedure (owner-approved window):
   - **Pre-flight read-only duplicate check** returns 0 rows.
   - Current backup verified.
   - Execute `prisma migrate deploy` during the approved window.
   - Monitor `pg_stat_progress_create_index` until completion.
   - If the operation fails mid-build (leaves an `INVALID` index entry in `pg_index`), the next run must drop the invalid index before retrying: `DROP INDEX IF EXISTS appointments_slot_id_active_uniq;` then re-run.
   - Three-stage sign-off (DBA, owner, ops) recorded.

### 5.5 Rollback and failed concurrent-index recovery

- **Rollback (planned):** `DROP INDEX IF EXISTS appointments_slot_id_active_uniq;` is quick and non-locking at this table's size; does not require `CONCURRENTLY`. If the table grows large enough to require concurrent drop, prefer `DROP INDEX CONCURRENTLY IF EXISTS` in its own migration.
- **Recovery after failed build:** `CREATE INDEX CONCURRENTLY` can leave an index entry marked `indisvalid=false`. The index is unusable but still consumes a small amount of catalog space. Recovery: `DROP INDEX IF EXISTS …` (safe) then re-run the migration after the underlying cause is fixed.

### 5.6 No CI gate today

The repository has **no** `.github/workflows/`. The three-stage review gate (capture → allowlist → review) relies on human review at PR time and on local disposable-DB validation. The absence of CI is a process risk for any future migration, including F-04-APPX. **Not a technical blocker**; an operational control to note.

### 5.7 Required procedure controls (summary)

1. Migration file contains only the single `CREATE UNIQUE INDEX CONCURRENTLY` statement.
2. Disposable PG 18.6 + Prisma 5.20 validation confirms `migrate deploy` behaviour before production.
3. Pre-flight duplicate check.
4. Live backup verified.
5. Monitoring during index build.
6. Failed-build recovery path documented and rehearsed.
7. No CI gate — manual three-stage review substitutes for CI; adding `.github/workflows/` for future migrations is a separate owner concern (see §8).

---

## 6. Confirmed facts, assumptions, unresolved questions

| Class | Statement |
|---|---|
| CONFIRMED | `no_show` transitions do **not** release `is_booked` in current code. |
| CONFIRMED | Cancel path releases `is_booked` and detaches `slot_id` to NULL. |
| CONFIRMED | Reschedule path transitions old row to `rescheduled`, NULLs `slot_id`, releases old slot, atomically claims new slot. |
| CONFIRMED | `AuditLog.meta` is the field name; `AuditAction` enum lacks `reconcile`; reconciliation rows must use `action='update'` with `meta.event_name`. |
| CONFIRMED | Prisma 5.20.0; `prisma migrate deploy` is the deploy command; `.github/workflows/` does not exist. |
| ASSUMPTION — needs disposable-DB validation | Prisma 5.20's auto-detection of `CREATE INDEX CONCURRENTLY` works as documented and runs the statement outside the transaction block. |
| ASSUMPTION | Prisma field names above match canonical SQL snake_case columns; verified against Prisma mapping in schema.prisma. |
| UNRESOLVED | Whether F-04-APPX-NS (Option 1 / 2 / 3 / 4) is the owner's preferred policy. |
| UNRESOLVED | Whether reconciliation audit rows need the `reconcile` enum value added as a follow-up (currently satisfied by `meta.event_name`). |
| UNRESOLVED | Whether CI workflows should be added before F-04-APPX lands. |

---

## 7. Required amendments to the F-04-APPX owner decision brief

**These amendments are proposed, not applied.** The owner decision brief file has **not** been modified by this addendum. Each amendment is to be applied only on the owner's approval of the amendment.

### A-1 — No-show / `is_booked` interaction (critical)

Insert into §9 of the brief:

> *Addendum 2026-11-29 (per F-04-APPX technical clarification Inv-1): the current service layer transitions appointments to `no_show` **without** releasing `is_booked` on the slot. Under the proposed partial unique index predicate, the `no_show` row is excluded from the index while `is_booked` remains `true`. Application booking is still blocked by the atomic claim on `is_booked`, but a direct-SQL INSERT would bypass the partial index check. Owner decision **F-04-APPX-NS** (see Technical Clarification Addendum §3.5) resolves whether to tighten the predicate, modify the service layer to always release on `no_show`, defer to F-04-07 Option C's configurable automation, or accept the gap and document it.*

### A-2 — Audit-write convention (minor)

Insert into §5.5 and §13.2 of the brief:

> *Addendum 2026-11-29 (per F-04-APPX technical clarification Inv-2): in-transaction audit writes must use `tx.auditLog.create({ data: … })` inside the reconciliation `$transaction`, not `this.prisma.auditLog.create`. The field is `meta` (not `metadata`). The existing `AuditInterceptor` at [apps/api/src/common/interceptors/audit.interceptor.ts](apps/api/src/common/interceptors/audit.interceptor.ts) uses the out-of-transaction pattern for HTTP requests; the in-transaction pattern applies to internal reconciliation and refund paths.*

### A-3 — Migration procedure (minor)

Insert into §10 of the brief:

> *Addendum 2026-11-29 (per F-04-APPX technical clarification Inv-3): the migration file must contain **only** the single `CREATE UNIQUE INDEX CONCURRENTLY` statement so that Prisma 5.20's auto-detection runs it outside a transaction block. Disposable PG 18.6 + Prisma 5.20 validation must confirm this behaviour before any production run. No CI workflows exist today; manual three-stage review substitutes. Failed-build recovery requires `DROP INDEX IF EXISTS` before any retry.*

---

## 8. Additional owner decisions surfaced

1. **F-04-APPX-NS** — no-show predicate and slot-release policy at index-landing (see §3.5). **PENDING OWNER APPROVAL.**
2. **Optional** — CI pipeline for migrations. Not a blocker for F-04-APPX, but an owner may wish to add a `.github/workflows/` migration-gating workflow as a separate decision. Not pre-populated here.

No pre-existing owner decision is modified by this addendum.

---

## 9. Updated implementation prerequisite checklist

Prerequisites from the decision brief, augmented:

1. **OWN-04 approved** (1:1 vs 1:N) — unchanged.
2. **F-04-APPX approved** — unchanged.
3. **F-04-APPX-REC approved** — unchanged (reconciliation scope).
4. **F-04-APPX-NS approved** — **NEW** (no-show predicate / slot-release policy).
5. **Pre-flight read-only duplicate query returns zero rows** — unchanged.
6. **Prisma 5.20 + PG 18.6 disposable-DB validation** confirms `migrate deploy` + `CREATE INDEX CONCURRENTLY` auto-detection works end-to-end — expanded.
7. **Migration file contains only the single `CONCURRENTLY` statement** — NEW procedural constraint.
8. **Service-layer behaviour aligned with F-04-APPX-NS choice** (e.g. Option 2 requires `no_show` transitions to release `is_booked` inside `$transaction`) — NEW.
9. **Audit writes in reconciliation job use `tx.auditLog.create`** with `meta.event_name='reconcile.appointment_slots'` — NEW.
10. **No AuditAction enum change** authorised by F-04-APPX; enum expansion remains the separate F-04 design-only approval.
11. **DBA + owner + ops three-stage sign-offs** — unchanged.
12. **Backup/restore drill current (PAC-LG-007)** — unchanged.
13. **No CI gate exists**; manual three-stage review substitutes — NEW note.

---

## 10. Explicit non-actions and governance

- No application source, Prisma schema, canonical SQL, enum, column, migration, Razorpay configuration, or database state modified by this addendum.
- No commit, push, merge, reset, stash, clean, branch switch.
- No database connection; no production credential inspection; no test execution.
- The companion owner decision brief ([F04_APPX_APPOINTMENT_PARTIAL_UNIQUE_INDEX_OWNER_DECISION_BRIEF.md](docs/database/F04_APPX_APPOINTMENT_PARTIAL_UNIQUE_INDEX_OWNER_DECISION_BRIEF.md)) is **not modified**. Amendments A-1/A-2/A-3 are proposals for owner review.
- No owner approval has occurred as part of this addendum. All F-04-APPX decisions (primary, F-04-APPX-REC, newly surfaced F-04-APPX-NS) and OWN-04 remain **PENDING OWNER APPROVAL**.
- Refund workstream (F-05-03 and children, Gate 2 governance proposals GOV-01/01b/02) held unchanged.
- Stage 2 implementation, PR #4 merge, and Gate 4 production adoption remain **NOT AUTHORISED**.
- Repository is not production-ready.

---

## 11. Related documents

- [docs/database/F04_APPX_APPOINTMENT_PARTIAL_UNIQUE_INDEX_OWNER_DECISION_BRIEF.md](docs/database/F04_APPX_APPOINTMENT_PARTIAL_UNIQUE_INDEX_OWNER_DECISION_BRIEF.md) (companion)
- [docs/database/CORE_CLINIC_FEATURE_PRIORITISATION.md](docs/database/CORE_CLINIC_FEATURE_PRIORITISATION.md)
- [docs/database/OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md)
- [docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md](docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md)
- [docs/database/DATABASE_MIGRATION_STRATEGY.md](docs/database/DATABASE_MIGRATION_STRATEGY.md)
- [database/migrations/00000000000000_init/README.md](database/migrations/00000000000000_init/README.md)
