# DentalEase — Development Progress Log

Append-only. One entry per completed phase; newest last. Corrections are new entries that reference the one they correct. Feature-level detail is in [`docs/PROJECT_FEATURE_STATUS.md`](../PROJECT_FEATURE_STATUS.md); results are in the [verification register](DENTALEASE_VERIFICATION_EVIDENCE.md); metrics are in the [master report](DENTALEASE_MASTER_PROGRESS_REPORT.md).

Status vocabulary: **Committed** (in local Git), **Pushed**, **Uncommitted** (working tree only). A commit or passing test is not completion.

## Pre-2026-12 history (from Git)
| Date | Work | State |
|---|---|---|
| 2026-10-21 | Appointment slot validation and management dialogs; dashboard KPI error handling docs; security remediation sprint (auth, permissions, redaction, observability) | Committed (938182e and earlier) |
| 2026-11-23 | Versioned credential encryption; WhatsApp service hardening; DentalEase v1.0 Rev 1.1 requirements set; insurance-as-manual-payment fix | Committed; PRs #1, #2 merged |
| 2026-11-29 | Database baseline migration, deterministic bootstrap, canonical time columns (R-01/R-02/R-03), PR #4 review remediation, H-1 CHECK fix | Committed on `db/r01-r02-prep` (PR #4) |

## 2026-12-05
| # | Phase | Outcome | State |
|---|---|---|---|
| 1 | Payment integrity: baseline and ledger | `BillingLedgerService` is the only writer of payment state; manual payment, gateway capture, refund and cancel are single locked transactions; unsettleable captured money is flagged for reconciliation; reconciliation listing route; reports exclude flagged payments. Defect found: the old `sync_invoice_paid` trigger failed every payment insert (SQLSTATE 42804). | Uncommitted |
| 2 | Ledger migration rehearsal and evidence review | Trigger-removal migration rehearsed on disposable copies; 17 + 3 ledger tests and 24 existing integration tests passed on disposable PostgreSQL 18.6. | Evidence recorded; migration applied only to disposable databases |
| 3 | Install-path parity | `setup.sql` runs 9 steps including the dated migrations; `schema.sql` marked partial; README documents both paths. Parity with `prisma migrate deploy` verified except two cosmetic/definition differences. | Committed 9a7891c |
| 4 | Outstanding-invoice index parity | Migration `20261205000100_restore_idx_inv_outstanding` restores `idx_inv_outstanding` on the Prisma path, safely and idempotently. | Committed 9a7891c |
| 5 | `setup-db.sh` correction | Delegates to `setup.sql`; refuses populated databases; propagates failures; key passed without exposure. `--reset` untested. | Committed 9316b68 |
| 6 | Feature tracker commit | Three database rows committed; remaining tracker edits left uncommitted deliberately. | Committed 3c9f056 |
| 7 | Feature audit and two-axis classification | §3A added (95 features, implementation and verification independent); maintenance rule added to `AGENTS.md` §1; §3 count reconciled (N2); E1 decisions made explicit. | Uncommitted |
| 8 | SEC-01 Twilio webhook authenticity | `TwilioSignatureGuard` on the only Twilio webhook; new config `TWILIO_WEBHOOK_BASE_URL`; 19 tests. J11 moved from deferred to implemented/partially verified. | Uncommitted |
| 9 | SEC-02 audit | Route-by-route audit; tenant isolation held; unguarded sensitive reads identified. | Report only |
| 10 | SEC-02 P5 decision matrix | Evidence-based matrix and five decisions prepared; owner approved a model. | Report only; owner decision recorded |
| 11 | SEC-02 phase 1 | Patient routes and clinical data separated by permission; EHR and prescriptions clinical-only; administrators have no automatic clinical access. Three existing specs updated to the new policy (assistant/receptionist/admin denials replace former "open" behaviour). | Uncommitted |
| 12 | Master reporting system | This log, the master report and the verification register created. | See master report §10 |

## Important owner decisions recorded
- 2026-12-05: SEC-02 role model approved (assistant none; receptionist demographics only; dentist demographics + clinical; administrators no automatic clinical access). Open: whether to add explicit administrator clinical grants.
- 2026-12-05: database changes limited to the disposable cluster; no production access; baseline migration unchanged.
