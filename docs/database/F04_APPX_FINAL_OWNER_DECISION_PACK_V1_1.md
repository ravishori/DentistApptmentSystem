# F-04-APPX — Final Owner Decision Pack v1.1

**Status:** DECISION PACK v1.1 — not an owner approval
**Author:** Claude (independent reconciliation)
**Project authority:** Ravindra Kumar Shori — Business Owner, Database Architect, DBA, Lead Programmer
**Date:** 2026-11-29
**Branch:** `db/r01-r02-prep` at HEAD `eaa948a0f834c1d147f24af17d86b6825599802e`
**Supersedes for future reference:** none — v1 ([F04_APPX_FINAL_OWNER_DECISION_PACK.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK.md)) is **preserved unchanged** as the historical record. v1.1 is the owner-review version from this point forward.

Implementation authorisation: **NOT GRANTED.** Every approval field in §7 is **blank**.

Evidence labels: **VERIFIED / PARTIALLY VERIFIED / NOT VERIFIED / CONTRADICTED / REQUIRES OWNER DECISION**.

---

## 1. Change summary — v1 → v1.1

| Area | v1 claim | v1.1 correction |
|---|---|---|
| F-04-APPX-NS Option 2 compatibility with F-04-07 | *"Compatible: default 'no automation' clinic now releases on classification itself."* | **CORRECTED.** F-04-07 Option C (approved) explicitly requires (a) per-clinic configurable grace period and (b) no-show classification and slot release as **distinct events** ([OWNER_DECISION_REGISTER.md F-04-07 provisions 1 + 6](docs/database/OWNER_DECISION_REGISTER.md)). Immediate release on classification **conflicts** with both. §3 of this pack reframes NS to honour F-04-07's distinct-events contract. |
| Direct-SQL "race" characterisation under Option 2 | *"The small direct-SQL hole (the gap between classifying no_show and committing) is a theoretical rather than operational concern."* | **CORRECTED.** Under single-`$transaction` writes and PostgreSQL MVCC + unique-index visibility, there is **no genuine race**: another session's INSERT sees either pre-commit state (atomic claim blocks it) or post-commit state (unique index or atomic claim decide deterministically). The genuine concern is **direct-SQL bypass of the service layer entirely** — a separate issue from a race, with separate mitigations. §4. |
| F-04-APPX-CMPL bundled with NS | *"Recommended Option 2 for symmetry."* | **DECOUPLED.** §5 re-frames CMPL as a separate decision on when the slot becomes reusable after treatment completion; the symmetry argument alone is not evidence. |
| F-04-APPX-HIST scope | Cancel + reschedule only | **BROADENED.** §6 covers all four terminal statuses (`cancelled`, `rescheduled`, `no_show`, `completed`) and separates four sub-questions the owner is deciding. |
| Executive summary enumerates only four decisions | v1 §1 table | **FIXED.** §2 lists all six. |
| Governance clarity | design approval wording sometimes elided with implementation | **STRENGTHENED.** §9 adds four explicit non-equivalence statements. |

No historical owner approval is changed by this pack. The original v1 file remains at [docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK.md).

---

## 2. Executive summary — six decisions

| ID | Decision | Recommendation | Status |
|---|---|---|---|
| **OWN-04** | `appointments.slot_id` cardinality (1:1 vs 1:N) | **1:N** — subject to the F-04-APPX-HIST caveat (§6) | **PENDING** |
| **F-04-APPX** | DB uniqueness design (partial unique / straight UNIQUE / trigger / keep current) | **Partial unique index** with the predicate below | **PENDING** |
| **F-04-APPX-REC** | Reconciliation scope + repair authority | **Clarification A — manual-only, read-only job** | **PENDING** |
| **F-04-APPX-NS** | No-show invariant and the release model under F-04-07 Option C | **Option 2-revised** — classification sets `slot_released=false` with `no_show_at` timestamp; release is a separate event per F-04-07 (§3) | **PENDING** |
| **F-04-APPX-CMPL** | `completed` status + slot release timing | **Owner choice** — v1.1 does not pre-recommend (§5) | **PENDING** |
| **F-04-APPX-HIST** | Historical retention policy across four terminal statuses | **Owner choice across four sub-questions** (§6) | **PENDING** |

**Approval of any design above is not implementation authorisation.** See §9. Governance: Stage 2 **NOT AUTHORISED**; PR #4 merge **NOT AUTHORISED**; production adoption **NO-GO**.

---

## 3. Corrected no-show lifecycle and release model (Investigation 1)

### 3.1 F-04-07 Option C — approved, unchanged

From [OWNER_DECISION_REGISTER.md F-04-07 appendix](docs/database/OWNER_DECISION_REGISTER.md) — verbatim provisions:
1. Each clinic may configure its own no-show grace period.
2. Authorised clinic staff may review and manually release eligible no-show appointment slots.
3. Automatic slot release may be enabled or disabled independently by each clinic.
4. Automatic release must respect the clinic's configured grace period and approved eligibility conditions.
5. Appointments already cancelled, completed, rescheduled or in progress must not be released by the no-show process.
6. **No-show classification and slot release must remain distinguishable operations.**

Provisions 1, 3, 4, 6 jointly forbid any design that collapses classification and release into the same atomic event.

### 3.2 What the owner actually needs

Two distinct state components for `no_show`:

| Component | Where carried | Written when |
|---|---|---|
| **Status** `no_show` | `appointments.status` | At classification (clinical / operational) |
| **Slot occupancy** | `appointment_slots.is_booked` | At release — either manual (provision 2) or automatic after grace period (provisions 3–4) |

A persisted "release marker" is implied by provision 6: classification and release are observably different events, so each needs its own trace. Options:

- **Design A — Reuse `appointment_slots.is_booked`.** Keep today's semantics; `is_booked` is the release marker. Classification leaves it `true`; release flips it to `false`. The **direct-SQL concern** for the active-row partial index applies during the hold period (a `no_show` row with `slot_id` set and `is_booked=true`). Service-layer atomic claim is the application-side safeguard; DB-level safeguard requires an additional column or widened predicate.
- **Design B — Add `appointments.slot_released_at Timestamptz(6)` + `no_show_at Timestamptz(6)`.** Classification sets `no_show_at`. Release (manual or automatic) sets `slot_released_at` AND writes `is_booked=false` **in one `$transaction`**. Preserves distinct-events contract; makes grace-period eligibility queryable; supports audit. **Requires new columns — a schema change that is NOT authorised by this pack.**
- **Design C — Dedicated occupancy state on slot.** Replace `is_booked boolean` with `occupancy enum ('free','booked','holding_no_show')`. Explicit but invasive. **Not authorised.**

### 3.3 Reframed F-04-APPX-NS options (v1.1)

| Option | Mechanism | Grace period honoured? | Distinct-events (provision 6)? | New schema required? |
|---|---|---|---|---|
| **1 — Widen predicate to include `no_show`** | `WHERE status IN ('scheduled','confirmed','in_progress','no_show')` | NO — slot cannot be reused until status leaves `no_show`, but `no_show` is terminal → blocks rebooking forever at DB layer unless combined with a design that transitions out of `no_show`. **Rejects provisions 1, 3, 4.** | — | NO |
| **2-revised — Service-layer release as a separate event** | Classification writes `status='no_show'` only (no `is_booked` change). A separate release handler — manual API or scheduler driven by F-04-07 config — writes `is_booked=false` inside its own `$transaction` with an audit row. | **YES** | **YES** | Design A: NO new columns. Design B: YES. Design C: YES. |
| **3 — Trigger-based CHECK on slot_id** | PL/pgSQL trigger enforcing invariants; configurable per clinic via lookup | Complex; difficult to audit | Possible | YES (triggers) |
| **4 — Accept gap, document** | Predicate stays as proposed; `no_show` left to F-04-07 automation | YES by delegation | YES by delegation | NO |

### 3.4 Recommendation

**Option 2-revised using Design A** (no new columns) — because it honours F-04-07 Option C without schema change authorised here. **Design B** is the stronger future state but requires a separately authorised schema change (new columns `no_show_at`, `slot_released_at`); the owner may approve Design B as a follow-on if Option 2-revised's dependence on `is_booked` as the release marker is deemed insufficient. **Option 1 is CONTRADICTED by F-04-07 provisions 1, 3, 4** (immediate full hold) and is NOT recommended.

### 3.5 What immediately-release (v1 recommendation) would break

If the owner selected v1's "immediate release on classification":
- Provision 1 (grace period) is bypassed — no slot is held for the configurable period.
- Provision 3 (per-clinic enable/disable) becomes moot — release is unconditional.
- Provision 6 (distinct events) is violated — classification and release merge into one action.

v1.1 withdraws that compatibility claim.

### 3.6 Database-level uniqueness during the hold period

Under Option 2-revised + Design A:
- The `no_show` row **is excluded** from the partial-unique index (predicate covers only three active statuses).
- The slot is held via `is_booked=true` on the `appointment_slots` row.
- **No duplicate active appointment can be created via the application path** — the service-layer atomic claim blocks it.
- **Direct-SQL insertion** bypassing the service layer could insert a second `scheduled` row on the same `slot_id` while the `no_show` row sits there, because the predicate excludes the `no_show` row. Mitigation: operator discipline + audit logging of any direct-SQL change (outside the application).
- The genuine DB-level protection against double-booking during the hold is provided by the **active-row partial unique index** combined with the fact that only one row can be in `status IN ('scheduled','confirmed','in_progress')` on that `slot_id` at a time — the `no_show` row is irrelevant to that constraint.

### 3.7 Audit of release (either variant)

Every manual or automatic release writes an `audit_logs` row inside the release `$transaction`:
```
tx.auditLog.create({ data: {
  clinicId, userId: <actor-or-null>, action: 'update',
  entityType: 'appointment_slots', entityId: slotId,
  meta: { event_name: 'release.no_show',
          appointment_id, classified_at, released_at,
          source: <'manual'|'automatic'>, policy_snapshot }
}})
```
No AuditAction enum change authorised.

---

## 4. Corrected transaction / concurrency analysis (Investigation 2)

### 4.1 What v1 claimed

v1 asserted a "theoretical direct-SQL hole" and a "brief window" between no-show classification and transaction commit.

### 4.2 Correct PostgreSQL semantics (VERIFIED behaviour)

PostgreSQL READ COMMITTED (the project's documented isolation):
- A transaction's writes are invisible to other transactions until commit.
- A unique index enforces constraints at statement time and participates in the transaction's visibility.
- An external INSERT that happens **concurrently** with an in-progress `$transaction` writing on the same row set is serialised by row locks (on `appointments(slot_id)`-indexed rows) and by the unique index. It cannot see the in-progress writes until commit.

### 4.3 Distinct concerns (now separated)

| Concern | Is it a "race"? | Controlled by |
|---|---|---|
| **Duplicate active appointment via application path** | Serialised by atomic claim + unique index | Both work together; no race |
| **Appointment-to-slot consistency** | Not a race under F-04-06's single-`$transaction` contract | F-04-06 principle 3 |
| **`is_booked` consistency** | Not a race under F-04-06 | F-04-06 principles 3, 4 |
| **Direct-SQL insertion bypassing the application** | **Not a race** — it is a deliberate side-channel | Operational controls: restricted DB credentials, access reviews, audit at DB level (triggers if desired) |
| **Legitimate slot reuse after release** | Not a race under Option 2-revised Design A/B | `is_booked` flips in the release `$transaction`; subsequent booking sees it `false` |

### 4.4 The accurate statement

- There is **no genuine race** between no-show classification and slot release when they are two separate `$transaction` commits.
- There is **no race** when a concurrent booking attempts to use the slot during the hold — the application's atomic claim refuses it; the partial unique index never sees a duplicate active row.
- The **direct-SQL insertion** scenario is a bypass of the application, not a timing issue. Its mitigation is operational (restricted DBA credentials, audit, access review), not transactional.

### 4.5 Correction applied

The v1 "race / brief window" characterisation is withdrawn. The v1.1 pack treats direct-SQL bypass as an operational exposure to be managed through DBA access controls and documented in the migration-safety policy.

---

## 5. Completed appointment lifecycle (Investigation 3)

### 5.1 Open questions on `completed`

When is a `completed` appointment's slot reusable?

| Interpretation | Meaning | Implication for `is_booked` |
|---|---|---|
| **Treatment completion** | Dentist finishes work on the patient | Could flip `is_booked=false` immediately; subsequent walk-in could reuse the slot if the clock permits |
| **Workflow completion** | Discharge, next-appointment booked, invoice issued | Flip later |
| **End of slot's clock time** | The scheduled window elapsed | Only the clock gates reuse; `is_booked` may remain irrelevant |

Today's code **never** releases `is_booked` on `completed`. In practice reuse within the same slot clock-window is uncommon (typical dental slots are long enough that completion aligns with slot end), but the rule is implicit.

### 5.2 Compatibility with F-04-06

F-04-06 principle 3 requires transactional maintenance of appointment + `is_booked` consistently. A rule that says "on `in_progress → completed`, also write `is_booked=false`" is consistent with F-04-06; so is a rule that says "`is_booked` remains `true` and completed slots are not reusable within the same clock window". Both are F-04-06-compatible designs.

### 5.3 F-04-APPX-CMPL options (v1.1 — decoupled from NS)

| Option | Mechanism | `is_booked` on completion | DB protection for partial unique index |
|---|---|---|---|
| **A — Keep current** | No slot release on completion | `true` | Direct-SQL bypass hole on completed rows is identical in nature to no_show hole — same operational mitigations apply |
| **B — Release on completion in same `$transaction`** | `in_progress → completed` also writes `is_booked=false` | `false` | Hole closed via `is_booked` state (direct-SQL concern: operator discipline still needed) |
| **C — Release only after an explicit "close-out" API** | Separate `completed → closed_out` or `completed_at` + separate release trigger | Depends on close-out design | More events to audit |
| **D — Clock-aware release** | Scheduler releases when slot clock-time has elapsed, independent of completion | `false` after clock | Requires scheduler infrastructure |

### 5.4 v1.1 does not pre-recommend

This decision depends on business policy for slot reuse that only the owner can set. The "symmetry with NS" argument from v1 is **not sufficient evidence**. `completed` and `no_show` have different operational semantics:
- `no_show` has F-04-07 Option C already governing release through grace periods.
- `completed` has no equivalent approved policy.

Treat as a standalone owner decision.

---

## 6. Terminal-status historical retention policy (Investigation 4)

### 6.1 Verified terminal-row behaviour today

| Terminal status | `slot_id` on that row today | `rescheduled_from_id` | `audit_logs` record? |
|---|---|---|---|
| `cancelled` | **NULL** (service NULLs it; L221 of appointments.service.ts) | n/a | HTTP interceptor captures PATCH |
| `rescheduled` | **NULL** (service NULLs it; L295) | set on the new row | HTTP interceptor captures |
| `no_show` | **retained** (service does not touch slot) | n/a | HTTP interceptor captures |
| `completed` | **retained** (service does not touch slot) | n/a | HTTP interceptor captures |

### 6.2 Four sub-questions the owner is deciding

| # | Sub-question | Default today | Default under OWN-04 = 1:N schema cardinality alone |
|---|---|---|---|
| H-1 | Does `appointments.slot_id` remain populated on the terminal row? | No for cancel/reschedule; yes for no_show/completed | Same — schema cardinality does not change application behaviour |
| H-2 | If not, is the original slot identifier preserved elsewhere? | No | No — would require a new `historic_slot_id` column (schema change, NOT AUTHORISED here) |
| H-3 | Is `rescheduled_from_id` sufficient for audit? | Preserved for reschedule only | Preserved — covers reschedule chain only, not cancel / no_show / completed |
| H-4 | Is an `audit_logs` record required for terminal transitions? | HTTP interceptor captures user-driven PATCH requests via REST only | Not written for internal state changes (e.g. automated no-show release) |

### 6.3 Options (v1.1 — broadened)

Each sub-question has 2–3 options; the owner may answer each independently.

**H-1 — `slot_id` retention on terminal row**
- 1-A. Keep current behaviour (NULL on cancel/reschedule; retained on no_show/completed).
- 1-B. Retain `slot_id` on all terminal rows (requires service-layer changes on cancel and reschedule — no schema change).
- 1-C. NULL `slot_id` on all terminal rows (requires service-layer changes on no_show and completed; may conflict with F-04-APPX-NS Design A which relies on `slot_id` of the no_show row being present to decide the partial-index exclusion logically).

**H-2 — `historic_slot_id` column**
- 2-A. Do not add.
- 2-B. Add new nullable column (separate schema migration, **NOT authorised by this pack**).

**H-3 — Reliance on `rescheduled_from_id`**
- 3-A. Sufficient — only reschedule chain matters for audit.
- 3-B. Insufficient — all terminal transitions need an explicit pointer back to the slot/original state.

**H-4 — `audit_logs` requirement**
- 4-A. Keep current HTTP-interceptor coverage.
- 4-B. Add in-transaction `audit_logs` rows for every terminal transition, whether user-driven or internal (no AuditAction enum change needed — use `action='update'` with `meta.event_name`).
- 4-C. Add + expand `AuditAction` enum (requires the F-04 enum-expansion migration, held separately).

### 6.4 Schema cardinality vs application retention — separation (restated)

- OWN-04 = 1:N permits but does not implement historical retention.
- Current application code NULLs `slot_id` on cancel and reschedule regardless of DB cardinality.
- Changing OWN-04 alone does not change application retention.

v1.1 does **not** recommend specific options here; the owner's intent (why they want 1:N — audit, reporting, migration simplicity, future refactor) determines H-1 through H-4.

---

## 7. Updated six-decision matrix (all approval fields blank)

### 7.1 OWN-04 — cardinality

- Options: 1:1 / **1:N** (recommended, subject to §6 caveat)
- Selected: ______  Approved by: ______  Date: ______

### 7.2 F-04-APPX — DB uniqueness design

- Options: **Partial unique index** (recommended) / Straight UNIQUE / Trigger / Keep current
- Predicate (if partial): `slot_id IS NOT NULL AND status IN ('scheduled','confirmed','in_progress')`
- Selected: ______  Approved by: ______  Date: ______

### 7.3 F-04-APPX-REC — reconciliation + repair

- Options: **Clarification A** (manual-only, read-only) / Clarification B (enumerated automated classes) / Clarification C (owner-defined)
- Recommended: **A**.
- Selected: ______  Approved by: ______  Date: ______

### 7.4 F-04-APPX-NS — no-show invariant (v1.1 CORRECTED)

- Options:
  - 1 — widen predicate to include `no_show` (NOT RECOMMENDED — conflicts with F-04-07 provisions 1, 3, 4)
  - **2-revised — release as separate event** (recommended; Design A no new columns, or Design B with new columns authorised separately)
  - 3 — trigger-based
  - 4 — accept gap, delegate to F-04-07 automation
- Selected: ______  Design sub-choice (A / B / C if applicable): ______  Approved by: ______  Date: ______

### 7.5 F-04-APPX-CMPL — completed status + slot release

- Options: **A** keep current / **B** release on completion in `$transaction` / **C** close-out API / **D** clock-aware release
- v1.1 **does not pre-recommend** — owner policy question.
- Selected: ______  Approved by: ______  Date: ______

### 7.6 F-04-APPX-HIST — terminal-status historical retention

Four sub-decisions, decided independently:
- **H-1**: Selected: ______  (1-A / 1-B / 1-C)
- **H-2**: Selected: ______  (2-A / 2-B)
- **H-3**: Selected: ______  (3-A / 3-B)
- **H-4**: Selected: ______  (4-A / 4-B / 4-C)
- Approved by: ______  Date: ______

---

## 8. Dependency graph

### 8.1 Mandatory dependencies (hard)

```
OWN-04 ──▶ F-04-APPX (predicate form depends on cardinality)
F-04-06 (✅ approved) ──▶ F-04-APPX-NS (transactional contract)
F-04-07 (✅ approved) ──▶ F-04-APPX-NS (grace-period + distinct-events)
F-04 (✅ design-only) ──▶ F-04-APPX-REC (audit contract) — design dependency; audit implementation remains outstanding
F-04-APPX-NS ──▶ F-04-APPX (predicate validity depends on NS release model)
```

### 8.2 Conditional dependencies

- **If HIST H-2 = 2-B (new `historic_slot_id` column):** requires a separate schema-change authorisation. Not authorised here.
- **If HIST H-4 = 4-C (enum expansion):** requires F-04 enum expansion migration, which remains design-only.
- **If NS Design B selected** (new `no_show_at`, `slot_released_at` columns): requires a separate schema-change authorisation.
- **If CMPL = B or D:** requires scheduler or service-layer changes bundled with F-04-APPX.
- **F-04-APPX-CMPL does not block F-04-APPX** if CMPL = A (keep current).

### 8.3 Decoupled from F-04-APPX

- F-05-* refund workstream — held under Gate 2, unchanged.
- F-05-06, F-05-07 — invoice-numbering race, invoice-row locking (separate pending decisions).
- OWN-05 — invoice partial unique index (separate pending decision).

---

## 9. Governance non-equivalences (explicit)

Approval of any F-04-APPX* decision above **does not** constitute any of the following. Each is a separate authorisation gate.

1. **Design approval ≠ implementation authorisation.** No Stage 2 PR is cleared to be opened by approvals in §7 alone. A separate execution assignment and PR review process apply.
2. **F-04-APPX-REC approval ≠ reconciliation exists.** It approves the scope; the reconciliation job itself has no code today. Implementation (scheduler, read-only query, audit write, alerting) is future Stage 2 work.
3. **F-04 audit-contract design approval ≠ audit implementation exists.** Approval permits the 12-event matrix to be codified later; today the HTTP interceptor writes ad-hoc audit rows and internal state changes write none.
4. **Migration rehearsal and backup/restore prerequisites remain outstanding.** Prisma 5.20 + PG 18.6 + `CREATE INDEX CONCURRENTLY` auto-detection is documented but **PARTIALLY VERIFIED** until a disposable-DB rehearsal is performed. PAC-LG-007 backup / restore drill status must be current at the production window.

Stage 2 implementation: **NOT AUTHORISED.** PR #4 merge: **NOT AUTHORISED.** Gate 4 production adoption: **NO-GO.** Refund workstream (F-05-03 + sub-decisions, GOV-01/01b/02): held, unchanged.

---

## 10. Implementation prerequisites (updated)

Hard prerequisites for a future Stage 2 execution PR:

1. OWN-04 approved.
2. F-04-APPX approved with final predicate.
3. F-04-APPX-REC clarified (A/B/C).
4. F-04-APPX-NS approved (option + design sub-choice).
5. F-04-APPX-CMPL approved (A/B/C/D).
6. F-04-APPX-HIST approved (H-1 through H-4).
7. If NS Design B or HIST H-2 chosen: separate schema-change authorisation.
8. Pre-flight read-only duplicate check returns zero rows (or owner-reviewed data reconciliation precedes).
9. Disposable PG 18.6 + Prisma 5.20 rehearsal of `CREATE UNIQUE INDEX CONCURRENTLY appointments_slot_id_active_uniq …` confirms the migration deploys without `25001` transaction-block error.
10. Migration file contains **only** the single `CONCURRENTLY` statement; any companion DDL rides in a separate preceding migration.
11. Service-layer changes for NS (and CMPL if B/C/D, HIST if 1-B/1-C) land in a **separate preceding** PR, with `tx.auditLog.create` audit rows inside the relevant `$transaction`.
12. Three-stage DBA + owner + ops sign-off recorded.
13. Backup / restore drill current (PAC-LG-007).
14. No CI pipeline exists today — manual review substitutes; whether to add CI is a separate owner concern.
15. No `AuditAction` enum change is authorised by F-04-APPX (F-04 enum expansion remains separate).
16. No refund workstream change is authorised; Gate 2 governance proposals held.

---

## 11. Related documents (unchanged)

- [docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK.md) — v1 historical record, preserved.
- [docs/database/F04_APPX_APPOINTMENT_PARTIAL_UNIQUE_INDEX_OWNER_DECISION_BRIEF.md](docs/database/F04_APPX_APPOINTMENT_PARTIAL_UNIQUE_INDEX_OWNER_DECISION_BRIEF.md)
- [docs/database/F04_APPX_TECHNICAL_CLARIFICATION_ADDENDUM.md](docs/database/F04_APPX_TECHNICAL_CLARIFICATION_ADDENDUM.md)
- [docs/database/OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md)
- [docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md](docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md)
- [docs/database/CORE_CLINIC_FEATURE_PRIORITISATION.md](docs/database/CORE_CLINIC_FEATURE_PRIORITISATION.md)
- [docs/database/DATABASE_MIGRATION_STRATEGY.md](docs/database/DATABASE_MIGRATION_STRATEGY.md)
- [database/migrations/00000000000000_init/README.md](database/migrations/00000000000000_init/README.md)
