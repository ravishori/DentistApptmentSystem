# DentalEase — Database Module Completion Matrix

| | |
|---|---|
| Document ID | DB-MOD-COMPL-v1.0 |
| Date | 2026-11-29 |
| Scope | Module-level view of required database objects, mapped to existing + proposed + missing |
| Status | Proposal |
| Companion | [`DATABASE_OBJECT_COMPLETION_MATRIX.md`](DATABASE_OBJECT_COMPLETION_MATRIX.md) — the permanent per-object lifecycle register |

Priority key:

- **Core** — required for the first production release (v1.0).
- **Pilot** — required before the pilot-clinic launch (may slip post-v1.0).
- **Future** — approved roadmap but not v1.0 scope.
- **Deferred** — in scope but on hold.

---

## 1. Clinic + tenant management (Core)

| Object | Required? | Existing? | Gap |
|---|---|---|---|
| `clinics` table (id, slug, name, email, phone, subscription metadata, timezone, GST toggle, settings JSONB) | Core | ✓ | **Missing Rev 1.1 fields**: `gst_enabled BOOLEAN DEFAULT FALSE`, `gst_number VARCHAR(15)`, `gst_default_percent NUMERIC(5,2) DEFAULT 18.00` (per Decision Record B12 / PAC-SEC-015). |
| `clinic_subscriptions` | Core | ✓ | — |
| Tenant isolation on every scoped table (`clinic_id` FK) | Core | ✓ (32 Prisma models carry `clinicId`; 15+ FK references to `clinics(id)` in `schema.sql`) | **Missing composite UNIQUE `(clinic_id, id)`** on parent tables that would back composite FKs for structural tenant integrity (R-11 remediation + Advanced Charting §2.2). |
| Multi-clinic ownership via `isClinicOwner` user attribute | Core (Rev 1.1) | — | **Missing** — Prisma Rev 1.1 role-model reconciliation (BR-OPEN-011). Needs new column on `users`. |
| Row-level security on tenant-scoped tables | Pilot | Commented out | **Blocked on R-15/R-16** (role separation + RLS policies). |

## 2. Doctors + staff (Core)

| Object | Required? | Existing? | Gap |
|---|---|---|---|
| `users` table with `user_role` enum | Core | ✓ | Rev 1.1 collapses `clinic_admin` into `isClinicOwner` on Dentist/Receptionist; **pending BR-OPEN-011**. |
| `chairs` | Core | ✓ | `color NOT NULL` disagreement with Prisma — see reconciliation OWN-03. |
| `doctor_availabilities` | Core | ✓ | — |
| `doctor_schedules` (recurring) | Core | ✓ | — |
| `doctor_schedule_overrides` | Core | ✓ (via `multi_doctor.sql`) | Pending Prisma model refresh — current Prisma model has drift against `multi_doctor.sql`. |
| Staff management + activation/deactivation | Core | ✓ (service-layer) | — |
| Audit trail for role / ownership changes | Core | ✓ (`audit_logs`) | — |

## 3. Patients (Core)

| Object | Required? | Existing? | Gap |
|---|---|---|---|
| `patients` table | Core | ✓ | — |
| Family linking (`family_groups`, `patient_family_members`) | Core | ✓ | — |
| Patient-code generator (`nextPatientCode`) | Core | ✓ (`stored_procedures.sql`) | **Race condition** on `COUNT(*) + 1` → P1 (PFSR BR-OPEN-010-adjacent). |
| Emergency contact field | Blocked (C6) | — | Design pending (encryption, access policy). |
| Phone format validation (E.164) | Core | Partial (DTO only, no DB CHECK) | DB CHECK deferred. |
| Patient-timeline view / query | Core | ✓ (service-layer, no view) | — |

## 4. Appointments (Core + Rev 1.1)

| Object | Required? | Existing? | Gap |
|---|---|---|---|
| `appointment_slots` with TEXT HH:MM:SS + CHECKs | Core | ✓ (post-H-1) | — |
| `appointments` with TEXT HH:MM:SS + CHECKs | Core | ✓ (post-H-1) | — |
| Cancel-and-rebook via `rescheduled_from_id` | Core | ✓ | Pending uniqueness decision on `slot_id` (OWN-04). |
| Dentist-approval gate (Rev 1.1) | Core (Rev 1.1) | — | **Missing**: `approved_by_user_id UUID`, `approved_at TIMESTAMPTZ`, `pending_approval_expires_at TIMESTAMPTZ`, `created_via` enum (BR-OPEN-014 timeout TBD). |
| WhatsApp provisional self-booking flow | Core (Rev 1.1) | Partial (WhatsApp tables exist; flow pending) | **Pending** (PAC-SEC-011/012). |
| `appt_time_order` CHECK | Core | ✓ (safe post-H-1) | — |
| Exclusion-constraint overlap guard | Core | Covered by `UNIQUE (clinic_id, dentist_id, slot_date, start_time)` | Future enhancement: PG `EXCLUDE USING gist` on time ranges (defer). |

## 5. Billing (Core + Rev 1.1)

| Object | Required? | Existing? | Gap |
|---|---|---|---|
| `invoices` with GST toggle | Core (Rev 1.1) | Partial | **Missing**: clinic-level `gst_enabled` driving per-invoice `tax_percent=0` when off (PAC-SEC-015). |
| `invoice_items` with `line_total` generated | Core | ✓ | Prisma cannot represent; mark `/// @ignore` (reconciliation H). |
| `payments` + `payment_method` enum | Core | ✓ | `insurance` retained in enum (historical rows + claims workflow) but excluded from manual-payment DTO (PR #1). |
| Split payments (N rows per invoice) | Core (Rev 1.1) | Structural support | **Needs**: payment grouping (`split_group_id`?), service transaction. Design pending. |
| Receipts (one per payment) | Core (Rev 1.1) | — | **Missing table**: `receipts (id, payment_id, clinic_id, receipt_number, issued_at, pdf_url, UNIQUE(clinic_id, receipt_number))` (PAC-SEC-016). |
| Discount cap (percentage + fixed-INR) | Core (Rev 1.1) | — | **Missing**: `clinics.discount_cap_percent`, `clinics.discount_cap_fixed_inr`, `clinics.discount_approval_required BOOLEAN`, `invoices.discount_approved_by_user_id`, `invoices.discount_approval_reason` (PAC-SEC-014 / BR-OPEN-013). |
| Dentist-approved refunds | Core (Rev 1.1) | Partial (Razorpay webhook sets `payment_status='refunded'`) | **Missing dedicated refunds table** or `payments.refund_approved_by_dentist_id`, `payments.refund_approved_at` (PAC-SEC-013). |
| Razorpay integration (order / verify / webhook) | Core | ✓ | Sandbox verification pending (PAC-PRV-001). |
| Invoice-number generator | Core | ✓ (`nextInvoiceNumber`) | Race condition on `COUNT(*) + 1` → P1. |
| Insurance claims (OOS v1.0) | Deferred | ✓ (tables present) | Owner decision on feature-flag or deprecation (PAC-SEC-017). |
| Treatment packages (OOS v1.0) | Deferred | ✓ (tables present) | Same. |

## 6. EHR (Core)

| Object | Required? | Existing? | Gap |
|---|---|---|---|
| `dental_charts` (one per patient) | Core | ✓ | — |
| `teeth` (FDI 11-48 permanent only) | Core | ✓ | **Missing paediatric coverage (FDI 51-85)** and `dentition` generated column — Advanced Charting (future). |
| `visits` | Core | ✓ | — |
| `diagnoses` | Core | ✓ | — |
| `visit_attachments` | Core | ✓ | — |
| `prescriptions`, `prescription_items`, `prescription_templates` | Core | ✓ | — |
| `procedures` catalog | Core | ✓ | — |
| **TreatmentSession** artefact (Rev 1.1) | Core (Rev 1.1) | — | **Missing**: new entity or extension of `appointments`; invoice-anchoring rule "no session ⇒ no invoice" (PAC-SEC-018 / BR-OPEN-012). |

## 7. Documents (Core)

| Object | Required? | Existing? | Gap |
|---|---|---|---|
| `documents` with S3 pointer | Core | ✓ | — |
| Document search function (`fn_search_documents`) | Core | ✓ | Awaiting mock-S3 integration test (PFSR C5). |
| Patient storage stats function | Core | ✓ | — |

## 8. Clinical audit + operational audit (Core)

| Object | Required? | Existing? | Gap |
|---|---|---|---|
| `audit_logs` (generic action log) | Core | ✓ | Audit-body retention policy undecided (D-AUDIT). |
| `app_error_logs` (DB-level errors) | Core | ✓ | `@@ignore` in Prisma; immutability rules in place. |
| `tooth_finding_audits` (Advanced Charting) | Future | — | Design in `CHARTING_DESIGN.md` §5.3 + §5.5. |

## 9. Advanced Dental Charting (Future, design accepted)

Full design in [`../features/charting/CHARTING_DESIGN.md`](../features/charting/CHARTING_DESIGN.md). Required new objects:

| Object | Status |
|---|---|
| `tooth_findings` table (origin, status, surfaces, severity, treatment_plan_item_id link) | Designed |
| `tooth_finding_audits` (immutable, `@@ignore`) | Designed |
| `dentition_stage`, `finding_origin`, `finding_status`, `finding_severity`, `finding_change_kind` enums | Designed |
| Widened `teeth.fdi_number` CHECK (exact permanent + deciduous set) | Designed |
| `teeth.dentition` generated column | Designed (Prisma 5 compatibility caveat) |
| Composite FKs `(clinic_id, tooth_id)` / `(clinic_id, patient_id)` | Designed |
| 5 dated migration folders `20261129000100…000500` | Not created yet |
| New permissions: `charting:read`, `charting:read:redacted`, `charting:write`, `charting:cancel-finding`, `charting:history:read` | Not implemented |
| Backfill from existing `teeth` rows (idempotent, provenance via `backfill_source`) | Designed |

## 10. Treatment Planning + Estimates (Core + Rev 1.1)

| Object | Required? | Existing? | Gap |
|---|---|---|---|
| `treatment_plans` | Core | ✓ (with generated `net_cost`) | — |
| `treatment_plan_items` | Core | ✓ (with generated `line_total`) | Needs bidirectional link to `tooth_findings` under Advanced Charting (or directional via `tooth_findings.treatment_plan_item_id` per final design). |
| Patient-presentation flow (`presented_at`, `accepted_at`) | Core | ✓ (columns present) | Service-layer flow partial (PFSR H3). |
| Estimate PDF generator | Pilot | Partial | — |

## 11. Smart Appointment Scheduling (Future)

Not yet scoped at schema level. Suggested additions when planned:

- `scheduling_windows` or `scheduling_rules` table (per-dentist availability + no-show history weighting).
- `patient_scheduling_preferences` (preferred days / times / channels).
- ML scoring persistence layer (feature-store? deferred).

## 12. Patient Engagement + Recall (Core partial + Future)

| Object | Required? | Existing? | Gap |
|---|---|---|---|
| `whatsapp_conversations`, `whatsapp_messages` | Core | ✓ | — |
| `notifications` outbox + `notification_templates` | Core | ✓ | — |
| 6-month recall queue | Core (Rev 1.1) | Partial (`appointments.reminder_*_at` columns) | **Missing dedicated recall ledger**; service-layer schedule helper pending. |
| `sent_48h` reminder state | Future | — | Proposal migration `20261021000200_reminder_status_sent_48h` unapproved. |

## 13. Advanced Billing (Future)

| Object | Required? | Existing? | Gap |
|---|---|---|---|
| Ageing report (30/60/90) | Future | Partial (`billing.service.ts` aggregates) | No materialised view; per-run query. |
| Dunning / follow-up automation | Future | — | — |
| GST reports | Core (Rev 1.1) | Partial | Depends on GST toggle rollout. |

## 14. Inventory Management (Future)

Not yet scoped. Suggested outline:

- `inventory_items`, `inventory_categories`, `suppliers`, `purchase_orders`, `stock_movements`, `batch_tracking`, `expiry_alerts`.

## 15. Analytics Dashboard (Core + Future)

| Object | Required? | Existing? | Gap |
|---|---|---|---|
| `mv_clinic_monthly_revenue` | Core | ✓ | **No app consumer today** — analytics service queries live tables. Decision R-12: drop or wire. |
| `mv_appointment_weekly` | Core | ✓ | Same. |
| Dashboard aggregation function | Core | ✓ (`fn_dashboard_stats`) | — |
| Patient-retention cohort function | Core | ✓ | — |
| Revenue-access guard service | Core | ✓ (API-layer) | — |
| CSV export audit | Pilot | — | — |

## 16. AI Dental Assistant (Future, OOS v1.0)

Not scoped at schema level. Suggested outline when approved:

- `ai_consultation_sessions` (with clinician-review flag).
- `ai_generated_drafts` (notes, summaries, education) with approval workflow.
- Audit linkage to clinician who approved each draft.

---

## 17. Module completion dashboard (counts of objects)

Counts are *approximate* and refer to tables + generated columns + significant PG-specific objects owned by the module. They do **not** include derived indexes or FK constraints (individually counted in `DATABASE_OBJECT_COMPLETION_MATRIX.md`).

| Module | Required | Existing | Missing |
|---|---:|---:|---:|
| Clinic + tenant | 6 | 2 | 4 (GST fields × 3 on `clinics`; `isClinicOwner` on `users`) |
| Doctors + staff | 7 | 7 | 0 (pending Rev 1.1 role reconciliation) |
| Patients | 4 | 3 | 1 (emergency contact design) |
| Appointments | 8 | 4 | 4 (dentist-approval fields × 4) |
| Billing | 12 | 6 | 6 (receipts table, discount-cap fields × 3, refund-approval fields × 2) |
| EHR | 8 | 7 | 1 (TreatmentSession) |
| Documents | 2 | 2 | 0 |
| Clinical audit | 3 | 2 | 1 (`tooth_finding_audits`) |
| **v1.0 subtotal** | **50** | **33** | **17** |
| Advanced Charting | 9 | 0 | 9 |
| Treatment plan link | 1 | 0 | 1 |
| Recall | 2 | 0 | 2 |
| Smart Scheduling | 3+ | 0 | 3+ |
| Advanced Billing | 3+ | 1 | 2+ |
| Inventory | 7+ | 0 | 7+ |
| Analytics expansion | 2+ | 2 | 0 |
| AI assist | 3+ | 0 | 3+ |

No completion percentages are invented — the totals are structural counts.

## 18. Missing-core-object summary

**v1.0 blockers (mandatory before launch)**:

1. Clinic-level GST toggle fields (3 columns on `clinics`) — PAC-SEC-015.
2. Dentist-approval columns on `appointments` (4 fields) — PAC-SEC-011/012.
3. TreatmentSession schema (table or extension) — PAC-SEC-018.
4. Receipts table — PAC-SEC-016.
5. Discount-cap configuration (4 fields across `clinics` + `invoices`) — PAC-SEC-014.
6. Refund-approval metadata (table or 2 fields on `payments`) — PAC-SEC-013.
7. `isClinicOwner` attribute on `users` — PAC-SEC-010.
8. Composite UNIQUE `(clinic_id, id)` on parent tables (prerequisite to Advanced Charting composite FKs).

**Pilot (before first live clinic)**:

- Patient / clinical audit retention decision (D-AUDIT).
- Phone format validation at DB layer (E.164 CHECK).
- `appointments.exclusion_constraint` on time ranges (defer-ok).
- Emergency contact design (C6).

**Future (approved, out of v1.0)**:

- Advanced Dental Charting (9 new objects — all designed).
- `sent_48h` reminder state.
- Patient-rating persistence (`appointments.patient_rating`).
- Treatment packages + insurance claims disposition (owner decision; tables exist, unused).
- Inventory module (from scratch).
- AI assist schema (from scratch).
