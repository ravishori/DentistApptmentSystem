# DENTALEase
# Phase 1 – Owner Decision Register

**Document ID:** DE-P1-ODR-001
**Version:** 1.2
**Date:** 13 December 2026
**Status:** Owner decisions confirmed – design baseline pending formal sign-off
**Project:** DentalEase – Multi-tenant, India-first Dental Practice Management SaaS
**Classification:** Internal – Project Governance Document
**Supersedes:** none. Version 1.1 is retained unchanged alongside this version.

## Revision History

| Version | Date | Change | Approval status |
|---|---|---|---|
| 1.1 | 13 December 2026 | Initial formal baseline (commit `283ab52`). Preserved unchanged as `DE-P1-ODR-001_Phase1_Owner_Decision_Register_v1.1.md`. | Not signed off |
| 1.2 | 13 December 2026 | Documentation governance remediation (DE-P1-DOC-REMEDIATION-01). OWN-01 to OWN-12, section 3, section 4 and section 6 carried over from v1.1 without change. Added section 7 (relationship to the v1.0 Owner Decision Record), section 8 (repository validation notes) and this revision history. | Not signed off |

No version of this document has been approved or signed off by the owner.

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

- Argon2 password hashing retained.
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

Repository validation of the Phase 1 decisions found conflicts with the current repository. They are recorded, not resolved, in the **Phase 1 Conflict Register (DE-P1-CFR-001)**. The text of OWN-01 to OWN-12 and section 3 above is unchanged.

| Register item | Conflict Register entry |
|---|---|
| Section 3 – Argon2 password hashing "retained" | CR-01 |
| OWN-12 – Google Gmail API | CR-02 |
| OWN-06, OWN-07 – mandatory email OTP at every login | CR-03 |
| OWN-03 – open self-registration | CR-04 |
| OWN-04, OWN-08, OWN-09, OWN-10 – subscription, trial, entitlements | CR-05, CR-07 |
| All decisions that need schema or migration work | CR-06 |

End of Document.
