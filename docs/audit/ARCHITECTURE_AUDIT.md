# Architecture Audit (documentation reconciliation only)

| | |
|---|---|
| Created | 2026-12-12 |
| Scope | Compare [`ARCHITECTURE.md`](../../ARCHITECTURE.md) with [PFSR §1](../PROJECT_FEATURE_STATUS.md) and the facts already recorded there. **Source code and the database were not re-inspected for this document**; PFSR §1 is itself an evidence snapshot (see its header). |
| Standing note | `ARCHITECTURE.md` has an uncommitted one-line edit (Swagger "served only when `NODE_ENV=development`", line 384), made with SEC-05A-1. It was left untouched. |

## Statements that disagree

| # | `ARCHITECTURE.md` | PFSR / other source | Impact | Finding |
|---|---|---|---|---|
| 1 | "PostgreSQL RLS policies optionally enforced at DB level" (line 78); "RLS adds a hard DB-level isolation guarantee" (line 261); "RLS Enforcement (production)" (line 281); security table lists "PostgreSQL RLS" (line 352) | PFSR §1 line 30: "No database-level row-level security (commented out in `database/schema.sql`)"; B2 NOT IMPLEMENTED; FRD `FR-TEN-004` | Architecture overstates isolation; application-level scoping (B1) is the only enforced layer | AUD-010 |
| 2 | Tenancy by `tenants` / `tenant_id` (lines 82-96, 123) and JWT `tenantId` (line 270) | PFSR §1 line 30: clinic id from the verified JWT; FRD `FR-TEN-001` uses `clinicId` | Naming and schema drift; mapping not documented | AUD-010 |
| 3 | "parameterized queries (TypeORM)" (line 352) | PFSR §1 line 27: PostgreSQL via Prisma 5.22 | Wrong ORM named | AUD-010 |
| 4 | `npm run db:migrate` (line 378) | PFSR §2 line 46: migrations live in `database/migrations/`, applied only to disposable databases; `AGENTS.md` §6 forbids `prisma migrate dev` | Misleading setup instruction; script existence was not checked here | AUD-010 |
| 5 | Primary WhatsApp provider shown as 360Dialog (lines 14, 58, 293) | PFSR §1 lines 29, J1: Twilio WhatsApp and 360Dialog | Incomplete | AUD-010 |
| 6 | Treatments, users and tenants API groups listed as available (lines 198-226) | PFSR §1 line 33: `tenants`, `treatments`, `users` present in source but **not mounted** (routes return 404); B3, E3, H3 | Documented endpoints that are not served | AUD-010 |
| 7 | Production on AWS ECS Fargate, Secrets Manager (lines 306-353) | PFSR §2: no production environment or backup verification exists | Architecture intent only; nothing verified | AUD-026 |

## Statements consistent with PFSR

Shared-schema multi-tenancy (line 76), Throttler 100/min/IP and Helmet (line 350), Bull-backed async jobs (line 329) and Razorpay HMAC verification (line 354) are consistent with PFSR §1 **at the level of intent only**. Evidence differs by row: F3 (Razorpay webhook) and M2 (rate limiting) are PARTIALLY VERIFIED in PFSR; I7 (notification generation and delivery, which covers queue behaviour) is NOT ASSESSED / NOT VERIFIED, so the Bull-backed job statement is unverified.

## Not assessed here

Module boundaries, the full API route list against controllers, and the schema section against `database/schema.prisma` were not compared. That comparison is the proposed next audit activity, tracked as intent only; it is not started.

## Rule

Where `ARCHITECTURE.md` and PFSR disagree, PFSR wins for "what actually works" and the architecture document wins only for design intent (README precedence, [`PROJECT_DOCS_README.md`](../project/PROJECT_DOCS_README.md) lines 54-60). Correct `ARCHITECTURE.md` in a separate approved change.
