# DENTALEase
# Phase 1 – Technical Design Specifications

**Document ID:** DE-P1-TDS-001
**Version:** 1.2
**Date:** 13 December 2026
**Status:** Proposed technical design – pending repository validation and formal approval
**Architecture:** Multi-tenant SaaS, India-first, WhatsApp-first
**Classification:** Internal – Project Governance Document
**Supersedes:** none. Version 1.1 is retained unchanged alongside this version.

## Revision History

| Version | Date | Change | Approval status |
|---|---|---|---|
| 1.1 | 13 December 2026 | Initial formal baseline (commit `283ab52`). Preserved unchanged as `DE-P1-TDS-001_Phase1_Technical_Design_Specifications_v1.1.md`. | Not signed off |
| 1.2 | 13 December 2026 | Documentation governance remediation (DE-P1-DOC-REMEDIATION-01). Technical design text (sections 1 to 17 of v1.1) carried over without change. Added section 18 (OWN-to-TD traceability), section 19 (repository validation notes) and this revision history. | Not signed off |

No version of this document has been approved or signed off by the owner.

## 1. Design Objectives

Translate the owner decisions into technically implementable specifications.

Priorities:
- Secure tenant architecture.
- Reliable clinical and financial workflows.
- Mandatory email OTP authentication.
- Self-service clinic registration.
- Configurable subscription plans.
- Twenty-day trial lifecycle.
- Alternative payment collection.
- Secure account recovery.
- Auditable operations.
- Additive database evolution wherever practical.

## 2. TD-01 – Treatment Plan to Invoice

**Priority:** P0.

### Requirements
- Generate invoices from approved treatment plan items.
- Support partial invoicing where appropriate.
- Prevent duplicate invoicing.
- Preserve traceability between treatment items and invoice lines.
- Maintain tenant isolation.
- Preserve billing audit history.
- Respect existing invoice-numbering concurrency controls.

### Proposed workflow
1. Dentist creates treatment plan.
2. Authorised user approves applicable items.
3. Billing user selects eligible items.
4. System validates existing invoice allocations.
5. Invoice and invoice lines are generated transactionally.
6. Source treatment items are linked to invoice lines.
7. Audit events are recorded.

### Database considerations

Review:
- TreatmentPlan.
- TreatmentPlanItem.
- Invoice.
- InvoiceItem.
- Patient.
- Appointment.

Prefer an explicit association between treatment items and invoice lines if partial invoicing or multiple invoices per plan item are supported.

### Acceptance criteria
- Invoice generation works for eligible items.
- Duplicate requests cannot produce duplicate financial records.
- Partial invoicing reconciles accurately.
- Cross-tenant access is rejected.
- Failed transactions do not leave inconsistent records.
- Existing billing regression tests pass.

## 3. TD-02 – Password Reset and Account Recovery

**Priority:** P0.

### Requirements
- Password-reset request.
- Email-based recovery verification.
- Secure single-use recovery token.
- Expiry and invalidation.
- Rate limiting.
- Session and refresh-token revocation.
- Audit logging.

### Proposed data model

PasswordResetToken:
- id
- user_id
- token_hash
- expires_at
- used_at
- created_at

### Workflow
1. User requests password recovery.
2. System returns a generic response.
3. Secure reset token is generated.
4. Recovery email is sent.
5. User submits token and new password.
6. System validates token and expiry.
7. Password is updated.
8. Token is invalidated.
9. Existing sessions are revoked according to policy.
10. Audit event is recorded.

### Acceptance criteria
- Valid recovery works.
- Expired and reused tokens are rejected.
- Recovery does not reveal account existence.
- Existing sessions are appropriately invalidated.
- Existing password hashing standards are preserved.

## 4. TD-03 – Patient Recall and Follow-up

**Priority:** P1.

### Requirements
- Patient recall scheduling.
- Post-treatment follow-up scheduling.
- Due and overdue recall lists.
- Follow-up status management.
- Reminder delivery.
- Consent enforcement.
- Delivery failure tracking.
- Duplicate reminder prevention.
- Cancellation and rescheduling.

### Proposed entities
- PatientRecall.
- FollowUpSchedule.
- FollowUpEvent.
- CommunicationAttempt.

These are logical candidates, not approved physical table names.

### Important separation

Clinical follow-up completion and reminder delivery must be represented as different states.

Successful message delivery must never automatically mark a clinical follow-up as completed.

### Acceptance criteria
- Recalls can be scheduled and retrieved.
- Due and overdue lists are accurate.
- Consent is checked at dispatch.
- Duplicate reminders are prevented.
- Delivery failures are visible.
- Tenant isolation is enforced.

## 5. TD-04 – Clinic Self-Registration

**Priority:** P0.

### Objective
Allow a clinic to independently register and provision its tenant.

### Workflow
1. Visitor enters clinic details and owner details.
2. System validates the registration information.
3. Email OTP is sent.
4. User verifies email ownership.
5. System checks duplicate and suspicious registrations.
6. Tenant and initial owner are created transactionally.
7. Initial owner receives clinic-level administrative permissions.
8. Trial begins after successful activation.
9. One dentist seat is allocated.
10. Trial-expiry timestamp is recorded.

### Security requirements
- No public platform-admin privilege assignment.
- Secure tenant provisioning.
- Unique and validated registration identifiers.
- Duplicate-registration prevention.
- Rate limiting and anti-automation controls.
- Tenant isolation.
- Auditable registration events.

### Acceptance criteria
- New clinic can register without manual invitation.
- Email verification is mandatory.
- Tenant and owner provisioning are atomic.
- Initial owner cannot gain platform-level administrative privileges.
- Duplicate and abusive registrations are controlled.

## 6. TD-05 – Twenty-Day Free Trial

**Priority:** P0.

### Trial policy

- Duration: 20 calendar days.
- Start: Successful clinic activation after email verification.
- Core functionality: Fully available.
- Dentist entitlement: One dentist seat.
- Additional dentists: Not permitted.
- Automatic charging: Not permitted without explicit payment authorisation.

### Trial lifecycle

TRIAL_PENDING → TRIAL_ACTIVE → TRIAL_EXPIRING → TRIAL_EXPIRED.

TRIAL_EXPIRING is a notification/workflow condition and must not prematurely remove access.

### Requirements
- Store trial_start_at.
- Store trial_end_at.
- Use server-side timestamps.
- Enforce trial duration on the backend.
- Prevent duplicate trial activation.
- Apply trial eligibility rules consistently.
- Send configurable trial notifications.
- Preserve all historical clinical and financial data.

### Acceptance criteria
- Trial starts at the correct activation event.
- Expiry is enforced server-side.
- Trial provides the approved core functionality.
- Only one dentist seat can be used.
- Additional dentist creation is blocked during trial.
- Trial expiry does not delete records.

## 7. TD-06 – Trial Expiry and Read-Only Access

**Priority:** P0.

### Owner policy
Read-only access until payment.

### Proposed lifecycle

TRIAL_ACTIVE → TRIAL_EXPIRED → READ_ONLY → ACTIVE_PAID.

### Access behaviour

**Permitted:**
- View authorised patient records.
- View historical appointments.
- View treatment plans.
- View historical invoices and payments.
- View permitted reports.
- View subscription status.
- Access payment and subscription-management screens.
- Download permitted historical records according to existing access rules.

**Blocked:**
- Creating or modifying clinical records.
- Creating appointments.
- Editing treatment plans.
- Generating new clinical invoices.
- Modifying patient records.
- Creating additional dentist accounts.
- Initiating ordinary operational transactions.

### Important design controls
- Read-only must be enforced server-side.
- Hiding frontend buttons is insufficient.
- Existing role-based permissions remain effective.
- Subscription-management operations must remain available.
- Data retention and export policies must remain independent of subscription status.
- Payment confirmation must restore the correct paid entitlements.

### Acceptance criteria
- All prohibited write operations are blocked.
- Permitted historical reads remain available.
- Payment and subscription screens remain accessible.
- Tenant isolation remains enforced.
- Successful payment restores paid access.
- No historical data is deleted.

## 8. TD-07 – Subscription Plans and Dentist Entitlements

**Priority:** P0.

### Commercial model
Per-clinic subscription with monthly and annual billing.

Different subscription plans will have different dentist limits.

### Proposed logical entities
- SubscriptionPlan.
- PlanEntitlement.
- ClinicSubscription.
- SubscriptionEvent.
- SubscriptionPayment.

Reuse existing invoice and financial entities wherever appropriate.

### Requirements
- Monthly billing.
- Annual billing.
- Configurable plan pricing.
- Configurable dentist-seat limits.
- Feature entitlements.
- Subscription activation.
- Renewal.
- Payment failure.
- Cancellation.
- Expiry.
- Suspension.
- Plan upgrade and downgrade.

### Dentist entitlement model

During trial:
- One dentist seat.
- Additional dentist creation blocked.

After paid activation:
- Dentist limits determined by the subscribed plan.
- Backend enforcement is mandatory.
- Each dentist has an individual account.
- Subscription belongs to the clinic.
- Dentist-seat utilisation must be auditable.

### Plan changes
- Define behaviour when a clinic downgrades to a plan with fewer dentist seats than currently allocated.
- Do not silently delete dentist accounts.
- Require an explicit resolution workflow for entitlement conflicts.

### Acceptance criteria
- Monthly and annual subscriptions operate correctly.
- Dentist limits are enforced.
- Plan changes are auditable.
- Feature entitlements are enforced server-side.
- Subscription lifecycle transitions are consistent.
- Cross-tenant subscription access is prohibited.

## 9. TD-08 – Payment Collection and Reconciliation

**Priority:** P0.

### Supported payment channels

- Razorpay.
- UPI QR.
- Bank transfer.
- NEFT/IMPS.
- Authorised offline payment recording.
- Future approved providers.

### Proposed payment lifecycle

PENDING → PAYMENT_SUBMITTED → UNDER_VERIFICATION → VERIFIED → SUBSCRIPTION_ACTIVATED.

Alternative outcomes:
- FAILED.
- REJECTED.
- EXPIRED.
- REFUNDED.
- REVERSED.

Exact states and transitions require validation against existing billing architecture.

### QR payment requirements
- Prefer invoice-linked or subscription-linked dynamic QR references.
- Identify the clinic and payment obligation.
- Record expected amount.
- Record actual payment reference.
- Support reconciliation.
- Prevent duplicate activation.

### Manual payment requirements
- Payment evidence may be uploaded.
- Evidence alone cannot confirm payment.
- An authorised finance administrator must verify the payment.
- Record verifier identity and timestamp.
- Preserve an audit trail.

### Payment failure policy
- Display alternative payment options.
- Permit authorised offline or online payment arrangements.
- Do not automatically activate a subscription based on a client-side success response.
- Define an owner-approved grace period.
- Preserve payment and subscription history.

### Acceptance criteria
- Multiple payment channels can be represented.
- Payment verification is reliable.
- Duplicate payments are detected.
- Manual verification is auditable.
- Webhooks are authenticated and idempotent.
- Subscription activation follows verified payment outcomes.

## 10. TD-09 – Mandatory Email OTP Authentication

**Priority:** P0.

### Owner-approved policy

| Control | Value |
|---|---|
| OTP requirement | Every login |
| Format | Six-digit numeric |
| Validity | 5 minutes |
| Verification attempts | 5 |
| Lockout | 15 minutes |
| Resend cooldown | 60 seconds (proposed) |
| Reuse | Not permitted |
| Remembered-device bypass | Not permitted initially |

### Authentication workflow

1. User enters email and password.
2. System validates credentials.
3. Authentication challenge is created.
4. OTP is generated securely.
5. Gmail API delivers the OTP.
6. User enters the OTP.
7. System validates challenge, OTP and expiry.
8. Failed attempts are tracked.
9. Five failed attempts trigger a 15-minute restriction.
10. Successful verification completes authentication.
11. Access and refresh tokens are issued.

### Security requirements
- OTP must be linked to a specific challenge.
- OTP must be purpose-specific.
- Resending invalidates the previous OTP.
- OTP must be stored in a protected representation.
- Never log raw OTP values.
- Prevent replay and concurrent verification abuse.
- Apply account and network-level abuse controls.
- Return generic responses to prevent account enumeration.
- Do not issue authenticated sessions before successful verification.

### Lockout behaviour
- Five unsuccessful OTP attempts trigger a 15-minute temporary restriction.
- Enforce restriction server-side.
- Invalidate the affected challenge.
- Provide a secure new authentication attempt after the restriction.
- Avoid permanent account lockout.
- Protect against attackers intentionally locking out legitimate users.

### Important security distinction
Mandatory email OTP is a login verification policy. It does not replace optional authenticator-based TOTP MFA.

## 11. TD-10 – Optional TOTP MFA

**Priority:** P1.

### Requirements
- Optional enrolment.
- Authenticator application compatibility.
- Secure QR-based setup.
- Verification before activation.
- Protected secret storage.
- Recovery codes.
- Secure MFA disablement.
- Audit events.

TOTP remains distinct from mandatory email OTP.

## 12. TD-11 – Google Gmail API Integration

**Priority:** P0.

### Objective
Provide centralised application email delivery through Google's official Gmail API.

### Use cases
- Registration verification.
- Login OTP.
- Password recovery.
- Email-address change verification.
- Trial notifications.
- Subscription notifications.
- Payment confirmations.
- Administrative alerts.

### Architecture
- Central email-delivery service.
- Dedicated email template management.
- Google OAuth 2.0.
- Secure credential storage.
- Retry and failure handling.
- Delivery monitoring.
- Audit logging.

### Operational controls
- Prefer dedicated Google Workspace sending identity.
- Use least-privilege OAuth scopes.
- Keep credentials outside frontend code.
- Configure SPF, DKIM and DMARC.
- Handle quota limits.
- Implement controlled retries.
- Monitor provider errors and delivery failures.
- Never log OTPs, credentials or refresh tokens.

### Acceptance criteria
- Gmail API can deliver application emails.
- OAuth credentials remain protected.
- OTP delivery failures are handled safely.
- Retry mechanisms do not generate uncontrolled duplicate messages.
- Security-sensitive email events are auditable.
- Provider acceptance is not misrepresented as confirmed inbox delivery.

## 13. Cross-Cutting Technical Requirements

### Tenant isolation
- Tenant ownership must be validated server-side.
- Never trust client-supplied tenant IDs without authorisation.
- Cross-tenant negative tests are mandatory.

### Database integrity
- Prefer additive migrations.
- Define foreign keys and uniqueness constraints.
- Maintain referential integrity.
- Document rollback considerations.
- Avoid destructive schema changes.

### Auditability
Record relevant events for:
- Clinic registration.
- Email verification.
- Login OTP.
- Password recovery.
- Authentication configuration.
- Subscription changes.
- Payment verification.
- Invoice generation.
- Clinical follow-up.

Do not log credentials, raw OTPs or sensitive payment information.

### Testing
Every implementation workstream must include:
- Unit tests.
- API integration tests.
- Database integrity tests.
- Permission tests.
- Tenant-isolation tests.
- Negative security tests.
- Regression tests.
- Frontend tests where applicable.
- Provider sandbox verification.

Mocks alone are insufficient to declare external integrations verified.

## 14. Implementation Dependencies

Recommended sequence:

1. Treatment plan to invoice.
2. Email OTP and password recovery.
3. Open clinic registration and tenant provisioning.
4. Trial and subscription management.
5. Alternative payment and reconciliation.
6. Patient recall and follow-up.
7. Optional TOTP MFA.

Dependencies must be validated against the actual repository before implementation approval.

## 15. Technical Approval Gates

Before implementation:

1. Validate existing database models.
2. Inspect Prisma schema and migration history.
3. Identify reusable APIs and services.
4. Complete schema impact assessment.
5. Finalise API contracts.
6. Document state transitions.
7. Define acceptance tests.
8. Assess security and tenant-isolation implications.
9. Obtain separate owner approval.

## 16. Non-Goals and Restrictions

This document does not authorise:

- Source-code modifications.
- Database changes.
- Migration execution.
- Environment-file changes.
- Razorpay configuration changes.
- Gmail API activation.
- WhatsApp provider activation.
- Production deployment.
- Changes to existing PRs.
- Unrelated refactoring.

## 17. Final Status

The business decisions and principal functional requirements have been incorporated into this design specification.

Detailed schema definitions, API contracts, migration plans and integration configurations remain subject to repository validation.

**Design status:** Prepared for technical validation.

**Implementation authorisation:** NOT GRANTED.

**Production readiness:** NO-GO.

## 18. OWN-to-TD Traceability

Each mapping below was checked against the text of the sections named. "Direct" means the section states requirements that implement the decision. "Supporting" means the section depends on or touches the decision without being its primary specification.

| Owner decision | Direct design section | Supporting sections | Coverage note |
|---|---|---|---|
| OWN-01 Branch scope | none | Section 13 (tenant isolation) | **No direct technical design.** Single branch at launch and future extensibility are not specified in any TD section. |
| OWN-02 Insurance deferred | none | none | **No direct technical design.** Insurance is not mentioned in this document; the deferral is a scope exclusion only. |
| OWN-03 Open self-registration | TD-04 | TD-11 (verification email), TD-05 (trial start) | Covered. |
| OWN-04 Per-clinic subscriptions | TD-07 | TD-08 (payment collection) | Covered at design level; pricing and plan contents remain open owner decisions. |
| OWN-05 Optional TOTP MFA | TD-10 | none | Covered. |
| OWN-06 Mandatory email OTP | TD-09 | TD-11 (delivery) | Covered. |
| OWN-07 OTP lockout | TD-09 (Lockout behaviour) | none | Covered. |
| OWN-08 Twenty-day trial | TD-05 | TD-04 steps 8 to 10 | Covered. |
| OWN-09 Read-only after trial expiry | TD-06 | TD-05 | Covered. |
| OWN-10 Dentist entitlements | TD-07 (Dentist entitlement model) | TD-05 | Covered. |
| OWN-11 Alternative payment mechanisms | TD-08 | TD-07 | Covered in principle; the register states detailed payment policy still needs design validation. |
| OWN-12 Gmail API | TD-11 | TD-09, TD-02 | Covered. |

Design sections with **no owner decision** in DE-P1-ODR-001:

| Design section | Owner-register basis |
|---|---|
| TD-01 Treatment plan to invoice | None. The implementation order in section 14 lists it first; no OWN item approves it. |
| TD-02 Password reset and account recovery | Only the register section 3 controls ("session revocation after password recovery", generic responses). No OWN item. |
| TD-03 Patient recall and follow-up | None. |

This traceability does not add design coverage. The gaps above remain open.

## 19. Repository Validation Notes

Repository validation found conflicts between these designs and the current repository. They are recorded, not resolved, in **DE-P1-CFR-001 (Phase 1 Conflict Register)**. Design sections affected:

| Design section | Conflict Register entry |
|---|---|
| TD-02, TD-09 (password handling, OTP) | CR-01, CR-03 |
| TD-09, TD-11 | CR-02, CR-03 |
| TD-04 | CR-04 |
| TD-05, TD-06, TD-07 | CR-05, CR-07 |
| TD-01 to TD-10 (all schema work) | CR-06 |

The earlier v1.0 Owner Decision Record is cross-referenced in DE-P1-ODR-001 v1.2 section 7. Nothing in this document is implementation authorisation.

**End of Document.**
