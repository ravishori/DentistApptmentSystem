# DentalEase — Verification Evidence Register

Append-only register of test and verification runs. Evidence types: **U** unit; **A** automated API/service; **H** HTTP-level (real controllers/guards, stubbed or in-memory persistence); **D** database-backed (real PostgreSQL); **B-mock** browser with mocked API; **B-real** browser with real API; **Disp** disposable-environment verification; **Prod** production; **S** source inspection. Only **Prod** is production evidence; none exists. [R] = re-run on the stated date; [H] = historical.

## 0. Latest consolidated results (2026-12-05) — READ THIS FIRST
> **Reading guide (added 2026-12-06):** §0 below is the **preserved historical 2026-12-05 baseline**; its counts are kept unchanged and are no longer the newest. **§0A** holds the Addendum F results *as reported* by that remediation run (not re-run since). **§0B** holds the checks *actually executed* during the Addendum G task. Later runs are listed in §0B and in the Phase 1 report addenda.

These figures were **recorded during the SEC-02 phase 1 focused remediation (2026-12-05)**. They were **not re-run during the reporting reconciliation**; that reconciliation executed no tests. They supersede, but do not replace, the earlier totals in §1 and in the dated lines below (history is kept).

| Suite | Latest recorded result | Type | Not covered |
|---|---|---|---|
| Web full (`apps/web`) | 29 suites, **643 passed**, 0 failed | Unit, server-rendered markup, mocked API calls | Browser, DOM interaction of edit forms, real API |
| API full (`apps/api`) | 50 suites passed, 11 skipped; **1,187 passed, 162 skipped**, 0 failed | Unit, in-memory HTTP, source-text | The 11 database-gated suites (162 tests) — **not run, not claimed passed**; real providers; production |
| API `tsc --noEmit` | Clean | Type check | — |
| Web `tsc --noEmit` | Clean | Type check | — |
| SEC-02 focused (counts) | patients-rbac 35, ehr-rbac 15, permissions.guard 34, role-aware-ui 19, patient-form-rbac 14, clinical-profile 39, treatments guard 27 | as above | as above |

Superseded intermediate totals (kept as history): API 1,149 / web 590 (phase 1); 1,160 (blood group); 1,162 / web 604 (form follow-up); 1,165 / web 628 (clinical profile UI). The 2026-10-21 historical runs (988 backend, 45 web, live HTTP) were not re-run and cannot be independently re-confirmed in this record.

## 0A. Addendum F results (2026-12-06) — reported from the previous remediation run
**These are results REPORTED by the Addendum F remediation run. They were NOT re-run during the Addendum G documentation task** (Addendum G ran only the focused guard spec, the API full suite and the API type check; see §0B). Section 0 above is the unchanged 2026-12-05 baseline and is kept as history.

| Suite | Addendum F result (reported) | Type | Not covered |
|---|---|---|---|
| Clinical Profile (`clinical-profile.test.tsx`) | **51 tests** passed (was 39 in §0) | Pure functions, reducer, server-rendered markup, real TanStack `QueryClient` + `QueryObserver` in node | Browser, real DOM events, real API |
| Treatments guard (`treatments-unmounted.spec.ts`) | **83 tests** passed (was 27 in §0) | Source-text regression check | Not a security analyser; not runtime proof |
| Web full | 29 suites, **655 passed** | as §0 | Browser, DOM interaction, real API |
| API full | 50 suites passed, 11 skipped; **1,243 passed, 162 skipped** | Unit, in-memory HTTP, source-text | The 11 DB-gated suites (162 tests): **not run, not claimed passed** |
| API and web `tsc --noEmit` | Clean | Type check | — |

## 0B. Addendum G results (2026-12-06) — executed in the Addendum G task
Executed now: `treatments-unmounted.spec.ts` **117 tests passed** (83 -> 117: runtime permission-override semantics, Prisma call-argument structure, dynamic `include`, verb detection, limitation tests); API full **50 suites passed, 11 skipped; 1,277 passed, 162 skipped** (the 162 DB-gated tests were not run and are not claimed passed); API `tsc --noEmit` clean. **Not re-run:** the web full suite and web `tsc` (no web code was changed in Addendum G; the 655 passed / clean results of §0A are the latest and are reported, not re-executed). Evidence type: source-text, in-memory. No browser, database or production verification.

## 1. Runs on 2026-12-05 (working tree, uncommitted code included)
| Run | Command / scope | Result | Type | Environment | Limitation |
|---|---|---|---|---|---|
| API full suite | `npx jest` in `apps/api` | 49 suites passed, 11 skipped; **1149 passed, 162 skipped**, 0 failed [R] | U, A, H | Windows, Node 24, no database | The 162 skipped tests are the 11 `*.int.spec.ts` suites gated on `TEST_DATABASE_URL`; not run in this pass |
| API type check | `npx tsc --noEmit` in `apps/api` | No errors [R] | — | — | Type check only |
| Web full suite | `npx jest` in `apps/web` | 27 suites, **590 passed**, 0 failed [R] | U, B-mock-style server render | jsdom-less SSR render | No real browser |
| Web type check | `npx tsc --noEmit` in `apps/web` (build output redirected) | No errors [R] | — | — | — |
| SEC-01 | `twilio-signature.http.spec.ts` | 19 passed [R] | H | Fixture token, stub handler | No real Twilio delivery; JSON-body branch untested; no replay protection |
| SEC-02 phase 1: patients | `patients-rbac.http.spec.ts` | 24 passed [R] | H | In-memory fake of two clinics | Not database-backed |
| SEC-02 phase 1: EHR | `ehr-rbac.http.spec.ts` | 15 passed [R] | H | Stub service | Authorisation only |
| SEC-02 phase 1: guard and inventories | `permissions.guard.spec.ts` | 34 passed [R] | U | — | — |
| SEC-02 phase 1: web mirror | `role-aware-ui.test.tsx` | 19 passed [R] | U | — | Parses the API source for parity |
| Updated by policy change | `prescriptions-routes.http.spec.ts`, `patients-notifications-contract.http.spec.ts` | Pass after being rewritten from "open" to the approved denials | H | — | Expected-behaviour changes, not regressions |

Phase 1 re-check (this report, 2026-12-05) [R]: patients-rbac 24 + ehr-rbac 15 + permissions.guard 34 = 73 passed; role-aware-ui 19 passed. Full API/web totals above were not re-run for that report. See [SEC-02 phase 1 report](SEC02_PHASE1_FINAL_IMPLEMENTATION_REPORT.md). Limitation: in-memory fakes; the 162 gated database tests remain unverified since these changes.

Phase 1 owner-policy update (2026-12-05) [R]: bloodGroup made clinical. `patients-rbac.http.spec.ts` 35 passed (11 new cases); focused API folders 8 suites / 168 passed / 8 skipped; **full API 49 suites passed, 11 skipped, 1,160 passed, 162 skipped**; **full web 27 suites, 590 passed**; API and web `tsc --noEmit` clean. Type H, in-memory fakes. Dual-role administrator+dentist access is NOT implemented (single-role architecture) so it is untested. The 162 database-gated tests remain unrun. Details: [Phase 1 report, Addendum A](SEC02_PHASE1_FINAL_IMPLEMENTATION_REPORT.md).

Phase 1 clinical-exposure follow-up (2026-12-05) [R]: `patient-form-rbac.test.tsx` 14 cases (server-rendered markup + pure functions, no DOM/browser); `treatments-unmounted.spec.ts` 2 (source-text guard: `/treatments` is not mounted, so no runtime exposure; latent risk documented). **Full API 50 suites passed, 11 skipped; 1,162 passed, 162 skipped. Full web 28 suites, 604 passed.** API and web `tsc --noEmit` clean. No browser, real-API, database-backed or production evidence; 162 gated tests still unrun. See Phase 1 report Addendum B.

Phase 1 clinical-profile UI (2026-12-05) [R]: `clinical-profile.test.tsx` 24 (server-rendered markup, pure functions, mocked API; no DOM interaction/browser); `treatments-unmounted.spec.ts` 5 (whole-`src` source scan). **Full web 29 suites, 628 passed. Full API 50 suites passed, 11 skipped; 1,165 passed, 162 skipped.** API and web `tsc --noEmit` clean. Edit-mode interaction, browser, real-API, database-backed and production evidence: none; 162 gated tests unrun. See Phase 1 report Addendum D.

## 2. Database-backed and disposable-environment runs (2026-12-05, earlier in the day) [H for this register]
| Run | Result | Type | Environment | Limitation |
|---|---|---|---|---|
| `billing-ledger.int.spec.ts` migrated mode | 17 passed on four runs | D | New disposable PostgreSQL 18.6 on 127.0.0.1:55432 | Disposable; not the production schema history |
| Ledger baseline characterisation | 3 passed | D | Disposable | Documents the pre-migration trigger defect |
| Existing int suites (razorpay idempotency, webhook, revenue) | 24 passed | D | Disposable | The other eight gated suites were not run against a baseline-built database |
| Migration rehearsal (trigger removal) | Forward, re-apply (no-op) and rollback checked | Disp | Disposable copy | Not applied to any shared database |
| Install-path parity | `setup.sql` vs `prisma migrate deploy`: extensions, 559 columns, 28 enums, 516 constraints, 192 functions, 27 triggers, rules, policies equal; two differences listed in the tracker | Disp | Two new disposable databases | Cosmetic and definition differences remain |
| Outstanding-invoice index migration | Created / no-op / seven incompatible variants refused safely | Disp | Three new disposable databases | — |
| `scripts/setup-db.sh` | Success, refusal of populated DB (exit 2), mid-install failure (exit 3), bad argument (64), missing password (1) | Disp | Disposable | `--reset` not exercised; Linux/macOS not tested |

## 3. Historical evidence (2026-10-21) [H]
Application at `3e6defb`: 988/988 backend tests, 45/45 web tests, live HTTP scripts in `scripts/e2e/` (65 authentication unit/HTTP tests, 41 live auth checks, 110 contract checks, revenue/permission and WhatsApp route probes). Details: tracker §7. Not re-run in this pass; counts are not comparable to the 2026-12-05 totals.

## 4. Not verified / unavailable
- Production database or environment: never accessed.
- Real Razorpay, Twilio, 360Dialog, SES, S3: never called; mocks and sandboxes only.
- Real browser (Playwright) for most flows: not run.
- Database-gated suites on a baseline-built database after the 2026-12-05 changes (162 skipped tests): not run.
- `--reset` of `setup-db.sh`, backup restore, container rebuild, ESLint: not run.

## 5. Conflicting or superseded evidence
| Item | Conflict | Resolution |
|---|---|---|
| Counts in tracker §3 vs matrix | §3 listed N2 as BLOCKED, the matrix as PARTIALLY IMPLEMENTED | §3 corrected to 8 / 4 (2026-12-05) |
| "Open" patient/prescription behaviour in older specs | Specs asserted receptionists/assistants could read patients and prescriptions | Specs rewritten to the SEC-02 phase 1 policy (approved by the owner) |
| Test totals 1074 → 1093 → 1149 | Totals rise because tests were added, not because features were verified | Do not read as verification progress |

## 6. Maintenance
After each authorised phase, append the runs (command, exact result, type, environment, limitation) here. Do not edit earlier rows; add a correcting row that references them.
