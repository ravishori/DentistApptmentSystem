# DENTALEase
# Phase 1 – Conflict Register

**Document ID:** DE-P1-CFR-001
**Version:** 1.2
**Date:** 14 December 2026
**Status:** CR-01 decided (closure pending); CR-02 to CR-09 open
**Related documents:** DE-P1-ODR-001 v1.3, DE-P1-TDS-001 v1.2
**Supersedes:** none. Versions 1.0 and 1.1 are retained unchanged alongside this version.
**Classification:** Internal – Project Governance Document

## Purpose and rules

This register records conflicts between the Phase 1 owner decisions and technical designs and the current repository. Version 1.2 records one owner decision (CR-01); no other conflict is decided. "Resolution options" are possibilities for the owner to consider, not recommendations. Every implementation step requires separate owner approval.

Evidence tags: [S] source file inspected, [P] PFSR row (`docs/PROJECT_FEATURE_STATUS.md`), [D] controlled document.

## Revision History

| Version | Date | Change | Approval status |
|---|---|---|---|
| 1.0 | 13 December 2026 | Created by DE-P1-DOC-REMEDIATION-01 from the six conflicts recorded in the change log of commit `283ab52`, plus CR-07 and CR-08 identified during this remediation. Preserved unchanged as `DE-P1-CFR-001_Phase1_Conflict_Register_v1.0.md`. | Not signed off |
| 1.1 | 13 December 2026 | DE-P1-SEC-CR09-01: added CR-09 (authentication token storage and CSRF protection). CR-01 to CR-08 carried over from v1.0 without change. | Not signed off |
| 1.2 | 14 December 2026 | DE-CR01-DOC-INT-001: recorded the owner decision on CR-01 (Option C) and the read-only repository verification. CR-02 to CR-09 and every other part of v1.1 are carried over without change. v1.1 is preserved unchanged. | Not signed off |

## Summary

| ID | Title | Decision owner | Status |
|---|---|---|---|
| CR-01 | Argon2 versus existing bcryptjs password hashing | Project Owner | Decided – Option C, 14 December 2026; closure pending documentation reconciliation and verification |
| CR-02 | Gmail API versus existing SMTP and SES references | Project Owner | Open |
| CR-03 | Mandatory email OTP versus current login implementation | Project Owner | Open |
| CR-04 | Open self-registration versus current registration and PFSR policy items | Project Owner | Open |
| CR-05 | Proposed subscription design versus existing ClinicSubscription model | Project Owner (DBA for schema) | Open – compatibility not assessed |
| CR-06 | Schema and migration changes requiring separate approval | Project Owner and DBA | Open |
| CR-07 | Twenty-day trial versus existing fourteen-day trial *(additional; not one of the six originally listed)* | Project Owner | Open |
| CR-08 | No repository standard for document classification, DOCX companions or a standalone v1.0 Owner Decision Record *(additional)* | Project Owner | Open |
| CR-09 | Authentication token storage and CSRF protection *(additional)* | Project Owner | Open |

## CR-01 – Argon2 versus bcryptjs

- **Description:** DE-P1-ODR-001 section 3 says "Argon2 password hashing retained". The repository does not use Argon2.
- **Owner decision affected:** Section 3 (additional security requirements); TD-02, TD-09 refer to existing hashing standards.
- **Repository evidence:** `apps/api/src/modules/auth/auth.service.ts:12` imports `bcryptjs`; `apps/api/package.json` lists `bcryptjs ^2.4.3` and no Argon2 package; PFSR A2 "bcrypt(12)"; BRD BR-SCP-001 "bcrypt(12)" [S][P][D].
- **Current implementation:** bcrypt, cost 12, with a timing-equaliser dummy hash.
- **Resolution options (not decided):** (a) amend the register to name bcrypt(12) as the retained standard; (b) approve a migration to Argon2 with rehash-on-login; (c) keep bcrypt now and schedule Argon2 later.
- **Risks and dependencies:** option (b) adds a dependency, changes the login path and needs a rehash strategy for existing users; interacts with CR-03 and password reset (TD-02).
- **Decision owner:** Project Owner.
- **Status:** Decided – Option C (14 December 2026). Closure pending owner review and recording of the documentation changes; not yet closed.
- **Implementation approval:** Required for option (b) (code and dependency change). Option (a) is documentation only.
- **Owner decision (14 December 2026):** Option C – retain bcrypt now and plan Argon2 as a separately approved future migration. This corresponds to option (c) above. Recorded in DE-P1-ODR-001 v1.3, section 9.
- **Current approved baseline:** bcrypt, `bcryptjs` 2.4.3, cost factor 12. Not a permanent security guarantee.
- **Future migration:** Argon2 only after a separate owner decision and implementation approval. No date is set.
- **Verification (14 December 2026, read-only):** `bcryptjs` 2.4.3 installed; cost 12 at `auth.service.ts:53`, `staff-invitations.service.ts:149`, `users.service.ts:29` and `seed.ts:52`; login check at `auth.service.ts:110`; no password-reset path; no Argon2 package. The implementation matches the reported baseline.
- **Remaining before closure:** owner review of DE-P1-ODR-001 v1.3, this register v1.2 and the dated note in DE-P1-AUTH-ADR-001 (section 17); the bcrypt 72-byte limitation is tracked separately as DE-P1-SEC-WP-001 and does not block closure.
- **Implementation authorisation:** NOT GRANTED. No code, dependency, schema or migration change is authorised by this decision.

## CR-02 – Gmail API versus SMTP and SES

- **Description:** OWN-12 and TD-11 select the Google Gmail API. The repository sends mail through an SMTP transport and references SES elsewhere.
- **Owner decision affected:** OWN-12; TD-11; TD-09 and TD-02 (delivery dependencies).
- **Repository evidence:** `apps/api/src/modules/mail/mail-config.ts` supports `MAIL_TRANSPORT = capture | smtp | disabled` only [S]; PFSR I6 "Email (SES)" NOT VERIFIED, provider unavailable [P]; PFSR M11 records that real SMTP delivery was never verified and that earlier Gmail SMTP credentials were rejected [P].
- **Current implementation:** SMTP transport with capture mode for non-production; no Gmail API client; no OAuth 2.0 mail credentials.
- **Resolution options (not decided):** (a) add a Gmail API transport to the mail module; (b) use Gmail through the existing SMTP transport (a different mechanism from the "Gmail API" the decision names); (c) amend OWN-12.
- **Risks and dependencies:** Google OAuth credential handling, quotas, domain authentication (SPF, DKIM, DMARC), provider verification not yet done; all email-dependent features (OTP, recovery, trial notices) depend on it.
- **Decision owner:** Project Owner.
- **Status:** Open.
- **Implementation approval:** Required (new integration and credential configuration).

## CR-03 – Mandatory email OTP versus current login

- **Description:** OWN-06, OWN-07 and TD-09 require an email OTP at every login with no tokens before verification. The current login issues tokens after password validation.
- **Owner decision affected:** OWN-06, OWN-07; TD-09; TD-11.
- **Repository evidence:** PFSR A2 and A3 (login with lockout, access and refresh tokens) [P]; no OTP or challenge implementation in `apps/api/src` outside encryption and redaction helpers (search, 2026-12-13) [S].
- **Current implementation:** password login, lockout after 5 failed passwords for 15 minutes (`auth.service.ts`, `lockedUntil`), JWT access token and 30-day rotating refresh token.
- **Resolution options (not decided):** none to choose between on the policy itself (the policy is confirmed). Open points are the transition path for existing users and web clients, the data model for challenges, and the resend cooldown (60 seconds is only proposed).
- **Risks and dependencies:** depends on CR-02 (delivery); changes the login contract used by the web app and tests; new storage for challenges (CR-06); the OTP lockout is separate from the existing password lockout.
- **Decision owner:** Project Owner.
- **Status:** Open (decision confirmed, implementation absent).
- **Implementation approval:** Required.

## CR-04 – Open self-registration versus current registration

- **Description:** OWN-03 confirms open self-registration with mandatory email verification. PFSR records the current open signup as an unresolved policy item.
- **Owner decision affected:** OWN-03; TD-04.
- **Repository evidence:** PFSR A1 "Self-service signup lets anyone create a tenant; no email verification; password policy is only min length 8 (policy decision)" [P]; `auth.service.ts` creates the clinic and sets a 14-day trial [S]; FRD FR-AUTH-001 describes the same flow [D]; PFSR A4 lists open role and permission items [P].
- **Current implementation:** public registration creates a clinic and the first `clinic_admin` with no email ownership verification.
- **Resolution options (not decided):** the owner decision settles that registration stays open and verification is mandatory. Still open: password policy, duplicate and abuse controls, whether the first registrant's role matches the v1.0 two-role model (see ODR v1.2 section 7).
- **Risks and dependencies:** depends on CR-02, CR-03 and CR-07; fraud and duplicate-tenant controls are not designed beyond TD-04 headings.
- **Decision owner:** Project Owner.
- **Status:** Open.
- **Implementation approval:** Required.

## CR-05 – Proposed subscription design versus ClinicSubscription

- **Description:** TD-07 proposes SubscriptionPlan, PlanEntitlement, ClinicSubscription, SubscriptionEvent and SubscriptionPayment. A `ClinicSubscription` model already exists.
- **Owner decision affected:** OWN-04, OWN-08, OWN-09, OWN-10; TD-05, TD-06, TD-07.
- **Repository evidence:** `database/schema.prisma` model `ClinicSubscription` (plan enum `starter|growth|enterprise`, status enum `trial|active|past_due|suspended|cancelled`, `amountPaise`, Razorpay subscription and invoice ids, period start and end, cancellation fields) [S]; no non-test application service reads or writes it (search, 2026-12-13) [S].
- **Current implementation:** the model exists in the schema, unused by application code. The current trial is tracked on the clinic (`subStatus`, `trialEndsAt`) in `auth.service.ts`.
- **Compatibility assessment: NOT ASSESSED.** Known differences: no dentist-seat limit, no billing cycle (monthly or annual), no entitlement tables, no event history, no read-only or expired status, plan names fixed by an enum rather than configurable.
- **Resolution options (not decided):** extend the existing model; create new entities and deprecate it; or reconcile in a design review first.
- **Risks and dependencies:** schema change on an existing table (CR-06); interaction with CR-07 and with the clinic-level trial fields; pricing and plan contents are open commercial decisions.
- **Decision owner:** Project Owner, with DBA review for schema.
- **Status:** Open.
- **Implementation approval:** Required (schema, migration and code).

## CR-06 – Schema and migration changes requiring separate approval

- **Description:** Most Phase 1 designs need new or changed tables. No such change is approved.
- **Owner decision affected:** all of OWN-03 to OWN-11; TD-01 to TD-10.
- **Repository evidence:** DBA sign-off (`docs/database/PR4_DBA_MIGRATION_SIGNOFF.md`): the PR #4 migration package is approved for development and disposable rehearsal only, production adoption NO-GO [D]. Existing P1 Razorpay `webhook_inbox` migration is authored but not applied to any persistent database [D].
- **Current implementation:** none of the Phase 1 structures exist (for example treatment item to invoice link, password-reset tokens, login challenges, TOTP secrets, recall entities, subscription entities).
- **Resolution options:** not applicable; this is an approval gate. Each change needs its own additive migration, rollback script and DBA review.
- **Risks and dependencies:** migration order against the unadopted baseline; the outstanding DBA production gates (backup and restore drill, baseline adoption rehearsal, PostgreSQL 18 CI alignment, migration role).
- **Decision owner:** Project Owner and DBA.
- **Status:** Open.
- **Implementation approval:** Required for every migration.

## CR-07 – Twenty-day trial versus existing fourteen-day trial (additional)

- **Description:** OWN-08 sets a twenty-day trial. The current code and the requirements set fourteen days. This conflict was identified during remediation and is not among the six originally listed.
- **Owner decision affected:** OWN-08; TD-05.
- **Repository evidence:** `apps/api/src/modules/auth/auth.service.ts:49` sets `trialEndsAt` to now plus 14 days [S]; FRD FR-AUTH-001 and PFSR A1 state a 14-day trial [D][P].
- **Current implementation:** 14 days, started at registration, not after email verification.
- **Resolution options (not decided):** change the implementation to twenty days and the activation event; or amend OWN-08.
- **Risks and dependencies:** the trial start event moves to after email verification (CR-04); existing trial clinics need a stated treatment.
- **Decision owner:** Project Owner.
- **Status:** Open.
- **Implementation approval:** Required.

## CR-08 – Governance gaps (additional)

- **Description:** (a) The v1.0 Owner Decision Record (items A1–D21) is cited by BRD, the document index and the tracker, but no standalone copy exists in the repository. (b) No repository standard defines document classification markings or DOCX companions; the DOCX companions in this package follow the owner's instruction only.
- **Owner decision affected:** none directly; affects traceability of ODR v1.2 section 7.
- **Repository evidence:** `docs/project/BRD_DentalEase_v1.0.md`, `docs/project/PROJECT_DOCS_README.md`, `docs/project/MASTER_PROJECT_TRACKER.md` (citations only); `AGENTS.md` and `DEVELOPMENT_DOCUMENTATION_POLICY.md` contain no DOCX or classification rule [D].
- **Current implementation:** Markdown is the controlled format.
- **Resolution options (not decided):** supply the v1.0 record for inclusion; state a classification and companion-format policy.
- **Decision owner:** Project Owner.
- **Status:** Open.
- **Implementation approval:** Not applicable (documentation).

## CR-09 – Authentication token storage and CSRF protection (additional)

- **Description:** DE-P1-ODR-001 section 3 lists "Secure cookie handling" and "CSRF protection" among the security controls that apply across authentication. The repository's authentication design does not use cookies: tokens are held in browser `localStorage` and sent as bearer tokens or in a JSON body. No CSRF protection was identified. This conflict was identified after v1.0 and is not one of the six originally listed.
- **Owner decision affected:** DE-P1-ODR-001 section 3 (secure cookie handling, CSRF protection, JWT and refresh-token architecture "retained, subject to validation"). No numbered OWN item is affected directly.
- **Repository evidence:**
  - Access token read from `localStorage` and attached as a bearer header: `apps/web/src/lib/api.ts:19` [S].
  - Refresh token stored and read in `localStorage`: `apps/web/src/lib/auth.ts:48`, `apps/web/src/lib/token-refresh.ts:51` and `:60` [S].
  - Refresh token sent in the JSON request body: `apps/web/src/lib/api.ts:32` (`axios.post(.../auth/refresh, { refreshToken })`); server side `apps/api/src/modules/auth/auth.controller.ts:18` (`RefreshDto`) and `:44-49` [S].
  - API accepts the access token only from the bearer header: `apps/api/src/modules/auth/strategies/jwt.strategy.ts:27` (`ExtractJwt.fromAuthHeaderAsBearerToken()`) [S].
  - No cookie is set by the API (search of `apps/api/src` for `Set-Cookie`, `res.cookie` and `SameSite` found no authentication use), and no CSRF middleware or library was found (search for `csrf`, `csurf`, `cookie-parser`) [S].
  - CORS allows `credentials: true` with an origin list that always includes `http://localhost:3000`: `apps/api/src/main.ts:29-34` [S].
- **Existing implementation:** bearer-token authentication with a 30-day rotating refresh token persisted in `user_sessions` and a revocation list for access tokens (`auth.service.ts`, `cache/token-blacklist.service`). Tokens live in `localStorage` and are shared across tabs.
- **Security implications:**
  - Tokens in `localStorage` are readable by any script running on the web origin, so a cross-site scripting flaw would expose both tokens. This is an exposure condition, not a confirmed vulnerability: one `dangerouslySetInnerHTML` was found (`apps/web/src/app/layout.tsx:24`), and it renders a constant theme script.
  - Classic CSRF requires credentials the browser attaches automatically, such as cookies. The present bearer-header design does not have them, so CSRF protection is not currently exploitable and its absence is not a defect of the current design. It becomes a required control only if cookie-based authentication is adopted, which the register's wording on "secure cookie handling" and "CSRF protection" would imply.
  - The register's wording and the implemented design therefore point in different directions and need an owner decision on the intended architecture.
- **Recommended assessment areas (not decisions):** which token types, if any, should move to HttpOnly cookies; cookie attributes and the web and API deployment origins (same-site or cross-site); CSRF defence needed under each option; effect on the cross-tab refresh coordination in `token-refresh.ts`; effect on the mobile or API clients; interaction with the planned login OTP challenge (CR-03); CORS origin list in production.
- **Dependencies and affected design sections:** TD-09 (login flow and token issuance), TD-02 (session revocation on password recovery), TD-04 (registration issues tokens); ODR section 3; CR-03; CR-02 only for delivery.
- **Decision owner:** Project Owner.
- **Status:** Open.
- **Implementation authorisation:** NOT GRANTED. No replacement architecture is approved or prescribed by this entry.

End of Document.
