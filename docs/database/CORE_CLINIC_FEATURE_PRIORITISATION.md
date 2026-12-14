# DentalEase — Core Clinic Feature Prioritisation

**Status:** DOCUMENTATION ONLY — no implementation authorised
**Author:** Claude (independent engineering analysis)
**Project authority:** Ravindra Kumar Shori — Business Owner, Database Architect, DBA, Lead Programmer
**Date:** 2026-11-29
**Branch:** `db/r01-r02-prep` at HEAD `eaa948a0f834c1d147f24af17d86b6825599802e`

Evidence labels: **IMPLEMENTED AND VERIFIED** / **PARTIALLY IMPLEMENTED** / **DESIGNED BUT NOT IMPLEMENTED** / **NOT DESIGNED** / **BLOCKED BY OWNER DECISION** / **BLOCKED BY ARCHITECTURAL DEPENDENCY**.

---

## 1. Executive assessment

The refund workstream (F-05-03 + Gate 2) is a separately governed track; refund decisions are **preserved unchanged** here. Implementation attention should move to **Workstream A — Appointment lifecycle double-booking protection and no-show auto-release**, which is the only remaining *core clinic workflow* that is (a) partially implemented, (b) directly gated by already-approved owner decisions (F-04-06 Option A, F-04-07 Option C, F-04-APPX pending), and (c) blocks safe daily operations if left as-is.

Headline findings:

- Appointment booking: **PARTIALLY IMPLEMENTED**. Atomic slot claim present; partial unique index (F-04-APPX) PENDING; no-show auto-release (F-04-07) NOT IMPLEMENTED.
- Patient clinical records: **PARTIALLY IMPLEMENTED**. Core schema + API in place; audit/consent coverage uneven.
- Dental charting: **PARTIALLY IMPLEMENTED**. Model + EHR API + web components exist.
- Billing: **PARTIALLY IMPLEMENTED**. Core invoice/payment exists; `nextInvoiceNumber()` race (F-05-06) and invoice-row locking (F-05-07) pending; refund workstream held under Gate 2.
- Clinic administration: **PARTIALLY IMPLEMENTED**. Roles, tenant isolation, audit log model present; audit coverage sparse.
- Patient engagement: **PARTIALLY IMPLEMENTED**. Appointment reminders + WhatsApp integration present; recall ledger NOT DESIGNED.
- Inventory: **NOT DESIGNED**. No schema, no module.

**Recommended next engineering implementation task:** *F-04-APPX — Appointment partial unique index + F-04-06 transactional consistency contract wiring.* Scope, prerequisites, acceptance criteria, and risks in §11.

---

## 2. Verified current implementation status

Repository state (unchanged by this analysis):
- Branch `db/r01-r02-prep`, HEAD `eaa948a0`.
- `git status --short` — pre-existing untracked only: `database/# PPMS Clinical Business Requiremen.txt`, `database/proposals/reconciliation/`, `docs/database/`.
- `git diff --stat` empty.

API modules observed in [apps/api/src/modules/](apps/api/src/modules/):
`analytics`, `appointments`, `auth`, `billing`, `clinic`, `clinic-management`, `documents`, `ehr`, `errors`, `notifications`, `patients`, `prescriptions`, `tenants`, `treatments`, `users`, `whatsapp`.

Web feature folders in [apps/web/src/components/](apps/web/src/components/):
`analytics`, `appointments`, `billing`, `clinic`, `dental-chart`, `documents`, `layout`, `patients`, `prescriptions`, `providers`, `settings`, `ui`, `whatsapp`.

Prisma schema at [database/schema.prisma](database/schema.prisma) — 1 497 lines, 40+ models. Notable models present: `Clinic`, `ClinicSubscription`, `User`, `Patient`, `PatientFamilyMember`, `AppointmentSlot`, `Appointment`, `TreatmentPlan`, `TreatmentPlanItem`, `Treatment`, `DentalChart`, `Prescription`, `PrescriptionTemplate`, `Invoice`, `InvoiceItem`, `Payment`, `NotificationTemplate`, `Notification`, `AuditLog`, `TreatmentPackage`, `PackageEnrollment`.

Notable models **absent** (grep-verified): no `InventoryItem`, `StockMovement`, `Consumable`, `Supply`, `ReorderPoint`; no `RecallLedger`, `SixMonthRecall`, `Followup`, `FollowUp`.

---

## 3. Feature priority matrix

| # | Workstream | Classification | Daily-ops | Correctness | Patient safety | Tenant security | Dependencies ready | Effort | Priority |
|---|---|---|---|---|---|---|---|---|---|
| A1 | Appointment partial unique index (F-04-APPX) + is_booked consistency contract (F-04-06) | PARTIALLY IMPLEMENTED | 🔴 critical | 🔴 critical | 🟡 high | 🟡 high | ✅ F-04-06 ✅ (F-04-APPX pending) | S/M | **1** |
| A2 | No-show auto-release (F-04-07 Option C) | DESIGNED BUT NOT IMPLEMENTED | 🔴 critical | 🟡 high | 🟡 medium | 🟡 medium | ✅ approved | M | 2 |
| D1 | Invoice numbering race fix (F-05-06) + transactional invoice create (F-05-07) | PARTIALLY IMPLEMENTED (race present) | 🟡 high | 🔴 critical | 🟢 low | 🟢 low | PENDING owner (F-05-06, F-05-07) | S | 3 |
| E1 | Audit log coverage expansion (approve/reject/reverse/reconcile/refund actions + patient-record mutations) | PARTIALLY IMPLEMENTED | 🟡 high | 🟡 high | 🔴 critical | 🟡 high | F-04 Gate 2 approved; schema migration not authorised | M | 4 |
| B1 | Patient consent + medical-history audit trail | PARTIALLY IMPLEMENTED | 🟡 high | 🟡 high | 🔴 critical | 🟡 high | — | M | 5 |
| C1 | Dental chart audit history + treatment-plan linkage integrity | PARTIALLY IMPLEMENTED | 🟡 high | 🟡 medium | 🟡 medium | 🟡 medium | OWN-04/OWN-05 slot uniqueness relevant | M | 6 |
| F1 | Appointment reminders — double-send prevention (`appointment.reminder_2h` already deduped) | PARTIALLY IMPLEMENTED | 🟡 high | 🟡 medium | 🟢 low | 🟢 low | existing emitter | S | 7 |
| F2 | Recall ledger + six-month recall workflow | NOT DESIGNED | 🟡 medium | 🟡 medium | 🟢 low | 🟢 low | — | L | 8 |
| G1 | Inventory + consumables | NOT DESIGNED | 🟡 medium | 🟡 medium | 🟢 low | 🟢 low | — | L | 9 |
| D2 | Partial-refund ledger (F-05-03) | BLOCKED BY ARCHITECTURAL DEPENDENCY (Gate 3) | — | — | — | — | GOV-01/01b/02 pending | L | **held** |

**Core-v1 mandatory** (daily-ops blockers): A1, A2, D1, E1, B1, C1.
**Optional future enhancements:** F1 (optimisation), F2, G1, D2.

---

## 4. Existing code and database evidence

### 4.1 Appointments (Workstream A — partially implemented)

- Models: [schema.prisma](database/schema.prisma) — `AppointmentSlot` L546, `Appointment` L574.
- API: [apps/api/src/modules/appointments/](apps/api/src/modules/appointments/) — controllers, services, slots service, reminder dedup test at `reminder-dedupe.int.spec.ts`.
- Clinic scheduling: [apps/api/src/modules/clinic-management/scheduling.service.ts](apps/api/src/modules/clinic-management/scheduling.service.ts), `doctor-availability.service.ts`, `chairs.service.ts`, `m7-availability.spec.ts`.
- Atomic claim pattern on `appointment_slots.is_booked`: documented and partially applied; F-04-06 Option A codifies the authoritative semantics.
- **Gap A1:** partial unique index on `appointments (slot_id)` filtered by `status IN ('scheduled','confirmed','in_progress')` (F-04-APPX) is PENDING owner approval and not yet applied.
- **Gap A2:** no-show auto-release policy (F-04-07 Option C — configurable per-clinic grace period + optional automation) is NOT IMPLEMENTED. No scheduler, no clinic-level settings surface.

### 4.2 Patient clinical records (Workstream B — partially implemented)

- Model: `Patient` [schema.prisma:445](database/schema.prisma:445); `PatientFamilyMember` [schema.prisma:524](database/schema.prisma:524).
- API: [apps/api/src/modules/patients/](apps/api/src/modules/patients/) — patients.service.ts, patients.controller.ts, patient-financials.ts, consent.spec.ts, patient-financials.spec.ts, patients-notifications-contract.http.spec.ts.
- Web: `apps/web/src/components/patients/`.
- **Gap B1:** medical history mutations are not written to `audit_logs`. Consent capture spec exists; consent revocation audit trail INSUFFICIENT EVIDENCE without deeper inspection.

### 4.3 Dental charting (Workstream C — partially implemented)

- Model: `DentalChart` [schema.prisma:1038](database/schema.prisma:1038).
- API: [apps/api/src/modules/ehr/ehr.controller.ts](apps/api/src/modules/ehr/ehr.controller.ts) — `/v1/patients/:patientId/ehr` with routes `chart`, `chart/tooth/:fdi`, `chart/bulk`, `timeline`, `visits`, `visits/:visitId`, `visits/:visitId/diagnoses`.
- Web components: [apps/web/src/components/dental-chart/](apps/web/src/components/dental-chart/) — `DentalChart.tsx`, `ToothModal.tsx`, `ToothSVG.tsx`, `ChartLegend.tsx`, `types.ts`.
- Design doc: `docs/features/charting/CHARTING_DESIGN.md` (noted in prior conversation; design-only).
- **Gap C1:** no persistent per-tooth history table; current `DentalChart` stores current state. Audit trail of tooth-level mutations depends on the audit log expansion (E1).

### 4.4 Treatments (feeding B/C — partially implemented)

- Models: `TreatmentPlan` [schema.prisma:657](database/schema.prisma:657), `TreatmentPlanItem` L687, `Treatment` L715, `TreatmentPackage` L1369, `TreatmentPackageItem` L1390.
- API: [apps/api/src/modules/treatments/](apps/api/src/modules/treatments/).
- Treatment-session usage tracking against consumables: NOT DESIGNED (no inventory — G1).

### 4.5 Billing (Workstream D — partially implemented, refund held)

- Models: `Invoice` [schema.prisma:752](database/schema.prisma:752), `InvoiceItem`, `Payment` [schema.prisma:820](database/schema.prisma:820).
- Enums: `invoice_status` [schema.sql:93](database/schema.sql:93), `payment_method` [schema.sql:103](database/schema.sql:103) (contains `razorpay`), `payment_status` [schema.sql:113](database/schema.sql:113).
- API: [apps/api/src/modules/billing/](apps/api/src/modules/billing/) — billing.service.ts, razorpay/*, webhooks.
- **Gap D1:** `nextInvoiceNumber()` uses `COUNT(*)+1` race (F-05-06); `billing.service.ts::create()` not wrapped in `$transaction` + `SELECT … FOR UPDATE` (F-05-07). Both are PENDING owner approval.
- **Refund (D2):** held under Gate 2; **do not implement as part of this prioritisation.**

### 4.6 Clinic administration + security (Workstream E — partially implemented)

- Model: `User` [schema.prisma:373](database/schema.prisma:373); `UserRole` enum [schema.prisma:39](database/schema.prisma:39) with `super_admin | clinic_admin | dentist | receptionist | assistant`.
- Audit: `AuditLog` [schema.prisma:1251](database/schema.prisma:1251); `AuditAction` enum [schema.prisma:245](database/schema.prisma:245) with 7 values (`create | update | delete | login | logout | payment | export`).
- Auth: [apps/api/src/modules/auth/](apps/api/src/modules/auth/) — JWT, permissions decorator (`@RequirePermission`), `ClinicId` decorator.
- **Gap E1:** audit log coverage is sparse; refund path does not write to `audit_logs` at all (documented in Gate 2 remediation §6). Expansion of `AuditAction` enum with `approve | reject | reverse | reconcile | refund` is F-04-approved as **design only**; migration NOT AUTHORISED.

### 4.7 Patient engagement (Workstream F — partially implemented)

- WhatsApp: [apps/api/src/modules/whatsapp/](apps/api/src/modules/whatsapp/) — whatsapp.service.ts with `@OnEvent` handlers; notifications module with processors.
- Reminder deduplication: existing test suite [apps/api/src/modules/appointments/reminder-dedupe.int.spec.ts](apps/api/src/modules/appointments/reminder-dedupe.int.spec.ts) covers `appointment.reminder_2h`, `appointment.reminder_24h`, `appointment.followup`.
- Notification templates: `NotificationTemplate` [schema.prisma:933](database/schema.prisma:933); `Notification` L961.
- **Gap F2:** no `RecallLedger`, no `SixMonthRecall`, no `FollowUp` models. Recall scheduler NOT DESIGNED.

### 4.8 Inventory (Workstream G — not designed)

- No schema models (grep-verified).
- No API module.
- No web feature folder.
- Treatment-session consumption tracking has no data path today.

---

## 5. Missing functionality and schema gaps

Ranked by severity:

| # | Gap | Severity | Owning workstream | Owner decision needed? |
|---|---|---|---|---|
| G-1 | Appointment partial unique index not deployed | **CRITICAL** | A1 | F-04-APPX **PENDING** |
| G-2 | No-show auto-release scheduler + policy surface | HIGH | A2 | F-04-07 Option C **APPROVED**; implementation NOT AUTHORISED |
| G-3 | `nextInvoiceNumber()` race | HIGH | D1 | F-05-06 **PENDING** |
| G-4 | `billing.service.ts::create` not transactional | HIGH | D1 | F-05-07 **PENDING** |
| G-5 | `audit_logs` uncovered on clinical, billing, refund mutations | HIGH | E1 | F-04 approved (design); migration not authorised |
| G-6 | No `AppointmentHistory` / per-tooth history table | MEDIUM | C1 | — |
| G-7 | Patient medical-history mutations not audited | MEDIUM | B1 | — |
| G-8 | No `RecallLedger` schema | MEDIUM | F2 | — |
| G-9 | No inventory schema | MEDIUM | G1 | — |
| G-10 | OWN-04 / OWN-05 slot uniqueness 1:1 vs 1:N | MEDIUM | A1/C1 | OWN-04/OWN-05 **PENDING** |

---

## 6. Dependency graph

```
                   ┌──────────────────────────┐
                   │  F-04-06 ✅ (contract)   │
                   └───────────┬──────────────┘
                               │
             ┌─────────────────▼──────────────────┐
             │ A1 — F-04-APPX partial unique idx  │ ◄── OWN-04 PENDING (1:1 vs 1:N)
             │       + is_booked consistency       │
             └───────────┬────────────────────────┘
                         │
         ┌───────────────┴─────────────────┐
         ▼                                 ▼
┌───────────────────┐             ┌────────────────────┐
│ A2 — no-show      │             │ C1 — chart/plan    │
│   auto-release    │             │   linkage audit    │
│   (F-04-07 ✅)    │             │                    │
└───────────────────┘             └────────────────────┘

┌─────────────────────────────┐
│ D1 — invoice numbering +    │ ← F-05-06 PENDING
│      transactional create   │ ← F-05-07 PENDING
└─────────────────────────────┘
                 │
                 ▼
┌─────────────────────────────┐
│ E1 — AuditAction expansion  │ ← F-04 ✅ (design only)
│      + per-mutation rows    │
└─────────────────────────────┘
                 │
                 ▼
┌─────────────────────────────┐
│ B1 — patient consent + MH   │
│      audit trail            │
└─────────────────────────────┘

(F2 recall, G1 inventory, D2 refund held — orthogonal / gated)
```

A1 is the lowest-depth critical node with its design dependency (F-04-06) already approved; it unblocks A2 and tightens C1's chart-visit history. D1 is parallel and independent.

---

## 7. Recommended implementation sequence (future assignments — none authorised here)

1. **A1** — F-04-APPX appointment partial unique index + F-04-06 is_booked consistency contract. **Recommended next (§11).** Requires owner approval of F-04-APPX.
2. **A2** — no-show auto-release implementation (F-04-07 Option C). Requires A1 landed.
3. **D1** — invoice numbering race fix + transactional invoice create. Requires owner approval of F-05-06, F-05-07.
4. **E1** — AuditAction enum expansion migration + per-mutation audit rows across clinical and billing paths.
5. **B1** — patient consent + medical-history audit trail rows (depends on E1).
6. **C1** — dental chart per-tooth history table + stronger treatment-plan FK integrity.
7. **F1** — reminder flow hardening (optimisation).
8. **F2** — recall ledger (new design + schema + scheduler).
9. **G1** — inventory module (new design + schema).
10. (**D2** — refund ledger: held under Gate 2 and its three pending GOV proposals.)

---

## 8. Security and tenant-isolation implications

- Every workstream above must preserve `clinicId`-based tenant isolation via the existing `@ClinicId()` decorator and JWT claim.
- A1 and A2 must enforce clinic-scoped partial unique indexes and clinic-scoped scheduler jobs; a no-show job must iterate clinics with their configured grace periods, never a global sweep.
- E1's expanded `AuditAction` rows must carry `clinicId` on every row (already a column on `AuditLog`) and pass through the existing clinic guard at the controller boundary.
- B1's medical-history mutations must be role-gated: `dentist`, `clinic_admin`, `super_admin` may write; `receptionist` read-only (verify against existing `@RequirePermission` policy).
- C1 per-tooth history writes must inherit chart→patient→clinic chain.
- No shared-across-tenant tables added by any recommended task.

---

## 9. Testing and acceptance criteria (template per task)

For each future implementation task, acceptance is:

1. Unit tests covering normal flows and every explicitly disallowed state transition.
2. Integration tests under a disposable PostgreSQL 18.6.
3. Concurrency tests where the task touches a shared row (A1, A2, D1).
4. Security tests: cross-clinic denial, unauthorised-role denial, JWT forgery denial.
5. Audit-row assertions for every mutation path (post-E1).
6. No reduction in existing test coverage; pre-commit and CI hooks respected.
7. No production database access, no shared-DB test fixtures.
8. Reviewer sign-off: DBA (schema change) + owner (business rule) + ops (deployment window) per standard three-stage policy.

---

## 10. Outstanding owner decisions (unchanged by this analysis)

**Approved (refund workstream — Stage 2 implementation NOT AUTHORISED):**
F-04-06 ✅, F-04-07 ✅, F-05-02 ✅, F-05-03 ✅, F-05-03a ✅, F-05-03b ✅, F-05-03c ✅, F-05-03d ✅, F-05-03e ✅, F-05-03f ✅, F-02 ✅ (design), F-04 ✅ (design).

**Pending:**
- F-04-APPX (appointment partial unique index) — **blocks A1**.
- F-05-APPX (invoice partial unique index).
- F-05-04 (multiple invoices per appointment).
- F-05-06 (invoice/patient-code races) — blocks D1.
- F-05-07 (invoice-row locking) — blocks D1.
- OWN-01, OWN-02, OWN-03 — earlier open items.
- OWN-04, OWN-05 — slot/invoice 1:1 vs 1:N (OWN-04 blocks F-04-APPX).
- F-05-03-GOV-01, F-05-03-GOV-01b, F-05-03-GOV-02 — refund governance corrections.

---

## 11. Recommended next implementation assignment

**Task ID:** `DENTALEASE-A1-F0404-APPX-IS_BOOKED`
**Title:** Appointment partial unique index (F-04-APPX) + is_booked transactional consistency (F-04-06)
**Workstream:** A1 — appointment lifecycle correctness
**Implementation authorisation:** **NOT GRANTED by this document.** Requires owner approval of F-04-APPX (and OWN-04 if 1:1 vs 1:N is still open) and a separate execution assignment.

### 11.1 Scope

Design-only authorised items from F-04-06 (Option A) to be implemented and deployed:

1. Create a partial unique index on `appointments(slot_id)` with predicate `status IN ('scheduled','confirmed','in_progress')`. Migration, DDL review, disposable-DB validation. The exact predicate wording must match the OWN-04 outcome if 1:N is confirmed, or be replaced with a straight `UNIQUE(slot_id)` if 1:1 is chosen.
2. Wrap all booking, cancellation, reschedule, and no-show-classification code paths in a single `prisma.$transaction` that atomically updates the `appointments` row and the paired `appointment_slots.is_booked` flag, consistent with F-04-06's architectural principle "appointment records remain authoritative; `is_booked` is not an independent source of truth".
3. Introduce a reconciliation job (nightly, read-only) that detects `appointment_slots.is_booked` drift and emits an `audit_logs` row + alert. The job must not auto-repair; owner-reviewed manual repair only.
4. Expand concurrency tests to cover: two simultaneous booking attempts on the same slot → one succeeds, one fails with a clear 409 error from the unique-index violation path.

### 11.2 Prerequisites (hard blockers)

- **Owner approval of F-04-APPX** (PENDING). The approval must state the final predicate including any OWN-04 1:N decision.
- **Owner approval of OWN-04** (PENDING) if 1:1 vs 1:N has not been settled — the predicate depends on it.
- No schema change is executable until a disposable-DB validation pass completes.

### 11.3 Design dependencies (soft)

- F-04-06 ✅ Option A — the authoritative-records principle.
- F-04-07 ✅ Option C — the no-show policy that A2 (follow-on) will exercise against the index.
- Existing atomic-claim test coverage in [apps/api/src/modules/appointments/](apps/api/src/modules/appointments/) is the regression baseline.

### 11.4 Acceptance criteria

1. Partial unique index present in the migration, with its exact predicate matching the owner-approved F-04-APPX text.
2. All booking-touching service methods wrapped in `prisma.$transaction` with `is_booked` updated inside the same tx as the `Appointment` row.
3. Two-session concurrent-booking integration test: exactly one row inserted, other request receives 409 with a mapped error code.
4. Reconciliation job emits `audit_logs` row on injected drift and does **not** repair automatically.
5. Zero regressions in [reminder-dedupe.int.spec.ts](apps/api/src/modules/appointments/reminder-dedupe.int.spec.ts) and existing availability/scheduling specs.
6. DBA + owner + ops sign-offs recorded before any production run.
7. Rollback SQL (`DROP INDEX IF EXISTS`) authored and tested.

### 11.5 Risks

- **R-A1-1 (HIGH):** `CREATE UNIQUE INDEX CONCURRENTLY` on a populated `appointments` table fails if existing data violates the predicate. Mitigation: a pre-flight read-only query to identify violators (expected: 0 for a greenfield production DB; INSUFFICIENT EVIDENCE for existing environments).
- **R-A1-2 (MEDIUM):** OWN-04 undecided → predicate choice stalls the migration. Mitigation: serialise OWN-04 first.
- **R-A1-3 (MEDIUM):** reconciliation job load. Mitigation: nightly, clinic-partitioned, read-only.
- **R-A1-4 (LOW):** unique-violation error must be mapped to a user-safe 409 response, not leaked as a Postgres error. Mitigation: shared Prisma P2002 handler in the booking controller path.
- **R-A1-5 (LOW):** test fixtures depend on an existing `appointment_slots` seed. Mitigation: use existing scheduling-module test setup.

### 11.6 Explicit non-scope

- No refund code (held under Gate 2).
- No invoice-numbering fix (D1 — separate task).
- No AuditAction enum expansion (E1 — separate task).
- No new `AppointmentHistory` or per-tooth history schema.
- No Stage 2 implementation of any refund item.
- No production deployment authorisation.

---

## 12. Explicit exclusions and production-readiness limitations

- No application source, Prisma schema, canonical SQL, enum, column, migration, Razorpay configuration, Prisma client, or database state has been modified by this analysis.
- No commit, push, merge, reset, stash, clean, branch switch performed.
- No database connection, test execution, or production credential inspection performed.
- No implementation approval inferred or granted.
- The refund workstream (F-05-03 and children) is **held unchanged**; GOV-01, GOV-01b, GOV-02 remain **PENDING OWNER APPROVAL**.
- PR #4 merge remains **NOT AUTHORISED**.
- Stage 2 refund implementation remains **NOT AUTHORISED**.
- Gate 4 production adoption for refund remains **NO-GO**.
- The repository is **not production-ready**. Daily-ops correctness for appointments depends on A1 (F-04-APPX) landing — that landing is itself PENDING owner approval.
- All pre-existing untracked files preserved: `database/# PPMS Clinical Business Requiremen.txt`, `database/proposals/reconciliation/`, `docs/database/`.
