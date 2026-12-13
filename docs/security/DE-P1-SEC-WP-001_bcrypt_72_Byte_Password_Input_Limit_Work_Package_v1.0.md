# DENTALEase
# bcrypt 72-Byte Password Input Limit – Work Package

**Document ID:** DE-P1-SEC-WP-001
**Version:** 1.0 – Proposed
**Date:** 14 December 2026
**Status:** PROPOSED – NOT AUTHORISED
**Classification:** Internal – Project Governance Document
**Implementation authorisation:** NOT GRANTED
**Related documents:** DE-P1-ODR-001 v1.3 (section 9), DE-P1-CFR-001 v1.2 (CR-01), DE-P1-AUTH-ADR-001 v1.0 (section 17)

## Revision History

| Version | Date | Change | Approval status |
|---|---|---|---|
| 1.0 – Proposed | 14 December 2026 | Initial work-package record, raised by the owner during CR-01 documentation reconciliation. | Not authorised |

## 1. Purpose

bcrypt uses only the first 72 bytes of its input. This record documents the observed behaviour in DentalEase, the affected paths and the recommended investigation. It proposes a separate security work package. It is not part of CR-01 and changes no code.

## 2. Observed behaviour (verified read-only on 14 December 2026)

A local run of the installed `bcryptjs` 2.4.3 library, using a throw-away hash and no application code or database, showed:

- A hash of 72 "a" characters also verifies for the same 72 characters followed by an extra character, and for the same 72 characters followed by 28 different characters.
- A hash of 40 two-byte characters (80 bytes) also verifies for the first 36 of them (72 bytes).

Everything after byte 72 is silently ignored, and the limit counts bytes, not characters.

## 3. Affected paths

| Path | Source | Maximum length control | Effect |
|---|---|---|---|
| Registration | `apps/api/src/modules/auth/auth.service.ts:53`; `apps/api/src/modules/auth/dto/register.dto.ts` | Only `@MinLength(8)` | Affected: a longer password is accepted and silently truncated |
| Login | `auth.service.ts:110`; `dto/login.dto.ts` | None | Affected for accounts created through registration: anything after byte 72 is not checked |
| Invitation acceptance | `staff-invitations.service.ts:149`; `password-policy.ts` | Policy: 12 characters minimum, 72 bytes maximum | Not affected for new passwords: longer passwords are rejected |
| Users service create | `users/users.service.ts:29` | Controller accepts an unvalidated body | Affected in principle only. Verified read-only on 14 December 2026: `UsersModule` is not imported by `apps/api/src/app.module.ts` or by any other non-test application module, so `UsersService.create` is currently unreachable through the application module graph. It would become affected if the module were imported. |
| Development seed | `database/seed.ts:52` | Fixed seed password | Not relevant |

There is no password-reset path in the repository.

## 4. Potential impact

- A user who chooses a long passphrase gets no added protection from characters beyond byte 72, and may believe otherwise.
- Two different passwords that agree in the first 72 bytes are interchangeable.
- The practical risk for typical passwords shorter than 72 bytes is nil. This is a design-hygiene and expectation issue, not a confirmed exploitable vulnerability.

## 5. Recommended investigation (not decisions)

1. Confirm the full set of password-accepting endpoints and DTOs, and whether the request-body size limit bounds the input.
2. Compare the options: reject passwords over 72 bytes at registration with a clear message (as the invitation policy already does); apply a consistent shared password policy to all paths; or deal with it as part of any future Argon2 migration.
3. Decide how existing accounts with longer passwords are treated, since their stored hashes verify only the first 72 bytes.
4. Define byte-length (UTF-8) rather than character-count validation.
5. Plan tests for multi-byte characters and the boundary at 72 bytes.

Any fix needs separate owner approval. Pre-hashing schemes change stored-hash verification and need their own design, review and migration plan.

## 6. Status and boundaries

- This work package is proposed and **not authorised**.
- No code, dependency, schema, migration or configuration change is made or authorised by this record.
- CR-01 closure does not depend on it.

End of Document.
