# DentalEase — OWN-04 + F-04-APPX Owner Decision Brief v1

**Status:** DECISION BRIEF — no approval recorded
**Prepared by:** Claude (independent read-only verification)
**Project authority:** Ravindra Kumar Shori — Business Owner, Database Architect, DBA, Lead Programmer
**Date:** 2026-12-05
**Branch:** `db/r01-r02-prep` at HEAD `eaa948a0f834c1d147f24af17d86b6825599802e`
**Primary reference:** [docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_10.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_10.md)
**Scope:** OWN-04 + the F-04-APPX decision chain only. Refund workstream (F-05-03*) **deferred**.

Governance preserved: Stage 2 **NOT AUTHORISED**, PR #4 merge **NOT AUTHORISED**, Gate 4 **NO-GO**. All existing approved decisions (F-04-06, F-04-07, F-05-02, F-05-03 chain, F-02, F-04, F-05-03e, F-05-03f) unchanged.

This brief lists **ten independent decisions**. Each must be approved, rejected, or deferred on its own. **Do not record any approval on Ravindra's behalf.** Full technical detail is in v1.10; this brief surfaces only what the owner needs to decide.

---

## 1. Classification

| Kind | Decisions | Must land before any Stage 2 PR |
|---|---|---|
| **Mandatory integrity safeguards** | D-1, D-2, D-3, D-4, D-5, D-6, D-7, D-10 | Yes (each gates the others as noted) |
| **Optional design improvements** | D-8 (composite FK), D-9 (S9 CHECK) | No — defer-safe |

---

## 2. Decisions

### D-1 — OWN-04: `appointments.slot_id` cardinality

- **Status:** PENDING OWNER APPROVAL
- **Problem:** Prisma declares `slotId @unique` (1:1); canonical SQL has no unique constraint (1:N). The split is inconsistent and gates every other decision below.
- **Verified evidence:** [database/schema.prisma:574–580](database/schema.prisma:574); canonical SQL lacks the constraint; service-layer cancel/reschedule at [appointments.service.ts:220, 295](apps/api/src/modules/appointments/appointments.service.ts:220) explicitly NULLs `slotId` with a comment citing the Prisma `@unique`.
- **Proposed options:**
  - **(A) 1:N — remove `@unique` from Prisma** — matches the canonical SQL, preserves audit pairs, enables the partial unique index in D-2.
  - (B) 1:1 — add straight UNIQUE in SQL, keep Prisma `@unique`; loses 1:N audit flexibility and forces a historical-mutation migration.
- **Tables affected:** `appointments`.
- **Implications:**
  - 1:N preserves `rescheduled_from_id` audit pairs and prepares the schema for STALE-2.
  - 1:1 collapses history into a separate audit table (not designed).
- **Risks of deferring:** every F-04-APPX decision below is blocked; no DB-level double-booking protection lands.
- **Dependencies:** none upstream.
- **Recommended decision:** **(A) 1:N**.
- **Engineering authorisation granted on approval:** Prisma edit to remove `@unique` on `Appointment.slotId` + a tracked Stage-1 alignment PR (no SQL execution beyond Prisma generate).

**Approval wording (owner to paste once chosen):**
> *OWN-04: I approve Option A — remove `@unique` from `Appointment.slotId` in Prisma; canonical SQL remains 1:N. Signed: Ravindra Kumar Shori, 2026-__-__.*

---

### D-2 — F-04-APPX: appointment partial unique index

- **Status:** PENDING OWNER APPROVAL
- **Problem:** No DB-level enforcement of "one active appointment per slot" — current protection is service-layer atomic claim only.
- **Verified evidence:** [appointments.service.ts:150](apps/api/src/modules/appointments/appointments.service.ts:150) atomic claim on `is_booked`.
- **Proposed solution:** `CREATE UNIQUE INDEX CONCURRENTLY appointments_slot_id_active_uniq ON appointments(slot_id) WHERE slot_id IS NOT NULL AND status IN ('scheduled','confirmed','in_progress');`
- **Tables affected:** `appointments`.
- **Implications:** DB-level duplicate-active protection; existing bookings must be duplicate-free (pre-flight read-only query required).
- **Risks of deferring:** direct-SQL double-booking remains undetected.
- **Dependencies:** D-1 (OWN-04 = 1:N).
- **Recommended decision:** **Approve**, predicate as stated.
- **Engineering authorisation granted on approval:** one migration folder containing **only** the `CREATE UNIQUE INDEX CONCURRENTLY` statement; mandatory pre-flight duplicate check; disposable PG 18.6 rehearsal; three-stage DBA + owner + ops sign-off before production run.

**Approval wording:**
> *F-04-APPX: I approve the partial unique index `appointments_slot_id_active_uniq` with predicate `slot_id IS NOT NULL AND status IN ('scheduled','confirmed','in_progress')`, subject to pre-flight duplicate check returning zero rows and successful disposable-DB rehearsal. Signed: Ravindra Kumar Shori, 2026-__-__.*

---

### D-3 — F-04-APPX-REC: reconciliation scope + repair authority

- **Status:** PENDING OWNER APPROVAL
- **Problem:** F-04-06 principle 5 mandates "detect and report inconsistencies and support controlled repair". Reconciliation job scope (read-only vs with automated repair) must be specified.
- **Proposed options:**
  - **(A) Clarification A — manual-only, read-only detection job + human-authorised manual repair** — safest.
  - (B) Enumerated automated repair classes approved by owner — operator-workload optimisation.
  - (C) Owner-defined other.
- **Tables affected:** `audit_logs` (writes per discrepancy).
- **Implications:** nightly read-only job emits `audit_logs` rows with `action='update'`, `entityType='appointment_slots'`, `meta.event_name='reconcile.appointment_slots'`. No AuditAction enum change required.
- **Risks of deferring:** no drift detection in production.
- **Dependencies:** D-1, D-2.
- **Recommended decision:** **(A) Clarification A**.
- **Engineering authorisation granted on approval:** reconciliation detection job + alerting + manual repair API; no automatic repair.

**Approval wording:**
> *F-04-APPX-REC: I approve Clarification A — nightly read-only detection + alerting; repair is manual, human-authorised, audited. Signed: Ravindra Kumar Shori, 2026-__-__.*

---

### D-4 — F-04-APPX-NS: no-show invariant + release model

- **Status:** PENDING OWNER APPROVAL
- **Problem:** Classification to `no_show` today leaves `is_booked=true` on the slot; F-04-07 Option C requires distinct classification and release events with a configurable grace period.
- **Verified evidence:** [appointments.service.ts](apps/api/src/modules/appointments/appointments.service.ts) status-update path releases `is_booked` only on `cancelled`, not on `no_show`.
- **Proposed options:**
  - 1. Widen the partial-index predicate to include `no_show` — **NOT RECOMMENDED** (conflicts with F-04-07 Option C provisions 1, 3, 4, 6).
  - **(2-revised) Design A** — release is a separate event; manual (F-04-07 provision 2) and automatic (F-04-07 provisions 3–4) release handlers both update `is_booked=false` in their own `$transaction`; **no new columns**.
  - 2-revised Design B — same, but add `appointments.no_show_at` and `appointments.slot_released_at` columns for richer audit. Requires separate schema-change authorisation.
  - 3. Trigger-based enforcement (not authorised).
  - 4. Accept gap and delegate entirely to F-04-07 Option C.
- **Tables affected:** `appointment_slots`.
- **Implications:** existing `is_booked` semantics retained under Design A; Design B stronger audit at schema cost.
- **Risks of deferring:** no-show automation cannot land cleanly.
- **Dependencies:** D-1, D-2.
- **Recommended decision:** **Option 2-revised + Design A**.
- **Engineering authorisation granted on approval:** release-handler service + F-04-07 Option C scheduler. Design B schema fields NOT granted by this approval.

**Approval wording:**
> *F-04-APPX-NS: I approve Option 2-revised with Design A (no new columns; release is a separate `$transaction` from classification). Signed: Ravindra Kumar Shori, 2026-__-__.*

---

### D-5 — F-04-APPX-CMPL: completed status + slot release timing

- **Status:** PENDING OWNER APPROVAL
- **Problem:** Today `is_booked` is NOT released on `completed`. The "completed" semantics (treatment-done vs workflow-done vs clock-elapsed) must be chosen.
- **Proposed options:**
  - (A) Keep current — no release on `completed`.
  - (B) Release on completion in the same `$transaction` — symmetric with NS.
  - (C) Close-out API — separate endpoint drives release.
  - (D) Clock-aware scheduler release when slot window elapses.
- **Tables affected:** `appointment_slots`, `appointments`.
- **Implications:** affects whether the slot is reusable within the same clock window.
- **Risks of deferring:** residual `is_booked=true` on terminal rows complicates reconciliation D-queries; the probe status set in STALE-2 code depends on this choice.
- **Dependencies:** D-1, D-2.
- **Recommended decision:** **No pre-recommendation** — policy question depending on operational slot-reuse intent. A sensible default is **(B) release on completion in same `$transaction`** if slots are typically long enough to end with completion; **(A) keep current** if dentists commonly extend treatment into the slot window.
- **Engineering authorisation granted on approval:** matches chosen option.

**Approval wording:**
> *F-04-APPX-CMPL: I select Option ___ (A / B / C / D). Signed: Ravindra Kumar Shori, 2026-__-__.*

---

### D-6 — F-04-APPX-HIST: terminal-status retention policy

- **Status:** PENDING OWNER APPROVAL. Four independent sub-questions (H-1…H-4).
- **Problem:** Does `appointments.slot_id` remain populated on terminal rows (cancelled / rescheduled / no_show / completed)? Is audit trail sufficient today?
- **Sub-questions:**
  - **H-1 `slot_id` retention:** 1-A keep current NULLing · 1-B retain on all terminal rows (service-layer change) · 1-C NULL on all (consistent universal).
  - **H-2 `historic_slot_id` column:** 2-A do not add · 2-B add (**separate schema-change authorisation**).
  - **H-3 `rescheduled_from_id` sufficiency:** 3-A sufficient (reschedule chain only) · 3-B insufficient (all terminal transitions need back-pointer).
  - **H-4 `audit_logs` requirement:** 4-A current HTTP-interceptor coverage · 4-B in-tx `audit_logs` for every terminal transition · 4-C expand `AuditAction` enum (requires separate migration).
- **Tables affected:** `appointments`, `audit_logs`.
- **Implications:** H-1 directly affects STALE-2 release-handler protocol — the release must either NULL `A.slot_id` or leave it, depending on this choice.
- **Risks of deferring:** STALE-2 release pseudocode cannot be finalised.
- **Dependencies:** D-1.
- **Recommended decision:** **No pre-recommendation.** Sensible default: H-1 = 1-A, H-2 = 2-A, H-3 = 3-A, H-4 = 4-B (adds in-tx audit without enum migration).
- **Engineering authorisation granted on approval:** service-layer path per H-1/H-2 choices; in-tx audit writes per H-4 choice.

**Approval wording:**
> *F-04-APPX-HIST: H-1 = ___, H-2 = ___, H-3 = ___, H-4 = ___. Signed: Ravindra Kumar Shori, 2026-__-__.*

---

### D-7 — F-04-APPX-NS-STALE: stale-release safety protocol (STALE-1 vs STALE-2)

- **Status:** PENDING OWNER APPROVAL
- **Problem:** Protect a no-show release against the "slot already re-booked" race.
- **Proposed options:**
  - **(STALE-1) Current schema + ownership-probe protocol + enforced DB-role boundary (B-2) + R-W7 + maintenance-window pause.** Viable only if B-2 can be enforced operationally.
  - **(STALE-2) Add `appointment_slots.current_appointment_id UUID?` back-reference + `ON DELETE RESTRICT` FK + partial UNIQUE index.** Separate schema change; strongest runtime ownership proof.
- **Tables affected:** `appointment_slots` (STALE-2 adds column).
- **Implications:** STALE-2 provides direct runtime attribution; STALE-1 relies on operational policy the repo cannot enforce.
- **Risks of deferring:** no-show release cannot be safely enabled.
- **Dependencies:** D-1, D-2, D-4, D-5, D-6, and (for STALE-2) a separate schema-change authorisation.
- **Recommended decision:** **STALE-2** for long-term operation. If STALE-2 schema change timing is constrained, **STALE-1 as interim**.
- **Engineering authorisation granted on approval:** matches chosen option; for STALE-2, authorisation is for the **direction only** — the schema change itself remains D-10 below.

**Approval wording:**
> *F-04-APPX-NS-STALE: I select ___ (STALE-1 / STALE-2). Signed: Ravindra Kumar Shori, 2026-__-__.*

---

### D-8 — Composite FK for cross-clinic enforcement (OPTIONAL)

- **Status:** PENDING OWNER APPROVAL. Optional design improvement.
- **Problem:** No DB-level enforcement that `appointment_slots.clinic_id = appointments.clinic_id` on the back-reference; application-layer only.
- **Proposed solution:** add a composite FK `(clinic_id, current_appointment_id) → appointments(clinic_id, id)` with MATCH SIMPLE, supplementing the single-column FK. Requires `CREATE UNIQUE INDEX appointments_clinic_id_id_uniq`.
- **Tables affected:** `appointments`, `appointment_slots`.
- **Implications:** declarative cross-clinic defence (invariant V-4). Low implementation cost.
- **Risks of deferring:** cross-clinic bugs or bad data can produce silent violations.
- **Dependencies:** D-7 (STALE-2 must be chosen; composite FK applies to the new column).
- **Recommended decision:** **Approve** as a defence-in-depth measure.
- **Engineering authorisation granted on approval:** one additional migration adding the composite FK and supporting composite unique index.

**Approval wording:**
> *F-04-APPX composite FK: I approve the supplementary composite FK on `(clinic_id, current_appointment_id)` under STALE-2. Signed: Ravindra Kumar Shori, 2026-__-__.*

---

### D-9 — S9 CHECK constraint (OPTIONAL)

- **Status:** PENDING OWNER APPROVAL. Optional design improvement, deferred until data is clean.
- **Problem:** After S5 backfill is clean, a CHECK constraint can enforce `(is_booked=true AND current_appointment_id IS NOT NULL) OR (is_booked=false AND current_appointment_id IS NULL)` declaratively.
- **Proposed solution:** add the CHECK constraint after an owner-defined observation window (N days) with zero reconciliation drift.
- **Tables affected:** `appointment_slots`.
- **Implications:** declarative enforcement of invariants V-6/V-7.
- **Risks of deferring:** reconciliation remains the only safety net.
- **Dependencies:** D-7 (STALE-2 in place) + R-W7 landed + clean reconciliation window.
- **Recommended decision:** **Approve in principle; defer activation until observation window passes.**
- **Engineering authorisation granted on approval:** one additional migration adding the CHECK constraint, gated on explicit activation decision.

**Approval wording:**
> *F-04-APPX S9 CHECK: I approve in principle; activation requires explicit post-observation sign-off. Signed: Ravindra Kumar Shori, 2026-__-__.*

---

### D-10 — STALE-2 schema change + soft-delete-only policy + R-W7 remediation (bundle)

- **Status:** PENDING OWNER APPROVAL. Three separately authorised sub-items packaged for one owner review session.
- **Sub-items:**
  - **STALE-2 schema change:** `ALTER TABLE appointment_slots ADD COLUMN current_appointment_id UUID NULL` + FK `ON DELETE RESTRICT` + partial UNIQUE index.
  - **Soft-delete-only policy:** `appointments` is never hard-deleted in production (cancel sets status; purge requires owner-authorised release-before-delete procedure). Drafted in v1.10 §8.
  - **R-W7 remediation:** move the W-7 slot-create at [scheduling.service.ts:118](apps/api/src/modules/clinic-management/scheduling.service.ts:118) inside the `$transaction` wrapping the appointment INSERT.
- **Tables affected:** `appointment_slots`; service-layer code only for R-W7.
- **Implications:** together enable the STALE-2 architecture to function safely.
- **Risks of deferring:** D-7 cannot proceed as STALE-2.
- **Dependencies:** D-7 = STALE-2.
- **Recommended decision:** **Approve all three sub-items.**
- **Engineering authorisation granted on approval:** migration PR for the column + FK + index; service-layer PR for R-W7; service-layer policy document for soft-delete.

**Approval wording:**
> *STALE-2 schema change + soft-delete-only policy + R-W7 remediation: I approve all three. Signed: Ravindra Kumar Shori, 2026-__-__.*

---

## 3. Dependency graph (owner-decision-order)

```
D-1 (OWN-04)
  ├── D-2 (F-04-APPX partial unique index)
  │     ├── D-3 (F-04-APPX-REC reconciliation)
  │     ├── D-4 (F-04-APPX-NS no-show)
  │     │     └── D-7 (NS-STALE direction) ──┐
  │     ├── D-5 (F-04-APPX-CMPL completed)   │
  │     ├── D-6 (F-04-APPX-HIST H-1…H-4)     │
  │     │     └── drives D-7's pseudocode    │
  │     └── D-7 (NS-STALE) ──────────────────┤
  │                                          ↓
  │                                     D-10 bundle (if D-7 = STALE-2)
  │                                       ├── STALE-2 schema change
  │                                       ├── Soft-delete-only policy
  │                                       └── R-W7 remediation
  │                                       └── D-8 (composite FK) ──┐
  │                                                                 ↓
  │                                                          D-9 (S9 CHECK, deferred)
  │
  └── (independent of D-2…D-9)
```

---

## 4. Engineering tasks that become eligible after approval

| Decision approved | Eligible engineering tasks |
|---|---|
| **D-1** | Prisma edit to remove `@unique` from `Appointment.slotId` (schema alignment PR). |
| **D-2** | Partial unique index migration PR (gated on pre-flight duplicate check + disposable-DB rehearsal + three-stage sign-off). |
| **D-3** | Reconciliation detection job + manual repair API. |
| **D-4** | No-show release handler service (manual + automatic paths per F-04-07 Option C). |
| **D-5** | Completed-release service-layer behaviour per chosen option. |
| **D-6** | Service-layer `slot_id` handling + in-tx audit per H-1/H-2/H-4 choices. |
| **D-7 STALE-1** | B-2 role-grant policy artefacts + maintenance-window pause config. |
| **D-7 STALE-2** | Dependencies on D-10 bundle. |
| **D-8** | Composite FK migration PR (separate from D-10 bundle). |
| **D-9** | S9 CHECK constraint migration PR (deferred). |
| **D-10** | STALE-2 column + FK + index migration PR + soft-delete policy document + R-W7 service-layer PR. |

**Stage 2 integration PR** (combining migrations + service-layer release + reconciliation + retry wrapper + idempotency key + constraint-aware P2002 handler) becomes eligible only when **D-1 through D-7 plus D-10** have all landed.

---

## 5. Items explicitly out of scope of this brief

- F-05-03 refund workstream governance (GOV-01 / GOV-01b / GOV-02) — **deferred**.
- F-05-04, F-05-06, F-05-07, F-05-APPX — billing track, separate brief.
- OWN-05 (invoice-appointment cardinality) — separate brief.
- OWN-01, OWN-02, OWN-03 — earlier open items; separate brief.
- F-04 AuditAction enum expansion migration — design approved; implementation separate.
- Inventory + Recall (NOT DESIGNED).
- CI workflow addition.

---

## 6. Governance

- Design approval ≠ implementation authorisation.
- Each engineering task above requires its own three-stage DBA + owner + ops sign-off before production.
- Backup/restore drill (PAC-LG-007) must be current before any production migration run.
- Disposable PG 18.6 + Prisma 5.20 rehearsals R-1 through R-12 + R-W7 (detailed in v1.10) must complete before Stage 2 integration.
- **Stage 2 implementation: NOT AUTHORISED** by this brief.
- **PR #4 merge: NOT AUTHORISED.**
- **Gate 4 production adoption: NO-GO.**
- Refund workstream held unchanged.
- Repository is **not production-ready**.

---

## 7. Related documents

- [docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_10.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_10.md) (+ v1 through v1.9)
- [docs/database/DENTALEASE_DATABASE_INTEGRITY_ASSESSMENT_V1.md](docs/database/DENTALEASE_DATABASE_INTEGRITY_ASSESSMENT_V1.md)
- [docs/database/OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md)
- [docs/database/CORE_CLINIC_FEATURE_PRIORITISATION.md](docs/database/CORE_CLINIC_FEATURE_PRIORITISATION.md)
