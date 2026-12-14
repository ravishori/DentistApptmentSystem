# DENTALEase
# Authentication Architecture Decision Record

**Document ID:** DE-P1-AUTH-ADR-001
**Version:** 1.0 – Proposed
**Date:** 13 December 2026
**Status:** PROPOSED – PENDING OWNER APPROVAL
**Classification:** Internal – Project Governance Document
**Implementation authorisation:** NOT GRANTED
**Production readiness:** NO-GO
**Related documents:** DE-P1-ODR-001 v1.3, DE-P1-TDS-001 v1.2, DE-P1-CFR-001 v1.2 (CR-01, CR-02, CR-03, CR-09), `docs/security/sensitive-data-authorisation-review.md`

## Revision History

| Version | Date | Change | Approval status |
|---|---|---|---|
| 1.0 – Proposed | 13 December 2026 | Initial proposed record (DE-P1-AUTH-ADR-001). No decision in this document is approved. | Pending owner approval |
| 1.0 – Proposed (note added) | 14 December 2026 | Added section 17, a dated note recording the CR-01 owner decision. Sections 1 to 16 and the approval status are unchanged. | Pending owner approval |
| 1.0 – Proposed (references reconciled) | 14 December 2026 | Related-document references updated to DE-P1-ODR-001 v1.3 and DE-P1-CFR-001 v1.2 following the CR-01 decision documentation update (TDS v1.2 unchanged). Header metadata only: sections 1 to 17, historical references and the approval status are unchanged. | Pending owner approval |

## 1. Executive Summary

DentalEase authenticates with a password, then issues a 7-day (default) bearer access token and a 30-day rotating refresh token. Both tokens are kept in browser `localStorage`. Refresh tokens are stored in plaintext in the database. There are no cookies, no CSRF protection, no email verification, no password reset, no email OTP and no MFA. Password hashing is bcrypt (cost 12), not Argon2.

The owner has approved mandatory email OTP at every login, optional TOTP, the Gmail API as the email provider and a list of security controls (Argon2, secure cookies, CSRF protection) that the repository does not currently implement. Those controls cannot all be satisfied by the existing design.

This record sets out the existing state with evidence, four architecture options, and a **provisional recommendation for the owner to evaluate**: short-lived access tokens held in memory plus a refresh token in a Secure, HttpOnly, SameSite cookie (Option B). It is not adopted. Option B depends on facts the repository does not establish (production origins, other clients), and the choice should follow the owner decisions in section 15.

**Nothing in this record is approved, and nothing may be implemented from it.**

## 2. Decision Governance

Every statement in this record carries one of four classes.

| Class | Meaning |
|---|---|
| **[V] Verified** | Existing implementation, checked in source on 13 December 2026. File references given. |
| **[A] Approved** | An owner decision recorded in DE-P1-ODR-001 v1.2 (status Confirmed). |
| **[P] Proposed** | A technical recommendation in this record. Not approved. |
| **[W] Awaiting** | A decision the owner has not made. Listed in section 15. |

### 2.1 Relevant approved owner decisions [A]

- OWN-05: authenticator-based TOTP MFA, optional for all users initially.
- OWN-06: email OTP mandatory at every login; six digits, five-minute validity, single use, resend invalidates the previous OTP, linked to a unique challenge, no tokens before verification, no remembered-device bypass.
- OWN-07: five failed OTP attempts per challenge trigger a 15-minute restriction, enforced server-side, audited.
- OWN-12: Google Gmail API for application email.
- Register section 3: "Argon2 password hashing retained", "JWT and refresh-token architecture retained, subject to validation", "Secure cookie handling", "CSRF protection", OTP purpose separation, no plaintext OTP storage or logging, generic authentication responses, session revocation after password recovery, security audit events.

### 2.2 Conflicts and missing decisions found

| Item | Status |
|---|---|
| CR-01 Argon2 "retained" versus bcryptjs | Open in the Conflict Register; unchanged by this record |
| CR-02 Gmail API versus SMTP and SES | Open; unchanged |
| CR-03 mandatory OTP versus current login | Open; unchanged |
| CR-09 token storage, cookies and CSRF | Open; unchanged |
| Refresh tokens stored in plaintext in `user_sessions` | Not registered as a conflict. The register's "retained, subject to validation" wording leaves it open. Registering it (for example as CR-10) needs your approval. |
| Access-token default lifetime of 7 days | Not registered. Production value is unknown without reading `.env`. |
| No reuse detection on rotated refresh tokens | Not registered. |
| Production web and API origins | Not defined anywhere in the repository [W]. Option B depends on them. |
| Other clients (mobile, API consumers) | None identified [W]. |
| How existing users are treated for email verification | [W] |

## 3. Existing-State Architecture [V]

### 3.1 Components and evidence

| Area | Existing implementation | Evidence |
|---|---|---|
| Registration | Public `POST /auth/register`, throttled 5 per minute; creates a clinic and first `clinic_admin`, a 14-day trial; issues tokens; no email verification | `modules/auth/auth.controller.ts:27-33`, `auth.service.ts:48-49` |
| Login | `POST /auth/login`, throttled 10 per minute; generic "Invalid credentials"; per-account lockout after 5 failed passwords for 15 minutes; timing-equalising dummy hash | `auth.controller.ts:35-41`, `auth.service.ts:16, 90-122` |
| Password hashing | `bcryptjs`, cost 12; registration minimum length 8 only | `auth.service.ts:12, 53`; `dto/register.dto.ts:28` |
| Access token | JWT signed with `JWT_SECRET`; lifetime from `JWT_EXPIRES_IN`, default 7 days; read only from the bearer header | `config/configuration.ts:18`; `strategies/jwt.strategy.ts:27-29` |
| Refresh token | JWT signed with `JWT_REFRESH_SECRET`, 30 days, unique `jti`; stored raw in `user_sessions.refresh_token`; sent in a JSON body | `auth.service.ts:218-232`; `schema.prisma:436`; `auth.controller.ts:18, 44-49` |
| Rotation | Strict single use: one conditional update claims the session; a rotated token fails on reuse; a race test exists. No reaction (such as revoking the session family) when a revoked token is presented | `auth.service.ts:136-172`; `auth-refresh-race.int.spec.ts` |
| Logout and revocation | Logout revokes the session and blacklists the access token; `revokeAllSessions` exists; cache-backed blacklist checked on every request, including a per-user revocation time | `auth.service.ts:174-195`; `jwt.strategy.ts:35-45` |
| Account state | Inactive users rejected at each request | `jwt.strategy.ts:52-55` |
| Browser storage | `access_token` and `refresh_token` in `localStorage`; cross-tab refresh coordinated by Web Locks; sign-out announced across tabs | `web/src/lib/api.ts:19, 32, 55`; `auth.ts:48`; `token-refresh.ts:49-60`; `session-sync.ts` |
| Cookies and CSRF | None. The API sets no cookie and has no CSRF middleware | search of `apps/api/src` |
| CORS | `credentials: true`; origin list is `WEB_URL` plus a hard-coded `http://localhost:3000`; Helmet enabled | `main.ts:27-34` |
| Tenant isolation | Clinic id comes from the verified token; the tenant guard rejects a mismatch between the token's clinic and the resolved clinic; a middleware blocks cancelled subscriptions | `common/guards/tenant-isolation.guard.ts:22-54`; `middleware/tenant.middleware.ts:80` |
| Email | SMTP transport only (`capture`, `smtp`, `disabled`); no Gmail API client | `modules/mail/mail-config.ts` |
| Single-use token precedent | Staff invitations store a hashed token with `consumedAt` and `revokedAt` | `staff-invitations.service.ts:50, 150-158`; `schema.prisma` `StaffInvitation.tokenHash` |
| Email verification and reset | `users.email_verified` column exists and is never enforced; no reset flow | `schema.prisma:389` |

### 3.2 Existing flow

```
Browser                         API                           Database / cache
  | POST /auth/login (email,pw)   |                                  |
  |------------------------------>| verify bcrypt, lockout check     |
  |                               |-------------------------------->| user_sessions row (raw refresh JWT)
  |<-- accessToken + refreshToken (JSON body) ---------------------- |
  | localStorage: access_token, refresh_token                         |
  | request: Authorization: Bearer <access>                           |
  | 401 -> POST /auth/refresh {refreshToken} -> rotate (old revoked)  |
  | logout -> revoke session + blacklist access token                 |
```

### 3.3 Assessment of the existing state

| Finding | Class |
|---|---|
| Both tokens readable by any script on the web origin; no active cross-site scripting flaw was found (the single `dangerouslySetInnerHTML` renders a constant) | Design weakness |
| Refresh token stored in plaintext; a database leak yields live sessions | Design weakness |
| 7-day default access lifetime; the production value is not verified | Design weakness, unverified in production |
| No reuse detection on rotated refresh tokens | Missing control |
| CSRF protection absent, but not exploitable today: the API accepts credentials only from the bearer header, which browsers do not attach automatically | Not a vulnerability in the current design; becomes required if cookies are adopted |
| No email verification, password reset, OTP or MFA | Missing controls |
| Password policy is minimum length 8 only | Missing control |

## 4. Architecture Options Considered [P]

| | A. Harden the status quo | B. Memory access token plus HttpOnly refresh cookie | C. All tokens in HttpOnly cookies | D. Server-side opaque session |
|---|---|---|---|---|
| Access token | 15-minute JWT in `localStorage` | 15-minute JWT in JavaScript memory only | JWT in HttpOnly cookie | none |
| Refresh or session | refresh token hashed in the database, still in `localStorage` | refresh token in Secure, HttpOnly, SameSite cookie, path-scoped to the refresh route | HttpOnly cookie | opaque id in HttpOnly cookie, state in database or cache |
| Exposure to cross-site scripting | tokens stolen at rest | access token only while the page is open; refresh token not readable by scripts | tokens not readable; scripts can still make requests | not readable; scripts can still make requests |
| CSRF exposure | none (bearer header) | only the refresh route needs protection | every state-changing route | every state-changing route |
| Web client change | small | medium: reload needs a silent refresh; cross-tab logic redesigned | large | large |
| API change | small (hash refresh, shorten lifetime) | medium (cookie issue and clear, Origin checks, refresh route) | large | large (replaces JWT guard) |
| Deployment constraint | none | needs a same-site deployment of web and API for `SameSite` to be effective (not established) | same | same |
| Non-browser clients | unchanged | unchanged if the refresh route still accepts a body for those clients | breaks bearer clients | breaks bearer clients |
| Fit with "retain JWT and refresh architecture" | high | high | medium | low |

### 4.1 Provisional evaluation

- **Option A** is the smallest change and removes the plaintext and long-lifetime weaknesses, but leaves tokens readable by any injected script. It does not satisfy "secure cookie handling".
- **Option B** keeps the JWT and refresh design the register says to retain, removes the long-lived secret from script reach, and limits CSRF work to one route. It does not stop an injected script from making requests while the page is open, and it adds a reload-time refresh and a redesign of the cross-tab coordination.
- **Option C** hardens more routes at the cost of CSRF defences everywhere and a large web change.
- **Option D** gives the strongest server-side control (instant revocation, no token parsing) and the largest rewrite.

**Provisional recommendation [P]: Option B, subject to the open questions in section 15.** It is offered for evaluation, not adopted. If the production origins turn out to be cross-site, or non-browser clients need the body-based refresh, the evaluation changes.

## 5. Proposed Architecture (Option B) [P]

### 5.1 Token lifecycle

| Stage | Proposal |
|---|---|
| Issue | After password and email-OTP success, the API returns the access token in the response body and sets the refresh token as a cookie: `Secure`, `HttpOnly`, `SameSite=Strict` (or `Lax` if the owner's flows need it), path limited to the refresh and logout routes |
| Access token | 15-minute lifetime (value [W]), held only in JavaScript memory |
| Page load | The web app calls the refresh route once to obtain a new access token |
| Refresh | The refresh route requires the cookie, a matching `Origin` header and a custom request header; rotates the token on each use |
| Storage | Store only a SHA-256 hash of the refresh token in `user_sessions`; add a session-family identifier |
| Reuse | Presenting a revoked refresh token revokes its whole family and writes an audit event |
| Expiry | 30-day absolute lifetime as today; an idle timeout is [W] |
| Logout | Revokes the session, clears the cookie, blacklists the current access token (existing mechanism) |
| Password change or reset | Revoke all sessions (existing `revokeAllSessions`) |

### 5.2 Flow

```
Browser                              API                              Database
  | POST /auth/login (email, pw) ------>| verify password                  |
  |<-- 200 { challengeId } -------------| create OTP challenge, send email |
  | POST /auth/login/verify-otp ------->| verify OTP (<=5 tries / challenge)|
  |<-- 200 { accessToken }  ------------| Set-Cookie: rt=...; Secure; HttpOnly; SameSite |
  | memory: accessToken                 |                  store hash(rt), family id
  | Authorization: Bearer <access>      |
  | 401 -> POST /auth/refresh (cookie, Origin check, custom header)
  |<-- 200 { accessToken } + rotated cookie; reuse of an old rt revokes the family
```

### 5.3 CSRF requirements under Option B [P]

CSRF protection becomes necessary only for cookie-authenticated routes, here the refresh and logout routes. Proposed controls: `SameSite` on the cookie, cookie path scoped to those routes, `Origin` and `Referer` validation against the trusted-origin list, and a required custom header that a cross-site form cannot send. All other routes keep bearer-header authentication and need no CSRF token.

### 5.4 CORS and trusted origins [P]

Replace the hard-coded localhost origin with an environment-driven allowlist that contains no development origin in production; keep `credentials: true` only for listed origins; reuse the same list for the `Origin` check above. Note the owner must supply the production origins [W].

## 6. Mandatory Email OTP Integration [A policy, P mechanism]

Policy values (six digits, five minutes, single use, five attempts, 15-minute restriction, no remembered device) are approved in OWN-06 and OWN-07. The mechanism below is proposed.

| Element | Proposal |
|---|---|
| Challenge record | `login_challenges`: id, user id, clinic id, purpose, OTP verifier, attempt count, expires at, consumed at, invalidated at, restricted until, created at, request metadata |
| OTP storage | HMAC-SHA-256 of the code with a server-side secret (a six-digit code has only one million values, so a plain hash is trivially reversible if the table leaks); constant-time comparison; never logged |
| Resend | Invalidates the previous OTP; 60-second cooldown is proposed in TD-09 and not approved |
| Attempts | Counted per challenge; the fifth failure invalidates it and sets the 15-minute restriction |
| Two lockouts | The existing 5-failure, 15-minute password lockout stays at the first factor. How the two interact (separate counters, shared account restriction) is [W] |
| Abuse | A restriction tied only to the account lets an attacker lock a legitimate user out (TD-09 warns about this). Proposed: combine per-challenge, per-account and per-IP throttling; the account restriction must not block the first factor from starting a new challenge after expiry |
| Responses | Identical shapes for unknown account, wrong password and restricted account where practicable |
| Tokens | Issued only after OTP success; none during the challenge |
| Delivery | Depends on CR-02 (Gmail API versus SMTP). Until decided, only the `capture` transport is available in development |
| Optional TOTP (OWN-05) | Plugs in after the password step as a second branch; separate enrolment, secret and recovery-code tables; email OTP remains mandatory |

## 7. Password Hashing [P, owner decision W]

| Option | Notes |
|---|---|
| Keep bcrypt cost 12 and amend the register wording | No code change. bcrypt truncates input at 72 bytes. `bcryptjs` is pure JavaScript, slower than native bcrypt |
| Move to Argon2id with rehash on login | Matches the register's wording. Needs a dependency (a native module needs build support in the Docker image; a WebAssembly or prebuilt alternative avoids that), parameter selection against current OWASP guidance at implementation time, and a dual-verify path for existing hashes |
| Keep bcrypt now, schedule Argon2id | Splits the decision |

The password policy (minimum 8, no strength rule) is separately [W]: a longer minimum and a breached-password check are the usual controls; the exact policy is an owner decision.

## 8. Password Reset and Email Verification [P]

**Reset.** Request returns a uniform response with uniform timing. Generate 32 random bytes, store only its SHA-256 hash with expiry and `used_at` (following the staff-invitation precedent), send a link by email, accept the token and a new password once, then revoke all sessions and write an audit event. The 30 to 60 minute lifetime is proposed. The next login still requires the email OTP.

**Email verification.** Reuse `users.email_verified`. Registration verifies ownership with an OTP before the tenant is created (TD-04). Existing users need a backfill rule [W]. The 20-day trial starts after verification (OWN-08, CR-07).

## 9. Session Management, Logout and Lockout

Existing behaviour is in section 3. Proposed additions: session-family revocation on refresh reuse; an idle timeout [W]; a user-visible list of active sessions (user agent and IP are already stored); revocation of all sessions on password change, reset and role change.

## 10. Multi-Tenant Authentication and Authorisation [P]

- The clinic must always come from the verified identity and the session row, never from a client-supplied value.
- The refresh route must derive the clinic from the stored session and re-check that the user and clinic are active and not cancelled.
- A login challenge must carry the clinic id and be rejected if the clinic state changed.
- Platform-level roles must never be assignable through public registration (OWN-03).
- Existing DB-backed isolation suites cover cross-clinic access; new routes need their own negative tests.

## 11. Database and Migration Implications [P]

Each item is an additive change that needs its own migration, rollback script and DBA review. The PR #4 migration package is approved for development and disposable rehearsal only; production adoption is NO-GO.

| Change | Purpose | Note |
|---|---|---|
| Hash refresh tokens, add family id | Remove plaintext tokens, reuse detection | Existing sessions: either invalidate or convert in place; data-transforming, owner decision [W] |
| `login_challenges` | Email OTP | New table |
| `password_reset_tokens` | Reset | New table |
| Email-verification state | Verification | Existing column; token storage may need a table |
| TOTP secret and recovery-code tables | Optional MFA | New tables; encrypted secrets |
| Session metadata columns | Idle timeout, session list | Optional |

## 12. Testing Strategy

- Unit and HTTP: every route's status codes, uniform responses, rate limits, cookie attributes (`Secure`, `HttpOnly`, `SameSite`, path), the `Origin` and custom-header checks.
- DB-backed on a disposable PostgreSQL: refresh rotation under concurrency, reuse detection and family revocation, OTP attempt counting under concurrent verification, single-use reset tokens, session revocation on reset.
- Security negative tests: replay of a rotated token, OTP brute force, account enumeration timing, cross-site request to the refresh route, cross-clinic token use, expired challenge.
- Browser tests: reload with silent refresh, multi-tab logout and refresh, expired session handling, cookie behaviour in a same-site deployment.
- Email: capture-transport tests now; real Gmail API delivery stays NOT VERIFIED until sandbox verification is authorised.
- Regression: existing auth suites (65 unit and HTTP tests, the refresh race test) must keep passing or be deliberately replaced.

## 13. Proposed Implementation Sequence (each step needs separate approval)

1. Owner decisions in section 15, and amendments to the register where the decisions require them.
2. Hash stored refresh tokens, add family id and reuse detection; shorten the access-token lifetime (Option A work that Option B also needs).
3. Trusted-origin allowlist and CORS tightening.
4. Email transport decision and implementation (CR-02).
5. Password reset.
6. Email verification and registration change (TD-04, CR-04, CR-07).
7. Mandatory email OTP (TD-09).
8. Web refactor to in-memory access token and cookie refresh (if Option B is approved).
9. Optional TOTP (TD-10).
10. Password hashing change, if approved (CR-01).

## 14. Risks of the Proposal

- Option B adds work to every web request path and a dependency on same-site deployment that is unverified.
- Changing token handling and adding OTP together in one release raises regression risk; the sequence above keeps them separate.
- An OTP lockout designed carelessly becomes a denial-of-service lever.
- Converting existing sessions is data-transforming and cannot be rolled back without a backup.

## 15. Open Questions and Owner Decisions [W]

| ID | Decision | Options | Provisional recommendation (not approved) |
|---|---|---|---|
| AD-01 | Browser token architecture | A, B, C or D (section 4) | B, pending AD-02 and AD-03 |
| AD-02 | Production web and API origins; same-site or cross-site | Same registrable domain, or separate | Same-site |
| AD-03 | Other clients (mobile, partners) that need body-based tokens | None, or named clients | Confirm none |
| AD-04 | Access-token lifetime | 15 minutes, 1 hour, other | 15 minutes |
| AD-05 | Refresh idle timeout and absolute lifetime | none, 7 or 14 days idle; 30 days absolute | Idle timeout with the 30-day absolute limit |
| AD-06 | Treatment of existing sessions when refresh tokens are hashed | Invalidate all, or convert in place | Invalidate all at a planned release |
| AD-07 | Password hashing | Keep bcrypt, Argon2id now, Argon2id later (CR-01) | Owner decision |
| AD-08 | Password policy | Minimum length, breached-password check | Owner decision |
| AD-09 | Email transport (CR-02) | Gmail API, Gmail via SMTP, other | Owner decision |
| AD-10 | OTP resend cooldown and lockout interaction with the password lockout | 60 seconds proposed; separate or shared counters | Separate counters, per-challenge restriction |
| AD-11 | Email verification backfill for existing users | Verify at next login, grandfather | Verify at next login |
| AD-12 | Register CR-10 (plaintext refresh tokens, access lifetime, no reuse detection) | Register or decline | Register |

## 16. Approval Status

| Item | Status |
|---|---|
| This record | PROPOSED – PENDING OWNER APPROVAL |
| Option B | Provisional recommendation only |
| CR-01, CR-02, CR-03, CR-09 | Open and unchanged |
| Implementation authorisation | NOT GRANTED |
| Production readiness | NO-GO |

Approval requires an owner decision on each item in section 15 that the owner wishes to settle, recorded in an updated version of this record and in DE-P1-ODR-001 where an owner decision changes.

## 17. Note of 14 December 2026 – CR-01 owner decision

This note was added after issue. It does not change sections 1 to 16, which describe the position on 13 December 2026, and it does not approve this record.

- The owner decided CR-01 as Option C on 14 December 2026: bcrypt remains the current password-hashing baseline (`bcryptjs`, cost factor 12).
- Argon2id is a candidate for a separately approved future migration. No date is set.
- No implementation change is authorised by this decision.
- The earlier CR-01 wording in the following places is superseded by this note. Section 1 and section 2.1: the "Argon2 password hashing retained" wording quoted from the register as it stood in v1.2. Sections 2.2, 7, 15 and 16: CR-01 shown as open, or the hashing choice shown as undecided (section 7 options, AD-07 in section 15 and the CR-01 row in section 16). Section 13: step 10, "Password hashing change, if approved (CR-01)", which is now settled as no change; any Argon2 migration needs a separate owner decision and implementation approval. Sections 1 to 16 are otherwise unchanged and still describe the position on 13 December 2026.
- The decision is recorded in DE-P1-ODR-001 v1.3 (section 9) and DE-P1-CFR-001 v1.2. This note does not approve the record: it remains PROPOSED – PENDING OWNER APPROVAL.
- The bcrypt 72-byte input limit is tracked separately as DE-P1-SEC-WP-001 (proposed, not authorised).

End of Document.
