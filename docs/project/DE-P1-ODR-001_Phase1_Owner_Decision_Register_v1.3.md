# DENTALEase
# Phase 1 – Owner Decision Register

**Document ID:** DE-P1-ODR-001
**Version:** 1.3
**Date:** 14 December 2026
**Status:** Owner decisions confirmed – design baseline pending formal sign-off
**Project:** DentalEase – Multi-tenant, India-first Dental Practice Management SaaS
**Classification:** Internal – Project Governance Document
**Supersedes:** none. Versions 1.1 and 1.2 are retained unchanged alongside this version.

## Revision History

| Version | Date | Change | Approval status |
|---|---|---|---|
| 1.1 | 13 December 2026 | Initial formal baseline (commit `283ab52`). Preserved unchanged as `DE-P1-ODR-001_Phase1_Owner_Decision_Register_v1.1.md`. | Not signed off |
| 1.2 | 13 December 2026 | Documentation governance remediation (DE-P1-DOC-REMEDIATION-01). OWN-01 to OWN-12, section 3, section 4 and section 6 carried over from v1.1 without change. Added section 7 (relationship to the v1.0 Owner Decision Record), section 8 (repository validation notes) and this revision history. | Not signed off |
| 1.3 | 14 December 2026 | Recorded the owner decision on CR-01 (Option C: retain bcrypt now, Argon2 only as a separately approved future migration). Amended only the first bullet of section 3 (it said "Argon2 password hashing retained"), the introduction and the CR-01 row of section 8, and added section 9. OWN-01 to OWN-12, sections 4 to 7 and every other part of section 3 are carried over from v1.2 without change. Built from v1.2 (DE-CR01-DOC-INT-001); v1.1 and v1.2 are preserved unchanged. | Not signed off (the CR-01 decision itself is owner-approved, 14 December 2026) |

No version of this document has been approved or signed off by the owner. The CR-01 decision recorded in section 9 is an owner decision dated 14 December 2026; it is not a sign-off of this register.

## 1. Purpose

This document records the approved business direction and additional owner instructions for DentalEase Phase 1.

It establishes the scope, commercial policies, authentication requirements and technical boundaries for the next development stage.

## 2. Owner Decision Register

### OWN-01 – Branch Scope

**Decision:** Single branch at launch; future multi-branch support.

Requirements:
- Support one operational branch per clinic at initial launch.
- Preserve architectural extensibility for multiple branches.
- Maintain clinic-level tenant isolation.
- Avoid unnecessary multi-branch interfaces and workflows in the initial release.

**Status:** Confirmed.

### OWN-02 – Insurance Management

**Decision:** Defer insurance management.

Requirements:
- Exclude insurance claims and insurer integrations from the initial release.
- Do not make core billing dependent on insurance functionality.
- Preserve future extensibility.

**Status:** Confirmed.

### OWN-03 – Clinic Onboarding

**Decision:** Open self-registration.

Requirements:
- Clinics can register independently.
- Email ownership verification is mandatory.
- The first verified registrant becomes the initial authorised clinic owner, subject to secure tenant provisioning.
- Public registration cannot grant platform-level administrative permissions.
- Duplicate registrations and fraudulent tenant creation must be controlled.
- Registration and activation must be auditable.

**Status:** Confirmed.

### OWN-04 – Subscription Model

**Decision:** Per-clinic monthly and annual subscriptions.

Requirements:
- Subscription ownership belongs to the clinic.
- Support monthly and annual billing.
- Plans and entitlements must be configurable.
- Subscription lifecycle must support activation, renewal, payment failure, cancellation, suspension and expiry.
- Pricing must not be hardcoded.
- Different plans must support different dentist-seat limits.

**Status:** Confirmed.

### OWN-05 – Multi-Factor Authentication

**Decision:** Authenticator-based MFA is optional for all users initially.

Requirements:
- Optional TOTP enrolment.
- Secure authenticator setup and recovery.
- Ability to introduce mandatory MFA through future policy changes.
- Maintain strong password, session, authentication and audit controls.

**Status:** Confirmed.

### OWN-06 – Email OTP Authentication

**Decision:** Email OTP is mandatory at every login.

Requirements:
- Password authentication followed by email OTP verification.
- No access-token or refresh-token issuance before successful OTP verification.
- Six-digit numeric OTP.
- Five-minute validity.
- Single-use OTP.
- Resending invalidates the previous OTP.
- OTP verification is linked to a unique authentication challenge.
- No remembered-device bypass initially.

**Status:** Confirmed.

### OWN-07 – OTP Lockout

**Decision:** Five unsuccessful OTP verification attempts trigger a temporary 15-minute restriction.

Requirements:
- Five failed attempts per authentication challenge.
- Fifteen-minute restriction after reaching the limit.
- Server-side enforcement.
- Secure challenge invalidation and reissuance after the restriction.
- Rate limiting against automated abuse.
- Audit logging.

**Status:** Confirmed.

### OWN-08 – Free Trial

**Decision:** Twenty-day free trial for new clinics.

Requirements:
- Trial begins after successful email verification and clinic activation.
- Trial duration is twenty calendar days.
- Full core DentalEase functionality is available.
- One dentist seat is permitted during the trial.
- Additional dentist accounts are not permitted during the trial.
- No automatic subscription charge without explicit payment authorisation.
- Trial start and expiry timestamps must be recorded.
- Trial notifications should be configurable.

**Status:** Confirmed.

### OWN-09 – Trial Expiry Policy

**Decision:** Read-only access until payment.

Requirements:
- Following trial expiry, the clinic enters a restricted read-only state.
- Existing patient and clinical records remain accessible to authorised users.
- Clinical and financial modifications are disabled.
- New clinical transactions, appointments and operational changes are blocked according to the approved access policy.
- Subscription and payment-management functionality remains accessible.
- Historical records must not be deleted because of trial expiry.
- Successful subscription payment restores the applicable paid entitlements.

**Status:** Confirmed.

### OWN-10 – Dentist Entitlements

**Decision:** Different paid subscription plans will have different dentist limits.

Requirements:
- One dentist seat during the trial.
- Additional dentists permitted after paid subscription activation.
- Dentist limits are configurable by subscription plan.
- Subscription is owned by the clinic, not individual dentists.
- Each dentist has an individual identity and login.
- Backend entitlement checks enforce dentist limits.
- Existing dentist and clinical records must be retained when subscription status changes.
- Dentist-seat limits and changes must be auditable.

**Status:** Confirmed.

### OWN-11 – Alternative Payment Mechanisms

**Decision:** Support alternative online and offline payment mechanisms when standard subscription payment fails or is unavailable.

Proposed methods:
- Razorpay.
- UPI QR payments.
- Bank transfer.
- NEFT/IMPS.
- Authorised manual payment recording.
- Future approved payment providers.

Requirements:
- Payment verification before subscription activation.
- Unique payment references.
- Duplicate payment detection.
- Manual verification by authorised personnel.
- Audit trail for reconciliation.
- Payment evidence alone must not activate a subscription.

**Status:** Confirmed in principle; detailed payment policy requires design validation.

### OWN-12 – Email Delivery Provider

**Decision:** Google Gmail API.

Requirements:
- Use the official Gmail API for application email delivery.
- Prefer a dedicated business-domain sending account.
- Secure OAuth 2.0 credentials.
- Least-privilege access.
- Centralised email templates and delivery services.
- Delivery failure monitoring and retry handling.
- Configure appropriate domain email authentication.

**Status:** Confirmed.

## 3. Additional Security Requirements

The following controls apply across authentication and account recovery:

- Password hashing: bcrypt (currently `bcryptjs` with cost factor 12) is the approved current baseline under the CR-01 decision of 14 December 2026. Argon2 is a candidate for a separately approved future migration only (section 9).
- JWT and refresh-token architecture retained, subject to validation.
- Secure cookie handling.
- CSRF protection.
- OTP purpose separation.
- No plaintext OTP storage or logging.
- Rate limiting.
- Generic authentication responses to prevent account enumeration.
- Session revocation after password recovery.
- Security audit events.

Email OTP is a mandatory login verification step. It is not equivalent to phishing-resistant MFA.

## 4. Outstanding Commercial and Operational Decisions

The following are not yet formally approved:

1. Exact monthly and annual subscription prices.
2. Number of dentist seats in each paid plan.
3. Subscription payment grace period.
4. Exact payment-failure and overdue-payment transitions.
5. Whether receptionist and administrative staff seats have separate limits.
6. Final trial reminder schedule.
7. Tax and GST billing configuration.
8. Final policy for exceptional subscription reinstatement.

## 5. Change Control

Changes to these decisions require:

- A unique decision identifier.
- Documented business rationale.
- Technical impact assessment.
- Owner approval.
- Updated decision and specification records.

## 6. Approval and Implementation Boundary

This document records the owner's decisions and requirements.

It does not authorise:

- Source-code implementation.
- Database modifications.
- Migration creation or execution.
- Environment-file changes.
- Payment-provider activation.
- Production deployment.

**Implementation authorisation: NOT GRANTED.**
**Production readiness: NO-GO.**

## 7. Relationship to the v1.0 Owner Decision Record

The earlier **DentalEase v1.0 – Owner Decision Record** (dated 2026-11-22, items A1–D21) is cited by `docs/project/BRD_DentalEase_v1.0.md` (Rev 1.1 entry, BR-OOS-004 and the role-model paragraph), by `docs/project/PROJECT_DOCS_README.md` (change log) and by `docs/project/MASTER_PROJECT_TRACKER.md`. **A standalone copy of that record was not found in the repository**; its content is known here only through those citations.

This register (DE-P1-ODR-001) does **not** automatically supersede or override any v1.0 item. Known points of contact, none of which is resolved by this document:

| This register | v1.0 item or related content | Relationship |
|---|---|---|
| OWN-02 (defer insurance) | A6, via BRD BR-OOS-004 (insurance claims excluded from v1.0) | Same direction. Scope differs (v1.0 exclusion versus Phase 1 deferral). Not confirmed against the original record. |
| OWN-03 (clinic owner on registration) | A1–A4 (two primary roles, clinic ownership as a user attribute, Super Admin as platform-operations role only) | Relationship unassessed. TD-04 speaks of "clinic-level administrative permissions"; the v1.0 role model has no separate clinic-admin role. |
| All other OWN items | A1–D21 | Not assessed. The owner must state any supersession explicitly. |

Any supersession of a v1.0 item requires an explicit owner decision recorded under the change control in section 5.

## 8. Repository Validation Notes

Repository validation of the Phase 1 decisions found conflicts with the current repository. They are recorded in the **Phase 1 Conflict Register (DE-P1-CFR-001)**. CR-01 was decided by the owner on 14 December 2026 (section 9); the others remain unresolved. The text of OWN-01 to OWN-12 is unchanged. In section 3 only the first bullet (password hashing) is amended in v1.3.

| Register item | Conflict Register entry |
|---|---|
| Section 3 – password hashing (v1.2 said Argon2 "retained"; amended in v1.3) | CR-01 (decided 14 December 2026; closure pending documentation reconciliation and verification) |
| OWN-12 – Google Gmail API | CR-02 |
| OWN-06, OWN-07 – mandatory email OTP at every login | CR-03 |
| OWN-03 – open self-registration | CR-04 |
| OWN-04, OWN-08, OWN-09, OWN-10 – subscription, trial, entitlements | CR-05, CR-07 |
| All decisions that need schema or migration work | CR-06 |

## 9. CR-01 Decision Record – Password Hashing Strategy

| Field | Value |
|---|---|
| Decision ID | CR-01 |
| Decision | OPTION C – retain bcrypt now and plan Argon2 as a separately approved future migration |
| Decision date | 14 December 2026 |
| Decided by | Project Owner |
| Conflict Register entry | DE-P1-CFR-001 v1.2, CR-01 (decided; closure pending) |
| Status | Owner decision recorded. This register remains not signed off. |

### 9.1 Decision

- Retain the existing bcrypt password hashing now.
- Argon2 (normally Argon2id) is not rejected. It is a candidate for a future migration that must be raised as a separate owner decision. No migration date is established.
- bcrypt with cost factor 12 is the approved current baseline. It is not a permanent security guarantee.

Rationale: keep delivery work free of a password-hash migration and its compatibility, testing and operational scope.

### 9.2 Repository verification (14 December 2026, read-only)

- `bcryptjs` 2.4.3 is installed (`apps/api/package.json` line 32 lists `^2.4.3`). No Argon2 package is present.
- The cost factor 12 is written in the source (not configurable): `apps/api/src/modules/auth/auth.service.ts:53` (registration), `apps/api/src/modules/staff-invitations/staff-invitations.service.ts:149` (invitation activation), `apps/api/src/modules/users/users.service.ts:29`, `apps/api/src/database/seed.ts:52`.
- Login verification: `auth.service.ts:110`. Dummy-hash comparisons used only for timing equalisation: `auth.service.ts:16`, `:89`, `:96`.
- The repository has no password-reset path.
- The implementation matches the baseline reported by WP-01. No discrepancy was found.

### 9.3 Restrictions under this decision

- No Argon2 code, dependency, configuration or database change.
- No bulk rehash and no forced password reset because of this decision.
- No change to login, registration, password verification, password-reset or token workflows.
- Password hashes stay out of logs, telemetry, error messages, exports and client-visible responses.
- The bcrypt work factor is reviewed periodically and when infrastructure, threat assumptions or authentication performance change materially.

### 9.4 Future Argon2 migration – separate approval required

A future proposal must define: the Argon2 variant and parameters (memory, time, parallelism, salt handling, library and runtime support); a safe mixed-hash verification period with rehash on successful login; handling of inactive accounts, password reset and legacy hashes; security review, load and regression testing, observability, rollback and acceptance criteria; and whether any schema change is genuinely required. CR-01 authorises none of this.

### 9.5 Residual risks

- The bcrypt 72-byte input limit is a verified behaviour of the current implementation. It is recorded as a separate security work package, **DE-P1-SEC-WP-001**, which is proposed and not authorised. No code change is made under CR-01.
- CR-01 does not close other authentication findings: mandatory OTP (CR-03), optional TOTP, token storage and CSRF (CR-09), password recovery, rate limiting or credential-stuffing protection.

### 9.6 Documentation reconciliation

- Section 3 (first bullet), section 8 and this section are amended in v1.3. v1.1 and v1.2 are preserved unchanged.
- DE-P1-CFR-001 v1.2 records CR-01 as decided. DE-P1-AUTH-ADR-001 v1.0 carries a dated note (its section 17). `BRD_DentalEase_v1.0.md` and the PFSR row A2 already state bcrypt(12) and need no correction.
- Closure of CR-01 requires owner review of these documentation changes and their recording in the repository.

### 9.7 Scope and authorisation boundaries

This decision does not authorise code, dependency, schema, migration, commit, push or release changes. Argon2 remains approval-gated.

### 9.8 Approval record

- Approver: Project Owner.
- Evidence: explicit owner instruction in the DentalEase project conversation dated 14 December 2026: "Option C – Retain bcrypt now and plan Argon2 as a separately approved future migration."
- The owner-supplied proposed document `DE-P1-ODR-001_v1.3_CR-01_Owner_Decision` covered CR-01 only. Its content was used as source for this section and was not adopted as the register, which must keep OWN-01 to OWN-12.
- Approval status: decision approved; this document version not signed off.

End of Document.
