# DentalEase — OWN-04 Prisma Alignment Readiness v1

**Status:** READINESS ASSESSMENT — no implementation
**Prepared by:** Claude (independent read-only verification)
**Project authority:** Ravindra Kumar Shori
**Date:** 2026-12-05
**Branch:** `db/r01-r02-prep` at HEAD `eaa948a0f834c1d147f24af17d86b6825599802e`

## 1. Final recommendation

**BLOCKED — APPROVAL MISSING.**

OWN-04 = 1:N is **NOT formally approved**. The proposed Prisma schema change (remove `@unique` on `Appointment.slotId`) cannot proceed without an owner-signed approval entry in `OWNER_DECISION_REGISTER.md`'s approval appendix (§Appendix — decision records).

## 2. Approval verification

| Question | Finding | Evidence |
|---|---|---|
| OWN-04 = 1:N explicitly approved? | **NO** | Appendix lists approvals for F-04-06, F-04-07, F-05-02, F-05-03 chain, F-02, F-04, F-05-03e, F-05-03f only. No `### OWN-04 — Approval` block. |
| Where would an approval be recorded? | Appendix section of [docs/database/OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md) | Pattern established by F-04-06 (§528), F-04-07 (§543), etc. |
| Date / authoritative source for OWN-04 approval? | None found | — |
| Conflicting or superseded decision? | None. The "OWN-04 · Appointment-slot integrity rules" at [OWNER_DECISION_REGISTER.md:256](docs/database/OWNER_DECISION_REGISTER.md:256) is a **business-integrity rule-set addendum** (design context), not an approval. It is referenced as pending throughout the pack chain v1 through v1.10. | [docs/database/DENTALEASE_OWN04_F04_APPX_OWNER_DECISION_BRIEF_V1.md](docs/database/DENTALEASE_OWN04_F04_APPX_OWNER_DECISION_BRIEF_V1.md) D-1; [DENTALEASE_F04_APPX_OWNER_REVIEW_V1.md](docs/database/DENTALEASE_F04_APPX_OWNER_REVIEW_V1.md) §2 D-1 |

## 3. Confirmed current schema state

- Prisma: `Appointment.slotId String? @unique @map("slot_id") @db.Uuid` at [database/schema.prisma:580](database/schema.prisma:580). **1:1 declared.**
- Canonical SQL: `slot_id UUID REFERENCES appointment_slots(id) ON DELETE SET NULL` at [database/schema.sql:542](database/schema.sql:542). **1:N implemented** (no UNIQUE constraint).
- Service-layer at [appointments.service.ts:220, 295](apps/api/src/modules/appointments/appointments.service.ts:220) NULLs `slot_id` on cancel/reschedule, with a comment citing the Prisma `@unique`.

## 4. Prisma-to-SQL alignment assessment

| Aspect | Status |
|---|---|
| Prisma schema | 1:1 (`@unique`) |
| Canonical SQL | 1:N (no UNIQUE) |
| Live DB (via `prisma migrate resolve --applied`) | 1:N (matches canonical SQL) |
| Divergence surface | Prisma generated client treats the relation as 1:1 and produces type signatures reflecting that. Nothing in the actual DB enforces uniqueness. |

## 5. Exact proposed change

In `database/schema.prisma`:

```
- slotId          String?           @unique @map("slot_id") @db.Uuid
+ slotId          String?           @map("slot_id") @db.Uuid
```

One token (`@unique`) removed from one line.

## 6. Required regeneration/build steps (if approved)

1. `prisma generate` → regenerates `@prisma/client`.
2. `pnpm --filter api build` → rebuild TypeScript.
3. No SQL migration: canonical SQL already represents 1:N. No `prisma migrate dev` / `migrate deploy` action required for this change alone — the live DB is unchanged.
4. Service-layer cancel/reschedule NULLing behaviour at [appointments.service.ts:220, 295](apps/api/src/modules/appointments/appointments.service.ts:220) can be left as-is for backward compatibility; F-04-APPX-HIST H-1 governs whether to change it.
5. Prisma client type consumers in `apps/api/` and `apps/web/` will see the relation as 0..1 → 0..N; any code relying on the 1:1 "find the unique appointment for a slot" shape must be reviewed (grep required at Stage 2).

## 7. Regression test checklist (focused)

- Booking happy path: `POST /v1/appointments` succeeds; `slot_id` set; no type errors in generated client.
- Cancel: existing NULLing behaviour preserved; cancelled row's `slot_id` becomes NULL as today.
- Reschedule: old row's `slot_id` → NULL; new row holds `slot_id` of new slot.
- Concurrent booking (existing `m7-concurrency.int.spec.ts` at [apps/api/src/modules/appointments/m7-concurrency.int.spec.ts](apps/api/src/modules/appointments/m7-concurrency.int.spec.ts)) — must still pass.
- Reminder dedupe suite ([reminder-dedupe.int.spec.ts](apps/api/src/modules/appointments/reminder-dedupe.int.spec.ts)) — must still pass.
- Slot management specs ([slots-manage.*spec.ts](apps/api/src/modules/appointments/slots-manage.int.spec.ts)) — must still pass.
- Prisma client regeneration leaves `Appointment.slot` relation nullable; verify no consumers assume uniqueness.

## 8. Risks and rollback

- **Risk:** application code might assume the 1:1 shape (e.g. a `prisma.appointment.findUnique({ where: { slotId } })` call). Mitigation: grep for `findUnique({ where: { slotId` and `where: { slot_id` before shipping; replace with `findFirst`.
- **Rollback:** restore the `@unique` token in schema.prisma; `prisma generate`; rebuild. No DB rollback needed.

## 9. Blocker — exact owner decision required

Record the following approval in [docs/database/OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md) Appendix before any schema alignment PR is opened:

> **OWN-04 — `appointments.slot_id` cardinality**
> - Selected option: **A — 1:N** (remove `@unique` from `Appointment.slotId` in Prisma; canonical SQL remains 1:N)
> - Decision status: APPROVED
> - Approved by: Ravindra Kumar Shori
> - Decision date: `<date>`
> - Rationale: aligns Prisma declaration with the implemented SQL cardinality; preserves audit pairs; enables F-04-APPX partial unique index.

## 10. Governance

- No application source, Prisma schema, SQL, migration, enum, column, or database state modified.
- No commit, push, merge, branch switch.
- No owner approval inferred or recorded.
- Existing approved safeguards unchanged.
- F-05-03 refund workstream **deferred**.
- Stage 2 implementation **NOT AUTHORISED**. PR #4 merge **NOT AUTHORISED**. Gate 4 **NO-GO**. Repository **not production-ready**.
