# DentalEase — Consolidated Remediation & Release Roadmap

**Document ID:** DE-ROADMAP-001  
**Version:** 1.0  
**Status:** Proposed authoritative governance baseline — pending repository adoption  
**Prepared:** 2026-12-04  
**Repository:** `ravishori/DentistApptmentSystem`  
**Default branch inspected:** `main`  
**Inspected main commit:** `500d7ca`  
**Primary source baseline:** `docs/PROJECT_FEATURE_STATUS.md` (report dated 2026-10-21; database addendum dated 2026-11-29)  
**Companion governance:** `AGENTS.md`

---

## 1. Purpose and authority

This roadmap is the consolidated execution and release-governance plan for DentalEase. Its purpose is to turn the existing feature inventory, security findings, database remediation work, and test evidence into one controlled delivery sequence.

Once merged into `main`, this document becomes the **authoritative roadmap for prioritisation, remediation sequencing, release gates, and development acceptance**.

It does not replace the detailed feature evidence register. `docs/PROJECT_FEATURE_STATUS.md` remains the authoritative record of each feature's implementation status, evidence, verification date, and unresolved defects. The two documents must be updated together whenever development changes a feature or its evidence:

- **This roadmap:** what must be done, in what order, why, and what constitutes release readiness.
- **Project Feature Status Report (PFSR):** what exists today and what evidence proves it.
- **AGENTS.md:** mandatory repository operating and safety rules.

If these documents conflict, do not silently choose one. Record the conflict, resolve it in a reviewed change, and update all affected documents in the same pull request.

### Non-negotiable principles

1. Security, privacy, tenant isolation, data integrity, and recoverability take precedence over feature expansion.
2. Existing functionality must be inspected and tested before anyone proposes rebuilding it.
3. No feature is complete merely because a file exists, the project compiles, or an endpoint returns HTTP 200.
4. No feature status may be upgraded without named, repeatable evidence.
5. No real database, production credential, firewall/listen-address setting, or live third-party provider may be changed or contacted without the required explicit owner approval.
6. Database migrations must be reviewed, rehearsed on disposable databases, backup/restore validated, and approved before staging or production adoption.
7. Each implementation pull request must update the PFSR and this roadmap where scope, priority, dependencies, risk, or release evidence changes.
8. Do not introduce AI or advanced modules while critical core workflows and release gates remain unresolved.

---

## 2. Current baseline and confidence

### 2.1 Repository and evidence snapshot

The inspected repository is `ravishori/DentistApptmentSystem` (local working directory recorded in the project report as `D:\ravishori\DentistAptSystem`).

The current `main` reference inspected for this roadmap was commit `500d7ca`. The inspection was source-level through GitHub. No local application execution, test suite, database migration, provider sandbox call, or production operation was performed while preparing this roadmap.

The PFSR reports a 95-feature inventory and a production **NO-GO** assessment. Its detailed application test results are dated 2026-10-21. The database foundation addendum describes work on PR #4 dated 2026-11-29 and explicitly says that the real `dentalease_db` was not accessed and no production baseline adoption occurred.

### 2.2 Pull-request position at preparation time

| PR | Subject | State observed | Governance treatment |
|---|---|---|---|
| #2 | Security remediation sprint 01 + manual-payment restriction | Merged 2026-11-28 | Retain as merged implementation evidence; do not infer that all security gaps are closed |
| #3 | Audit documentation refresh and database gap/remediation documents | Open | Review and reconcile before merging; avoid competing or stale status documents |
| #4 | Database baseline migration, deterministic bootstrap and canonical TEXT time columns | Open | Requires independent database/migration review and explicit owner approval before adoption |

These states are a point-in-time repository snapshot and must be refreshed before acting on any PR.

### 2.3 Source-level findings confirmed during repository review

The following issues were visible in the inspected `main` source and/or corroborated by the PFSR:

- Twilio inbound webhook authenticity validation remains a critical concern; inbound actions must not be trusted without provider signature verification and tenant/clinic validation.
- Patient, WhatsApp conversation/message, and notification controllers require a route-by-route permission audit. The current permission guard behaviour means a route without an explicit permission requirement may not receive the intended least-privilege protection.
- Swagger is configured unconditionally in the inspected API bootstrap and must be environment-gated or otherwise access-controlled.
- PostgreSQL RLS is not enabled in the checked-in SQL baseline; tenant isolation therefore depends materially on correct application-level scoping.
- The client-error endpoint is public by design and has sanitisation/rate-limit controls in source; its abuse resistance and exposure must be reviewed rather than automatically removed.
- Audit-log JSON payloads may retain patient or other sensitive information; the permitted content and retention period require an owner decision.
- PR #4 contains a baseline migration and bootstrap work rehearsed on disposable PostgreSQL only. This does not prove safety against the actual clinic database.
- The PFSR records unverified real SMTP delivery, payment/messaging provider sandbox verification, backup/restore, and multiple cross-tenant test gaps.

**Confidence labels used in this roadmap**

- **Confirmed source finding:** directly visible in the inspected repository source or pull-request diff.
- **PFSR-reported:** recorded in the feature status report; not independently re-run for this roadmap.
- **Requires execution verification:** cannot be closed by static inspection; requires tests, controlled manual checks, or owner/provider evidence.
- **Owner decision:** policy or business choice that engineering must not invent.

---

## 3. Product delivery strategy

DentalEase is an India-first, multi-tenant dental clinic management system. Its commercial foundation is dependable clinic operations—not the number of modules or AI features.

### Priority order

1. **Protect patient data and clinic boundaries.**
2. **Make the database safe to migrate, back up, and restore.**
3. **Make the core clinic workflows reliable end to end.**
4. **Prove integrations and operational support mechanisms.**
5. **Only then expand advanced clinical, analytics, automation, and AI capabilities.**

### Core product workflow

The minimum commercially credible workflow should support:

1. Clinic setup and authorised staff access.
2. Patient registration and retrieval.
3. Dentist/staff availability and appointment-slot management.
4. Appointment booking, confirmation, rescheduling, and cancellation.
5. Clinical encounter documentation and prescriptions, subject to approved clinical permissions.
6. Invoice generation, payment recording, and receipt visibility.
7. Patient-consented WhatsApp communication and reminders.
8. Clinic-level operational reporting with role-appropriate financial visibility.

The workflow must be tested as a connected journey. Passing isolated unit tests is necessary but not sufficient.

---

## 4. Release-blocking gates

**No production release is permitted while any P0 gate below remains open.** A gate may be closed only with recorded evidence, reviewer sign-off, and a corresponding PFSR update.

| Gate | Required outcome | Minimum acceptable evidence | Owner |
|---|---|---|---|
| RG-01 Webhook authenticity | Twilio inbound requests are signature-verified using the correct public URL and provider secret; clinic/tenant association is validated; invalid requests are rejected before business actions | Positive and negative tests, replay/tampering cases, tenant-mismatch tests, controlled provider sandbox verification | Engineering + integration owner |
| RG-02 PHI/RBAC | Every sensitive route has an explicit, reviewed permission policy; roles receive only the minimum access needed | Approved RBAC matrix, route inventory, positive/negative role tests for patients, EHR, prescriptions, conversations, notifications, documents, appointments and analytics | Product owner + security reviewer |
| RG-03 Tenant isolation | Cross-clinic access is prevented across every tenant-owned resource, including indirect/nested routes | Automated cross-tenant tests for every sensitive module; review of tenant source and service query scoping; RLS decision documented | Backend + database reviewer |
| RG-04 Database migration safety | Canonical schema and migration history are reconciled; migration sequence is reproducible; no unapproved production adoption | Independent migration review, disposable clean-install and upgrade rehearsal, drift checks, rollback/recovery rehearsal, signed owner approval | Database owner |
| RG-05 Backup and restore | A backup of the target environment can be restored and validated | Timestamped backup/restore runbook, restore evidence, integrity checks and owner sign-off | Database/operations owner |
| RG-06 Secrets and credentials | No known compromised/legacy credential remains active; stored integration credentials follow the approved encryption and rotation process | Rotation evidence, secret inventory, migration status, no secret leakage in repository/logs | Owner + security reviewer |
| RG-07 Provider verification | Razorpay, Twilio and 360Dialog workflows are verified against their official sandboxes/test credentials | Captured test scenarios and results; signature, idempotency, failure and retry tests; no live money/messages | Integration owner |
| RG-08 Operational readiness | Alerts, health/readiness, logs, backups, and deployment configuration are operational and privacy-safe | Real test alert received by an approved recipient; readiness probe; log redaction checks; deployment/network review; incident contact identified | Operations owner |
| RG-09 Release test evidence | API, web, integration, browser and security tests pass for the release candidate | CI/test report tied to exact commit; browser E2E results; no unexplained skipped critical suites | Engineering lead |

A green build, passing mocks, or successful disposable-database rehearsal cannot independently close any production gate.

---

## 5. Prioritised remediation workstreams

### P0 — Security, privacy and data safety

#### SEC-01: Webhook authenticity and inbound messaging

Scope:
- Implement Twilio signature validation for every relevant inbound webhook route.
- Use the canonical externally visible URL and correct request/body handling for signature calculation.
- Reject missing, malformed, or invalid signatures before processing.
- Validate the clinic/tenant mapping from trusted server-side configuration or a verified provider identifier; never trust a caller-supplied clinic ID.
- Ensure replay/idempotency controls prevent duplicate booking, cancellation, opt-out, or other side effects.
- Apply equivalent provider-authenticity checks to 360Dialog where applicable.

Acceptance:
- Valid signed request accepted.
- Invalid signature, missing signature, URL mismatch, tampered body and unknown clinic rejected.
- No database or business side effect occurs on rejected requests.
- Duplicate delivery does not duplicate business actions.
- Consent and opt-out rules remain enforced.

#### SEC-02: RBAC and sensitive-data authorisation

Scope:
- Create a route-by-route inventory of all mounted controllers.
- Require explicit permission declarations for sensitive endpoints; do not rely on role defaults or absence of a decorator.
- Approve access policy for assistants, receptionists, dentists, clinic admins and super admins.
- Separate demographic, financial, clinical, messaging and administrative access.
- Review read, create, update, delete, export, search, statistics and nested-resource routes independently.
- Align frontend action visibility with API authorisation, while treating backend enforcement as authoritative.

Owner decisions required:
- Patient demographic lookup/edit policy (including assistant lookup and dentist edits).
- Whether assistants can book, cancel, or change appointment status.
- Clinical record and prescription access by role.
- Non-revenue analytics access.
- Conversation history and notification access.
- Registration/open-signup and authentication policy decisions recorded in the PFSR.

Acceptance:
- Approved RBAC matrix committed.
- Every sensitive route maps to a permission and test.
- Unauthorised role receives 401/403 as appropriate.
- Cross-clinic requests do not disclose resource existence or data.
- Frontend does not present actions that the user's role cannot perform.

#### SEC-03: Tenant isolation

Scope:
- Extend cross-tenant tests to billing, invoices, payments, EHR, documents, prescriptions, clinic management, notifications, WhatsApp, analytics and all nested routes.
- Audit service queries for clinic scoping, including counts, exports, background jobs, queue payloads and provider callbacks.
- Confirm tenant context comes from verified identity/session and cannot be overridden by request body/query parameters.
- Evaluate PostgreSQL RLS as defence in depth, including connection pooling and transaction-local tenant context. Do not enable RLS until the runtime database role and pool lifecycle are designed and tested.

Acceptance:
- A tenant cannot read, mutate, enumerate, export, or trigger actions against another tenant's records.
- Tests cover direct IDs and nested/indirect resource paths.
- Background jobs and webhook paths have explicit tenant validation.
- RLS decision and implementation plan are documented; any RLS rollout has its own staged migration and rollback plan.

#### SEC-04: Audit log and sensitive data

Scope:
- Decide what `audit_logs.old_data`, `new_data`, `meta` and request context may store.
- Prefer field names, record identifiers, change summaries and actor metadata over raw patient payloads.
- Define retention, access, export, deletion/legal-hold and tamper-resistance policy.
- Review audit immutability implementation and operational access.

Acceptance:
- Owner-approved data/retention policy.
- Tests prove sensitive fields are excluded or redacted.
- Access to audit records is permission-gated and tenant-scoped.
- Retention process is documented and testable.

#### SEC-05: Secrets, public endpoints and deployment exposure

Scope:
- Rotate/revoke the legacy Gmail credential identified in the PFSR.
- Inventory integration secrets and verify versioned credential encryption, key management, and migration of legacy plaintext values.
- Gate Swagger outside approved development environments or restrict access.
- Review public billing/payment routes and ensure server-side ownership, order amount, status, signature and idempotency checks.
- Review `/errors/client` controls: rate limiting, payload caps, sanitisation, abuse monitoring and alert throttling.
- Remove unnecessary host-published database/Redis ports from deployment configuration; bind to private networks where possible.
- Review auth fail-open behaviour, Redis dependency, signup policy, MFA roadmap and token revocation policy.

Acceptance:
- No active known legacy credential.
- No secrets in tracked files, logs, error responses or client bundles.
- Public routes have documented threat models and tests.
- Production API documentation is not unintentionally public.
- DB/cache are not exposed beyond approved network boundaries.

### P0 — Database and recovery foundation

#### DB-01: PR #4 independent review

Scope:
- Review baseline migration, setup scripts, SQL/Prisma schema alignment, custom functions, triggers, rules, extensions, materialised views and rollback artefacts.
- Verify canonical appointment time representation and all constraints.
- Check migration ordering, repeatability, idempotency expectations and drift evidence.
- Confirm Prisma Client generation and app integration tests against the baselined schema.
- Verify rollback limitations, especially destructive or data-transforming operations.

Acceptance:
- Review checklist completed by someone other than the migration author.
- Fresh disposable PostgreSQL install succeeds.
- Existing disposable schema upgrade path succeeds.
- Drift check produces expected result.
- App integration suite passes against the resulting schema.
- No real `dentalease_db` access or production migration occurs during review.

#### DB-02: Real database access and recovery readiness

Scope:
- Resolve actual database ownership and credentials through the authorised owner.
- Inventory database version, extensions, roles, grants, connection/pool settings and current schema state without modifying it.
- Agree on a backup mechanism and retention.
- Perform a restore rehearsal into a separate disposable target.
- Validate row counts/key relationships and application-level integrity after restore.

Acceptance:
- Owner-confirmed access procedure.
- Successful backup and restore evidence.
- Restore integrity report.
- Documented recovery point and recovery time objectives.
- Explicit approval before staging or production migration.

#### DB-03: Migration adoption

Scope:
- Keep migrations proposed until DB-01 and DB-02 pass.
- Prepare staging migration plan, pre-flight checks, maintenance/lock strategy, monitoring and rollback/forward-repair decision.
- Obtain approval for exact migration commit and target environment.
- Apply first to staging, run smoke/integration tests, then separately request production approval.

Acceptance:
- Signed change record identifies exact commit, migration IDs, database target, backup ID and operator.
- Staging result is successful and reconciled.
- Production remains unchanged until separate explicit approval.

### P1 — Core business workflow reliability

#### CORE-01: Patients and clinic staff

- Resolve patient permission policy before changing access.
- Verify create, search, update, family links, timeline, documents and patient statistics.
- Validate phone/email inputs and protect mass-assignment boundaries.
- Review document upload memory limits, file type/size validation, malware scanning and signed URL access.
- Verify dentist/staff management and decide whether currently unmounted users/tenants/treatments modules are needed. Do not mount unfinished modules simply to make routes available.

#### CORE-02: Appointment lifecycle

- Verify slot generation, availability, block/unblock, booking, confirmation, rescheduling and cancellation.
- Test concurrency, duplicate submissions, stale availability and cross-tenant conflicts.
- Enforce an explicit appointment state machine.
- Decide who may set estimated cost and clinical notes.
- Ensure reminders and messaging respect consent, timezone, clinic configuration and idempotency.
- Add browser-level tests for real user journeys and role-specific action visibility.

#### CORE-03: Clinical workflow

- Establish the minimum supported clinical record and prescription workflow.
- Confirm dentist-only or otherwise approved clinical write permissions.
- Validate patient/appointment linkage, edit history, attachments and export.
- Do not represent treatment plans or charting as available until their end-to-end workflow is implemented and tested.
- Advanced Dental Charting remains design-only until schema, clinical workflow, permissions, migration and UI are approved.

#### CORE-04: Billing and payments

- Verify invoice lifecycle, manual payment, receipts, balances, refunds and insurance claims independently.
- Maintain the separation between manual payment methods and insurance settlement workflow.
- Verify server-side amount calculation, currency/paise handling, payment ownership, webhook signatures, idempotency and reconciliation.
- Test failed, pending, duplicate, reversed and refunded payment states.
- Never use live payments for development tests.

#### CORE-05: WhatsApp and notifications

- Verify provider selection and exactly-one-provider dispatch behaviour.
- Validate opt-in/opt-out, STOP/START behaviour, approved templates, reminder timing, retries and deduplication.
- Fix and test the broadcast form payload contract before enabling campaigns.
- Restrict conversation access and campaign creation to approved roles.
- Verify queue failure/recovery and message delivery status handling.

### P1 — Quality engineering and operations

#### QA-01: Automated tests and CI

- Add CI for API type-check/build/unit/integration tests, web type-check/build/component tests, lint and feature-status checks.
- Add Playwright E2E coverage for login, patient creation, booking, reschedule, cancellation, billing, permissions and failure/retry states.
- Add security regression tests for RBAC, tenant isolation, webhook signatures and public routes.
- Ensure test suites use disposable databases only.
- Make critical test failures block merge.

#### QA-02: Frontend and accessibility

- Test loading, empty, error, retry and success states for every data-driven page.
- Verify mobile layouts, keyboard navigation, focus management, screen-reader labels and contrast.
- Remove browser `alert()` patterns in favour of accessible in-app feedback.
- Test role-based action visibility and API denial handling.
- Do not treat server-rendered component tests as browser E2E evidence.

#### OPS-01: Observability and operational response

- Configure an approved real SMTP provider and recipient; verify receipt of a real test alert.
- Define severity thresholds, cooldowns, deduplication, alert ownership and escalation.
- Configure external uptime monitoring for readiness endpoint.
- Define log retention and secure log shipping.
- Ensure alerts/logs do not contain PHI, credentials, raw request bodies or provider secrets.
- Document incident response, credential rotation and restore procedures.

### P2 — Enhancements after core release gates

These items are intentionally deferred until P0 gates are closed and core P1 workflows are stable:

- PostgreSQL RLS rollout, after design and tenant-scoped connection context validation.
- Redis-backed distributed rate limiting where multi-instance deployment requires it.
- Advanced audit-log hardening and retention automation.
- Advanced Dental Charting and treatment planning.
- User management and tenant settings modules, after security review.
- Per-user theme persistence, accessibility refinements and extended device testing.
- Advanced analytics and reporting.
- AI-assisted clinical/admin capabilities, only with explicit privacy, safety, cost, human-review and consent requirements.

---

## 6. Feature inventory preservation

The existing PFSR contains 95 feature IDs. This roadmap preserves that inventory and does not reclassify features without new evidence.

| Existing status | Count | IDs |
|---|---:|---|
| COMPLETE — VERIFIED | 22 | A2, A3, C2, C3, C7, D2, D4, D5, G1, I1, I2, I3, J1, J2, J3, M4, M8, M9, M10, P1, P2, P4 |
| IMPLEMENTED — PARTIALLY VERIFIED | 39 | A1, A4, B1, C1, C4, D1, D3, D6, D7, F1, F2, F3, G2, I5, J4, J6, J7, K1, K2, L1, L2, L4, L5, L6, L7, L8, L9, L10, L11, M1, M2, M11, M12, M13, M14, N1, O1, O2, O4 |
| PARTIALLY IMPLEMENTED | 7 | B3, E3, F5, H3, J12, L3, M7 |
| BLOCKED | 5 | C6, F4, I4, N2, N4 |
| NOT IMPLEMENTED | 4 | B2, J8, N3, O3 |
| NOT VERIFIED | 16 | A5, C5, E1, E2, F6, G3, H1, H2, I6, I7, J5, J9, M3, M5, M6, P3 |
| DEFERRED | 2 | J10, J11 |
| **Total** | **95** | |

The PFSR remains the detailed source for feature definitions, route locations, tests, defects and verification dates. If a feature is split, merged, removed or newly introduced, update the feature register and its count in the same pull request.

### Feature status rules

- **COMPLETE — VERIFIED:** all acceptance criteria for the defined scope are met and backed by appropriate evidence.
- **IMPLEMENTED — PARTIALLY VERIFIED:** substantial implementation exists, but important paths, roles, edge cases or integrations remain unverified.
- **PARTIALLY IMPLEMENTED:** only a subset of the defined capability works.
- **BLOCKED:** implementation cannot safely proceed until a dependency or owner decision is resolved.
- **NOT IMPLEMENTED:** no implementation exists for the defined scope.
- **NOT VERIFIED:** implementation may exist, but evidence is absent or insufficient.
- **DEFERRED:** intentionally postponed by a documented decision.

Never use “complete” to mean merely coded, compiled, merged, or visually present.

---

## 7. Owner decision register

Engineering must not silently decide these product, clinical, privacy or operational policies.

| Decision ID | Decision required | Blocks / affects | Decision owner | Status |
|---|---|---|---|---|
| DEC-01 | Patient demographic lookup/edit permissions by role | SEC-02, CORE-01 | Product/clinic owner | Open |
| DEC-02 | Assistant ability to book, cancel or change appointment status | SEC-02, CORE-02 | Product/clinic owner | Open |
| DEC-03 | Clinical record and prescription access matrix | SEC-02, CORE-03 | Clinical owner | Open |
| DEC-04 | Conversation, notification and analytics access policy | SEC-02, CORE-05 | Product/clinic owner | Open |
| DEC-05 | Audit-log fields, PHI exclusion and retention period | SEC-04 | Privacy/clinic owner | Open |
| DEC-06 | Registration/open-signup, email verification, MFA and auth fail-open policies | SEC-05 | Product/security owner | Open |
| DEC-07 | Emergency-contact data model, encryption and access | CORE-01 | Product/privacy owner | Open |
| DEC-08 | Treatment/catalog price policy and clinical workflow scope | CORE-03 | Clinical/product owner | Open |
| DEC-09 | Broadcast campaign payload, consent and approval workflow | CORE-05 | Product/clinic owner | Open |
| DEC-10 | Alert recipient, SMTP provider, severity and on-call ownership | OPS-01 | Operations owner | Open |
| DEC-11 | External uptime monitor and log retention/shipping | OPS-01 | Operations owner | Open |
| DEC-12 | RLS adoption strategy and database connection role model | SEC-03, DB-03 | Database/security owner | Open |
| DEC-13 | Migration approval, staging window and production adoption | DB-01 to DB-03 | Database owner | Open |

A decision is closed only when its rationale, decision maker, date and implementation implications are recorded in the project documentation.

---

## 8. Delivery sequence and exit criteria

The following sequence is dependency-driven, not a promise of calendar duration. Do not begin a later phase merely because a target date has arrived.

| Phase | Scope | Exit criteria |
|---|---|---|
| 0. Governance alignment | Adopt roadmap; reconcile PR #3 and PFSR; approve decision owners | One consistent roadmap/status baseline; no duplicate conflicting authority documents |
| 1. P0 security | SEC-01 to SEC-05 | RG-01, RG-02, RG-03 and RG-06 evidence accepted; remaining security risks explicitly accepted or fixed |
| 2. Database foundation | DB-01 to DB-03 | RG-04 and RG-05 closed; staging migration approved and verified |
| 3. Core workflows | CORE-01 to CORE-05 | End-to-end clinic workflow passes with role and tenant tests |
| 4. Quality and operations | QA-01, QA-02, OPS-01 | RG-07, RG-08 and RG-09 closed |
| 5. Release candidate | Full regression, operational review and owner sign-off | All release gates closed; no unresolved critical/high-risk issue without documented acceptance |
| 6. Advanced roadmap | P2 enhancements | Separate business case, privacy review, cost assessment and acceptance criteria approved |

### Sprint planning rule

For each sprint:
1. Select work only from the highest-priority open phase.
2. Identify dependencies and owner decisions before implementation.
3. Define acceptance criteria and tests before coding.
4. Keep changes narrowly scoped; avoid unrelated refactors.
5. Update PFSR, roadmap and change history in the same pull request.
6. Report what was tested, what was not tested, and what remains blocked.
7. Do not merge a change that weakens an existing security or tenant-isolation guarantee without an explicit reviewed decision.

---

## 9. Pull-request and change-control requirements

Every feature, security, database, integration or test change must include:

- Problem statement and affected feature IDs.
- Relevant workstream and priority (P0/P1/P2).
- Threat/privacy/tenant impact assessment where applicable.
- Owner decisions resolved or explicitly still open.
- Implementation summary and files/routes/schema affected.
- Tests added or changed, with exact commands and results.
- Evidence date and whether evidence is newly run or historical.
- Migration impact and rollback/recovery plan, if applicable.
- PFSR update, including status counts and change history.
- Roadmap update if priorities, dependencies, acceptance criteria or release gates change.

### Mandatory review checks

- Does the change expose patient, financial, clinical or messaging data?
- Is every route explicitly authorised?
- Is clinic/tenant scope derived from trusted context?
- Are webhook/provider callbacks authenticated and idempotent?
- Are logs and audit records free of unnecessary PHI/secrets?
- Are migrations safe, reproducible and owner-approved?
- Are tests isolated from real data and live providers?
- Does the PFSR accurately reflect evidence?
- Does the change introduce duplicate functionality or an unnecessary module?

---

## 10. Release go/no-go checklist

A release is **NO-GO** if any of the following is true:

- Any P0 security/privacy issue remains open.
- Any sensitive route lacks an approved permission policy.
- Cross-tenant tests are missing for a sensitive module or any test demonstrates leakage.
- Database backup/restore has not been proven.
- A migration is unreviewed, unapproved, or not rehearsed against the intended schema state.
- Provider signatures, payment ownership, idempotency or consent controls are not verified.
- Real alert delivery and operational ownership are not established.
- Critical API/web/E2E regression tests fail or have unexplained skips.
- Production secrets, network exposure, or public documentation are not controlled.
- The exact release commit and evidence set cannot be identified.

A release may be considered **GO** only when:
- Every release gate RG-01 through RG-09 is closed or has an explicit, documented risk acceptance by the authorised owner (P0 security, privacy and data-loss risks cannot be waived casually).
- The exact commit has passing, reproducible verification.
- Backup, restore, migration and rollback/recovery plans are approved.
- Monitoring, alert ownership, support contact and incident procedures are active.
- The product owner and technical owner approve the release record.

---

## 11. Immediate next actions

1. Reconcile PR #3 with this roadmap and the current PFSR; remove stale/duplicated status documents only through an explicit reviewed change.
2. Keep PR #4 unmerged until the independent database review and owner-approval requirements in DB-01 to DB-03 are met.
3. Start SEC-01 and SEC-02 as the first implementation workstreams.
4. Build a complete mounted-route permission inventory and test matrix before applying broad permission changes.
5. Resolve the owner decisions that block patient, clinical, appointment and audit access policy.
6. Create a database review checklist and a separate disposable-database verification record.
7. Add CI and Playwright coverage after the first security test cases are defined; do not claim CI readiness until workflows actually run successfully.

**Do not start new AI, advanced charting, or broad UI feature work until the P0 security and database gates have a credible closure path.**

---

## 12. Change history

| Version | Date | Change |
|---|---|---|
| 1.0 | 2026-12-04 | Initial consolidated roadmap created from the PFSR, repository source inspection, current PR state, and the repository's AGENTS.md governance rules. No application code, database, production configuration or provider was changed. |

---

## 13. Source references

Repository documents and evidence used:

- `docs/PROJECT_FEATURE_STATUS.md` — 95-feature evidence register, production NO-GO assessment, test history, decisions and backlog; report date 2026-10-21 with database addendum 2026-11-29.
- `AGENTS.md` — mandatory feature-status updates, test evidence rules, database/provider safety restrictions, build/test commands and observability rules.
- PR #2 — merged security remediation sprint and manual-payment restriction: https://github.com/ravishori/DentistApptmentSystem/pull/2
- PR #3 — audit documentation refresh: https://github.com/ravishori/DentistApptmentSystem/pull/3
- PR #4 — database baseline migration and deterministic bootstrap: https://github.com/ravishori/DentistApptmentSystem/pull/4
- `main` source snapshot inspected at commit `500d7ca`.

External or production verification was not performed while preparing this document. Repository source and historical report evidence must not be represented as proof of current production behaviour.
