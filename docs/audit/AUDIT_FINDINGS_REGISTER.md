# Audit Findings Register

| | |
|---|---|
| Created | 2026-12-12 |
| Scope | **Documentation conflicts** found in Phase A/B, plus open product findings that were *reported to this session or confirmed by reading code, not by running it*. No full product audit has been done. |
| Rule | This is not a feature register. A finding references a PFSR feature ID; the feature's status stays in [PFSR](../PROJECT_FEATURE_STATUS.md). No counts or percentages. |
| Status words | OPEN, RESOLVED (with how). Severity P0/P1/P2 as in PFSR §5.1 / §9. |
| Evidence tags | **[H]** = reported or read, not re-run on 2026-12-12. **[R]** = re-run 2026-12-12 (only where stated). |

## A. Documentation conflicts

| ID | Finding | Source (as of 2026-12-12) | Feature | Status |
|---|---|---|---|---|
| AUD-001 | `PROJECT_DOCS_README.md` line 29 says feature IDs run "A1–P5"; PFSR §4 holds sections A-P ending at P4 (P3 is listed after P4); no row P5 exists. | README line 29; PFSR §4 section P | all | OPEN (wording) |
| AUD-002 | The policy names `MASTER_PROJECT_TRACKER.md` as the authoritative progress record; README and `AGENTS.md` ranking make PFSR authoritative. | Policy line 4; README lines 22, 60 | all | OPEN: policy not edited (out of scope) |
| AUD-003 | Two status vocabularies: policy/tracker (NOT STARTED, IN PROGRESS, IMPLEMENTED, TESTED, VERIFIED) vs PFSR/`AGENTS.md` (COMPLETE — VERIFIED etc.). `IMPLEMENTED` means different things. | Policy lines 28, 37-45; tracker lines 353-362; `AGENTS.md` line 8 | all | OPEN: handled by [`AUDIT_CLASSIFICATION_MAP.md`](AUDIT_CLASSIFICATION_MAP.md) |
| AUD-004 | Master Report counts (95 features; implementation 53/24/8/10; verification 21/50/18/6) disagree with the recomputed PFSR counts (98 rows; 54/28/7/9 and 21/56/15/6). Causes: PFSR §3 had not been updated for M7 or O3; the Master Report was computed 2026-12-05 from a PFSR whose §3A table did not equal its own rows; three rows (F7, H4, N5) added 2026-12-12. | Master Report §2 lines 24-52; PFSR §3, §3A | all | OPEN: Master Report **not edited** (out of scope); reconcile in a later reporting phase per `AGENTS.md` §1 |
| AUD-005 | PFSR §3A pre-existing inconsistency, now corrected in counts: O3 was listed NOT IMPLEMENTED in §3 and §3A counts while its §4 row and §3A row say PARTIALLY IMPLEMENTED. Counts now follow the rows. The O3 §3A row still lacks the "Owner decision" column (cells shifted). | PFSR §3A O3 row; §4 O3 row | O3 | OPEN (row format) |
| AUD-006 | O3 row says the workflow was "never run on GitHub". The coordinating session reports GitHub runs: 47891783682 (7/7 green, PR #4 head `2931da9`, after hidden-skip failure run 47883835716) and 48176763453 (8/8, PR #5 head `f25c660`). O3 and PFSR §2 "CI … NOT yet run" text were **not** reclassified because the runs were not re-checked here. | PFSR §4 O3; PFSR line 35 | O3 | OPEN: needs a verified read of the runs [H] |
| AUD-007 | `AGENTS.md` §1 says the DB job fails on "fewer than 9 DB-backed suites"; PFSR §10 2026-12-08 reports 23 suites. | `AGENTS.md` §1; PFSR §10 | O3 | OPEN: `AGENTS.md` not edited |
| AUD-008 | Broken references to `DATABASE_GAP_ASSESSMENT.md` and `DATABASE_REMEDIATION_PLAN.md`. | README lines 35, 37; `AGENTS.md` §6 | N1-N5 | OPEN: noted in README; files absent |
| AUD-009 | PFSR §1 says "No frontend tests, no browser/E2E tests, no auth tests" and "no `prisma/migrations` history"; PFSR §2 reports 29 web suites and committed `database/migrations/`. | PFSR lines 27, 36 vs 46, 51 | L7, N2 | OPEN (stale text; not changed because not part of the requested edits) |
| AUD-010 | `ARCHITECTURE.md` describes `tenants`/`tenant_id`, TypeORM and RLS "enforced"; PFSR §1 documents clinic id, Prisma 5.22 and no RLS. | `ARCHITECTURE.md` lines 76-90, 261, 281, 352; PFSR lines 27, 30 | B1, B2 | OPEN: see [`ARCHITECTURE_AUDIT.md`](ARCHITECTURE_AUDIT.md) |
| AUD-011 | Master Report line 11 says the tracker wins on disagreement; the report was nevertheless not reconciled with PFSR counts (AUD-004). | Master Report line 11 | all | OPEN |
| AUD-013 | The FRD's per-requirement PFSR reference column uses legacy or section-letter references that do not all resolve to current PFSR IDs; not reconciled. | [`FRD_DentalEase_v1.0.md`](../project/FRD_DentalEase_v1.0.md) lines 21-92 | all | OPEN |
| AUD-014 | NFR and PAC items are not individually mapped to PFSR rows. | [`TRACEABILITY_MATRIX.md`](TRACEABILITY_MATRIX.md) | M, N, O | OPEN |
| AUD-015 | Other uncommitted work described only in PFSR §10 text was not checked for row coverage. | PFSR §10 | various | OPEN |
| AUD-012 | `check:feature-status` only proves PFSR was touched; `docs/audit/**` is not a trigger path. | `scripts/check-feature-status.mjs` lines 7, 11-16 | all | OPEN (by design) |

## B. Open product findings recorded from this session's brief (not verified by running anything today)

| ID | Finding | Source | Feature | Severity | Status |
|---|---|---|---|---|---|
| AUD-020 | Invoice create is not transactional. | `apps/api/src/modules/billing/billing.service.ts` ~lines 79-113 (read by the coordinating session) [H] | F1, F7 | P1 | OPEN |
| AUD-021 | Invoice numbering is `count + 1`. A unique constraint prevents duplicate numbers, so two concurrent creates fail safe: the losing request gets a 409 and must retry. This is an operational defect, not a data-integrity defect. | Billing code; owner decision doc `DENTALEASE_PAY01_INVOICE_NUMBERING_OWNER_DECISION_V1.md` [H] | F1 | P1 | OPEN, owner decision |
| AUD-022 | Razorpay `authorized` payments are booked as paid. | `razorpay.service.ts` ~line 211 [H] | F2 | P1 | OPEN |
| AUD-023 | Refresh tokens stored in plaintext. | `auth.service.ts` ~lines 226-232 [H] | A3 | P1 | OPEN |
| AUD-024 | No MFA and no password-reset flow. | Reported [H] | A1, A2 | P1 | OPEN |
| AUD-025 | No backup/restore plan evidence. | PFSR §2; N3 NOT IMPLEMENTED | N3 | P0 | OPEN |
| AUD-026 | No real-provider (Razorpay, Twilio, 360Dialog, SES, S3), browser or E2E evidence for most features. | PFSR §2 | many | P0/P1 | OPEN |
| AUD-027 | Six invoice-calculation assumptions await owner approval: discount-then-tax order, 18% default tax, odd paisa to CGST, no rupee rounding of the total, zero-total invoices allowed, 28% tax cap. | Coordinating session brief [H] | F7 | P1 | OPEN, owner decision |
| AUD-028 | WP-BILL-1/1A/1B are uncommitted and unit/mocked-HTTP tested only; DB-backed verification (Prisma Decimal-string writes, string increment/decrement on NUMERIC, DB-backed ledger `*.int.spec.ts` suites, concurrent payments, rollback, `patients_balance_nonneg`) needs WP-BILL-2. | PFSR F7 row | F7 | P1 | OPEN |
| AUD-029 | `billing-ledger-canonical.spec.ts` was accidentally truncated and restored from a session transcript; equivalence to the original is not independently proven (59 original tests passed before 14 were added). | Coordinating session brief [H] | F7 | P2 | OPEN |
| AUD-030 | CH-1A migration `20261208120000_teeth_fdi_supported_set` is unapplied outside disposable databases; CH-1 (`2a037e2`) depends on it and must not be pushed before it is deployed and verified; DBA register is DRAFT with no approved decision. | PFSR §10 2026-12-08; `CH1A_DBA_DECISION_REGISTER.md` line 3 | H4, N5 | P1 | OPEN, DBA/owner decisions |
| AUD-031 | The relationship between PR #5 head `f25c660` and the uncommitted CH-1A files in this working tree is not reconciled. | Coordinating session brief; `git status` | N5 | P2 | OPEN |
| AUD-032 | Swagger gate (M7) code gate implemented and committed locally (not pushed, on no PR); deployment environment verification pending, and it is not part of any deployed build. It is tested over HTTP with `mountApiDocs` (the function `main.ts` calls) in a minimal in-process Nest application with one test controller, not the full `AppModule`. PFSR's FULLY IMPLEMENTED class for M7 describes the code gate only and must not be read as integrated or deployed; the deployed `NODE_ENV` is unconfirmed. | PFSR M7 row | M7 | P1 | OPEN |
| AUD-033 | WhatsApp session state was keyed by phone alone, so a phone that is a patient of two clinics could continue one clinic's flow while messaging the other (WP-TEN-1 id TEN-01; `session/whatsapp-session.service.ts`, `flows/reschedule.flow.ts`, `flows/booking.flow.ts`). Cannot reach a third party's data; wrong-clinic correctness defect. **Status: code implemented in the working tree (WP-TEN-2) and unit-tested with an in-memory Redis and a fake Prisma only; uncommitted; real Redis and PostgreSQL isolation unverified; rollback and cross-clinic-update behaviour not exercised.** Operational: legacy phone-only sessions are ignored and in-flight flows restart on first deploy (30-minute TTL). Related, unchanged: TEN-02 (one global Twilio token, no `To`-number check; J11). Numbering note: the provisional Phase 2 scratchpad IDs from AUD-033 upward are not in this register and must be renumbered when merged. | `WP-TEN-1_TENANT_ISOLATION_REPORT.md` (scratchpad); working tree [U] | J4, J5, J11 | P2 | OPEN (fix uncommitted, not verified on real infrastructure) |

## C. Update rule

Append rows with the next free ID. Mark a row RESOLVED only with the evidence that resolved it. Never renumber. Findings that become feature work get a PFSR row (new ID) and are cross-referenced here.

**ID note (2026-12-12 review correction):** AUD-016 to AUD-019 are reserved and unused. The numbering jumps from section A (AUD-001 to AUD-015) to section B (AUD-020 onward); no finding is missing. AUD-012 is listed last in section A because it was added after AUD-015. The next free ID is AUD-033.
