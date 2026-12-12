# DentalEase — Database Integrity Assessment v1

**Status:** ASSESSMENT ONLY — no implementation, no owner approvals
**Author:** Claude (independent read-only assessment)
**Project authority:** Ravindra Kumar Shori — Business Owner, Database Architect, DBA, Lead Programmer
**Date:** 2026-12-05
**Branch:** `db/r01-r02-prep` at HEAD `eaa948a0f834c1d147f24af17d86b6825599802e`
**Migration mechanism:** **Prisma 5.20** (`prisma migrate deploy --schema=../../database/schema.prisma`). No Alembic. Single baseline folder `database/migrations/00000000000000_init/` + `migration_lock.toml`.
**Model count:** 38 Prisma models in [database/schema.prisma](database/schema.prisma).
**CI:** `.github/workflows/` does **not** exist — no CI gate for migrations.

Governance (unchanged by this assessment):
- Stage 2 implementation **NOT AUTHORISED**.
- PR #4 merge **NOT AUTHORISED**.
- Gate 4 production adoption **NO-GO**.
- Refund workstream F-05-03 and its Gate-2 governance proposals (GOV-01/01b/02) held.
- All F-04-APPX decisions (OWN-04 and children) **PENDING OWNER APPROVAL**.

Approved financial safeguards preserved: F-04-06 (Option A), F-04-07 (Option C), F-05-02, F-05-03 + sub-decisions, F-02 (design), F-04 (design), F-05-03e (Option B), F-05-03f (Option A).

---

## 1. Executive summary

- **Baseline migration landed** in PR #4; the committed canonical SQL has a **known 1021-line / 345-operation standing drift** against the Prisma schema that is deliberately held under the `migrate resolve --applied` baseline-adoption model. Drift is not an unknown risk; it is documented and classified across 10 shape-clusters in [docs/database/](docs/database/).
- **Three P0 findings** concern financial-integrity or multi-tenant-correctness gaps that are gated by pending owner decisions: appointment partial unique index (F-04-APPX), invoice numbering race (F-05-06), and the no-show slot-ownership protocol (STALE-2 chain). None can be remediated without owner input.
- **Two P1 findings** concern audit coverage and transactional invoice creation (F-05-07) — both documented, design approved, implementation NOT AUTHORISED.
- Several **P2 preventive improvements** (reconciliation job, `webhook_events` idempotency, composite FK for cross-clinic enforcement) are design-ready and gated on upstream owner decisions.
- **No feature development is blocked** by this assessment — unrelated modules (patients, ehr, prescriptions, dental-chart, notifications, whatsapp, analytics, documents) can continue in parallel subject to the standing restrictions.

**Next three recommended tasks (details in §7):**
1. Resolve **OWN-04** (appointment↔slot cardinality) — unblocks F-04-APPX and STALE-2.
2. Apply the **Phase-0 governance documentation alignment** in the isolated `DentistAptSystem-phase0` worktree (patch currently fails `git apply --check` on CRLF/context mismatch; PS1 companion script is the apply path).
3. Resolve the **refund-governance corrections** F-05-03-GOV-01 / GOV-01b / GOV-02 to unblock Gate 2 PASS for the refund workstream.

---

## 2. Current database architecture

### 2.1 Facts

- **Target DB:** PostgreSQL 18.6.
- **ORM:** Prisma 5.20.0 (`^5.20.0` in [apps/api/package.json](apps/api/package.json)).
- **Schema:** 38 Prisma models in [database/schema.prisma](database/schema.prisma) covering tenants, users, patients, appointments, treatments, dental-chart, prescriptions, billing, payments, notifications, whatsapp, audit.
- **Baseline migration:** `database/migrations/00000000000000_init/` — single baseline folder adopted via `prisma migrate resolve --applied` (not `migrate deploy`), per [database/migrations/00000000000000_init/README.md](database/migrations/00000000000000_init/README.md).
- **Drift:** 1021 lines / 345 operations between canonical SQL and Prisma, classified into 10 shape-clusters A–J in prior pack documentation; 70 operations marked prohibited under the three-stage migration-safety policy.
- **Tenant isolation:** `clinicId` on every tenant-scoped model; `onDelete: Cascade` from `Clinic`. Enforced via `@ClinicId()` decorator at controller layer (NestJS).
- **Audit:** `AuditLog` model at [schema.prisma:1251–1269](database/schema.prisma:1251); `AuditAction` enum at [schema.prisma:245](database/schema.prisma:245) with seven values (`create | update | delete | login | logout | payment | export`).
- **CI:** `.github/workflows/` is absent — no automated CI gate for schema/migration changes.

### 2.2 Approved key models (with identified active issues)

| Model | Key issue (verified) |
|---|---|
| `Appointment` ([schema.prisma:574](database/schema.prisma:574)) | `slotId @unique` in Prisma (1:1); canonical SQL has no unique constraint (1:N). OWN-04 **PENDING**. |
| `AppointmentSlot` ([schema.prisma:546](database/schema.prisma:546)) | `is_booked` boolean overloaded for multiple occupancy meanings. No back-reference to current owner. |
| `Invoice` ([schema.prisma:752](database/schema.prisma:752)) | `appointmentId @unique` in Prisma (1:1); canonical SQL has no unique constraint. OWN-05 **PENDING**. |
| `Payment` ([schema.prisma:820](database/schema.prisma:820)) | Refunds stored as negative-amount rows; `razorpay_payment_id` overloaded for refund ids. Partial-refund ledger (F-05-03 Option B) approved as design only. |
| `AuditLog` ([schema.prisma:1251](database/schema.prisma:1251)) | Enum lacks `approve / reject / reverse / reconcile / refund`. Sparse coverage; HTTP interceptor writes outside service `$transaction`. |

---

## 3. Critical findings ranked P0–P3

### P0 findings (critical — immediate integrity / financial risk)

#### P0-1 — Appointment partial unique index not deployed (F-04-APPX)

- **Problem:** No DB-level protection against two active appointments on the same `slot_id`. Protection today is only the service-layer atomic claim on `appointment_slots.is_booked`.
- **Evidence:** [database/schema.prisma:574](database/schema.prisma:574) + canonical SQL; [apps/api/src/modules/appointments/appointments.service.ts:150](apps/api/src/modules/appointments/appointments.service.ts:150) (atomic claim).
- **Affected models:** `Appointment`, `AppointmentSlot`.
- **Business impact:** direct-SQL double-booking is undetected at DB layer; operator error can produce invariant violations.
- **Technical risk:** correctness of booking under adversarial concurrency relies on application-layer logic alone.
- **Dependencies:** OWN-04 (cardinality 1:1 vs 1:N) must resolve first.
- **Recommended remediation:** approve OWN-04 (recommended 1:N) → apply partial unique index `WHERE slot_id IS NOT NULL AND status IN ('scheduled','confirmed','in_progress')`. Verbatim design in [docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_10.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_10.md) §3.
- **Owner approval required?** **YES** — OWN-04 + F-04-APPX + F-04-APPX-REC + F-04-APPX-NS + F-04-APPX-CMPL + F-04-APPX-HIST + F-04-APPX-NS-STALE.
- **Unrelated development can continue?** YES.

#### P0-2 — Invoice numbering race (F-05-06) and non-transactional invoice create (F-05-07)

- **Problem:** `nextInvoiceNumber()` at [apps/api/src/modules/billing/billing.service.ts:20](apps/api/src/modules/billing/billing.service.ts:20) uses `COUNT(*) + 1` with no row-lock — classic duplicate-number race. `create()` at `billing.service.ts:28` is **not** wrapped in `prisma.$transaction` and does **not** `SELECT … FOR UPDATE` on the appointment row.
- **Evidence:** earlier audits in prior packs; parallel `nextPatientCode()` race flagged.
- **Business impact:** two concurrent invoices can share an invoice number; GST reporting integrity impacted.
- **Technical risk:** duplicate `(clinic_id, invoice_number)` collision possible under P2002; current code does not retry.
- **Dependencies:** F-05-06 and F-05-07 **PENDING**.
- **Recommended remediation:** wrap `create()` in `$transaction` + lock appointment row; replace `COUNT(*)+1` with a per-clinic sequence table or `UPDATE … RETURNING` counter.
- **Owner approval required?** **YES** (F-05-06, F-05-07).
- **Unrelated development can continue?** YES, but any new invoice-touching code should be deferred until these two land.

#### P0-3 — No-show slot ownership (STALE-2 chain)

- **Problem:** Classification to `no_show` does not release `is_booked`. Without a release handler and a back-reference column, the system cannot safely identify the owning appointment for a held slot; direct-SQL bypass is operationally mitigated only via role controls (B-2) which are not codified in the repository.
- **Evidence:** full analysis in v1.3 through v1.10 of the F-04-APPX pack; W-7 orphan window in [scheduling.service.ts:118–127](apps/api/src/modules/clinic-management/scheduling.service.ts:118).
- **Affected models:** `AppointmentSlot`, `Appointment`.
- **Business impact:** potential operational errors on slot reuse; auditability gap.
- **Technical risk:** indirect ownership attribution relies on operational boundary that the repo cannot prove.
- **Dependencies:** F-04-APPX-NS-STALE + STALE-2 schema change + R-W7 remediation.
- **Recommended remediation:** approve STALE-2 (Alt-1 back-reference column); land R-W7 orphan-fix PR separately; enforce DB-role boundary (B-2).
- **Owner approval required?** **YES** (STALE-2 schema change + R-W7 + B-2 policy).
- **Unrelated development can continue?** YES.

---

### P1 findings (high — must resolve before dependent workflows)

#### P1-1 — Audit log coverage insufficient; `AuditAction` enum incomplete

- **Problem:** `AuditInterceptor` ([apps/api/src/common/interceptors/audit.interceptor.ts](apps/api/src/common/interceptors/audit.interceptor.ts)) only captures HTTP mutating requests outside service transactions. `AuditAction` enum ([schema.prisma:245](database/schema.prisma:245)) lacks `approve / reject / reverse / reconcile / refund`. Refund/no-show-release/reconciliation paths have no in-tx audit.
- **Evidence:** interceptor registered via `APP_INTERCEPTOR` at [apps/api/src/app.module.ts:106](apps/api/src/app.module.ts:106); refund path at `razorpay.service.ts:336` does not write `audit_logs`.
- **Business impact:** audit trail incomplete for financial events and state transitions; compliance risk.
- **Technical risk:** HTTP interceptor writes are not transactional with state changes — audit may miss events on failure or diverge from state.
- **Dependencies:** F-04 (approved as design-only); enum migration **PENDING**.
- **Recommended remediation:** expand enum; add `tx.auditLog.create` in all internal state-change paths; keep HTTP interceptor as a supplement.
- **Owner approval required?** **YES** (F-04 enum migration).
- **Unrelated development can continue?** YES.

#### P1-2 — W-7 orphan window in scheduling service

- **Problem:** [scheduling.service.ts:118–127](apps/api/src/modules/clinic-management/scheduling.service.ts:118) `prisma.appointmentSlot.create({ data: { isBooked: true } })` runs **outside** the subsequent `$transaction` wrapping the appointment INSERT. If the inner tx aborts, the slot remains with `is_booked=true` and no owning appointment.
- **Evidence:** v1.6 §3.3 line-by-line verification.
- **Business impact:** orphan slots block legitimate rebooking; invariant I-A violated under STALE-2 proposal.
- **Technical risk:** rare but detectable; produces user-visible "slot already booked" errors.
- **Dependencies:** R-W7 remediation PR (separate authorisation).
- **Recommended remediation:** move slot-create inside the `$transaction`.
- **Owner approval required?** **YES** (R-W7).
- **Unrelated development can continue?** YES.

#### P1-3 — Tenant-isolation DB-level enforcement partial

- **Problem:** Cross-clinic protection relies on application layer (`@ClinicId()` decorator); DB has no composite-FK or trigger enforcing `child.clinic_id = parent.clinic_id`.
- **Evidence:** schema inspection — only `onDelete: Cascade` from `Clinic`; no composite FKs.
- **Business impact:** a bypassed service-layer write could create cross-clinic rows.
- **Technical risk:** under direct SQL or buggy code, cross-clinic references possible.
- **Dependencies:** none for assessment; composite FK requires separate schema authorisation.
- **Recommended remediation:** add composite FK `(clinic_id, parent_id) → parent(clinic_id, id)` on key relations (first candidate: `appointment_slots.current_appointment_id` under STALE-2).
- **Owner approval required?** **YES** (composite FK design is separate schema change).
- **Unrelated development can continue?** YES.

---

### P2 findings (medium — resolve before production readiness)

#### P2-1 — Reconciliation job NOT IMPLEMENTED

- **Problem:** No scheduled reconciliation job detects `is_booked` drift, cached refund-aggregate drift, or stale webhook events. F-04-APPX-REC design approved (Clarification A read-only + manual repair) but not built.
- **Dependencies:** F-04-APPX-REC + refund F-05-03e/f reconciliation items.
- **Recommended remediation:** implement nightly read-only detection job emitting `audit_logs` rows.
- **Owner approval required?** Already approved as design for F-04-APPX-REC; implementation authorisation separate.

#### P2-2 — Webhook event idempotency table NOT IMPLEMENTED

- **Problem:** Razorpay webhook replay today relies only on `razorpay_payment_id @unique`. No `webhook_events (provider, event_id) UNIQUE` table.
- **Evidence:** [razorpay-webhook.service.ts](apps/api/src/modules/billing/razorpay/razorpay-webhook.service.ts) dispatcher L45–83.
- **Dependencies:** F-05-03d approved as direction; implementation NOT AUTHORISED.
- **Recommended remediation:** add `webhook_events` table design (prior pack §8).

#### P2-3 — Prisma ↔ canonical-SQL drift unresolved (standing 345 operations)

- **Problem:** 1021-line drift between `database/schema.prisma` and `database/schema.sql` + `migration.sql`. Classified into 10 shape-clusters; adoption model is `migrate resolve --applied` so drift is NOT applied to the live DB — but any future migration generated via `migrate dev` would re-emit the drift unless gated.
- **Evidence:** [database/migrations/00000000000000_init/README.md:62](database/migrations/00000000000000_init/README.md:62) and `drift.evidence.sql` artefacts.
- **Dependencies:** manual three-stage policy (capture → allowlist → review) in that README.
- **Recommended remediation:** drift documented; unchanged by this assessment.

#### P2-4 — `is_booked` semantic overload

- **Problem:** `AppointmentSlot.is_booked` currently means (a) active booking holds it, (b) no-show hold, (c) completed appointment not released. Three meanings in one boolean.
- **Dependencies:** F-04-APPX-NS + F-04-APPX-CMPL.
- **Recommended remediation:** under STALE-2, `current_appointment_id` disambiguates; CHECK constraint at S9 prohibits inconsistent NULL states.

#### P2-5 — Prisma 5.20 migration deploy behaviour unverified for `CREATE INDEX CONCURRENTLY`

- **Problem:** Prisma ≥5.9 documents auto-detection of top-level `CONCURRENTLY` statements; NOT VERIFIED on this project's Prisma 5.20 + PG 18.6.
- **Dependencies:** disposable-DB rehearsal required.

---

### P3 findings (low — optimisation / future)

#### P3-1 — Inventory module NOT DESIGNED

- No `InventoryItem` / `StockMovement` / `Consumable` models. Treatment-session consumption untracked.
- Dependencies: none.
- Recommended remediation: design workstream, out of scope today.

#### P3-2 — Recall ledger NOT DESIGNED

- No `RecallLedger` / `SixMonthRecall` / `FollowUp` schema.
- Dependencies: none.
- Recommended remediation: design workstream, out of scope today.

#### P3-3 — CI absent

- No `.github/workflows/`. Manual three-stage review substitutes for migration CI.
- Dependencies: none.
- Recommended remediation: add migration-gating workflow separately.

---

## 4. F-04-APPX dependency mapping

```
OWN-04 (cardinality)
  └── F-04-APPX (partial unique index)
        ├── F-04-APPX-REC (reconciliation)
        ├── F-04-APPX-NS (no-show invariant)
        │     └── F-04-APPX-NS-STALE (STALE-1 or STALE-2)
        │           ├── STALE-1 → B-2 policy + R-W7
        │           └── STALE-2 → schema change + R-W7 + composite FK
        ├── F-04-APPX-CMPL (completed release)
        └── F-04-APPX-HIST (H-1…H-4)
              └── drives STALE-2 release-handler `A.slot_id` treatment

F-04-06 ✅ ─────── underpins all above (transactional contract)
F-04-07 ✅ ─────── underpins NS (grace period + distinct events)
F-04 ✅ (design)   underpins audit contract
```

Additional separately-authorised items under STALE-2:
- STALE-2 schema change (new column + FK + partial UNIQUE)
- Composite FK (V-4 cross-clinic enforcement)
- S9 CHECK constraint
- Soft-delete-only policy
- R-W7 remediation PR
- Retry wrapper + idempotency-key + constraint-aware P2002 handler bundle

---

## 5. Owner decisions required

**Appointment track (PENDING):**
- OWN-04 — cardinality (recommended 1:N)
- F-04-APPX — partial unique index
- F-04-APPX-REC — reconciliation scope + repair authority (recommended Clarification A)
- F-04-APPX-NS — no-show invariant + release model (recommended Option 2-revised + Design A)
- F-04-APPX-CMPL — completed status + release timing (no pre-recommendation)
- F-04-APPX-HIST — H-1…H-4 (no pre-recommendation)
- F-04-APPX-NS-STALE — STALE-1 vs STALE-2 (recommended STALE-2)
- STALE-2 schema change, composite FK, S9 CHECK, soft-delete policy, R-W7 remediation, retry-wrapper bundle, reverse-procedure authorisation

**Invoice / billing track (PENDING):**
- F-05-04 — multiple invoices per appointment
- F-05-APPX — invoice partial unique index
- F-05-06 — invoice numbering race
- F-05-07 — transactional invoice create
- OWN-05 — invoice-appointment cardinality

**Refund governance (PENDING):**
- F-05-03-GOV-01 (and sub-item GOV-01b) — reclassification of F-01/F-03 as non-gating documentation debt
- F-05-03-GOV-02 — gateway-originated refund financial-integrity clarification

**Earlier open items (PENDING):**
- OWN-01, OWN-02, OWN-03

**Audit track (approved design, implementation pending):**
- F-04 (AuditAction enum expansion migration — NOT AUTHORISED)

---

## 6. Remediation sequence (owner-approval-ordered)

1. **Apply Phase-0 governance alignment** (documentation-only, roadmap adoption). Patch currently fails `git apply --check`; the companion PS1 script is the apply path. Isolated `DentistAptSystem-phase0` worktree already exists.
2. **Approve OWN-04** — unblocks appointment partial unique index and STALE-2 direction.
3. **Approve F-04-APPX + REC + NS + CMPL + HIST + NS-STALE** as a single package once OWN-04 lands. Owner may batch.
4. **Approve STALE-2 schema change** (if NS-STALE = STALE-2) + **R-W7 remediation PR** — separately authorised.
5. **Approve F-05-06 + F-05-07** — billing race + transactional invoice create.
6. **Approve F-04 enum migration** — audit expansion.
7. **Approve refund GOV-01 / GOV-01b / GOV-02** — unblocks Gate-2 refund PASS.
8. **Stage 2 implementation PR(s)** per three-stage migration policy + disposable-DB rehearsals R-1 through R-12 + R-W7.
9. **Backup/restore drill** (PAC-LG-007) verified.
10. **Gate 4 production decision** — only after 1–9 close.

---

## 7. Features that can safely proceed in parallel

Subject to the standing restrictions, feature work can continue in these areas without blocking or being blocked by the pending database decisions:

| Module | Rationale |
|---|---|
| `apps/api/src/modules/patients` | Core CRUD + consent; schema stable; no overlap with F-04-APPX |
| `apps/api/src/modules/ehr` (visits, diagnoses, chart) | Dental-chart + visit-timeline ride on stable `DentalChart` and `Appointment` structure; no slot-ownership dependency |
| `apps/api/src/modules/prescriptions` | Independent lifecycle; PDF service already in place |
| `apps/web/src/components/dental-chart` | Frontend only |
| `apps/web/src/components/patients` + `apps/web/src/components/billing` (view paths) | UI views; no DB-write changes |
| `apps/api/src/modules/whatsapp` + `apps/api/src/modules/notifications` | Reminder dedup already tested; independent of ownership decisions |
| `apps/api/src/modules/analytics` | Read-only |
| `apps/api/src/modules/documents` | Independent |

**Avoid in parallel:**
- Any code path that writes `appointment_slots.is_booked`, `appointments.slot_id`, `appointments.status`, or `appointment_slots.*` — these will be touched by F-04-APPX + STALE-2 Stage 2.
- Any `billing.service.ts::create` / `nextInvoiceNumber` / `nextPatientCode` changes — these will be touched by F-05-06 / F-05-07 Stage 2.
- Any refund-path code — held under Gate 2.

---

## 8. Recommended next three engineering tasks

### Task 1 — Apply Phase-0 governance documentation alignment

- **Scope:** apply `DENTALEASE_PHASE_0_GOVERNANCE_ALIGNMENT.patch` (or the companion PS1 script that handles CRLF/LF normalisation) to `docs/project/DENTALEASE_CONSOLIDATED_REMEDIATION_RELEASE_ROADMAP_V1.0.md` and `docs/project/PROJECT_DOCS_README.md` in the `DentistAptSystem-phase0` worktree. Verify no unintended changes; commit separately.
- **Why first:** zero risk; documentation-only; unblocks the authoritative roadmap record.
- **Current status:** patch fails `git apply --check` on CRLF/context; the PS1 script is the primary apply path.
- **Owner decision required?** No (documentation alignment of an already-committed roadmap).

### Task 2 — Owner review session: OWN-04 + F-04-APPX package

- **Scope:** Ravindra reviews [docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_10.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_10.md) and decides OWN-04 (cardinality) plus the six F-04-APPX children. Decisions recorded in [docs/database/OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md) as approved by owner only.
- **Why second:** unblocks the largest single workstream (appointment correctness) and the primary daily-ops correctness lever.
- **Owner decision required?** **YES.**

### Task 3 — Refund-governance GOV-01 / GOV-01b / GOV-02 approval

- **Scope:** owner reviews [docs/database/F05_03_GATE2_GOVERNANCE_CLARIFICATION_PROPOSAL.md](docs/database/F05_03_GATE2_GOVERNANCE_CLARIFICATION_PROPOSAL.md) + the independent technical review and signs the three governance corrections.
- **Why third:** closes the refund Gate-2 governance paperwork without touching refund implementation; smaller cost than F-05-06/07 work.
- **Owner decision required?** **YES.**

---

## 9. Explicit non-actions and verification gaps

### Non-actions
- No application code, Prisma schema, canonical SQL, enum, column, migration, Razorpay configuration, Prisma client, or database state modified.
- No commit, push, merge, reset, stash, clean, or branch switch.
- No database connection, test execution, or production credential inspection.
- No owner approval filled.
- No pending F-04-APPX decision approved on the owner's behalf.
- No fix implemented or workstream started.

### Verification gaps (unchanged)
- Module-level audit confirming only `app_rw` writes `appointments`/`appointment_slots` (INSUFFICIENT EVIDENCE).
- B-2 role artefacts (NOT VERIFIED).
- Disposable-DB rehearsals R-1…R-12 + R-W7 (NOT PERFORMED).
- PAC-LG-007 backup/restore drill (NOT VERIFIED).
- Prisma 5.20 error-shape for `P2034`/`40P01`/`25001`/`23503` (NOT VERIFIED).
- `CREATE UNIQUE INDEX CONCURRENTLY` via `migrate deploy` (NOT VERIFIED).

---

## 10. Related documents

- [docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_10.md](docs/database/F04_APPX_FINAL_OWNER_DECISION_PACK_V1_10.md) (+ v1 through v1.9)
- [docs/database/F05_03_GATE2_TECHNICAL_VERIFICATION.md](docs/database/F05_03_GATE2_TECHNICAL_VERIFICATION.md) / `_REMEDIATION_ANALYSIS.md` / `_GOVERNANCE_CLARIFICATION_PROPOSAL.md` / `_TECHNICAL_REVIEW.md`
- [docs/database/OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md)
- [docs/database/CORE_CLINIC_FEATURE_PRIORITISATION.md](docs/database/CORE_CLINIC_FEATURE_PRIORITISATION.md)
- [docs/database/DATABASE_MIGRATION_STRATEGY.md](docs/database/DATABASE_MIGRATION_STRATEGY.md)
- [docs/database/DATABASE_ARCHITECTURE_MASTER_PLAN.md](docs/database/DATABASE_ARCHITECTURE_MASTER_PLAN.md)
- [database/migrations/00000000000000_init/README.md](database/migrations/00000000000000_init/README.md)
