# scripts/ci

## ch1a-migration-compat.mjs
CH-1A (`20261208120000_teeth_fdi_supported_set`) migration compatibility checks, run by the CI job `db-migration-compat-pg16` against the job-local PostgreSQL 16 service container. Additive: it does not replace or alter `npm run test:api:db` or its suite/skip accounting.

- `node scripts/ci/ch1a-migration-compat.mjs --self-test`: pure checks, no database (supported-set derivation vs the migration text, guard refusals, no secret/.env reads, check-id manifest vs source, no `migrate resolve`, process timeouts; 17 checks).
- Full run: needs `TEST_DB_USER` / `TEST_DB_PASS` and `GITHUB_ACTIONS=true` (or an explicit `CH1A_COMPAT_LOCAL=1`); host `127.0.0.1`, port `55432` are fixed; port 5432 is refused. Creates and drops only its own marked databases (identity verified from the server). Optional: `EVIDENCE_DIR`, `EXPECT_PG_MAJOR` (default 16), `PSQL`.
- Covers: normal apply, 52-value probe, legacy-row failure (data untouched), lock timeout, fail-closed states, rollback (permitted / refused / modified constraint / data preserved), re-application, and Prisma 5.22 on an isolated scratch copy (discovery, deploy, status, repeat deploy, failure diagnostics, failed-migration state; `migrate resolve` is never run).
- Exits non-zero on any failed check or if the executed check ids differ from the `EXPECTED_IDS` manifest (56; a missing, renamed, duplicated or extra check fails the run). SIGINT/SIGTERM kill lock-holder sessions, drop only the script's own verified databases and remove the scratch directory; every psql/Prisma call has a timeout. Evidence: `ch1a-compat-results.json`, `ch1a-compat.log`, `pg-version.json` (no credentials or connection strings).
- Status: statically verified only; not yet executed against PostgreSQL (needs the CI job).
