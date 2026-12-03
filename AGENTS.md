# AGENTS.md — rules for anyone (human or AI agent) changing this repository

## 1. Keep the feature status report current (mandatory)

Whenever a feature, API route, permission, database schema, migration, integration or test status is added, modified, removed or verified, update `docs/PROJECT_FEATURE_STATUS.md` in the same change. Update only statuses supported by evidence, record the verification date and results, and preserve unresolved risks. Do not mark a feature COMPLETE — VERIFIED without appropriate evidence.

How to apply it:
- Status values: COMPLETE — VERIFIED, IMPLEMENTED — PARTIALLY VERIFIED, PARTIALLY IMPLEMENTED, BLOCKED, NOT IMPLEMENTED, NOT VERIFIED, DEFERRED (definitions are in the report).
- Evidence means a named passing test, a reproducible live HTTP check (`scripts/e2e/`), or a documented manual check. File existence, a successful compile or an HTTP 200 is not evidence that a feature works.
- Mark evidence **[R]** only when you re-ran it on the date you write. Keep older results as **[H]** (historical).
- Add a row to "Change history" and refresh the counts table, the test/build results and the latest verified commit.
- Never delete a risk or blocker to make the report look better; remove it only when it is actually resolved and say how.

Enforcement: this is a written rule plus an optional local check. `node scripts/check-feature-status.mjs --base origin/main` (also `npm run check:feature-status`) fails when feature-defining files changed but the report did not. To run it before every commit: `git config core.hooksPath .githooks`. There is **no CI** in this repository yet, so nothing blocks a push automatically, and the check only proves the report file was touched, not that it is correct. Reviewers must read the report diff.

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
npx jest                       # unit tests; *.int.spec.ts are skipped without TEST_DATABASE_URL
$env:TEST_DATABASE_URL='<disposable database url>'; npx jest   # adds the integration suites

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
