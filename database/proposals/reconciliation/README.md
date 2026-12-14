# DentalEase — Proposed Reconciliation Scripts

| | |
|---|---|
| Folder | `database/proposals/reconciliation/` |
| Status | **Scaffold — no SQL scripts yet committed.** Awaiting owner approval of the dispositions in [`../../../docs/database/PRISMA_POSTGRESQL_RECONCILIATION.md`](../../../docs/database/PRISMA_POSTGRESQL_RECONCILIATION.md). |
| Governs | Future reconciliation-related DDL scripts that materialise the owner-approved decisions (Rev 1.1 scope, drift reconciliation, Advanced Charting). |
| Does NOT | Edit or replace the canonical baseline at `database/migrations/00000000000000_init/`. |

## 1. Purpose

Hold the *proposed* SQL scripts that will land as real migrations once the owner approves:

1. The 5 owner-decision outcomes (`OWN-01` through `OWN-05`) in the Prisma↔PostgreSQL reconciliation.
2. The Rev 1.1 scope-change schema (dentist-approval gate, TreatmentSession, split payments / receipts / discount cap / refund-approval / GST toggle, `isClinicOwner`).
3. The Advanced Dental Charting schema upgrade (5 migration folders in `CHARTING_DESIGN.md` §2.5).
4. Any `KEEP_EXISTING` or `PRESERVE_POSTGRESQL_SPECIFIC` documentation changes that need to ship alongside schema fixes.

Each future script will arrive as a dated sibling folder (or inline file, depending on scope).

## 2. What already lives elsewhere (reference-only)

| Path | Purpose |
|---|---|
| `database/proposals/migrations/20261021000100_invoice_payment_link/` | Legacy pre-R-01 proposal. Unapproved. Not in this reconciliation set. |
| `database/proposals/migrations/20261021000200_reminder_status_sent_48h/` | Legacy pre-R-01 proposal. Unapproved. |
| `database/proposals/migrations/20261021000300_appointment_patient_rating/` | Legacy pre-R-01 proposal. Unapproved. |
| `database/proposals/POSTGRES_HARDENING_PLAN.md` | Separate hardening plan; related but out of scope here. |
| `database/proposals/PROPOSED_schema_changes.sql` | Older proposal file; superseded by the per-module design docs. |
| `database/migrations/00000000000000_init/` | **Canonical baseline. Do not modify from this folder.** |

The three legacy proposals under `database/proposals/migrations/` will either be absorbed into the first post-adoption migration (after rework for Prisma field declarations per `PRISMA_POSTGRESQL_RECONCILIATION.md`) or retired. Not touched by this reconciliation scaffold.

## 3. Planned future scripts (not yet authored)

| # | Working title | Intended content | Depends on |
|---|---|---|---|
| R-01 | `001_prisma_alignments.sql` | Three Prisma-side alignments that don't need DB SQL: `Clinic.settings @default("{}")`, `Chair.color String` (non-optional), remove `@unique` from `Appointment.slotId` + `Invoice.appointmentId`. Pure Prisma schema edits — implemented in `database/schema.prisma` + a trivial migration folder with NO `migration.sql` body. | OWN-02, OWN-03, OWN-04, OWN-05 approved |
| R-02 | `002_clinic_gst_toggle.sql` | Add `clinics.gst_enabled`, `clinics.gst_number`, `clinics.gst_default_percent`; backfill `gst_enabled=FALSE`, `gst_default_percent=18.00`. | Decision Record B12 implementation approval |
| R-03 | `003_users_is_clinic_owner.sql` | Add `users.is_clinic_owner`; backfill = FALSE for all rows (owner identifies owners manually after migration). | BR-OPEN-011 engineering plan |
| R-04 | `004_appointments_dentist_approval.sql` | Add `approved_by_user_id`, `approved_at`, `pending_approval_expires_at`, new `appointment_source` enum, `created_via` column; backfill existing rows as `created_via='receptionist'`, `approved_at=created_at`, `approved_by_user_id=NULL` (historic records considered implicitly approved). | PAC-SEC-011/012 + BR-OPEN-014 timeout decision |
| R-05 | `005_receipts.sql` | New `receipts` table + `nextReceiptNumber()` function; backfill 1 receipt per existing `payments.status='succeeded'` row (synthetic receipt numbers starting at 1 per clinic). | PAC-SEC-016 + receipt-numbering sequence approved |
| R-06 | `006_discount_cap.sql` | Add `clinics.discount_cap_percent`, `clinics.discount_cap_fixed_inr`, `clinics.discount_approval_required`; add `invoices.discount_approved_by_user_id`, `invoices.discount_approval_reason`. Backfill approval flags as NULL. | PAC-SEC-014 + BR-OPEN-013 numeric defaults |
| R-07 | `007_refund_approval.sql` | New `refunds` table (preferred) OR columns on `payments` for `refund_approved_by_dentist_id`, `refund_approved_at`; backfill from existing Razorpay webhook data. | PAC-SEC-013 |
| R-08 | `008_treatment_session.sql` | TreatmentSession schema (new table or extension of `appointments` per BR-OPEN-012); add `invoices.session_id` with trigger enforcing "no session ⇒ no invoice"; backfill historic invoices as grandfathered. | PAC-SEC-018 + BR-OPEN-012 schema decision |
| R-09 | `009_payment_link_prisma_field.sql` | Reactivates `database/proposals/migrations/20261021000100_invoice_payment_link` with the matching Prisma field (`Invoice.razorpayPaymentLink @map("razorpay_payment_link")`) and a `RazorpayService.createPaymentLink` service write; packaged as a single coherent change. | Owner approval of the legacy proposal |
| R-10 | `010_reminder_48h.sql` | Reactivates `20261021000200_reminder_status_sent_48h` with the matching Prisma enum label + `Appointment.reminder48hAt` field and `ReminderFlow` service update. | Owner approval |
| R-11 | `011_appointment_patient_rating.sql` | Reactivates `20261021000300_appointment_patient_rating` with the matching Prisma field + `FollowupFlow.handleRating` persistence. | Owner approval |
| R-12 | `012_matview_disposition.sql` | Either drop `mv_clinic_monthly_revenue` + `mv_appointment_weekly` OR wire them into a reporting service. | R-12 remediation decision |
| R-13 | `013_charting_schema.sql` | Advanced Dental Charting — five folder set per `CHARTING_DESIGN.md` §2.5 (`20261129000100` … `000500`), each with its own `migration.sql`, `rollback.sql`, folder README. | Owner approval of OD-DC-01..09 |

Every one of the above is a *proposal*, not an authorised migration. None exists as SQL in this folder yet. Each will be a separate PR, authored per the migration workflow in [`../../../docs/database/DATABASE_MIGRATION_STRATEGY.md`](../../../docs/database/DATABASE_MIGRATION_STRATEGY.md).

## 4. Script authoring template (for future scripts in this folder)

Any SQL script added here must ship with:

```
database/proposals/reconciliation/NNN_name/
    README.md             # purpose, order, dependencies, expected objects, rollback limitations, validation
    migration.sql         # the DDL (HH:MM:SS allowlist header per AGENTS.md §6)
    rollback.sql          # reverse, idempotent, disposable-only
    validation.sql        # SELECT-only checks (object inventory, row counts, CHECK verification)
    seed.sql              # OPTIONAL — only when seed/reference data is part of the module
```

The folder README must explicitly state:

- Purpose and originating business requirement (link to Decision Record / BR-OPEN / PAC-SEC).
- Execution order within the reconciliation set (NNN prefix).
- Dependencies (prior scripts, Prisma schema changes, application code changes).
- Expected objects after apply (list).
- Rollback limitations (data preserved? what's lost?).
- Validation requirements (what the reviewer checks, which SELECTs to run).
- Whether the script is a **fresh-install script** (appended to the baseline) or an **incremental migration** (lands as its own dated migration folder after promotion).

## 5. Promotion path from proposal → real migration

1. Script authored here in `database/proposals/reconciliation/NNN_name/` with README, migration, rollback, validation.
2. Rehearsed on disposable PG 18.6; results recorded in the folder README.
3. Owner approves (ticket + sign-off recorded).
4. Promoted to `database/migrations/YYYYMMDDHHMMSS_<name>/` with the real UTC timestamp; mirrored into `database/schema.sql` (or the appropriate addon) to keep `setup.sql` canonical; `DATABASE_OBJECT_COMPLETION_MATRIX.md` updated in the same change.
5. PR lands against `main`; DBA + owner + ops sign off per §1 of the migration strategy.
6. After production execution (per `PRODUCTION_ADOPTION_READINESS.md`), the proposal folder is retired or kept for historical reference per the owner's preference.

## 6. What this folder does NOT do

- It does not store experimental scripts a developer is iterating on locally. Use a feature branch for that.
- It does not override the canonical baseline. The `database/migrations/00000000000000_init/` baseline is frozen.
- It does not execute anything automatically. Every script is a document until an authorised operator runs it on a disposable DB or during an approved production window.

## 7. Current state (2026-11-29)

Zero scripts committed. This README is the folder's only content. Folder structure is a placeholder for the per-script directories described in §3.
