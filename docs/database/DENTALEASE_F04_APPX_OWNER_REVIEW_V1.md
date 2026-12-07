# DentalEase — F-04-APPX Owner Review v1

**Purpose:** owner-friendly, plain-English review of the ten pending F-04-APPX decisions, with independent technical validation.
**Date:** 2026-12-05
**Project authority:** Ravindra Kumar Shori (Business Owner, Database Architect, DBA, Lead Programmer)
**Branch:** `db/r01-r02-prep` at HEAD `eaa948a0f834c1d147f24af17d86b6825599802e`
**Input reviewed:** [docs/database/DENTALEASE_OWN04_F04_APPX_OWNER_DECISION_BRIEF_V1.md](docs/database/DENTALEASE_OWN04_F04_APPX_OWNER_DECISION_BRIEF_V1.md)
**Supporting reference:** [docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_10.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_10.md)

---

## 1. Executive summary — what you're being asked to decide

DentalEase's appointment system today relies on application-layer code to prevent double-bookings and manage slot occupancy. That is working under normal conditions but offers no defence against operator error, direct database writes, or edge-case concurrency. The F-04-APPX programme adds **database-level safeguards** and **a formal process for handling "no-show" slot release**.

You are being asked to decide **ten things**. Independent review of the prior brief suggests:

- **Four decisions are plain yes/no** with strong recommendations: D-1, D-2, D-3, D-8.
- **Three decisions are policy judgements** only you can make: D-5 (completed semantics), D-6 (historical retention), D-7 (STALE-1 vs STALE-2).
- **Three decisions depend on choices above:** D-4 (release model), D-9 (deferred activation), D-10 (bundle).

The prior brief's recommendations are mostly sound, with **four concerns that changed under this review** (listed in §4).

---

## 2. Decisions explained (plain English + technical validation)

For each decision below: **what it means → why we need it → technical implications → risks → my validated recommendation**.

### D-1 — OWN-04 cardinality (1:1 vs 1:N)

- **What it means:** Each appointment points at a timeslot. Should the database **allow only one appointment ever to have pointed at a given slot** (1:1), or allow many (1:N — e.g. a cancelled appointment and its replacement can share history)?
- **Existing evidence:** [schema.prisma:574](database/schema.prisma:574) declares 1:1; canonical SQL has no such constraint (effectively 1:N). Current application code at [appointments.service.ts:220](apps/api/src/modules/appointments/appointments.service.ts:220) and L295 explicitly NULLs `slot_id` on cancel/reschedule **to work around the Prisma 1:1 constraint**.
- **Why DentalEase needs it:** reschedule chains and audit pairs (a cancelled row + its scheduled replacement) are useful for operator-visible history.
- **Technical implications:** 1:N preserves audit pairs; 1:1 forces every cancel to lose the slot-reference history.
- **Business impact:** operator can see "this patient's previous booking on that slot was cancelled yesterday".
- **Risks of approving 1:N:** none material.
- **Risks of deferring:** every F-04-APPX decision below is blocked.
- **My validated recommendation:** **1:N** — endorses the prior brief. No concerns.
- **Approval wording:** *"OWN-04: I approve Option A — remove `@unique` from `Appointment.slotId` in Prisma; canonical SQL remains 1:N."*

### D-2 — F-04-APPX appointment partial unique index

- **What it means:** Add a database-enforced rule: "no two appointments in active states (`scheduled`, `confirmed`, `in_progress`) can point at the same slot".
- **Existing evidence:** no such index today. Protection is the service-layer atomic claim at [appointments.service.ts:150](apps/api/src/modules/appointments/appointments.service.ts:150).
- **Why DentalEase needs it:** defence-in-depth. If anyone bypasses the service (direct SQL, admin tools, bug), the database refuses to insert a second active appointment on the same slot.
- **Technical implications:** one migration creating one index with a predicate. Must verify pre-flight that no existing active bookings violate the rule.
- **Risks of approving:** pre-flight duplicate check must return zero rows. **If it doesn't, the migration stalls** and operator must reconcile first. This is a **new uncovered dependency** — see §4 concern #1.
- **Risks of deferring:** the biggest DB-level correctness lever stays off.
- **My validated recommendation:** **Approve** — with a conditional: pre-flight check zero or owner-approved reconciliation first.
- **Approval wording:** *"F-04-APPX: I approve the partial unique index `appointments_slot_id_active_uniq` with predicate `slot_id IS NOT NULL AND status IN ('scheduled','confirmed','in_progress')`, subject to pre-flight duplicate check returning zero rows and successful disposable-DB rehearsal."*

### D-3 — F-04-APPX-REC reconciliation + repair

- **What it means:** A nightly background job that **looks for inconsistencies** between appointments and slot state. "Clarification A" says the job is **read-only** — it detects and reports, but only a human can repair.
- **Existing evidence:** no reconciliation job today.
- **Why DentalEase needs it:** without detection, bad data accumulates silently.
- **Technical implications:** nightly SELECT queries + audit log writes + operator alert. Zero destructive writes.
- **Business impact:** operator sees discrepancies in a dashboard/alert; owner authorises each repair.
- **Risks of approving:** job writes `audit_logs` rows on every discrepancy — **operator queue grows if nobody acts on alerts**. See §4 concern #2.
- **Risks of deferring:** no drift detection.
- **My validated recommendation:** **Clarification A** — endorse, with explicit owner commitment to a repair queue cadence (weekly review minimum).
- **Approval wording:** *"F-04-APPX-REC: I approve Clarification A — nightly read-only detection + alerting; repair is manual, human-authorised, audited."*

### D-4 — F-04-APPX-NS no-show invariant + release model

- **What it means:** When a patient doesn't show up, we mark the appointment `no_show`. Today that doesn't free up the slot. The question is **how** we free it up. "Design A" says: classification and slot-release are two separate events; the release happens in its own transaction, driven by manual operator action or F-04-07 Option C's automation.
- **Existing evidence:** [appointments.service.ts](apps/api/src/modules/appointments/appointments.service.ts) status-update path releases `is_booked` on `cancelled` only, not on `no_show`.
- **Why DentalEase needs it:** F-04-07 (approved) requires distinct events with a grace period.
- **Technical implications:** no new columns; adds a release handler service + scheduler integration.
- **Business impact:** operators can release the slot manually after grace period; clinics with automation enabled get hands-off release.
- **Risks of approving:** under Design A, `is_booked=true` can mean **three different things** (active booking / no_show awaiting release / completed appointment not released). Reconciliation queries must distinguish by joining to the appointment status. **The brief understates this** — see §4 concern #3.
- **Risks of deferring:** no-show automation can't land.
- **My validated recommendation:** **Option 2-revised + Design A** — endorse. Design B (adding `no_show_at`/`slot_released_at` columns) would be cleaner but requires a separate schema change. Defer Design B.
- **Approval wording:** *"F-04-APPX-NS: I approve Option 2-revised with Design A (no new columns; release is a separate `$transaction` from classification)."*

### D-5 — F-04-APPX-CMPL completed status + slot release timing

- **What it means:** When an appointment is marked `completed`, should the slot immediately become free, or stay held? Four options (A keep current, B release-on-completion, C explicit close-out, D clock-elapsed).
- **Existing evidence:** today `is_booked=true` stays true after completion.
- **Why DentalEase needs it:** determines whether walk-ins can reuse a slot whose scheduled appointment finished early.
- **Technical implications:** Option B is simplest (one more line in the completion handler); Option D needs a scheduler.
- **Business impact:** depends on your clinic's workflow. If dentists frequently extend treatment into the booked window, keep current (A). If slots end on time, release on completion (B).
- **Risks of approving B naively:** if a dentist is still working, a receptionist might book a walk-in into the "newly free" slot.
- **Risks of deferring:** D-7's STALE-2 release-handler probe predicate depends on this decision. **If deferred, Stage 2 code must handle both branches at codegen time.** See §4 concern #4.
- **My validated recommendation:** **No pre-recommendation** — honest policy question. If pressed, I would lean **Option A (keep current)** because the slot clock-time window already provides the natural release signal; walk-ins against a completed-but-still-held slot are an edge case worth operator attention.
- **Approval wording:** *"F-04-APPX-CMPL: I select Option ___ (A / B / C / D)."*

### D-6 — F-04-APPX-HIST historical retention (H-1…H-4)

- **What it means:** When an appointment reaches a terminal state (cancelled, rescheduled, no_show, completed), should it keep its `slot_id` pointer? Should we add a `historic_slot_id` column? Is `rescheduled_from_id` enough? Do we need audit rows for every state change?
- **Existing evidence:** today cancel and reschedule NULL `slot_id`; no_show and completed retain it.
- **Why DentalEase needs it:** affects audit history + the STALE-2 release-handler's handling of `appointments.A.slot_id`.
- **Technical implications:** H-1 drives the release-handler's code at Step 2 (null or retain `A.slot_id`?). H-2 (add `historic_slot_id`) is a separate schema change not granted by this decision. H-4 (audit rows) uses existing `AuditAction='update'` with `meta.event_name`.
- **Risks of approving:** choosing the brief's default `H-1=1-A` commits you to a specific STALE-2 release-handler protocol branch. You cannot flip to 1-B/1-C later without touching the handler.
- **Risks of deferring:** the STALE-2 release-handler cannot be finalised at code-review time.
- **My validated recommendation:** **No pre-recommendation.** If pressed, lean **H-1 = 1-A** (keep NULLing, extend to no-show for consistency), **H-2 = 2-A** (no new column), **H-3 = 3-A** (reschedule chain is sufficient today), **H-4 = 4-B** (add in-tx audit rows, no enum migration). This matches the brief's default.
- **Approval wording:** *"F-04-APPX-HIST: H-1 = ___, H-2 = ___, H-3 = ___, H-4 = ___."*

### D-7 — F-04-APPX-NS-STALE stale-release safety protocol

- **What it means:** When a no-show release fires, **how do we prove the slot still belongs to that no-show appointment**, so we don't accidentally free up a slot that has since been re-booked?
  - **STALE-1:** no schema change; rely on application logic + strict DB-role boundary (`app_rw` only) + operational policy.
  - **STALE-2:** add a column `appointment_slots.current_appointment_id` that explicitly names the owner.
- **Existing evidence:** no back-reference column today; no DB-role boundary codified in the repo.
- **Why DentalEase needs it:** without ownership proof, a delayed or retried release could clear a now-valid booking.
- **Technical implications:** STALE-2 requires a schema migration + updates to **five writers** (W-2 booking, W-3 cancel, W-5/W-6 reschedule, W-8 scheduling, W-R release, W-C completion if CMPL=B). STALE-1 requires owner-approved role grants + maintenance-window pause + R-W7 remediation.
- **Business impact:** STALE-2 is more robust; STALE-1 is lighter-weight but depends on operator discipline.
- **Risks of approving STALE-2:** engineering cost is real — ~5 writer paths touched; expand-and-contract rollout S1–S9.
- **Risks of approving STALE-1:** the repo cannot prove the role boundary is enforced; a superuser or rogue process could still corrupt state.
- **Risks of deferring:** no-show release cannot land safely.
- **My validated recommendation:** **STALE-2** for long-term correctness. If your deployment timing can't accept the schema change now, **STALE-1 as interim with D-10's R-W7 remediation still landed**.
- **Approval wording:** *"F-04-APPX-NS-STALE: I select ___ (STALE-1 / STALE-2)."*

### D-8 — Composite FK for cross-clinic enforcement (OPTIONAL)

- **What it means:** Add a database rule that says "a slot owned by appointment A must belong to the same clinic as A". Today this is only enforced by application code.
- **Existing evidence:** no composite FK; single-column FKs rely on application `clinicId` filtering.
- **Why DentalEase needs it:** defence-in-depth against cross-tenant data corruption from bugs or direct SQL.
- **Technical implications:** add a composite unique index on `appointments(clinic_id, id)` + a composite FK from `appointment_slots`. Prisma supports this.
- **Risks of approving:** very low; an extra index and constraint.
- **Risks of deferring:** cross-clinic bugs can produce silent violations (unlikely under current code but possible).
- **My validated recommendation:** **Approve** — defence-in-depth is cheap here.
- **Approval wording:** *"F-04-APPX composite FK: I approve the supplementary composite FK on `(clinic_id, current_appointment_id)` under STALE-2."*
- **Note:** this decision applies only if D-7 = STALE-2.

### D-9 — S9 CHECK constraint (OPTIONAL, DEFERRED)

- **What it means:** After STALE-2 has run cleanly for an observation window (e.g. 30 days with zero reconciliation drift), add a database CHECK constraint that enforces "`is_booked=true` ⇔ `current_appointment_id IS NOT NULL`".
- **Existing evidence:** none — this is a future safeguard.
- **Why DentalEase needs it:** final declarative lock; makes invariant violations impossible rather than just detectable.
- **Technical implications:** one migration adding the CHECK constraint.
- **Risks of approving now:** none — activation is deferred to post-observation sign-off.
- **Risks of deferring entirely:** reconciliation remains the only safety net.
- **My validated recommendation:** **Approve in principle; defer activation**.
- **Approval wording:** *"F-04-APPX S9 CHECK: I approve in principle; activation requires explicit post-observation sign-off."*

### D-10 — STALE-2 schema change + soft-delete-only policy + R-W7 remediation (BUNDLE)

- **What it means:** Three logically distinct items bundled into one owner-review session for convenience.
  - **STALE-2 schema change:** `ALTER TABLE appointment_slots ADD COLUMN current_appointment_id UUID NULL` + FK `ON DELETE RESTRICT` + partial UNIQUE index.
  - **Soft-delete-only policy:** `appointments` is never hard-deleted in production. Written policy, not code.
  - **R-W7 remediation:** fix a bug in [scheduling.service.ts:118](apps/api/src/modules/clinic-management/scheduling.service.ts:118) where a slot is created outside the transaction wrapping the appointment INSERT, producing a narrow orphan window.
- **Existing evidence:** W-7 bug verified; no soft-delete policy documented; no back-reference column.
- **Why DentalEase needs it:** all three are prerequisites for STALE-2 to work correctly.
- **Technical implications:** schema migration + service-layer PR + policy document.
- **Risks of approving the bundle as-is:** the three items are logically independent. Approving them together is efficient but **you might want to approve one and defer another**. See §4 concern #5.
- **My validated recommendation:** **De-bundle before deciding.** All three ARE necessary for STALE-2, but soft-delete-only policy is useful under STALE-1 too (and even without any F-04-APPX work). Signal separately.
- **Approval wording:** *"STALE-2 schema change: ___ ; Soft-delete-only policy: ___ ; R-W7 remediation: ___ ."*

---

## 3. Prioritisation

### A. Essential database-integrity decisions (must approve)

- **D-1 OWN-04** — unblocks everything.
- **D-2 F-04-APPX** — biggest DB-level safeguard.
- **D-3 F-04-APPX-REC** — drift detection.

### B. Appointment-lifecycle decisions

- **D-4 F-04-APPX-NS** — no-show release model.
- **D-7 F-04-APPX-NS-STALE** — STALE-1 or STALE-2.
- **D-10 STALE-2 bundle** (if D-7 = STALE-2) — de-bundle recommended.

### C. Business-policy decisions requiring owner judgement

- **D-5 F-04-APPX-CMPL** — completed-release timing.
- **D-6 F-04-APPX-HIST** — H-1…H-4 retention sub-questions.

### D. Optional improvements that can be deferred

- **D-8 composite FK** — defence-in-depth; approvable now with no downside.
- **D-9 S9 CHECK** — approve in principle; activate later.

### Minimum decisions to unblock engineering tasks

| Engineering task | Decisions required |
|---|---|
| Prisma schema alignment PR (remove `@unique`) | D-1 |
| Appointment partial unique index migration | D-1, D-2 |
| Reconciliation detection job | D-1, D-2, D-3 |
| No-show release handler (manual + F-04-07 Option C automation) | D-1, D-2, D-4, D-5, D-6 |
| STALE-2 back-reference column + FK + partial UNIQUE | D-1 through D-7, D-10 (schema sub-item) |
| R-W7 service-layer PR | D-10 (R-W7 sub-item) |
| Composite FK PR | D-1 through D-7, D-10, D-8 |
| S9 CHECK migration (future) | D-1 through D-7, D-10, D-9 (deferred activation) |
| Soft-delete-only policy document | D-10 (policy sub-item) |

---

## 4. Concerns and corrections to the prior brief

Four points where the prior brief's wording needs sharpening:

1. **Pre-flight duplicate check (D-2) is not a yes/no gate — it's an operational workflow.** If the production `appointments` table contains any active rows with duplicate `slot_id`, the migration fails and nobody has authorised a reconciliation procedure. The prior brief treats this as a trivial precondition; I recommend owner commit to a **duplicate-reconciliation procedure** as part of D-2 approval.

2. **Reconciliation queue (D-3) grows without owner cadence.** A nightly read-only detection job writes audit rows but changes nothing. If operator-authorised repair is not performed regularly, the alert queue bloats. Recommend D-3 approval include an explicit **weekly minimum review cadence**.

3. **Design A (D-4) overloads `is_booked`.** Under Design A, `is_booked=true` means three different things (active / no-show hold / completed hold) and reconciliation queries must join to appointment status to disambiguate. Design A is still the right choice given the constraints, but the owner should be aware this complicates reporting queries. The prior brief didn't surface this.

4. **D-5 deferral breaks D-7's protocol finalisation.** The STALE-2 release-handler probe predicate includes `'completed'` **only if** CMPL = A (keep current). If D-5 is deferred past D-7, Stage 2 code must either carry both branches or stall. Recommend D-5 land **before or together with** D-7.

5. **D-10 bundling hides independent approvals.** Soft-delete-only policy is sensible regardless of STALE-1/STALE-2 choice. R-W7 remediation is a bug fix that stands alone. STALE-2 schema change is the actual STALE-2 enabler. **De-bundle before approving.**

---

## 5. Final decision table

| ID | Decision | Category | Recommended | Dependencies | Can defer? |
|---|---|---|---|---|---|
| D-1 | OWN-04 cardinality | A — Integrity | **1:N** | — | Blocks all others |
| D-2 | F-04-APPX partial unique | A — Integrity | **Approve** + reconciliation procedure | D-1 | Blocks DB double-booking protection |
| D-3 | F-04-APPX-REC | A — Integrity | **Clarification A** + weekly review cadence | D-1, D-2 | Blocks drift detection |
| D-4 | F-04-APPX-NS | B — Lifecycle | **Option 2-revised + Design A** | D-1, D-2 | Blocks no-show release |
| D-5 | F-04-APPX-CMPL | C — Policy | **No pre-rec.** (lean A) | D-1, D-2 | **Should land with D-7** |
| D-6 | F-04-APPX-HIST | C — Policy | **No pre-rec.** (lean H-1=1-A, H-2=2-A, H-3=3-A, H-4=4-B) | D-1 | Blocks STALE-2 protocol finalisation |
| D-7 | F-04-APPX-NS-STALE | B — Lifecycle | **STALE-2** long-term; STALE-1 interim | D-1…D-6 | Blocks no-show release safety |
| D-8 | Composite FK | D — Optional | **Approve** | D-7 = STALE-2 | Yes — defence-in-depth |
| D-9 | S9 CHECK | D — Optional | **Approve in principle; defer activation** | D-7 = STALE-2 | Yes — activation deferred |
| D-10 | STALE-2 bundle | B — Lifecycle | **De-bundle; approve the three sub-items separately** | D-7 = STALE-2 (for schema + R-W7); policy approvable standalone | Partial |

---

## 6. Outstanding technical uncertainties

- Pre-flight duplicate count on production `appointments` table (unknown; must be measured before D-2 executes).
- Prisma 5.20 behaviour for `CREATE UNIQUE INDEX CONCURRENTLY` through `migrate deploy` (documented but **NOT VERIFIED** on this project's DB).
- Prisma 5.20 error-shape for deadlock `40P01` / `P2034` (NOT VERIFIED).
- Full module-level audit confirming only `app_rw` writes `appointments`/`appointment_slots` (INSUFFICIENT EVIDENCE — only appointments and scheduling-service writer paths line-verified; other modules not audited).
- B-2 role artefacts (role grants + `pg_hba.conf`) codified anywhere in the repository (NOT VERIFIED).
- PAC-LG-007 backup/restore drill status (NOT VERIFIED).
- F-04-07 Option C scheduler implementation scope (NOT IMPLEMENTED today).

These uncertainties do not block the owner's decisions below; they are implementation prerequisites before Stage 2 execution.

---

## 7. Governance

- No application source, Prisma schema, canonical SQL, enum, column, migration, Razorpay configuration, Prisma client, or database state modified by this review.
- No commit, push, merge, reset, stash, clean, or branch switch.
- No database connection, test execution, or production credential inspection.
- No owner approval filled.
- Existing approved decisions (F-04-06, F-04-07, F-05-02, F-05-03 chain, F-02, F-04, F-05-03e, F-05-03f) preserved.
- F-05-03 refund governance **deferred**.
- Stage 2 implementation **NOT AUTHORISED**.
- PR #4 merge **NOT AUTHORISED**.
- Gate 4 production adoption **NO-GO**.
- Repository **not production-ready**.

---

## 8. Related documents

- [docs/database/DENTALEASE_OWN04_F04_APPX_OWNER_DECISION_BRIEF_V1.md](docs/database/DENTALEASE_OWN04_F04_APPX_OWNER_DECISION_BRIEF_V1.md)
- [docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_10.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_10.md)
- [docs/database/DENTALEASE_DATABASE_INTEGRITY_ASSESSMENT_V1.md](docs/database/DENTALEASE_DATABASE_INTEGRITY_ASSESSMENT_V1.md)
- [docs/database/OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md)
