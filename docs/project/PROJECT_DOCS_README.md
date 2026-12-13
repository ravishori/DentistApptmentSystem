# Project Documentation Index — DentalEase v1.0

Repository: `D:\ravishori\DentistAptSystem` (remote `origin` = `https://github.com/ravishori/DentistApptmentSystem.git`).

## DentalEase v1.0 — controlled documents

| Document | Purpose |
|---|---|
| [Business Requirements Document](BRD_DentalEase_v1.0.md) | Vision, goals, user personas, in/out of scope, assumptions, unresolved business decisions, traceability |
| [Functional Requirements Document](FRD_DentalEase_v1.0.md) | Functional requirements per capability area, traced to BRD rows and `docs/PROJECT_FEATURE_STATUS.md` (PFSR) features |
| [RBAC Permissions Matrix](RBAC_Permissions_Matrix_v1.0.md) | Role model, permission grants, route-to-permission map, open RBAC decisions |
| [Clinical Workflow Specification](Clinical_Workflow_Specification_v1.0.md) | Patient onboarding, appointments, clinical capture, reminders, escalation |
| [Financial Workflow Specification](Financial_Workflow_Specification_v1.0.md) | Invoices, payments, refunds, due tracking, GST reporting, packages, insurance claims |
| [Non-Functional Security Requirements](NFR_Security_Requirements_v1.0.md) | Authentication, authorisation, data protection, observability, operational security |
| [Production Acceptance Criteria](Production_Acceptance_Criteria_v1.0.md) | Launch gates, security gates, operational readiness, provider verification |
| [Phase 1 Owner Decision Register v1.2](DE-P1-ODR-001_Phase1_Owner_Decision_Register_v1.2.md) (DE-P1-ODR-001 v1.2, 2026-12-13; DOCX companion: [v1.2 .docx](DE-P1-ODR-001_Phase1_Owner_Decision_Register_v1.2.docx)) | Owner decisions OWN-01..OWN-12, open commercial decisions, relationship to the v1.0 Owner Decision Record. **Pending sign-off; implementation NOT authorised; production NO-GO.** Earlier [v1.1](DE-P1-ODR-001_Phase1_Owner_Decision_Register_v1.1.md) (commit `283ab52`) retained unchanged. |
| [Phase 1 Technical Design Specifications v1.2](DE-P1-TDS-001_Phase1_Technical_Design_Specifications_v1.2.md) (DE-P1-TDS-001 v1.2, 2026-12-13; DOCX companion: [v1.2 .docx](DE-P1-TDS-001_Phase1_Technical_Design_Specifications_v1.2.docx)) | Proposed designs TD-01..TD-11 with OWN-to-TD traceability (§18). **Pending validation and sign-off; implementation NOT authorised; production NO-GO.** Earlier [v1.1](DE-P1-TDS-001_Phase1_Technical_Design_Specifications_v1.1.md) retained unchanged. |
| [Phase 1 Conflict Register](DE-P1-CFR-001_Phase1_Conflict_Register_v1.0.md) (DE-P1-CFR-001 v1.0, 2026-12-13; DOCX companion: [v1.0 .docx](DE-P1-CFR-001_Phase1_Conflict_Register_v1.0.docx)) | Eight open conflicts between the Phase 1 decisions and designs and the repository (CR-01..CR-08). None resolved. |

## Governance

| Document | Purpose |
|---|---|
| [Development Documentation Update Policy](DEVELOPMENT_DOCUMENTATION_POLICY.md) | Tracker update process. Note: the policy was imported from an earlier project and continues to govern documentation-vs-implementation discipline; its examples that reference "DentalCare AI" do not control DentalEase scope. |
| [Master Project Progress Tracker](MASTER_PROJECT_TRACKER.md) | **Conflict note:** this tracker was imported from a different project (`ravishori/Ai-Dentist-System-Webapp`, Cognito OIDC, M0–M7 / C3). DentalEase (this repository) uses a JWT + Prisma architecture governed by `AGENTS.md` and tracked for feature status in `docs/PROJECT_FEATURE_STATUS.md`. Until the imported tracker is either superseded or scoped, treat `docs/PROJECT_FEATURE_STATUS.md` as the authoritative progress record for DentalEase. The tracker carries a dated change-log entry describing this conflict. |

## Companion authoritative sources (outside `docs/project/`)

| File | Role |
|---|---|
| `AGENTS.md` | Repository governance; mandatory feature-status discipline; safety rules; **modular feature-development discipline (§6)**. |
| `docs/PROJECT_FEATURE_STATUS.md` | **Canonical feature tracker** (A1–P5; the only one — do not create another). Evidence-based; authoritative for verification state. §3A classifies every feature on two independent axes (implementation, verification); the maintenance rule is in `AGENTS.md` §1. |
| `docs/project/DENTALEASE_MASTER_PROGRESS_REPORT.md` (+ `_DEVELOPMENT_PROGRESS_LOG.md`, `_VERIFICATION_EVIDENCE.md`) | **Canonical project-level progress reporting** (metrics, workstreams, security/release readiness, dev history, test register). Summarises the feature tracker; does not replace it. Maintenance rule: `AGENTS.md` §1. |
| `docs/project/SEC02_PHASE1_FINAL_IMPLEMENTATION_REPORT.md` | SEC-02 phase 1 (patient / clinical-data permission separation): implementation, evidence and limitations, with dated addenda A–E. Phase 1 is **not closed**; evidence is in-memory and markup tests only (no browser, database-backed or production verification). |
| `ARCHITECTURE.md` | Technical architecture (modules, schema, APIs, multi-tenancy, scaling, security). |
| `database/schema.prisma` | Authoritative data model. |
| `database/README.md` | DDL file inventory, bootstrap procedure, canonical-type divergences, `pg_dump` cheat-sheet. |
| `docs/database/DATABASE_GAP_ASSESSMENT.md` | Read-only gap findings. **Broken reference (2026-12-12):** this file is not present in the repository (not tracked in git, not in `docs/database/`); the same applies to `DATABASE_REMEDIATION_PLAN.md` below. See `docs/audit/DOCUMENT_REGISTER.md`. |
| `docs/audit/` | Audit documentation set (document register, classification map, findings, traceability, architecture audit, remediation log, dated snapshot). It cross-references `docs/PROJECT_FEATURE_STATUS.md` and does **not** hold a second feature register. |
| `docs/database/DATABASE_REMEDIATION_PLAN.md` | R-01 … R-19 (schema baseline, canonical types, audit, RLS, backup, role separation). |
| `docs/database/diagnostics/*.sql` | SELECT-only operator scripts. |
| `docs/security/*` | Sensitive-data authorisation review, treatment-price policy, WhatsApp route inventory. |
| `docs/OBSERVABILITY.md` | Logging, alerting, retries. |
| `docs/runbooks/INCIDENT_RESPONSE.md` | On-call runbook. |
| `docs/features/` | Per-feature design docs (new features open here; link from PFSR rows). |

## Feature designs

Each new feature lands a short design doc under `docs/features/<name>/<FEATURE>_DESIGN.md` before implementation per `AGENTS.md` §6. The design must reuse existing standards (this index) and name the owner decisions it depends on.

| Feature | Document | Status |
|---|---|---|
| Advanced Dental Charting | [`../features/charting/CHARTING_DESIGN.md`](../features/charting/CHARTING_DESIGN.md) | Accepted (Rev 2 + corrections). Awaiting OD-DC-01 … 09 and R-01/R-02 prerequisites. |

## Precedence rule

In case of conflict between the documents above, the precedence for DentalEase v1.0 is:
1. `AGENTS.md` (governance + safety) — overrides all.
2. `docs/PROJECT_FEATURE_STATUS.md` (feature evidence) — authoritative for what actually works.
3. `database/schema.prisma` and source files under `apps/` — authoritative for current implementation.
4. `ARCHITECTURE.md` — authoritative for architecture intent.
5. The `docs/project/` v1.0 BRD / FRD / RBAC / workflows / NFR / PAC — authoritative for approved requirements and acceptance criteria.
6. `docs/project/MASTER_PROJECT_TRACKER.md` — imported from another project; raise before relying on its M0–M7 / C3 content.

## Change log

| Date | Change | Author |
|---|---|---|
| 2026-11-22 | Added DentalEase v1.0 controlled documents (BRD, FRD, RBAC, clinical workflow, financial workflow, NFR-security, production acceptance). Noted conflict with imported `MASTER_PROJECT_TRACKER.md`. Documentation-only. | Documentation agent |
| 2026-11-22 | Rev 1.1 amendments applied to all seven controlled documents per owner-approved **DentalEase v1.0 — Owner Decision Record** (items A1–D21): two-primary-role model + ownership attribute, dentist approval gate on every booking, TreatmentSession as separate artefact, split payments, separate receipts, configurable GST, configurable discount limits, dentist-approved refunds; insurance and treatment packages moved to OOS. Prior document history preserved per `DEVELOPMENT_DOCUMENTATION_POLICY.md`. **No code, migration, route, data or branch change.** | Documentation agent |
| 2026-11-29 | Added `docs/features/` index entry and companion rows for `database/README.md`, `docs/database/*`. Added **Feature designs** section. Reflects the new modular-feature discipline in `AGENTS.md` §6: new feature work drops a design doc here first, reuses the standing standards, and PR reviews cover the diff only (no repo-wide re-audits). First design: Advanced Dental Charting. **Documentation only.** | Documentation agent |
| 2026-12-05 | Identified `docs/PROJECT_FEATURE_STATUS.md` as the canonical feature tracker (two-axis classification in §3A; maintenance rule in `AGENTS.md` §1). Documentation-only. | Documentation agent |
| 2026-12-05 | Indexed the SEC-02 phase 1 report; master reporting documents reconciled. Documentation only. | Documentation agent |
| 2026-12-12 | Added the `docs/audit/` pointer and noted that `DATABASE_GAP_ASSESSMENT.md` and `DATABASE_REMEDIATION_PLAN.md` are referenced but absent. Documentation only. | Documentation agent |
| 2026-12-13 | Added the Phase 1 Owner Decision Register (DE-P1-ODR-001 v1.1) and Phase 1 Technical Design Specifications (DE-P1-TDS-001 v1.1), committed verbatim from the owner-approved text. Documentation only; no implementation approval. **Unresolved repository conflicts recorded, not resolved:** (1) ODR §3 says Argon2 hashing is "retained", but the repository uses `bcryptjs` (PFSR A2, `apps/api/package.json`); (2) ODR-12/TD-11 select the Gmail API, while the repository's mail module and PFSR I6/M11 reference SES and SMTP; (3) TD-09 mandatory login OTP is not in the current login flow (PFSR A2/A3); (4) OWN-03 open self-registration versus PFSR A1/A4 open-signup policy items; (5) OWN-04/TD-07 versus the existing `ClinicSubscription` model. TD-01 and TD-04 to TD-08 depend on schema and migration work that needs separate approval. | Documentation agent |
| 2026-12-13 | **DE-P1-DOC-REMEDIATION-01 (documentation only).** Added DE-P1-ODR-001 v1.2 and DE-P1-TDS-001 v1.2 (Markdown and DOCX companions, saved beside the unchanged v1.1 files) and the Phase 1 Conflict Register DE-P1-CFR-001 v1.0 (Markdown and DOCX). Classification: Internal – Project Governance Document. v1.2 adds a revision history, the relationship to the v1.0 Owner Decision Record (a standalone copy of which is not in the repository), OWN-to-TD traceability and cross-references to the conflict register; owner decisions OWN-01..OWN-12 and the eight open commercial decisions are unchanged. Two conflicts beyond the six originally recorded were found (CR-07 trial length, CR-08 governance gaps). Not signed off. | Documentation agent |
