# F-04-APPX — Appointment Partial Unique Index — Owner Decision Brief

**Status:** **PENDING OWNER APPROVAL**
**Author:** Claude (independent technical recommendation)
**Project authority:** Ravindra Kumar Shori — Business Owner, Database Architect, DBA, Lead Programmer
**Date:** 2026-11-29
**Branch:** `db/r01-r02-prep` at HEAD `eaa948a0f834c1d147f24af17d86b6825599802e`
**Primary sources:** [OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md) §§167–497, §528 (F-04-06); [OWN04_OWN05_OWNER_DECISION_BRIEF.md](docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md); [database/schema.prisma:546, 574](database/schema.prisma:546); [database/schema.sql](database/schema.sql).

Evidence labels: VERIFIED / PARTIALLY VERIFIED / NOT VERIFIED / CONTRADICTED / REQUIRES OWNER DECISION.
Implementation authorisation: **NOT GRANTED**.

---

## 1. Executive summary

F-04-APPX proposes a partial unique index that enforces "at most one active appointment per slot" at the database level, complementing F-04-06's approved transactional-consistency contract. The index is design-ready but **blocked by OWN-04**, which chooses between 1:1 and 1:N appointment↔slot cardinality and remains **PENDING OWNER APPROVAL**.

- **Primary decision:** approve the partial unique index with the predicate `WHERE slot_id IS NOT NULL AND status IN ('scheduled','confirmed','in_progress')` **after** OWN-04 selects 1:N.
- **If OWN-04 selects 1:1:** F-04-APPX collapses to a plain `UNIQUE(slot_id)` and the historical-audit rule changes materially (see §6, §7).
- Two documents contain **non-identical wording** on reconciliation (§9) — the apparent discrepancy is reconcilable but should be clarified by the owner before implementation.
- The AuditAction enum lacks a `reconcile` value; F-04's approved enum expansion is **design-only**, not migrated. Reconciliation audit rows today must use `update` with `meta.event_name='reconcile'` (see §5.5, §12).

Recommendation: **Approve F-04-APPX conditioned on OWN-04 = 1:N**, with the predicate above, as a Stage 2 implementation gate. OWN-04 should be resolved **first** or bundled only if the owner's decision on OWN-04 is simultaneously recorded.

---

## 2. Existing approved decisions (preserved — unchanged)

- **F-04-06 Option A** ✅ 2026-11-29 — appointment records authoritative; `is_booked` is a transactionally maintained consistency marker. Six principles including: "**A reconciliation mechanism must detect and report inconsistencies and support controlled repair.**" ([OWNER_DECISION_REGISTER.md:540](docs/database/OWNER_DECISION_REGISTER.md:540)).
- **F-04-07 Option C** ✅ 2026-11-29 — configurable per-clinic no-show policy; interacts with F-04-APPX because no-show rows that **do** vacate `is_booked` must not remain active under the index predicate.
- **F-05-02** ✅; **F-05-03 + sub-decisions** ✅ (refund workstream, held under Gate 2 — unchanged here).

F-04-APPX does **not** modify any of these.

---

## 3. OWN-04 dependency — the unresolved question

### 3.1 Current state (VERIFIED)

- `appointments.slot_id` in canonical SQL: `UUID REFERENCES appointment_slots(id) ON DELETE SET NULL` — **not unique** ([OWNER_DECISION_REGISTER.md:171](docs/database/OWNER_DECISION_REGISTER.md:171)).
- Prisma declares the relation with `@unique` ([schema.prisma](database/schema.prisma) Appointment model L574; OWN-04 recommendation §236 is to **remove** it).
- Formal owner approval of OWN-04 (1:1 or 1:N) is **NOT recorded** in the OWNER_DECISION_REGISTER Appendix. OWN-04 remains **PENDING OWNER APPROVAL** per [CORE_CLINIC_FEATURE_PRIORITISATION.md §10](docs/database/CORE_CLINIC_FEATURE_PRIORITISATION.md).

### 3.2 The two mutually exclusive alternatives

| | OWN-04 = **1:N** (recommended) | OWN-04 = **1:1** |
|---|---|---|
| Prisma edit | Remove `@unique` from `Appointment.slotId` | Keep `@unique` |
| Canonical SQL | No change to current state | Add straight `UNIQUE(slot_id)` |
| Historical rows (cancelled/rescheduled) retain slot reference | **YES** — preserves audit pairs | **NO** — requires moving historical slot_id to a separate column or NULLing it |
| F-04-APPX form | **Partial unique index** with status predicate | **Full `UNIQUE(slot_id)` constraint**; no predicate |
| `rescheduled_from_id` behaviour | Many-to-one preserved | Requires a separate audit table |
| Migration pre-flight scope | Check only active-status duplicates | Check **all** duplicate slot_ids including historical |
| Rollback complexity | `DROP INDEX` | `ALTER TABLE … DROP CONSTRAINT` + restore rows if any were moved |

### 3.3 Sequencing recommendation

Resolve **OWN-04 first**; F-04-APPX cannot be unambiguously executed without it. The two decisions **may** be presented together if and only if the owner records a single response that approves **both** OWN-04 (option 1:1 or 1:N) and the matching F-04-APPX form. If presented together, the brief must label them as **two separate approvals** with separate yes/no fields.

This brief treats OWN-04 = 1:N as the **recommended** context; §6 covers the 1:1 branch as an alternative.

---

## 4. Verified current schema and application evidence

| Element | Observed at | State |
|---|---|---|
| `appointments` model | [schema.prisma:574](database/schema.prisma:574) | present; `slotId` nullable FK |
| `appointment_slots` model | [schema.prisma:546](database/schema.prisma:546) | present; `is_booked`, `is_blocked` |
| `appointment_status` enum values | canonical SQL / Prisma | `scheduled, confirmed, in_progress, completed, cancelled, no_show, rescheduled` (VERIFIED earlier; no `checked_in` value) |
| Atomic claim on `appointment_slots.is_booked` | [apps/api/src/modules/appointments/](apps/api/src/modules/appointments/) booking service | present (`updateMany` + `count===1`) |
| `createAppointment` / `rescheduleAppointment` wrap in `$transaction` | prior audits | PARTIALLY VERIFIED — F-04-06 condition 3 requires this; coverage audit outstanding for every booking-touching path |
| `cancel` vacates `is_booked` | prior audits | VERIFIED for cancel path |
| `no_show` vacates `is_booked` | prior audits | **NOT UNIFORMLY** — governed by F-04-07 Option C (configurable); if automation disabled, `is_booked` may remain set until manual release |
| Partial unique index on `appointments(slot_id)` | canonical SQL | **NOT PRESENT** |
| Existing data violators | not inspected here | INSUFFICIENT EVIDENCE — pre-flight query required before any migration |

Pre-flight violation query (read-only; **not run** here):
```sql
SELECT slot_id, COUNT(*)
  FROM appointments
 WHERE slot_id IS NOT NULL
   AND status IN ('scheduled','confirmed','in_progress')
 GROUP BY slot_id HAVING COUNT(*) > 1;
```

A single hit blocks migration until data is reconciled.

---

## 5. Separation of concerns (per ADDITIONAL REVIEW REQUIREMENT 5)

F-04-APPX sits inside a five-layer control stack. This brief separates them explicitly so the owner approves each layer with eyes open.

### 5.1 Layer 1 — Database uniqueness enforcement (THIS DECISION)

The partial unique index itself. See §6 (proposed definition).

### 5.2 Layer 2 — Transactional appointment / slot-flag consistency (F-04-06 ✅)

Already approved. **Not re-decided.** F-04-APPX **requires** F-04-06's transactional contract to be honoured by the service layer; the index is complementary, not substitutable.

### 5.3 Layer 3 — Reconciliation and discrepancy detection

Reconciliation job scope and cadence. See §9 for the F-04-06-vs-prior-document discrepancy and the owner clarification required.

### 5.4 Layer 4 — Authorised repair procedures

**Separately decidable.** F-04-06 principle 5 approves "controlled repair"; this brief recommends a human-reviewed manual repair procedure, with no auto-repair, consistent with the controlled-repair language. See §9 for the clarification.

### 5.5 Layer 5 — Audit logging and alerting

Reconciliation events need an audit trail. The existing `AuditAction` enum at [schema.prisma:245](database/schema.prisma:245) has **seven values**: `create, update, delete, login, logout, payment, export`. **No `reconcile` value.** F-04 (Gate 2 design) authorised expanding the enum with `approve, reject, reverse, reconcile, refund` — but that expansion is a **future migration** and is **NOT AUTHORISED**.

Consequence: reconciliation rows today must use `action='update'` with `meta.event_name='reconcile.appointment_slots'` and `meta.job_run_id`. No new enum value is introduced by F-04-APPX; the F-04 enum expansion stays a separate future migration.

---

## 6. Proposed index definition and predicate

### 6.1 Recommended form (OWN-04 = 1:N)

```sql
-- Migration file: database/migrations/YYYYMMDDHHMMSS_appointments_slot_id_active_partial_unique/migration.sql
CREATE UNIQUE INDEX CONCURRENTLY appointments_slot_id_active_uniq
    ON appointments(slot_id)
 WHERE slot_id IS NOT NULL
   AND status IN ('scheduled','confirmed','in_progress');

-- rollback.sql
DROP INDEX IF EXISTS appointments_slot_id_active_uniq;
```

- **Uniqueness key:** `(slot_id)`.
- **Predicate:** `slot_id IS NOT NULL AND status IN ('scheduled','confirmed','in_progress')`.
- **NULL handling:** rows with `slot_id IS NULL` are excluded (never indexed) — supports walk-ins, administrative placeholders.
- **Historical rows:** `cancelled`, `no_show`, `rescheduled`, `completed` appointments are excluded by the status predicate; they retain their `slot_id` for audit history (the 1:N benefit).
- **`CREATE INDEX CONCURRENTLY`:** required to avoid locking the `appointments` hot table.

### 6.2 Alternative A — Straight UNIQUE (OWN-04 = 1:1)

```sql
ALTER TABLE appointments ADD CONSTRAINT appointments_slot_id_unique UNIQUE (slot_id);
```

- Simpler constraint.
- **Breaks audit pairs**: a cancelled appointment holding `slot_id = X` blocks any later rebooking on the same slot. Requires moving historical `slot_id` to a separate column or NULLing it on cancel.
- **Not recommended** unless the owner explicitly chooses 1:1 under OWN-04.

### 6.3 Alternative B — Keep current (no uniqueness)

Rely purely on the service-layer atomic claim + F-04-06 consistency contract.

- Pros: no migration, no DDL risk.
- Cons: a service-layer bug or a direct-SQL operator action can create a double-active booking that the atomic claim will not catch; the DB offers no safety net.
- **Not recommended.**

### 6.4 Alternative C — Deferred constraint via trigger

A `BEFORE INSERT/UPDATE` trigger raising an exception on duplicate active bookings.

- Pros: expressive; can combine checks.
- Cons: PL/pgSQL to review, maintain, and version; harder rollback; `CREATE INDEX CONCURRENTLY` is simpler and uses standard PG features.
- **Not recommended.**

---

## 7. Historical appointment implications

### 7.1 Under 1:N (recommended)

- `cancelled`, `no_show`, `rescheduled`, `completed` rows are **retained** with their original `slot_id`, excluded from the index by predicate.
- `rescheduled_from_id` audit pointer continues to function.
- No historical mutation required.
- The "active" row on any given slot is unique at a point in time; the audit trail is preserved.

### 7.2 Under 1:1

- Historical `slot_id` must be NULLed or moved to `historic_slot_id` on cancel/no-show/reschedule.
- Requires a schema-expanding migration **before** the uniqueness constraint can be applied.
- `rescheduled_from_id` still works, but slot-id traceability is lost unless a new audit column is introduced.
- **Not recommended** given Rev 1.1 B11 audit expectations.

---

## 8. Concurrency and transaction analysis

Under 1:N + F-04-APPX, the booking flow becomes:

1. Service-layer atomic claim on `appointment_slots`: `UPDATE appointment_slots SET is_booked=true WHERE id=:slot AND is_booked=false`. Inside a `prisma.$transaction`, verify `count===1`.
2. INSERT the `appointments` row with `status='scheduled'`.
3. Commit.

- The partial unique index **backs up** step 2: even if two workers somehow reach step 2 on the same `slot_id` (because the atomic claim was bypassed or the flag was left set), exactly one INSERT succeeds; the other raises a `P2002` on `appointments_slot_id_active_uniq`.
- The P2002 path must be mapped to a 409 Conflict with a user-safe error — not leaked.
- Reschedule transitions `scheduled → rescheduled` (or `cancelled`) **inside** the same `$transaction` that creates the replacement row; the predicate excludes the old row at commit, so the index allows the new row on the same slot.
- No deadlock surface because the index is a safety net, not an acquisition point.
- F-04-07 Option C's no-show automation, when enabled, must either (a) vacate `is_booked` **and** transition the row to `no_show` inside one transaction, or (b) if `is_booked` is left set, the row's status must not stay in `('scheduled','confirmed','in_progress')` — i.e. the no-show transition is itself what keeps the index predicate honest.

---

## 9. `is_booked` consistency implications — and the F-04-06 reconciliation discrepancy

### 9.1 F-04-06's approved principle (verbatim)

From [OWNER_DECISION_REGISTER.md:540](docs/database/OWNER_DECISION_REGISTER.md:540):
> **5. A reconciliation mechanism must detect and report inconsistencies and support controlled repair.**

### 9.2 CORE_CLINIC_FEATURE_PRIORITISATION §11.1 item 3

> *"Introduce a reconciliation job (nightly, read-only) that detects `appointment_slots.is_booked` drift and emits an `audit_logs` row + alert. The job must not auto-repair; owner-reviewed manual repair only."*

### 9.3 The exact discrepancy

| Document | Wording | Implication |
|---|---|---|
| F-04-06 (approved) | "detect and report inconsistencies **and support controlled repair**" | Controlled (gated, auditable) repair is within scope |
| CORE_CLINIC_FEATURE_PRIORITISATION (proposal) | "The job must **not auto-repair**; owner-reviewed manual repair only" | Any repair must be manual, not automated |

**The two are reconcilable** — "controlled repair" and "owner-reviewed manual repair" can mean the same thing if "controlled" is interpreted as "manual with authorisation". They are also **non-identical in wording**: a literal reading of F-04-06 permits an automated-but-gated repair mode (e.g. a job that writes a repair row **only** when a human operator has pre-approved the specific discrepancy class); a literal reading of CORE_CLINIC_FEATURE_PRIORITISATION forbids any automated write.

### 9.4 Recommendation — owner clarification required (REQUIRES OWNER DECISION)

Per ADDITIONAL REVIEW REQUIREMENT 3, this brief **does not interpret F-04-06 more narrowly**. Instead it proposes the owner clarify as part of F-04-APPX's conditions which of the following is meant:

- **Clarification A** — Repair is manual, triggered by a human operator through an owner-reviewed procedure. The job is read-only. CORE_CLINIC_FEATURE_PRIORITISATION's wording is adopted.
- **Clarification B** — Repair is automated for a pre-enumerated set of discrepancy classes approved by the owner; any class outside that set remains manual. "Controlled repair" means enumerated and audited.
- **Clarification C** — Some other owner-defined boundary.

**Recommendation:** Clarification A (manual only, read-only job) for Stage 2, with an explicit path to revisit under Clarification B if operator workload justifies it. This recommendation is **not** an owner decision.

---

## 10. Migration preconditions and rollback considerations

### 10.1 Preconditions

1. OWN-04 formally approved (1:1 or 1:N). **Hard blocker.**
2. Pre-flight read-only duplicate check (§4) returns zero rows. If non-zero, migration halted until data is reconciled (owner-reviewed).
3. Disposable-DB validation pass on PG 18.6 with `CREATE INDEX CONCURRENTLY` and the predicate.
4. F-04-06-aligned transactional audit of every booking-touching service method (see §4).
5. DBA + owner + ops sign-offs per the three-stage migration policy in [DATABASE_MIGRATION_STRATEGY.md §1](docs/database/DATABASE_MIGRATION_STRATEGY.md).
6. Backup / restore drill current (PAC-LG-007 referenced in prior docs).

### 10.2 Rollback

- `DROP INDEX IF EXISTS appointments_slot_id_active_uniq;` — safe, non-locking under `IF EXISTS`.
- No data mutation during either direction — low-risk rollback surface.
- Rollback leaves the service-layer atomic claim as the sole safeguard; this is the current production state.

### 10.3 Observability

- A metric counter on `P2002` on this index (a signal that the service-layer atomic claim failed to catch a race).
- Nightly reconciliation job emits `audit_logs` rows for every drift pair (per §9).

---

## 11. Test and acceptance criteria (for the future Stage 2 PR)

1. Pre-flight violation query committed to the migration folder as a reviewable artefact.
2. Migration passes on a disposable DB with representative seeded data (zero violators).
3. Concurrency integration test: two sessions attempt to book the same slot simultaneously → exactly one succeeds, the other gets a 409 traced to `P2002 appointments_slot_id_active_uniq`.
4. Reschedule integration test: cancel old row + insert new row on same slot inside one `$transaction` → both commit; index invariant preserved.
5. No-show integration test under F-04-07 Option C automation enabled: no-show transition releases `is_booked` and transitions status out of `('scheduled','confirmed','in_progress')` in the same transaction.
6. Reconciliation job integration test: injected `is_booked` drift → read-only job writes an `audit_logs` row with `action='update', meta.event_name='reconcile.appointment_slots', meta.discrepancy_class=…` and does **not** mutate the data.
7. Rollback test: `DROP INDEX` runs successfully; re-create succeeds.
8. Zero regressions in existing [apps/api/src/modules/appointments/reminder-dedupe.int.spec.ts](apps/api/src/modules/appointments/reminder-dedupe.int.spec.ts) and scheduling tests.

---

## 12. Risks and unresolved questions

| ID | Severity | Item |
|---|---|---|
| R-1 | **HIGH** | OWN-04 unresolved → predicate choice stalls the migration. *Owner decision required.* |
| R-2 | HIGH | Pre-flight duplicate query may find violators; no way to know without running it. *Read-only, run under DBA approval.* |
| R-3 | MEDIUM | F-04-06 "controlled repair" vs CORE_CLINIC_FEATURE_PRIORITISATION "no auto-repair" wording discrepancy (§9). *Owner clarification required.* |
| R-4 | MEDIUM | `AuditAction` enum lacks `reconcile` value; today reconciliation rows use `update` + `meta.event_name`. The F-04 enum expansion remains a **separate** future migration; F-04-APPX **must not** bundle it. *Explicitly scoped out here.* |
| R-5 | MEDIUM | F-04-07 Option C automation disabled means no-show rows may linger with `is_booked=true` and `status='scheduled'`; this is a predicate-level active booking and will trigger false reconciliation discrepancies. *Owner decision required on default policy at migration time.* |
| R-6 | LOW | P2002 must be mapped to 409 with safe message. *Mitigated by shared Prisma error handler.* |
| R-7 | LOW | `CREATE INDEX CONCURRENTLY` cannot run inside a migration transaction; migration tooling must handle this. *Stage 2 scope.* |
| R-8 | LOW | `rescheduled` is a terminal status for the predicate (excluded); confirm no application path transitions rows **from** `rescheduled` back into an active status. *Service-layer audit at Stage 2.* |

---

## 13. Recommended owner decision wording

Three **distinct** owner decisions are surfaced by this brief. None is pre-approved.

### 13.1 F-04-APPX (primary)

> **F-04-APPX — Appointment partial unique index**
>
> - Selected option: ______ (1:N partial unique / 1:1 straight UNIQUE / keep current / REJECT)
> - Decision status: **PENDING OWNER APPROVAL**
> - Approved by: ______
> - Decision date: ______
> - Approval scope: **design approval only**. Stage 2 implementation and production adoption remain NOT AUTHORISED.
> - If 1:N partial unique: apply the predicate `slot_id IS NOT NULL AND status IN ('scheduled','confirmed','in_progress')` per §6.1, gated on OWN-04 = 1:N approval.
> - Mandatory conditions:
>   1. OWN-04 formally approved (1:N chosen) before any migration drafting.
>   2. Pre-flight read-only duplicate query returns zero rows; otherwise owner-reviewed data reconciliation precedes migration.
>   3. `CREATE UNIQUE INDEX CONCURRENTLY` used; direct DDL that would lock the `appointments` table is forbidden.
>   4. P2002 on the index must map to a user-safe 409.
>   5. F-04-06 transactional contract is a precondition; F-04-APPX is complementary, not substitutable.
>   6. Rollback SQL (`DROP INDEX IF EXISTS`) authored and tested.
>   7. Three-stage sign-off (DBA, owner, ops) recorded.
> - Rationale: ______

### 13.2 F-04-APPX-REC (reconciliation scope)

> **F-04-APPX-REC — Reconciliation job scope and repair policy**
>
> - Selected option: ______ (Clarification A — manual only / Clarification B — enumerated automated classes / Clarification C — other)
> - Decision status: **PENDING OWNER APPROVAL**
> - Approved by: ______ Date: ______
> - Preserves F-04-06 principle 5 "detect and report inconsistencies and support controlled repair". Does not modify F-04-06.
> - If Clarification A: the nightly reconciliation job is read-only; any repair action is manual, owner-reviewed, and audit-logged.
> - If Clarification B: owner-approved list of discrepancy classes eligible for automated repair must be recorded here before Stage 2 implementation.
> - Audit event: `action='update'`, `entityType='appointment_slots'`, `meta.event_name='reconcile.appointment_slots'`, `meta.job_run_id`, `meta.discrepancy_class`. **No `AuditAction` enum change authorised by this decision.**
> - Rationale: ______

### 13.3 OWN-04 reminder (not a new decision — flagged for resolution)

OWN-04 is PENDING independently. F-04-APPX cannot land without it. The owner may choose to resolve both in a single sitting; if so, OWN-04 must be approved on its own slot, not implicitly inside F-04-APPX.

---

## 14. Explicit approval/rejection fields (left blank — do not fill)

**F-04-APPX**
- Selected option: ______
- APPROVE / REJECT: ______
- Approved by: ______
- Decision date: ______
- Conditions: ______

**F-04-APPX-REC**
- Selected clarification: ______
- APPROVE / REJECT: ______
- Approved by: ______
- Decision date: ______
- Conditions: ______

---

## 15. Implementation prerequisites and exclusions

### Prerequisites (hard)
1. Owner approval of **OWN-04** (1:1 vs 1:N).
2. Owner approval of **F-04-APPX** (this brief).
3. Owner approval of **F-04-APPX-REC** (reconciliation clarification).
4. Pre-flight read-only duplicate query returns zero rows (or owner-reviewed reconciliation precedes).
5. Disposable-DB validation pass on PG 18.6.
6. DBA + owner + ops three-stage sign-offs per [DATABASE_MIGRATION_STRATEGY.md](docs/database/DATABASE_MIGRATION_STRATEGY.md).

### Exclusions (not authorised by this brief)
- Any application source change.
- Any Prisma schema change (including the eventual removal of `@unique` on `Appointment.slotId`, which is gated on OWN-04).
- Any canonical SQL change.
- Any migration creation or execution.
- Database connection or production credential inspection.
- Test execution.
- Refund workstream changes (Stage 2 refund held under Gate 2).
- `AuditAction` enum expansion (separately held under F-04 design-only approval).
- F-04-07 Option C automation enabling (held under its own approval conditions).
- Commit, push, merge, branch switch.

---

## 16. Related documents

- [docs/database/OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md)
- [docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md](docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md)
- [docs/database/OWN04_OWN05_FINAL_INTEGRITY_REVIEW.md](docs/database/OWN04_OWN05_FINAL_INTEGRITY_REVIEW.md)
- [docs/database/OWN04_OWN05_DOCUMENTATION_CONSISTENCY_REPORT.md](docs/database/OWN04_OWN05_DOCUMENTATION_CONSISTENCY_REPORT.md)
- [docs/database/CORE_CLINIC_FEATURE_PRIORITISATION.md](docs/database/CORE_CLINIC_FEATURE_PRIORITISATION.md)
- [docs/database/DATABASE_ARCHITECTURE_MASTER_PLAN.md](docs/database/DATABASE_ARCHITECTURE_MASTER_PLAN.md)
- [docs/database/DATABASE_OBJECT_INVENTORY.md](docs/database/DATABASE_OBJECT_INVENTORY.md)
- [docs/database/DATABASE_MIGRATION_STRATEGY.md](docs/database/DATABASE_MIGRATION_STRATEGY.md)
