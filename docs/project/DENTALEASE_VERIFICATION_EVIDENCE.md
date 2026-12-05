# DentalEase — Verification Evidence Register

Append-only register of test and verification runs. Evidence types: **U** unit; **A** automated API/service; **H** HTTP-level (real controllers/guards, stubbed or in-memory persistence); **D** database-backed (real PostgreSQL); **B-mock** browser with mocked API; **B-real** browser with real API; **Disp** disposable-environment verification; **Prod** production; **S** source inspection. Only **Prod** is production evidence; none exists. [R] = re-run on the stated date; [H] = historical.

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
