# DentalEase — Database Architecture Master Plan

| | |
|---|---|
| Document ID | DB-ARCH-MASTER-v1.0 |
| Date | 2026-11-29 |
| Branch | `db/r01-r02-prep` @ `eaa948a` |
| Status | **Proposal — not approved, nothing executed** |
| Supersedes | nothing; orchestrates the other five documents in this set |

This is the index + architectural rationale. Operational detail lives in:

- [`DATABASE_OBJECT_INVENTORY.md`](DATABASE_OBJECT_INVENTORY.md) — every object currently in the canonical schema
- [`PRISMA_POSTGRESQL_RECONCILIATION.md`](PRISMA_POSTGRESQL_RECONCILIATION.md) — per-operation disposition for all 345 drift operations
- [`DATABASE_MODULE_COMPLETION_MATRIX.md`](DATABASE_MODULE_COMPLETION_MATRIX.md) — module-level completion against current + future scope
- [`DATABASE_OBJECT_COMPLETION_MATRIX.md`](DATABASE_OBJECT_COMPLETION_MATRIX.md) — lifecycle tracking per object (mandatory governance register)
- [`DATABASE_MIGRATION_STRATEGY.md`](DATABASE_MIGRATION_STRATEGY.md) — how future migrations are authored, validated, deployed
- [`../../database/proposals/reconciliation/README.md`](../../database/proposals/reconciliation/README.md) — proposed SQL scripts area (empty scaffold; to be populated after owner approval)

Related DBA documents (preserve, do not supersede):

- [`DBA_REVIEW_PACK_PR4.md`](DBA_REVIEW_PACK_PR4.md), [`PR4_DRIFT_OPERATION_REGISTER.md`](PR4_DRIFT_OPERATION_REGISTER.md), [`PRODUCTION_ADOPTION_READINESS.md`](PRODUCTION_ADOPTION_READINESS.md), [`DATABASE_GAP_ASSESSMENT.md`](DATABASE_GAP_ASSESSMENT.md), [`DATABASE_REMEDIATION_PLAN.md`](DATABASE_REMEDIATION_PLAN.md).

---

## 1. Context

DentalEase is a pre-production, WhatsApp-first dental SaaS for India. The product is still in the development phase, has not yet been adopted into `dentalease_db` under Prisma migration tracking, and has no live customers to migrate. This document proposes architectural decisions suitable for a greenfield phase — where it is cheaper to resolve inconsistencies now than to carry compromises into production forever.

PR #4 established an R-01 Prisma baseline, an R-02 deterministic bootstrap, and an R-03 canonical `TEXT HH:MM:SS` storage for appointment time columns. The 1021-line / 345-operation drift between Prisma's view and the DBA-maintained canonical schema is documented and classified but not reconciled. This programme reconciles it.

## 2. Architectural principles

1. **PostgreSQL is the authoritative runtime database.** Prisma is the application-facing relational projection; it never dictates DB-specific behaviour.
2. **One canonical source of truth per object type.**
   - Relational structure (tables, columns, FKs, indexes, Prisma-expressible defaults) → authored in `database/schema.prisma`, projected into the canonical `migration.sql`.
   - PostgreSQL-specific objects (CHECK constraints, generated columns, triggers, rules, functions, materialised views, extensions, rules, grants) → authored in `database/*.sql`, embedded in the baseline migration, flagged in Prisma with `/// @ignore`-style doc comments where a parallel Prisma declaration exists.
3. **Modular monolith, not microservices.** The database schema is partitioned by module (clinic, patients, appointments, billing, EHR, documents, charting, notifications, whatsapp, analytics, audit), but all modules share one DB and one connection pool.
4. **Tenant isolation at both DB and application layers.** Every tenant-scoped table carries `clinic_id` with a FK to `clinics.id` and composite UNIQUE `@@unique([clinicId, id])` where it is a parent of another tenant-scoped relation. Future work (PFSR N2 / R-11 remediation) introduces a Prisma `$extends` guard, with a PG row-level security policy as defence in depth.
5. **Referential integrity is DB-enforced.** `ON DELETE` semantics are explicit per FK; `SET NULL`, `CASCADE`, `RESTRICT` chosen deliberately — never defaulted.
6. **Financial + clinical mutations run inside explicit transactions.** Services wrap invoice-payment-receipt-refund and chart-finding-audit flows in `prisma.$transaction(…)` or `BEGIN/COMMIT`. No implicit multi-statement semantics.
7. **Audit tables are immutable at the DB layer.** `CREATE RULE … DO INSTEAD NOTHING` on UPDATE and DELETE, plus `REVOKE UPDATE, DELETE FROM PUBLIC`, plus `@@ignore` on the Prisma side. Pattern already set by `app_error_logs` and `tooth_finding_audits` (design).
8. **No speculative indexes or columns.** Every object has a named consumer (service, query, business rule).
9. **Consistent naming.**
   - Tables: `snake_case`, plural (`patients`, `treatment_plans`).
   - Columns: `snake_case`.
   - FK constraints: `<table>_<col>_fkey` (PostgreSQL default — accepted; Prisma's own convention is also accepted when the Prisma-generated FK carries it).
   - Indexes: `idx_<table>_<purpose>` for DBA-authored; Prisma may generate its own index names on its new objects.
10. **Explicit ownership of generated values.** For each column that can be defaulted: one source — PG (`DEFAULT …`), Prisma (`@default(…)`), or application. Documented per column in the Object Inventory.

## 3. Current state (summary)

As of commit `eaa948a` on `db/r01-r02-prep`:

- **Canonical schema**: 38 base tables, 2 materialised views, 193 PL/pgSQL functions, 28 triggers, 4 rules, 28 enums, 4 extensions (`uuid-ossp`, `pg_trgm`, `btree_gin`, `pgcrypto`).
- **Baseline migration**: `database/migrations/00000000000000_init/` — `migration.sql` (3145 lines, concatenation of 6 DDL files), reference + evidence artefacts, rollback, README.
- **Bootstrap**: `database/setup.sql` runs the 7 DDL files via `\ir` in FK-safe order; `database/seeds.sql` non-concurrently refreshes the two matviews.
- **R-03 TIME → TEXT**: `appointment_slots.*_time` and `appointments.*_time` TEXT with HH:MM:SS-only CHECK (H-1 remediation).
- **Prisma schema**: 37 models (+ `AppErrorLog @@ignore`), 28 enums. 95 `DateTime` fields annotated `@db.Timestamptz(6)`.
- **Drift**: 345 operations (258 naming / 15 type widening / 66 default / 4 constraint-null-generated / 2 uniqueness) — *not applied*.
- **Adoption status**: NO production baseline marker applied. Rehearsed on disposable PG 18.6 only.

## 4. Future-scope modules (approved + planned)

| Module | Status | Primary docs |
|---|---|---|
| Clinic + tenant mgmt | Implemented | `schema.sql`, `AGENTS.md`, `docs/project/BRD_DentalEase_v1.0.md` |
| Doctors + staff | Implemented | `schema.sql`, `multi_doctor.sql` |
| Patients | Implemented | `schema.sql` |
| Appointments | Implemented (+ Rev 1.1 dentist-approval gate pending) | `schema.sql`, `multi_doctor.sql`, Decision Record A5 / C16–C18 |
| Billing | Implemented (+ Rev 1.1 split payments / receipts / discount cap / GST toggle / refund-approval pending) | `schema.sql`, `billing_upgrade.sql`, Decision Record B10–B15 |
| EHR | Implemented | `ehr_schema.sql` |
| Documents | Implemented | `documents_schema.sql` |
| Clinical audit | Partial (`audit_logs` + `app_error_logs`; `tooth_finding_audits` design only) | `schema.sql`, `stored_procedures.sql`, `CHARTING_DESIGN.md` |
| **Advanced Dental Charting** | Design only (PR #4 ships the doc) | `docs/features/charting/CHARTING_DESIGN.md` |
| **Treatment Planning + Estimates** | Partial schema (`treatment_plans`, `treatment_plan_items`); Rev 1.1 TreatmentSession pending | `schema.sql`, Decision Record B8–B9 / BR-OPEN-012 |
| **Smart Appointment Scheduling** | Design pending | n/a — new |
| **Patient Engagement + Recall** | Partial (WhatsApp + reminder tables exist); recall workflow pending | `schema.sql`, Rev 1.1 BR-SCP-005 |
| **Advanced Billing** | Not started (ageing, dunning, reporting extensions) | Rev 1.1 BR-SCP-007 |
| **Inventory Management** | Not started | Future module |
| **Analytics Dashboard** | Partial (2 matviews, zero app consumers) | `stored_procedures.sql` |
| **AI Dental Assistant** | OOS v1.0; design pending | `BRD_DentalEase_v1.0.md` BR-OOS-002 |

Per-module database requirements in [`DATABASE_MODULE_COMPLETION_MATRIX.md`](DATABASE_MODULE_COMPLETION_MATRIX.md).

## 5. Reconciliation strategy for the 345 drift operations

See [`PRISMA_POSTGRESQL_RECONCILIATION.md`](PRISMA_POSTGRESQL_RECONCILIATION.md) for the full disposition register. Summary framework:

| Category | Operations | Default disposition | Rationale |
|---|---:|---|---|
| 1 — Naming-only (258) | 258 | **KEEP_EXISTING** | DBA-authored names are more operationally descriptive (`idx_apt_slots_clinic_chair_date` vs Prisma's `appointment_slots_clinic_id_chair_id_slot_date_idx`). Renaming is cosmetic, high churn, zero functional gain. |
| 2 — Type widening (15) | 15 | **KEEP_EXISTING** on 14 (SMALLINT remains SMALLINT where application CHECK bounds hold; VARCHAR remains VARCHAR where length bound is explicit). **REQUIRE_OWNER_DECISION** on 1 — `audit_logs.ip_address` could sensibly widen to TEXT if IPv6 CIDR strings approach VARCHAR limit. | Prisma's preference for TEXT / INTEGER is simplification, not correctness. DB CHECKs encode business rules. |
| 3 — Defaults (66) | 36 id + 24 updated_at + 4 other + 2 SET DEFAULT | **KEEP_EXISTING** on all 64 `DROP DEFAULT`s (PG-owned defaults protect direct-SQL paths). **ADJUST_SQL** on `invoices.invoice_date SET DEFAULT CURRENT_TIMESTAMP` — do NOT apply, back-dating must remain explicit. **ADJUST_PRISMA** on `clinics.settings SET DEFAULT '{}'` — add `@default("{}")` in Prisma (cheap alignment). | Defaults are a belt-and-braces safety net; dropping them weakens direct-SQL correctness for zero application-side gain. |
| 4 — Constraint / nullability / generated (4) | 3 DROP COLUMN + 1 DROP NOT NULL | **PRESERVE_POSTGRESQL_SPECIFIC** on the 3 generated cost columns (Prisma 5 cannot express `GENERATED ALWAYS AS … STORED`; keep the SQL, mark the Prisma model with `/// @ignore` on those fields or omit them from the Prisma model entirely and expose via a read-only Prisma view). **REQUIRE_OWNER_DECISION** on `chairs.color DROP NOT NULL` — decide whether blank colour is a valid business state. | Dropping generated columns loses computed financial values that reports read. The nullability question is a business-rule decision. |
| 5 — Uniqueness (2) | 2 CREATE UNIQUE INDEX | **REQUIRE_OWNER_DECISION** — do `appointments.slot_id` and `invoices.appointment_id` express 1:1 or 1:N relationships? Current DB implementation allows 1:N (supports cancel-and-rebook / void-and-reissue). Prisma declares 1:1. If business says 1:N, **ADJUST_PRISMA** to remove `@unique`. If business says 1:1 + separate audit table, **ADOPT_PRISMA** + author a one-row-per-slot history table. | This is the single most impactful business-rule decision in the 345. |

## 6. Governance

- The matrix in [`DATABASE_OBJECT_COMPLETION_MATRIX.md`](DATABASE_OBJECT_COMPLETION_MATRIX.md) is a permanent engineering control. Every change to the database (new migration, new PG object, deprecated column) must update it in the same change.
- Three separate decisions must be recorded for any production database change:
  1. Technical (DBA) sign-off against the drift / migration design.
  2. Business (owner) sign-off on policy changes (e.g. uniqueness, NOT NULL).
  3. Operations (platform-ops) sign-off on the maintenance window + backup + restore drill.
- No production database action may be taken until all three sign-offs are recorded.
- Proposal scripts live in `database/proposals/reconciliation/` and never run outside a disposable environment without explicit owner authorisation.

## 7. What this programme does NOT do

- It does not execute SQL anywhere.
- It does not modify `database/schema.sql`, `database/schema.prisma`, or `database/migrations/00000000000000_init/migration.sql`.
- It does not modify `drift.evidence.sql` or `migration.prisma-diff.reference.sql`.
- It does not alter application code.
- It does not create new migrations.
- It does not merge PR #4.

All implementation work is gated on a separate owner-approved execution assignment.

## 8. Change log

| Date | Change | Author |
|---|---|---|
| 2026-11-29 | Programme initiated. Documentation-only proposal set created: Architecture Master Plan, Object Inventory, Prisma↔PostgreSQL Reconciliation, Module Completion Matrix, Object Completion Matrix, Migration Strategy, proposal scaffold at `database/proposals/reconciliation/`. | Documentation agent |
| 2026-11-29 | **Refund ledger design decisions approved (Gate 2 design only; implementation NOT AUTHORISED).** F-05-03 Option B (dedicated refund ledger), F-05-03a Option 3 (shadow backfill), F-05-03b Option 2 (separate migration — premise since contradicted; applicability correction pending), F-05-03c Option 2 (nullable approver with source-specific rules), F-05-03d Option 1 (`refund.failed` handling in same future PR). **Gate 2 design approvals (same date):** F-02 Option B (atomic conditional claim), F-04 (12-event audit contract + AuditAction enum expansion), F-05-03e Option B (configurable clinic maker-checker, default ON), F-05-03f Option A (reserve on approval). All conditions in [OWNER_DECISION_REGISTER.md](OWNER_DECISION_REGISTER.md). Future implementation work includes new `refunds` + `webhook_events` tables, new `payments.refunded_amount` / `payments.reserved_refund_amount` columns, AuditAction enum expansion, reconciliation jobs. | Owner approval |
