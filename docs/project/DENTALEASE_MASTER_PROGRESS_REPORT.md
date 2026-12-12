# DentalEase — Master Progress Report

| | |
|---|---|
| Report version | 1.0 |
| Assessment date | 2026-12-05 |
| Repository / branch | `D:\ravishori\DentistAptSystem`, branch `db/r01-r02-prep` (4 local commits ahead of `origin/db/r01-r02-prep`, unpushed) |
| Authoritative feature source | [`docs/PROJECT_FEATURE_STATUS.md`](../PROJECT_FEATURE_STATUS.md) (§3A two-axis classification, §4 per-feature evidence) |
| Companion documents | [Development log](DENTALEASE_DEVELOPMENT_PROGRESS_LOG.md), [Verification register](DENTALEASE_VERIFICATION_EVIDENCE.md) |

This report **summarises**; it does not replace the feature tracker. Per-feature completed work, outstanding work, defects, evidence and next actions are the Evidence / Gaps / Next action / Verified cells of the §4 row with the same ID. Where this report and the tracker disagree, the tracker (and `AGENTS.md`) win; correct this report.

**Provenance warning.** The tracker's §3A classification and many of its §4 rows exist **only in the working tree** (uncommitted) at this date; the committed copy of the tracker lags it. The figures below are computed from the working-tree §3A table. Nothing here is production evidence.

## 1. Executive summary
- **Not production-ready.** No production, real-provider (Razorpay, Twilio, 360Dialog, SES, S3) or real-database-at-scale verification exists. The release gates in tracker §2 (PostgreSQL credential, verified backup + restore, migration approval, provider sandboxes, alert delivery, operational configuration) remain open.
- **Implementation:** 53 of 95 features are fully implemented (55.8%); 24 partially, 8 not, 10 not assessed.
- **Verification:** 21 of 95 are fully verified (22.1%); 50 partially, 18 not, 6 blocked or awaiting an owner decision. "Verified" always means non-production.
- **Strongest evidence areas:** authentication/lockout/refresh, billing permissions and revenue privacy, reminder logic, consent, error/observability contract, the payment ledger (database-backed on a disposable PostgreSQL 18.6), and the Twilio signature gate (HTTP-level).
- **Largest gaps:** sensitive-data authorisation is only partly remediated (SEC-02 Phase 1 is implemented in the working tree but remains OPEN, uncommitted and not formally closed; later phases not started), no real-provider verification, no backups, migrations not applied to any shared database, no CI.
- **Latest development (2026-12-05, uncommitted):** SEC-02 phase 1 addenda A–G (F: follow-up remediation, G: guard corrections and evidence reconciliation): patient and clinical data separated by permission; `bloodGroup` is clinical, `dateOfBirth` demographic; Clinical Profile drawer section (read with `treatments:read`, edit with `treatments:write`); Patients navigation requires `patients:read`; `/treatments` found unmounted and guarded by a fail-closed source test. Counts above are unchanged by this work (no classification changed). All evidence is in-memory HTTP, server-rendered markup or source-text tests: **no browser, database-backed or production verification, and the 162 gated tests have not been run.** Phase 1 is not closed.
- **Uncommitted work:** the payment ledger, SEC-01, SEC-02 phase 1, authentication/web hardening and the tracker updates are implemented and tested but **not committed** (see §10).

## 2. Project completion metrics
Implementation and verification are reported **independently**. They are not combined, averaged or weighted. Denominator for every feature metric: **95 registered features** (tracker §4, IDs A1–P3). Method: count of features in each class in §3A; "completion" is the fully-implemented (or fully-verified) count divided by 95, counting partial work as zero. This is a count of features, not effort, risk or size.

| Implementation class | Features | Share of 95 |
|---|---|---|
| FULLY IMPLEMENTED | 53 | 55.8% |
| PARTIALLY IMPLEMENTED | 24 | 25.3% |
| NOT IMPLEMENTED | 8 | 8.4% |
| NOT ASSESSED | 10 | 10.5% |

| Verification class | Features | Share of 95 |
|---|---|---|
| FULLY VERIFIED | 21 | 22.1% |
| PARTIALLY VERIFIED | 50 | 52.6% |
| NOT VERIFIED | 18 | 18.9% |
| BLOCKED / OWNER DECISION REQUIRED | 6 | 6.3% |

| Metric | Value | Basis |
|---|---|---|
| Feature implementation completion | 53/95 = 55.8% | FULLY IMPLEMENTED ÷ 95 |
| Feature verification completion | 21/95 = 22.1% | FULLY VERIFIED ÷ 95 |
| Remaining implementation workload | 42 features (24 partial, 8 none, 10 unassessed) | 95 − fully implemented |
| Remaining verification workload | 74 features (50 partial, 18 none, 6 blocked) | 95 − fully verified |
| Features carrying an owner decision | 22 | §3A "Owner decision" column |
| Production readiness | **NOT READY** (not a percentage) | tracker §2 gates; no production verification |
| Overall single-number completion | **NOT PUBLISHED** | unrelated categories are not averaged |

**Notes on these figures (reconciled 2026-12-05).** (a) The percentages are simple ratios of feature counts, not effort or risk, and implementation and verification are never combined. (b) Counts are taken from tracker §3A and were not changed by SEC-02 addenda A–E. (c) The §3 combined-status view in the tracker is a derived summary of the same rows, kept for history. (d) The workstream grouping in §3 below is **inferred from feature IDs** by this report; the tracker has no workstream tags. (e) Counts were re-parsed from the working-tree tracker on 2026-12-05 and match.

## 3. Workstream progress
Counts are features per workstream (the §4 matrix has no separate workstream tags; this grouping by ID is defined here). Format: implementation Fully / Partially / Not / Not assessed; verification Fully / Partially / Not verified / Blocked.

| Workstream | Features | Implementation F / P / N / NA | Verification F / P / NV / B |
|---|---|---|---|
| Frontend and user experience | 11 | 9 / 2 / 0 / 0 | 0 / 11 / 0 / 0 |
| Backend, API architecture and security controls | 14 | 8 / 4 / 0 / 2 | 4 / 6 / 4 / 0 |
| Database and data integrity | 2 | 1 / 1 / 0 / 0 | 0 / 1 / 0 / 1 |
| Backup and recovery | 2 | 0 / 0 / 2 / 0 | 0 / 0 / 1 / 1 |
| Authentication, tenant isolation and staff | 13 | 5 / 6 / 1 / 1 | 2 / 9 / 2 / 0 |
| Patient management | 6 | 4 / 1 / 1 / 0 | 3 / 2 / 0 / 1 |
| Appointment management | 7 | 6 / 1 / 0 / 0 | 3 / 4 / 0 / 0 |
| Clinical records and prescriptions | 3 | 0 / 2 / 0 / 1 | 0 / 1 / 2 / 0 |
| Documents and attachments | 1 | 1 / 0 / 0 / 0 | 0 / 1 / 0 / 0 |
| Billing, invoices and payments | 5 | 3 / 1 / 0 / 1 | 0 / 3 / 1 / 1 |
| Refunds and financial reconciliation | 1 | 0 / 1 / 0 / 0 | 0 / 1 / 0 / 0 |
| WhatsApp and external integrations | 12 | 5 / 3 / 2 / 2 | 2 / 5 / 4 / 1 |
| Notifications | 7 | 3 / 1 / 1 / 2 | 3 / 1 / 2 / 1 |
| Analytics and reporting | 3 | 2 / 1 / 0 / 0 | 1 / 2 / 0 / 0 |
| Deployment and operations | 4 | 3 / 0 / 1 / 0 | 0 / 3 / 1 / 0 |
| Build and quality gates (automated testing) | 4 | 3 / 0 / 0 / 1 | 3 / 0 / 1 / 0 |

Cross-cutting items that are not single features: **Security remediation** (SEC-01, SEC-02 — see §5) and **Installation and deployment readiness** (database installation parity, N1/N2; containers and environment, O1–O4).

## 4. Feature completion matrix (compact)
Source: tracker §3A. Owner decision text is shortened; full evidence, gaps and next actions are in tracker §4.

| ID | Feature | Implementation | Verification | Owner decision | Last evidence |
|---|---|---|---|---|---|
| A1 | Clinic registration (public, creates clinic + | PARTIALLY IMPLEMENTED | PARTIALLY VERIFIED | password policy / self-service signup | 2026-10-21 |
| A2 | Login, bcrypt(12), lockout after 5 failures fo | PARTIALLY IMPLEMENTED | FULLY VERIFIED | — | 2026-10-21 |
| A3 | Token handling: JWT access, 30-day refresh wit | PARTIALLY IMPLEMENTED | FULLY VERIFIED | — | 2026-10-21 |
| A4 | Role and permission model | PARTIALLY IMPLEMENTED | PARTIALLY VERIFIED | P5 permission model | 2026-10-21 |
| A5 | Super-admin seed | NOT ASSESSED | NOT VERIFIED | — | — |
| B1 | Application-level tenant scoping (clinic from | FULLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-10-21 |
| B2 | Database-level isolation (RLS) | NOT IMPLEMENTED | NOT VERIFIED | RLS adoption | — |
| B3 | Tenant settings / users / treatments modules | PARTIALLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-10-21 |
| C1 | Patient CRUD, list/search | PARTIALLY IMPLEMENTED | PARTIALLY VERIFIED | P5 patient permissions | 2026-10-21 |
| C2 | Patient privacy: balance/invoice redaction wit | FULLY IMPLEMENTED | FULLY VERIFIED | — | 2026-10-21 |
| C3 | WhatsApp consent flag (opt-in default false; s | FULLY IMPLEMENTED | FULLY VERIFIED | — | 2026-10-21 |
| C4 | Family links and patient timeline | FULLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-10-21 |
| C5 | Patient documents (upload, S3, presigned URLs, | FULLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-12-05 |
| C6 | Emergency contact on patients | NOT IMPLEMENTED | BLOCKED / OWNER DECISION REQUIRED | privacy / encryption design | 2026-10-21 |
| C7 | Patient statistics (`GET /patients/stats`: tot | FULLY IMPLEMENTED | FULLY VERIFIED | — | 2026-10-21 |
| D1 | Slots: available, generate, block/unblock | FULLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-10-21 |
| D2 | Booking (API) | FULLY IMPLEMENTED | FULLY VERIFIED | — | 2026-10-21 |
| D3 | Status transitions and cancellation | FULLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-10-21 |
| D4 | Reschedule | FULLY IMPLEMENTED | FULLY VERIFIED | — | 2026-10-21 |
| D5 | Appointment money redaction (estimated cost, i | FULLY IMPLEMENTED | FULLY VERIFIED | — | 2026-10-21 |
| D6 | Appointments UI (week calendar, book modal) | FULLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-10-21 |
| D7 | Clinic management: chairs, doctor availability | PARTIALLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-10-21 |
| E1 | Staff create / activate / deactivate | FULLY IMPLEMENTED | PARTIALLY VERIFIED | last-admin / self-deactivation rule | — |
| E2 | Dentist listings | FULLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-12-05 |
| E3 | Users module (`/users`) | PARTIALLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-10-21 |
| F1 | Invoices, stats, packages, enrollments, insura | FULLY IMPLEMENTED | PARTIALLY VERIFIED | ledger migration apply (trigger removal) to shared DB | 2026-10-21 |
| F2 | Razorpay order, verify, payment recording | FULLY IMPLEMENTED | PARTIALLY VERIFIED | ledger migration apply | — |
| F3 | Razorpay webhook (signature, idempotency) | FULLY IMPLEMENTED | PARTIALLY VERIFIED | ledger migration apply | 2026-10-21 |
| F4 | Payment links | PARTIALLY IMPLEMENTED | BLOCKED / OWNER DECISION REQUIRED | apply payment-link migration | 2026-10-21 |
| F5 | Refunds | PARTIALLY IMPLEMENTED | PARTIALLY VERIFIED | staff-initiated refund policy; ledger migration apply | 2026-10-21 |
| F6 | Public payment page | NOT ASSESSED | NOT VERIFIED | — | — |
| G1 | Private revenue trend + access grants | FULLY IMPLEMENTED | FULLY VERIFIED | — | 2026-10-21 |
| G2 | Dashboard KPIs / LTV / funnel / trends with mo | PARTIALLY IMPLEMENTED | PARTIALLY VERIFIED | GST / revenue accounting basis | 2026-10-21 |
| G3 | Billing reports UI | FULLY IMPLEMENTED | PARTIALLY VERIFIED | GST accounting basis (invoice vs payment) | 2026-12-05 |
| H1 | Prescriptions + PDF + templates | PARTIALLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-12-05 |
| H2 | EHR: dental chart, visits, diagnoses, timeline | NOT ASSESSED | NOT VERIFIED | — | — |
| H3 | Treatment plans and procedure catalog | PARTIALLY IMPLEMENTED | NOT VERIFIED | treatment price policy | 2026-10-21 |
| I1 | In-app notifications: list and read-status | FULLY IMPLEMENTED | FULLY VERIFIED | — | — |
| I2 | Two-hour reminder window (midnight-safe, activ | FULLY IMPLEMENTED | FULLY VERIFIED | — | 2026-10-21 |
| I3 | Reminder claim/lease (no duplicate sends under | FULLY IMPLEMENTED | FULLY VERIFIED | — | 2026-10-21 |
| I4 | 48h reminder step | NOT IMPLEMENTED | BLOCKED / OWNER DECISION REQUIRED | apply 48h reminder migration | 2026-10-21 |
| I5 | 24h reminder batching | PARTIALLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-10-21 |
| I6 | Email (SES) | NOT ASSESSED | NOT VERIFIED | — | — |
| I7 | Notification generation and delivery (domain e | NOT ASSESSED | NOT VERIFIED | — | — |
| J1 | Provider selection + safe failover (failover o | FULLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-10-21 |
| J2 | Manual send / send-template (permission, conse | FULLY IMPLEMENTED | FULLY VERIFIED | — | 2026-10-21 |
| J3 | Public `start-booking` gate (validation, 5/min | FULLY IMPLEMENTED | FULLY VERIFIED | — | 2026-10-21 |
| J4 | Inbound Twilio webhook (STOP, BOOK, CANCEL, et | PARTIALLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-12-05 |
| J5 | Conversational booking / reschedule / cancel f | NOT ASSESSED | NOT VERIFIED | — | — |
| J6 | Broadcast campaigns (admin only, opted-in audi | FULLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-10-21 |
| J7 | Conversations list/history | FULLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-10-21 |
| J8 | START re-subscribe | NOT IMPLEMENTED | NOT VERIFIED | — | 2026-10-21 |
| J9 | Template approval / provider account state | NOT ASSESSED | NOT VERIFIED | — | — |
| J10 | Conversation endpoint hardening (permission, f | NOT IMPLEMENTED | BLOCKED / OWNER DECISION REQUIRED | WhatsApp hardening scope | 2026-10-21 |
| J11 | Twilio webhook signature verification | PARTIALLY IMPLEMENTED | PARTIALLY VERIFIED | Per-clinic Twilio account/mapping; replay policy; 360Dialog | 2026-12-05 |
| J12 | Broadcast campaign form | PARTIALLY IMPLEMENTED | NOT VERIFIED | — | 2026-10-21 |
| K1 | Clinic profile and stats | FULLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-10-21 |
| K2 | Client error reporting (public `POST /errors/c | FULLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-10-21 |
| L1 | Design system, a11y helpers | FULLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-10-21 |
| L2 | Error boundaries and not-found | FULLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-10-21 |
| L3 | Role-aware UI | PARTIALLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-12-05 |
| L4 | Frontend ↔ API contract | FULLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-10-21 |
| L5 | Frontend API error handling and data-section s | FULLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-10-21 |
| L6 | Add-patient and booking form payloads | FULLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-10-21 |
| L7 | Frontend component test harness | FULLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-10-21 |
| L8 | Seven-theme system (Light, Dark, Ocean Blue, M | FULLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-10-21 |
| L9 | Mobile-first responsive layout | PARTIALLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-10-21 |
| L10 | Command palette (Ctrl/Cmd+K) | FULLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-10-21 |
| L11 | Settings → Appearance & Personalisation (mode, | FULLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-10-21 |
| M1 | Input validation (DTO whitelist, strict boolea | PARTIALLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-10-21 |
| M2 | Rate limiting | FULLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-10-21 |
| M3 | Audit logging | PARTIALLY IMPLEMENTED | NOT VERIFIED | audit_logs request-body retention | — |
| M4 | Startup secret validation | FULLY IMPLEMENTED | FULLY VERIFIED | — | 2026-10-21 |
| M5 | Field encryption service | NOT ASSESSED | NOT VERIFIED | — | — |
| M6 | Request sanitization middleware | NOT ASSESSED | NOT VERIFIED | — | — |
| M7 | Swagger docs exposure | PARTIALLY IMPLEMENTED | NOT VERIFIED | — | 2026-10-21 |
| M8 | Central error contract and classification | FULLY IMPLEMENTED | FULLY VERIFIED | — | 2026-10-21 |
| M9 | Structured logging, redaction and request corr | FULLY IMPLEMENTED | FULLY VERIFIED | — | 2026-10-21 |
| M10 | Health and readiness | FULLY IMPLEMENTED | FULLY VERIFIED | — | 2026-10-21 |
| M11 | Administrator e-mail alerting | FULLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-10-21 |
| M12 | Metrics (in-process) | FULLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-10-21 |
| M13 | Process-level failure handling | FULLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-10-21 |
| M14 | PII-safe logging | PARTIALLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-10-21 |
| N1 | Schema (37 Prisma models + `AppErrorLog @@igno | FULLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-11-29 |
| N2 | Migrations | PARTIALLY IMPLEMENTED | BLOCKED / OWNER DECISION REQUIRED | baseline adoption / drift acceptance | 2026-11-29 |
| N3 | Backups and restore | NOT IMPLEMENTED | NOT VERIFIED | backup design | 2026-10-21 |
| N4 | PostgreSQL credential recovery and hardening | NOT IMPLEMENTED | BLOCKED / OWNER DECISION REQUIRED | credential recovery | 2026-10-21 |
| O1 | Containers | FULLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-10-21 |
| O2 | Environment variables | FULLY IMPLEMENTED | PARTIALLY VERIFIED | — | 2026-10-21 |
| O3 | CI / automated checks | NOT IMPLEMENTED | NOT VERIFIED | CI design | 2026-10-21 |
| O4 | Monitoring: logs, metrics, health, outage dete | FULLY IMPLEMENTED | PARTIALLY VERIFIED | — | — |
| P1 | API type-check and production build | FULLY IMPLEMENTED | FULLY VERIFIED | — | 2026-10-21 |
| P2 | Web type-check and production build (`NEXT_DIS | FULLY IMPLEMENTED | FULLY VERIFIED | — | 2026-10-21 |
| P4 | API production build layout | FULLY IMPLEMENTED | FULLY VERIFIED | — | 2026-10-21 |
| P3 | Lint | NOT ASSESSED | NOT VERIFIED | — | — |

## 5. Security posture

| Item | State | Evidence type |
|---|---|---|
| SEC-01 Twilio webhook authenticity | `TwilioSignatureGuard` on the only Twilio webhook (`POST /api/v1/whatsapp/webhook/:clinicId`): signature checked against the raw form body and a URL built from `TWILIO_WEBHOOK_BASE_URL`; fails closed. **Implemented in the working tree, uncommitted.** Outstanding: base URL must be set per environment; no replay protection; one Auth Token for all clinics; not tested against real Twilio. Classification: J11 partially implemented / partially verified. | Automated HTTP-level (19 tests); no live provider |
| SEC-02 audit (2026-12-05) | Tenant isolation held in every service traced; no cross-tenant path found. Unguarded sensitive reads: patients (now fixed in phase 1), appointment reads (incl. clinical notes), WhatsApp conversations, inactive-patient list. | Source inspection |
| SEC-02 approved model | Owner approved a role model: assistant no patient or clinical access; receptionist demographics only; dentist demographics + clinical; administrators hold no automatic clinical access. | Owner decision |
| SEC-02 phase 1 (formal report: [SEC02_PHASE1_FINAL_IMPLEMENTATION_REPORT.md](SEC02_PHASE1_FINAL_IMPLEMENTATION_REPORT.md), addenda A–G; **not closed**) | 8 patient routes guarded; clinical fields (allergies, medical history, medications, dental notes, blood group, nested appointment clinical notes) need `treatments:read` and are rejected with 403 on write without `treatments:write`; EHR and prescriptions clinical-only; administrators hold no clinical permission (dual-role access is not implemented: `User.role` is a single enum and needs an owner-approved schema change); Clinical Profile UI; Patients nav requires `patients:read`. **Uncommitted.** | In-memory HTTP tests (patients-rbac 35, ehr-rbac 15, permissions.guard 34), server-rendered markup and pure-function web tests (patient-form-rbac 14, clinical-profile 39, role-aware-ui 19), source-text guard (treatments 27). **No browser, database-backed or production evidence.** |
| Outstanding sensitive-data gaps | Appointment list/detail return `clinicalNotes`/`chiefComplaint` to every authenticated role; WhatsApp conversations/messages unguarded; `/analytics/patients/inactive` returns names and phones to every role; invoice cancellation shares `billing:write` with payment recording; documents upload by dentists undecided. | Source inspection |
| Tenant isolation | App-level scoping by `clinicId` verified by inspection across patients, documents, EHR, prescriptions, billing, claims, packages, chairs and availability; `patients.int.spec.ts` cross-clinic checks exist but are database-gated and were not re-run. No database-level RLS (B2). | Source inspection; gated DB tests not run |
| Payment and refund integrity | `BillingLedgerService` is the sole writer of payment state; flagged reconciliation; 17 migrated-mode + 3 baseline tests and 24 tests in three existing int suites passed on a disposable PostgreSQL 18.6. No staff refund route (F5). Obsolete `sync_invoice_paid` trigger removed by a migration applied only to disposable databases. | Database-backed, disposable environment |
| Database installation parity | `setup.sql` (9 steps) and `prisma migrate deploy` converge except cosmetic column order and one materialised-view expression; `setup-db.sh` delegates to `setup.sql`; `--reset` untested. **Committed locally** (9a7891c, 9316b68, 3c9f056), not pushed. | Disposable-environment verification |
| Backup and recovery | No backup job; no restore ever tested; PostgreSQL credential for the real database unresolved (N3, N4). | None |
| Deployment and operations | No CI (O3); alert e-mail verified only against a local sink; Swagger exposure, container ports and external uptime monitoring unresolved. | Source inspection, local sink |

## 6. Known defects (critical and notable)
| Defect | Feature | Status |
|---|---|---|
| Broadcast form sends a payload the API rejects: every campaign gets HTTP 400 | J12 | Open |
| Open self-registration of new clinics; password policy is length only | A1 | Owner decision |
| Appointment reads expose clinical notes to every role | D-series (SEC-02 later phase) | Open |
| WhatsApp conversations readable by every role | J7 | Open (SEC-02 later phase) |
| 24h reminder batch can fire ~48 h early | I5 | Open |
| `fn_clinic_dashboard_stats` counts flagged payments; `fn_monthly_revenue_report` multiplies joins (no application callers) | G2 | Open; needs a separate migration |
| Audit-log write failures are swallowed; request bodies stored | M3 | Owner decision |
| An administrator acting as the prescriber is refused under phase 1 | H1 | Owner decision pending (grant list) |
| Production migration baseline not adopted; migrations unapplied to shared databases | N2 | Owner decision |

## 7. Owner decisions
Open decisions are attached to 22 features (A1, A4, B2, C1, C6, E1, F1, F2, F3, F4, F5, G2, G3, H3, I4, J10, J11, M3, N2, N3, N4, O3). Tracker §8 lists them in full. Highest impact: (1) whether administrators receive any clinical permission (blocks owner-dentist clinics); (2) the remaining SEC-02 role matrix (assistants on appointments/conversations, clinical notes, invoice cancellation, dentist document upload); (3) GST accounting basis; (4) applying migrations to any shared database; (5) `TWILIO_WEBHOOK_BASE_URL` per environment and the replay policy; (6) staff-management policy (E1); (7) audit-log retention.

## 8. Release readiness
**NOT READY.** Gates open: real-database credential and restore-tested backup; migration approval; provider sandbox verification (Razorpay, Twilio, 360Dialog); alert delivery to a real recipient; operational hardening (listen address, firewall, Swagger, ports, uptime check); CI; browser (Playwright) verification; remaining SEC-02 phases. Automated tests passing is not production readiness.

## 9. Recommended next priorities (proposals, not owner-approved)
1. Resolve the administrator-clinical-access decision and complete SEC-02 (appointment reads/notes, conversations, inactive list, billing split).
2. Commit and review the uncommitted ledger, SEC-01 and SEC-02 phase 1 work in separate logical commits; run the database-gated suites on an approved disposable database.
3. Close release gates: restore-tested backup, sandbox verification of Razorpay and Twilio (including `TWILIO_WEBHOOK_BASE_URL`), and a minimal CI pipeline.

## 10. Git and development-history reconciliation
- **Committed locally, unpushed (4):** 9a7891c, 9316b68, 3c9f056, bd7e25e — database installation parity, `setup-db.sh`, tracker rows, master reporting system.
- **Committed upstream earlier:** database baseline (PR #4 lineage: 14424f6 … eaa948a), security remediation sprint 01 (merge 500d7ca), billing insurance fix (0ba63e9).
- **Implemented and tested, uncommitted:** payment ledger and reconciliation; auth refresh hardening; SEC-01; SEC-02 phase 1; web session/appointment/dashboard/patients/documents work; tracker §3A and the history rows.
- **Documentation-only, uncommitted:** tracker updates beyond the three committed rows.
- **Untracked:** unrelated docs and local-development scripts (not part of this report).
- A commit does not prove completion: the three committed database changes were verified only on disposable databases.
- Application audit logs (`audit_logs`) record user HTTP activity, not development progress, and were not used as a progress source.

## 11. Authoritative sources by category
| Category | Source |
|---|---|
| Feature status | `docs/PROJECT_FEATURE_STATUS.md` |
| Governance and safety rules | `AGENTS.md` |
| Requirements and acceptance | `docs/project/*_v1.0.md`, Production Acceptance Criteria |
| Release plan | `docs/project/DENTALEASE_CONSOLIDATED_REMEDIATION_RELEASE_ROADMAP_V1.0.md` (untracked) |
| Sensitive-data policy | `docs/security/sensitive-data-authorisation-review.md` |
| Database state | `database/README.md`, `docs/database/*` (untracked) |
| Test and build evidence | [Verification register](DENTALEASE_VERIFICATION_EVIDENCE.md) |
| Development history | [Development log](DENTALEASE_DEVELOPMENT_PROGRESS_LOG.md), Git |
| Imported tracker (other project) | `docs/project/MASTER_PROJECT_TRACKER.md` — not used (see PROJECT_DOCS_README conflict note) |

## 12. Change log of this report
| Date | Version | Change |
|---|---|---|
| 2026-12-05 | 1.0 | Initial report. |
| 2026-12-05 | 1.1 | Reconciliation: executive summary and SEC-02 row refreshed for addenda A–E; metrics notes added; counts and classifications unchanged. |
| 2026-12-06 | 1.2 | Addenda F and G referenced (SEC-02 summary wording only); 4 local commits ahead; Phase 1 remains OPEN; counts and classifications unchanged. |
