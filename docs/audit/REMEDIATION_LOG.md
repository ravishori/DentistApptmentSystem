# Remediation Log (cross-reference)

| | |
|---|---|
| Created | 2026-12-12 |
| Purpose | One place that says **where each remediation item lives and what state it is in**. It does not replace the [roadmap](../project/DENTALEASE_CONSOLIDATED_REMEDIATION_RELEASE_ROADMAP_V1.0.md), PFSR §9 or the registers it points to. |
| Evidence | States are as reported in PFSR §10 or by the coordinating session on 2026-12-12 and are **[H]** unless stated. Nothing here is production evidence. |

## Git state at creation (read by the coordinating session; not re-run here) [H]

- HEAD `2a037e2` (CH-1), local only; 1 commit ahead of `origin/db/r01-r02-prep` (`2931da9`, PR #4 head). CI run 47891783682: 7/7 green after the earlier failure in run 47883835716 (hidden skip).
- PR #5 (CH-1A PostgreSQL 16 job, draft): head `f25c660`, CI run 48176763453, 8/8.
- Uncommitted in the working tree: billing work packages, CH-1A migration files, `scripts/ci/`, `ci.yml`, `main.ts`, `ARCHITECTURE.md` and NFR edits, spec edits, PFSR edits, the Phase 0 patch files and this folder.

## Items

| Item | PFSR IDs | State | Next step / blocker | Where |
|---|---|---|---|---|
| WP-BILL-1 integer-paise calculator, DTO hardening | F7 | Implemented, uncommitted, unit-tested only | Owner approval of six assumptions (AUD-027); commit | PFSR F7 |
| WP-BILL-1A strict money validators, strict `toPaise`/`toPaiseStrict`, canonical ledger amount | F7 | Implemented, uncommitted, unit-tested only | same | PFSR F7 |
| WP-BILL-1B large-value ledger tests (73) and real-controller HTTP spec (65) | F7 | Tests written, uncommitted; reported 15 suites / 515 passed / 30 skipped [H]; auth/permission guards not mounted in the HTTP spec; truncation/restore caveat (AUD-029) | WP-BILL-2 | PFSR F7 |
| WP-BILL-2 DB-backed billing verification | F7 | **Not started** | Needs disposable DB run of ledger int suites, concurrency, rollback, `patients_balance_nonneg` | PFSR F7 |
| CH-1 primary/mixed dentition | H4 | Committed locally, not pushed | Push only after N5 is deployed and verified | PFSR H4, §10 2026-12-08 |
| CH-1A migration and PG16 CI job | N5 | Uncommitted here; disposable PG 18.6 evidence; PR #5 CI reported green [H] | DBA and owner decisions ([DRAFT register](../database/reviews/CH1A_DBA_DECISION_REGISTER.md)); production baseline adoption | PFSR N5 |
| SEC-05A-1 Swagger gate | M7 | Code gate implemented and committed locally (not pushed, on no PR); **deployment environment verification pending, not integrated or deployed**; Tested over HTTP with `mountApiDocs` (the function `main.ts` calls) in a minimal in-process Nest application with one test controller, not the full `AppModule`. PFSR's FULLY IMPLEMENTED class for M7 describes the code gate only. | Owner-approved commit; confirm deployed `NODE_ENV` (AUD-032) | PFSR M7 |
| WP-TEN-2 WhatsApp session isolation (clinic + phone key, clinic-scoped flow queries) | J4, J5, J11 | Implemented, **uncommitted**, unit-tested with fakes only; real Redis/PostgreSQL unverified; in-flight flows restart on first deploy | Commit with approval; WP-TEN-4 cross-tenant tests on a disposable DB; TEN-02 waits on J11 | AUD-033, PFSR J5 |
| SEC-02 phase 1 | A4, C1, H1 | Implemented, OPEN (not closed) | Later phases not started | SEC-02 report |
| Documentation counts reconciliation | all | PFSR recomputed 2026-12-12; Master Report not edited | Reporting-maintenance pass (AUD-004) | PFSR §3/§3A |
| Billing findings AUD-020 to AUD-024 | F1, F2, A1-A3 | Open | Not scheduled | [`AUDIT_FINDINGS_REGISTER.md`](AUDIT_FINDINGS_REGISTER.md) |
| Backup/restore, real-provider, browser/E2E evidence | N3, many | Not done | Owner and environment dependent | PFSR §2 |

## Update rule

Append dated entries. Do not mark an item done on the strength of an uncommitted or unit-tested change; link the PFSR row and say which evidence type supports the state.
