# AGENTS.md — rules for anyone (human or AI agent) changing this repository

## 1. Keep the feature status report current (mandatory)

Whenever a feature, API route, permission, database schema, migration, integration or test status is added, modified, removed or verified, update `docs/PROJECT_FEATURE_STATUS.md` in the same change. Update only statuses supported by evidence, record the verification date and results, and preserve unresolved risks. Do not mark a feature COMPLETE — VERIFIED without appropriate evidence.

How to apply it:
- Status values: COMPLETE — VERIFIED, IMPLEMENTED — PARTIALLY VERIFIED, PARTIALLY IMPLEMENTED, BLOCKED, NOT IMPLEMENTED, NOT VERIFIED, DEFERRED (definitions are in the report).
- Evidence means a named passing test, a reproducible live HTTP check (`scripts/e2e/`), or a documented manual check. File existence, a successful compile or an HTTP 200 is not evidence that a feature works.
- Mark evidence **[R]** only when you re-ran it on the date you write. Keep older results as **[H]** (historical).
- Add a row to "Change history" and refresh the counts table, the test/build results and the latest verified commit.
- Never delete a risk or blocker to make the report look better; remove it only when it is actually resolved and say how.

Two-axis rule (implementation and verification are tracked separately in report §3A; this is the permanent maintenance workflow). When work materially changes a feature:
- Identify the affected feature ID(s) and edit only those rows; do not touch unrelated features. If the feature status is unaffected, make no tracker edit.
- Change the **implementation** class (FULLY / PARTIALLY IMPLEMENTED, NOT IMPLEMENTED, NOT ASSESSED) only when functionality changes. Finishing the coding is not completion: do not mark FULLY IMPLEMENTED while the row still lists a defect or missing scope.
- Change the **verification** class (FULLY / PARTIALLY VERIFIED, NOT VERIFIED, BLOCKED / OWNER DECISION REQUIRED) only when new evidence supports it, and name the evidence type (unit, mocked HTTP, database-backed, live API, browser; production is a separate claim and never implied). A higher test count alone never upgrades verification; mock tests are not real-API verification.
- Record completed work, outstanding work, test results and limitations, known defects and owner decisions in the row, and update its last-reviewed date.
- Keep historical limitations and blockers unless evidence shows they are resolved, and say how. Keep the tracker a status record, not a test log: put detailed output in the change-history row or a linked document.
- Recompute the §3 and §3A counts after any status change. Existing feature IDs and terminology are preserved; new features get new IDs.

Reporting-maintenance rule (master reports: `docs/project/DENTALEASE_MASTER_PROGRESS_REPORT.md`, `..._DEVELOPMENT_PROGRESS_LOG.md`, `..._VERIFICATION_EVIDENCE.md`). After each authorised phase, in order: (1) update implementation status in the tracker only if functionality changed; (2) update verification only with new evidence; (3) append a dated entry to the development log; (4) append test/build results (command, exact result, evidence type, environment, limitation) to the verification register; (5) recompute workstream and feature metrics in the master report; (6) record new defects and owner decisions; (7) refresh the master report summary and priorities. Writing code is not progress: do not raise any figure for uncommitted or untested work. Corrections are new, traceable entries, never silent edits. Do not re-audit every feature each time; touch only affected rows. Never publish a combined or averaged completion number.

Enforcement: this is a written rule plus an optional local check. `node scripts/check-feature-status.mjs --base origin/main` (also `npm run check:feature-status`) fails when feature-defining files changed but the report did not. To run it before every commit: `git config core.hooksPath .githooks`. Pull-request CI (`.github/workflows/ci.yml`, GitHub Actions) runs on `pull_request` only, with `contents: read`, no repository secrets, and no deployment, publishing or production access. Jobs: `typecheck` (API both configs + web `tsc --noEmit`; the only type gate, because ts-jest runs with diagnostics off), `api-unit` and `web-test` (Jest), `web-build` (`next build`), `feature-tracker` (this check against the PR base; `FEATURE_STATUS_SKIP` must never be set in CI and the job fails if it is), and `api-db-integration` (`npm run test:api:db` on a job-local disposable PostgreSQL service on port 55432), plus an aggregate `ci-gate` job that is the one check to require in branch protection. CI never silently skips: a skipped test outside `*.int.spec.ts` fails `api-unit`; `api-db-integration` fails on any new failure, any skipped or blocked DB-backed suite, fewer than 9 DB-backed suites (the nine integration specs committed so far; raise this as further specs and their implementation are committed), or an unverified database cleanup. The known-failure allow-list is currently empty: the DB job tolerates no failed, skipped or blocked test (the former `reminder-dedupe.int.spec.ts` fixture failures were fixed on 2026-12-07; that spec now runs 57 passing tests with deterministic times). Any future allow-list entry is reported separately, never hidden, and needs a tracker entry. Tests are **never retried or suppressed**: Jest runs once, and a failing or intermittently failing spec fails `api-unit` until its root cause is fixed under a separate approval. Remove an entry from those allow-lists in the same change that fixes it, and never add one without a tracker entry. The feature-status check still only proves the report file was touched, not that it is correct: reviewers must read the report diff. Pin new third-party actions to a full commit SHA and do not add `pull_request_target`, secrets or write permissions without owner approval.

## 2. Frontend verification builds

While the development server is running, verification builds must not overwrite its `.next` directory:

```powershell
cd apps/web
$env:NEXT_DIST_DIR = '.next-build'
npx tsc --noEmit
npx next build
```

`NODE_ENV` must not be `development` when running `next build` (it makes the build fail with exit code 1 on `/_not-found`). Clear it or set it to `production` first, for example after starting the API for live checks.

## 3. Safety rules

- Never touch the real `dentalease_db` or change database credentials, firewall settings or listen addresses without an explicit owner instruction. Do not apply migrations: proposed ones live in `database/proposals/` and need owner approval.
- Integration tests and `scripts/e2e/*` may only use a disposable local database. The e2e scripts refuse any database whose name does not contain `test`, `tmp`, `disposable` or `e2e`. Set `TEST_DATABASE_URL` only for such a database.
- Do not call live payment or messaging providers (Razorpay, Twilio, 360Dialog, SES, S3) from tests or scripts. Use mocks or provider sandboxes with test credentials.
- Never commit `.env` files, secrets, database dumps, `node_modules`, `dist`, `.next`, `.next-build`, or temporary databases. `.env.example` must contain placeholders only.
- Do not operate on a parent directory repository: the repository root is the directory containing this file. Check `git rev-parse --show-toplevel` before committing.
- No force-push. Do not rewrite published history.

## 4. Commands

```powershell
# API (apps/api)
npx tsc --noEmit
npm run build
npx jest                       # unit tests; *.int.spec.ts are skipped without TEST_DATABASE_URL (CI runs them through `npm run test:api:db`)
$env:TEST_DATABASE_URL='<disposable database url>'; npx jest   # adds the integration suites
npm run test:api:db            # from the repo root: creates a NEW disposable DB on 127.0.0.1:55432, replays database/migrations, runs all *.int.spec.ts, reports passed/failed/skipped/blocked (known failures separate), drops only that DB after verifying its identity. Flags after `--`: --keep, --strict, --all, jest patterns. Shared guards live in apps/api/src/test-support/.

# Web (apps/web) — see section 2
cd apps/web; npm test        # component tests (server-side rendering, no browser, no network, no providers)
```

## 5. Errors, logging and alerts (read `docs/OBSERVABILITY.md` before touching any of this)

- All failed requests go through the single global filter (`common/filters/http-exception.filter.ts`) and `classifyException`; do not add per-controller try/catch that formats its own error bodies, and never put stack traces, SQL, Prisma messages, connection strings or patient data in a response, a log field or an alert. New failure types get a stable code in `error-classifier.ts` with a test.
- Log with `logEvent(level, 'domain.event', { ...context })` (or Nest `Logger`). Context is redacted by key and content. Exception messages are NOT logged by default (names cannot be detected by pattern): write `${errText(err)}`, never `${err.message}`; mask phones with `maskPhone()`; log ids and sizes, not file names, message bodies or entities. `log-hygiene.spec.ts` enforces this and also forbids `console.*` in production code.
- Alerts only through `ErrorEmailService.report()`. There is no default recipient and no hard-coded address: configuration is environment only (`.env.example`, placeholders). Never claim alerting works from a green unit test: `smtp_accepted` from the local sink proves the code path, and only a received e-mail proves delivery (`POST /ops/alerts/test?wait=true`, super_admin).
- Never retry database writes or provider calls automatically. `retry.ts` is for idempotent probes only.
- Tests and scripts must not read mail credentials from the repository `.env`: the live-test orchestration blanks `GMAIL_*`, `ALERT_EMAIL`, `SES_*` and points `SMTP_HOST` at the local sink (`scripts/e2e/smtp-sink-server.js`).
- Web data sections: use `QueryBoundary`/`ErrorState` (`components/ui`). A failed request must render the error state with a support reference and retry; it must never be rendered as an empty list, zeros or "no data". New pages need a failed/empty/loading test in `apps/web/src/__tests__`.
- Build note: `nest build` uses `tsconfig.build.json` (no specs, not incremental). If `dist` is ever empty after a "successful" build, delete `apps/api/*.tsbuildinfo`.

## 6. Feature development discipline

The repository is a modular monolith. New features ship as self-contained modules; cross-cutting changes are reviewed on their own merits, not bundled with feature work.

- **Design first.** Non-trivial features must land a short design doc under `docs/features/<name>/<FEATURE>_DESIGN.md` before implementation. Reuse existing EHR, billing, appointment, patient and WhatsApp primitives; do not duplicate entities. Example: [`docs/features/charting/CHARTING_DESIGN.md`](docs/features/charting/CHARTING_DESIGN.md).
- **Standards reuse.** Feature designs reference, and do not re-derive, the standards in this file, in [`docs/PROJECT_FEATURE_STATUS.md`](docs/PROJECT_FEATURE_STATUS.md), [`docs/OBSERVABILITY.md`](docs/OBSERVABILITY.md), [`docs/project/`](docs/project/) (BRD / FRD / RBAC / workflows / NFR / PAC), [`docs/database/`](docs/database/) (gap assessment, remediation plan, diagnostics) and the Prisma schema. A feature design that disagrees with one of these documents must call out the conflict explicitly and name the owner approval needed.
- **Permission grants.** Every new write route declares its permission in `apps/api/src/common/guards/permissions.guard.ts` with a one-line comment pointing at the feature design. Read-with-redaction follows the pattern in `patient-financials.ts`.
- **Testing.** Unit specs + an integration spec that runs on the disposable PG (`*.int.spec.ts`, gated by `TEST_DATABASE_URL`) + an HTTP contract spec + the loading/failed/empty/ready web test (L5). Browser coverage is optional but recommended.
- **Audit tables.** When adding an immutable audit table, follow the `app_error_logs` / `tooth_finding_audits` pattern: `BIGSERIAL` PK, denormalised identifiers (no FKs), `CREATE RULE … DO INSTEAD NOTHING` on UPDATE and DELETE, `REVOKE UPDATE, DELETE FROM PUBLIC`, Prisma `@@ignore`.
- **Tenant integrity.** Any new clinic-scoped parent model adds `@@unique([clinicId, id])`; any child uses composite FK `(clinic_id, parent_id) → parent(clinic_id, id)` in the migration SQL. `TenantIsolationGuard` + service-layer `where: { clinicId }` is defence in depth, not the only line.
- **Migration discipline.** Dated folders under `database/migrations/` in the format `YYYYMMDDHHMMSS_name/migration.sql` + `rollback.sql` + `README.md`. Each folder rehearsed on a disposable PG cluster before owner approval. Legacy proposals in `database/proposals/migrations/` are not re-used. **Do NOT use `prisma migrate dev`** to generate migrations in this repository — its shadow-DB comparison would emit the 345-operation standing drift documented in `database/migrations/00000000000000_init/README.md` into every new migration, including DROP DEFAULT / DROP COLUMN / DROP NOT NULL / CREATE UNIQUE INDEX operations that would damage the running system. Follow the "Safe workflow for a new migration" in that README instead: baseline a disposable DB, diff from it (not from empty), strip every standing-drift operation, write the hand-authored migration, and mirror into `database/schema.sql`. Reviewers compare each new migration's SQL against `database/migrations/00000000000000_init/drift.evidence.sql` to confirm no standing-drift operation sneaks in.
- **Review scope.** Reviewers of a feature PR read the diff of that feature and the design doc. Unchanged modules are **not** re-audited; the standing evidence in `docs/PROJECT_FEATURE_STATUS.md` governs. When the diff crosses into a shared module (`permissions.guard.ts`, `prisma.service.ts`, redactors, loggers), the reviewer confirms the change is locally minimal and either accepts it or splits it off into its own PR.
- **Documentation changes with code.** The feature's design doc is updated in the same PR as the feature code when the design evolves; the PR description links the design and the resulting commits. PFSR §10 change-log entry is mandatory (§1 above).
