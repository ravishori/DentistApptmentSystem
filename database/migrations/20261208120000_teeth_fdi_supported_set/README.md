# 20261208120000_teeth_fdi_supported_set (CH-1A)

**Status: PREPARED. Rehearsed on a disposable PostgreSQL 18.6 cluster (historical test reports, original working tree) and verified in CI on a disposable PostgreSQL 16.16 service. NOT applied to any shared database. PostgreSQL 16.16 compatibility: PASS (GitHub Actions run 48173869958, commit `6f059ed`; see "PostgreSQL version verification status"). Production version, migration ledger and data state are NOT VERIFIED. Independent DBA review is PENDING; nothing here is DBA approval. Production adoption is blocked (see "Production adoption blockers").**

Evidence classes used below: **[PG docs]** documented PostgreSQL behaviour; **[repo]** fact read from this repository; **[reported]** earlier test report on PostgreSQL 18.6 only; **[inferred]** reasoning not exercised by any test; **[DBA]** decision still pending.

**Evidence scope (what ran where).** (1) Historical, PostgreSQL 18.6 disposable cluster only, in the separate original working tree (CH-1 commit `2a037e2` plus local working-tree changes, NOT this branch): migration and rollback rehearsal, Prisma 5.22 rehearsals (in disposable scratch projects, not part of the repository's application test suite), `ehr.int.spec.ts` tests 9, 9b, 10, and `npm run test:api:db` 23/23 suites with 3 approved skips. (2) Included in this verification branch (based on `2931da9`): the migration, rollback, this README, `scripts/ci/` and the CI job; no CH-1 application code and none of those tests. `api-db-integration` on this branch, GitHub Actions run 48173869958: 23/23 DB-backed suites passed; 727 passed, 0 failed, 3 skipped; approved partial skip `billing-ledger.int.spec.ts (3)`; CH-1A applied; disposable database cleanup verified. CH-1 tests 9, 9b and 10 were NOT included in that run. (3) PostgreSQL 16.16 CI verification: PASS (GitHub Actions run 48173869958, commit `6f059ed`; 56/56 compatibility assertions, 17/17 self-test checks; this CI run executed the checks listed in this branch, not the original-tree application tests).

## Purpose and original defect
The baseline defines `teeth.fdi_number SMALLINT NOT NULL CHECK (fdi_number BETWEEN 11 AND 48)` (`00000000000000_init/migration.sql:1634`; identical in `database/ehr_schema.sql`) [repo]. That accepts 38 numbers, rejects all 20 primary-tooth numbers that the CH-1 application change supports (CH-1 is commit `2a037e2`: NOT part of this verification branch; unpushed at the time of writing, i.e. when this documentation was prepared), and wrongly accepts 19, 20, 29, 30, 39 and 40. Implements OBJ-266's CHECK only; the planned generated `dentition` column is intentionally excluded (dentition is derived in code).

## Supported set (52; equal to `SUPPORTED_FDI` in `apps/api/src/modules/ehr/fdi.ts` as added by CH-1 commit `2a037e2`, which is NOT in this branch)
Permanent 11-18, 21-28, 31-38, 41-48 (32); primary 51-55, 61-65, 71-75, 81-85 (20). No range stands in for the set: `BETWEEN 51 AND 85` includes invalid values (56-60, 66-70, 76-80). Parity with the application was asserted by `ehr.int.spec.ts` test 9b (probes -1..100 against the database) in the separate original working tree, which contains CH-1 (that test and `fdi.ts` `SUPPORTED_FDI` are NOT in this branch) [reported, PG 18.6]. In this branch the CI script compares the migration's array with a rule-derived 52-value set (check V1) and probes -1..100 against the database (check D1); both PASSED on PostgreSQL 16.16 in CI (run 48173869958).

## Scope
Replaces one constraint on `public.teeth` with `teeth_fdi_number_supported_chk CHECK (fdi_number IN (...52...))`. No column, index, FK, row or other table changes. `diagnoses.tooth_fdi` (SMALLINT, nullable, no CHECK) is NOT touched or validated by this migration; it is a separate database-integrity consideration (separate work package).

## Preconditions
1. The baseline `teeth` table exists with exactly one single-column CHECK on `fdi_number` equal to `BETWEEN 11 AND 48` (PostgreSQL renders it `CHECK (((fdi_number >= 11) AND (fdi_number <= 48)))`; the constraint name is looked up, never assumed; PG 18.6 named it `teeth_fdi_number_check`).
2. `teeth_fdi_number_supported_chk` does not exist yet.
3. No `teeth` row lies outside the 52 values (the migration itself checks this and refuses otherwise). Use the read-only preflight in "Production preflight SQL" first.
4. Table size, concurrent write load and a maintenance-window decision from the DBA (see "Lock acquisition and lock impact"). The migration role needs ownership of (or equivalent DDL rights on) `teeth` [inferred; production role NOT VERIFIED].

## Execution mechanism and transaction behaviour
Plain SQL: the whole migration is one `DO` statement, with no explicit `BEGIN`/`COMMIT`. A single statement is atomic [PG docs]: any exception rolls back everything, including the transaction-local `set_config`. The final `ALTER TABLE ... DROP CONSTRAINT ..., ADD CONSTRAINT ...` is one statement, so the table is never without a constraint. An explicit `BEGIN ... COMMIT` was found to make Prisma replace the migration's diagnostic text with a generic "current transaction is aborted" error [reported, PG 18.6], so it was removed; the diagnostics now surface as Prisma `P3018`. Intended runner: `prisma migrate deploy` (folder name sorts after `20261207120000_invoice_dentist_ownership`; the repository's CI harness replays `migration.sql` with `psql -v ON_ERROR_STOP=1`). Never use `migrate dev`. Four of the five earlier migration folders use explicit `BEGIN`/`COMMIT`; their failure diagnostics under Prisma are NOT VERIFIED.

## Lock acquisition and lock impact
**What the migration does** [repo]: `set_config('lock_timeout','5s',true)` (transaction-local, inside the block), then `LOCK TABLE public.teeth IN ACCESS EXCLUSIVE MODE`, then a catalog lookup, a legacy-row preflight (`SELECT ... FROM public.teeth WHERE NOT (fdi_number = ANY (...))`, one scan of the table) and the `ALTER TABLE` (adding a CHECK without `NOT VALID` validates every existing row: a second scan). The lock is held through all of that and released only when the statement's transaction ends [PG docs].

**Direct impact on `teeth`** [PG docs]: ACCESS EXCLUSIVE conflicts with every other table-level lock mode, including the ACCESS SHARE taken by plain `SELECT`. While the migration holds the lock, every statement that reads or writes `teeth` waits. While the migration is still waiting to acquire it, later statements on `teeth` queue behind its pending request (PostgreSQL lock queues are ordered), so a long-running transaction that holds any lock on `teeth` can stall new `teeth` traffic for up to the timeout.

**Referencing table `diagnoses`** (`diagnoses.tooth_id REFERENCES teeth(id)`, no ON DELETE action; `00000000000000_init/migration.sql:1673`) [repo]. The migration locks only `teeth`; it takes no lock on `diagnoses`, and the CHECK change does not touch the foreign key. Foreign-key enforcement is a trigger-driven check [PG docs]: when a `diagnoses` row is inserted with a non-NULL `tooth_id`, or an update changes `tooth_id`, PostgreSQL probes the referenced `teeth` row with a `SELECT ... FOR KEY SHARE` (a ROW SHARE table lock on `teeth` plus a row lock), and ROW SHARE conflicts with ACCESS EXCLUSIVE. Therefore, while the migration holds or is queueing for the lock [inferred from documented lock semantics; not exercised by any repository test, NOT VERIFIED here]:
- **Can wait:** `diagnoses` INSERTs with a non-NULL `tooth_id`; UPDATEs that change `tooth_id`; any operation that reads or writes `teeth` directly (chart load, tooth updates, bulk updates, primary-tooth creation, cascades from a `dental_charts` delete).
- **Not blocked by this lock:** `diagnoses` INSERTs with NULL `tooth_id` (no reference to validate); UPDATEs that do not change `tooth_id`; plain `SELECT`s of `diagnoses`; DELETEs of `diagnoses` rows; any table that has no reference to `teeth`.
It is NOT true that every operation on `diagnoses` is blocked, and it is equally not true that referencing tables are unaffected.

**Five-second timeout** [PG docs, repo]: `lock_timeout` bounds only the time spent waiting to acquire a lock; on expiry the migration fails with SQLSTATE 55P03 and changes nothing. It does not bound the time the lock is then held: the preflight scan and CHECK validation run under the lock for as long as they take, and no `statement_timeout` is set. So 5 s is not a ceiling on how long `teeth` is unavailable, and the migration is not guaranteed to finish within 5 s. Operations queued behind the request may be delayed for up to the wait time plus the run time.

**Table size and workload are NOT VERIFIED.** No production row count, table size, write rate or lock-wait data exists in this repository; none is assumed here. The queries below collect them. Before any production run the DBA should have: the exact row count, table and index size, approximate write activity on `teeth` and on `diagnoses`, lock-wait observations from a representative period, and an approved maintenance window.

**`ADD CONSTRAINT ... NOT VALID` then `VALIDATE CONSTRAINT`** [PG docs; DBA decision, not implemented]: `NOT VALID` adds the constraint with a brief ACCESS EXCLUSIVE lock and no scan, and new or updated rows are checked immediately; `VALIDATE` later scans the table holding only SHARE UPDATE EXCLUSIVE, which does not block reads or writes. A DBA may prefer it when the table is large or busy enough that holding ACCESS EXCLUSIVE through a scan is unacceptable. Costs: two steps (a failure between them leaves a not-yet-validated constraint), the legacy-row preflight would need its own read pass outside the exclusive lock, and rollback/verification logic changes. The current single-statement form is simpler, atomic and fail-closed, and its cost grows with table size. Which is right depends on the production figures above. **This migration deliberately keeps the single-operation form; the choice stays with the DBA.**

## Fail-closed scenarios (raise; nothing changes)
column `fdi_number` missing; `teeth_fdi_number_supported_chk` already exists (**not idempotent on purpose**); number of single-column CHECKs on `fdi_number` is not exactly one (0 or 2+); the old definition is not the baseline range; existing rows outside the 52 values (values and counts listed, no clinical data in the message). Each was exercised on PG 18.6 [reported].

## Data preservation
The migration never updates, deletes or rewrites a row. Legacy invalid rows must be handled by a separately approved data fix.

## Verification procedure (disposable database only)
1. `npm run test:api:db` (creates and drops its own marked database on 127.0.0.1:55432; replays the whole chain; CH-1A applies last). On this branch it runs only the integration specs present at `2931da9`; in GitHub Actions run 48173869958 (`api-db-integration`) it gave 23/23 suites passed, 727 passed, 0 failed, 3 skipped (approved partial skip `billing-ledger.int.spec.ts (3)`), CH-1A applied, cleanup verified. `ehr.int.spec.ts` tests 9, 9b and 10 need CH-1 and exist only in the separate original working tree, where they passed on PostgreSQL 18.6 (see "Evidence scope").
2. Catalog check: exactly one CHECK on `teeth.fdi_number`, named `teeth_fdi_number_supported_chk`.
3. `scripts/ci/ch1a-migration-compat.mjs` (CI job `db-migration-compat-pg16`, PostgreSQL 16 service): 56 checks covering the fail-closed and rollback matrix, lock timeout and Prisma 5.22. **Executed in CI on PostgreSQL 16.16: 56/56 passed, self-test 17/17 (run 48173869958, commit `6f059ed`).**

## Post-migration checks (read-only)
```sql
SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
 WHERE conrelid='public.teeth'::regclass AND contype='c';   -- one row: teeth_fdi_number_supported_chk
SELECT count(*) FROM public.teeth
 WHERE fdi_number IS NOT NULL AND NOT (fdi_number = ANY (ARRAY[
    11,12,13,14,15,16,17,18,
    21,22,23,24,25,26,27,28,
    31,32,33,34,35,36,37,38,
    41,42,43,44,45,46,47,48,
    51,52,53,54,55,61,62,63,
    64,65,71,72,73,74,75,81,
    82,83,84,85
  ]::int[]));   -- 0
```
Then chart a primary tooth (e.g. 54) through the application in a non-production environment.

## Rollback (`rollback.sql`): pre-adoption only
Restores `teeth_fdi_number_check CHECK (fdi_number BETWEEN 11 AND 48)` (the baseline's was unnamed). One `DO` statement (atomic); it takes the same ACCESS EXCLUSIVE lock with the same 5 s `lock_timeout` and has the same lock impact and scan behaviour as the migration.

> **WARNING: a successful rollback restores the original primary-dentition defect.** With the old constraint back, `teeth` rejects every primary tooth (51-55, 61-65, 71-75, 81-85) with SQLSTATE 23514, and accepts 19, 20, 29, 30, 39 and 40 again. The CH-1 application (commit `2a037e2`, unpushed) creates and updates primary teeth, so those requests would fail while CH-1 primary-tooth charting is active. The database cannot be rolled back independently of the application.

**Pre-adoption rollback** is permitted only when ALL of these hold: the migration is still in the approved pre-adoption state; no primary-tooth rows exist (the script refuses if any row is outside 11-48); `teeth_fdi_number_supported_chk` exists, is the only single-column CHECK on `fdi_number` and still has the expected definition; `teeth_fdi_number_check` does not already exist; the lock is acquired within 5 s. Otherwise it refuses and changes nothing; it never deletes data. **Application compatibility, before executing it:** either revert the CH-1 application to a version that does not persist primary teeth, or explicitly disable primary-tooth charting through an approved application change. Do not run it while CH-1 primary-tooth functionality is live.

**Post-adoption recovery.** Once any primary-tooth clinical record exists, rollback is unavailable: do not delete clinical data to make it succeed, do not force the old constraint back, and do not treat a database restore as a substitute (it discards every clinical record entered since the backup). Use a forward-fix migration, with DBA and owner approval. Repeated rollback fails safely; re-applying the migration after a successful rollback succeeds (tested). Note: `docs/database/DATABASE_MIGRATION_STRATEGY.md` section 6.1 asks `rollback.sql` to be idempotent; this one is deliberately fail-closed [DBA decision requested]. Its definition checks match PostgreSQL's rendered constraint text (`ARRAY[11, 12, 13`, `85])))`), written from PostgreSQL 18.6 output; a differently rendered definition would make it refuse safely [PostgreSQL 16.16 rendering verified in CI: checks E3 and H2 passed, run 48173869958; other versions NOT VERIFIED].

## Production preflight SQL
**PROPOSED DBA READ-ONLY PREFLIGHT - NOT EXECUTED AGAINST ANY REAL DATABASE. Only queries 1a, 1b, 1c and 11 were run, once, against synthetic roles on a disposable PostgreSQL 18.6 cluster (PostgreSQL 18.6 evidence only); queries 2-10 and every query on PostgreSQL 15 or 16 are NOT TESTED (syntax and behaviour NOT VERIFIED; names and types were checked against the repository SQL and Prisma schema only).** For review and execution by an authorised DBA, never by the application. Suggested session guard (DBA's choice): connect with `default_transaction_read_only = on` and a `statement_timeout`. Every statement is a `SELECT`; none creates objects or changes data. The exact 52-value set is spelled out in each query; no range is used.

Schema facts used [repo]: schema `public` (the Prisma URL uses `?schema=public`); `public.teeth(id uuid PK, clinic_id uuid NOT NULL, chart_id uuid NOT NULL, fdi_number smallint NOT NULL, ...)` with `UNIQUE (chart_id, fdi_number)`, indexes `idx_teeth_clinic`, `idx_teeth_chart` (baseline) and the unique/PK indexes; `public.diagnoses(id, clinic_id, visit_id, patient_id, tooth_id uuid NULL REFERENCES teeth(id), tooth_fdi smallint NULL, ...)`. Because `fdi_number` is NOT NULL, NULLs are structurally impossible on a database that matches the baseline; the NULL count is still reported to confirm the actual database matches (it would only be non-zero if the schema differs from the baseline). Index and constraint names in production are NOT VERIFIED; the queries read them from the catalog instead of assuming them.

**1. Identity, version, role, ownership.** The role questions are different facts and are reported separately: *direct ownership* (the connected role is the owner), *inherited ownership rights* (`pg_has_role(..., 'USAGE')`: the owner role's privileges, including the right to alter the table, are available without `SET ROLE`), *membership* (`MEMBER`) and *`SET ROLE` capability*. `ALTER TABLE` requires owning the table; PostgreSQL documents that the owner's right "can be inherited by members of the owning role" (PostgreSQL 15 and 16 `ddl-priv`), so a role with inherited owner privileges is expected to qualify, which the DBA must confirm on the production version (not tested here). Membership alone is not proof of ownership rights, and `SELECT` privilege is no evidence of either. A superuser passes every check and is not an acceptable normal migration identity.

Query 1a is version-independent (it contains no PostgreSQL 16-only call):
```sql
SELECT version() AS full_version,
       current_setting('server_version') AS server_version,
       current_setting('server_version_num')::int AS server_version_num,
       current_database() AS database_name,
       inet_server_port() AS server_port,                      -- NULL on a Unix-socket connection
       current_user AS effective_role,                         -- changes after SET ROLE
       session_user AS login_role,                             -- the original connection identity; SET ROLE is authorised against this
       (SELECT rolsuper FROM pg_roles WHERE rolname = session_user) AS login_role_is_superuser,
       r.rolsuper   AS effective_role_is_superuser,
       r.rolinherit AS effective_role_inherit_attribute,       -- PostgreSQL 16+: only the default for NEW membership grants; use the membership options (query 1b notes) there
       (SELECT pg_get_userbyid(nspowner) FROM pg_namespace WHERE nspname = 'public') AS public_schema_owner,
       pg_get_userbyid(c.relowner) AS teeth_owner,
       (r.oid = c.relowner) AS effective_role_is_direct_owner,
       pg_has_role(current_user, c.relowner, 'MEMBER') AS effective_role_is_member_of_owner,         -- membership only; says nothing about inherited privileges
       pg_has_role(current_user, c.relowner, 'USAGE')  AS effective_role_inherits_owner_privileges   -- owner privileges available without SET ROLE
  FROM pg_class c
  JOIN pg_roles r ON r.rolname = current_user
 WHERE c.oid = 'public.teeth'::regclass;
```
Query 1b, **PostgreSQL 16 and later only** (the `SET` mode of `pg_has_role` exists in 16; on 15 it is not a valid mode, so do not run it there):
```sql
SELECT session_user AS login_role,
       pg_get_userbyid(c.relowner) AS teeth_owner,
       pg_has_role(session_user, c.relowner, 'SET') AS login_role_can_set_role_to_owner
  FROM pg_class c
 WHERE c.oid = 'public.teeth'::regclass;
```
Query 1c, **PostgreSQL 15 only** (verified against the PostgreSQL 15 documentation: `pg_has_role` accepts only `MEMBER` and `USAGE`, `MEMBER` there denotes "direct or indirect membership in the role (that is, the right to do `SET ROLE`)", and `SET ROLE` requires that the session user is a member of the target role). **PostgreSQL 14 and earlier: NOT VERIFIED here; read that version's documentation before using this query.**
```sql
SELECT session_user AS login_role,
       pg_get_userbyid(c.relowner) AS teeth_owner,
       pg_has_role(session_user, c.relowner, 'MEMBER') AS login_role_can_set_role_to_owner_pg15
  FROM pg_class c
 WHERE c.oid = 'public.teeth'::regclass;
```
Do not use `MEMBER` as the `SET ROLE` test on PostgreSQL 16 or later: there `MEMBER` is membership "without regard to what specific privileges may be conferred" and `SET ROLE` needs the separate `SET` option on the membership (the session user must hold it directly or through a chain of grants that each carry it). Likewise, on 16 and later, inheritance is a per-membership `INHERIT` option, so a role can be a member that can `SET ROLE` to the owner yet does not inherit its privileges (`USAGE` false, `SET` true).

How to read the results (differences matter):
- `effective_role_is_direct_owner` true: the role owns `teeth` and can run `ALTER TABLE`.
- `effective_role_inherits_owner_privileges` true (not the direct owner): the owner role's rights, including the right to alter the table, are available without `SET ROLE` (expected to satisfy `ALTER TABLE`; DBA to confirm).
- `SET ROLE` capability true but inherits false: `ALTER TABLE` is NOT available until the session runs `SET ROLE <owner>`. This is a legitimate pattern only if the migration runner can establish that effective role. On the tested stack Prisma 5.22.0 can, through the connection option `options=-c role=<owner>`, and does not issue `SET ROLE` itself (PostgreSQL 18.6 evidence; see "Role and Prisma runner evidence"); the production runner and connection configuration are NOT VERIFIED.
- Member with neither inheritance nor `SET ROLE` capability, or a role with unrelated privileges only: no ownership path; the migration cannot alter `teeth`.
- Reporting `current_user` as the effective role and `session_user` as the login role matters after any `SET ROLE`; run these queries from the exact connection configuration the migration will use, because they describe only the connected session at that moment and do not prove the migration will succeed (lock availability, pooling and the runner's own behaviour are separate).

**2. `teeth` row counts (exact; permanent and primary use the exact 32 and 20 values and cannot overlap)**
```sql
WITH s AS (
  SELECT ARRAY[
    11,12,13,14,15,16,17,18,
    21,22,23,24,25,26,27,28,
    31,32,33,34,35,36,37,38,
    41,42,43,44,45,46,47,48
  ]::int[] AS permanent_set,
         ARRAY[
    51,52,53,54,55,
    61,62,63,64,65,
    71,72,73,74,75,
    81,82,83,84,85
  ]::int[] AS primary_set
)
SELECT count(*)                                                              AS total_rows,
       count(*) FILTER (WHERE t.fdi_number IS NULL)                          AS null_fdi_rows,
       count(*) FILTER (WHERE t.fdi_number = ANY (s.permanent_set))          AS permanent_rows,
       count(*) FILTER (WHERE t.fdi_number = ANY (s.primary_set))            AS primary_rows,
       count(*) FILTER (WHERE t.fdi_number IS NOT NULL
                          AND NOT (t.fdi_number = ANY (s.permanent_set || s.primary_set))) AS unsupported_rows,
       count(*) - ( count(*) FILTER (WHERE t.fdi_number IS NULL)
                  + count(*) FILTER (WHERE t.fdi_number = ANY (s.permanent_set))
                  + count(*) FILTER (WHERE t.fdi_number = ANY (s.primary_set))
                  + count(*) FILTER (WHERE t.fdi_number IS NOT NULL
                                       AND NOT (t.fdi_number = ANY (s.permanent_set || s.primary_set))) ) AS unaccounted_rows   -- expect 0
  FROM public.teeth t CROSS JOIN s;
```
Expect `unsupported_rows = 0` and `null_fdi_rows = 0` before the migration can run. `primary_rows > 0` before CH-1A would be impossible under the old constraint; a non-zero value means the database differs from the baseline (investigate; do not proceed).

**3. Unsupported values grouped by FDI number (expect zero rows; the migration lists the same values when it refuses)**
```sql
SELECT t.fdi_number, count(*) AS row_count
  FROM public.teeth t
 WHERE t.fdi_number IS NOT NULL
   AND NOT (t.fdi_number = ANY (ARRAY[
    11,12,13,14,15,16,17,18,
    21,22,23,24,25,26,27,28,
    31,32,33,34,35,36,37,38,
    41,42,43,44,45,46,47,48,
    51,52,53,54,55,61,62,63,
    64,65,71,72,73,74,75,81,
    82,83,84,85
  ]::int[]))
 GROUP BY t.fdi_number
 ORDER BY t.fdi_number;
```

**4. Duplicate `(chart_id, fdi_number)` audit.** The unique constraint `UNIQUE (chart_id, fdi_number)` should make duplicates impossible, so zero is expected; this is a consistency audit of an assumption (a missing, disabled or differently defined constraint in production would show here), not evidence that duplicates exist.
```sql
SELECT count(*)                  AS duplicate_groups,
       coalesce(sum(d.n), 0)     AS rows_in_duplicate_groups
  FROM ( SELECT chart_id, fdi_number, count(*) AS n
           FROM public.teeth
          GROUP BY chart_id, fdi_number
         HAVING count(*) > 1 ) d;

SELECT chart_id, fdi_number, count(*) AS n          -- detail, at most 50 groups; chart ids only, no clinical content
  FROM public.teeth
 GROUP BY chart_id, fdi_number
HAVING count(*) > 1
 ORDER BY n DESC, chart_id, fdi_number
 LIMIT 50;
```

**5. `teeth` constraint inventory.** Classification uses `contype` (`p` primary key, `u` unique, `f` foreign key, `c` CHECK, `n` NOT NULL on PostgreSQL 18 only, `x` exclusion); NOT NULL is never reported as a CHECK because only `contype = 'c'` rows are CHECKs. PostgreSQL 16 does not list NOT NULL in `pg_constraint` [inferred; 18 behaviour reported].
```sql
SELECT c.conname, c.contype, c.convalidated AS validated, c.condeferrable AS deferrable, c.condeferred AS initially_deferred,
       pg_get_constraintdef(c.oid) AS definition,
       ( SELECT string_agg(a.attname, ',' ORDER BY k.ord)
           FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
           JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum ) AS columns
  FROM pg_constraint c
 WHERE c.conrelid = 'public.teeth'::regclass
 ORDER BY c.contype, c.conname;
```
Expected before the migration: exactly one `contype = 'c'` row on `fdi_number` whose definition is `CHECK (((fdi_number >= 11) AND (fdi_number <= 48)))` (any other count or text: stop; the migration refuses too).

**6. Foreign keys that reference `teeth` (lock-impact input)**
```sql
SELECT c.conname, c.conrelid::regclass AS referencing_table, pg_get_constraintdef(c.oid) AS definition, c.convalidated AS validated
  FROM pg_constraint c
 WHERE c.confrelid = 'public.teeth'::regclass AND c.contype = 'f'
 ORDER BY c.conrelid::regclass::text, c.conname;
```
Expected from the repository: one row, on `diagnoses` (`tooth_id`).

**7. `teeth` indexes**
```sql
SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'teeth' ORDER BY indexname;
```

**8. Size, estimated rows and activity.** `reltuples` and `pg_stat_user_tables` are ESTIMATES / cumulative counters since the statistics were last reset; the exact count is `total_rows` in query 2. `reltuples = -1` means the table has never been analysed.
```sql
SELECT c.reltuples::bigint AS estimated_rows_not_exact,
       pg_size_pretty(pg_relation_size(c.oid))       AS table_size,
       pg_size_pretty(pg_indexes_size(c.oid))        AS indexes_size,
       pg_size_pretty(pg_total_relation_size(c.oid)) AS total_size
  FROM pg_class c
 WHERE c.oid = 'public.teeth'::regclass;

SELECT s.n_live_tup AS estimated_live_rows, s.n_tup_ins, s.n_tup_upd, s.n_tup_del, s.seq_scan,
       s.last_analyze, s.last_autoanalyze, s.last_autovacuum,
       (SELECT stats_reset FROM pg_stat_database WHERE datname = current_database()) AS stats_reset_at
  FROM pg_stat_user_tables s
 WHERE s.schemaname = 'public' AND s.relname = 'teeth';
```

**9. `diagnoses` (separate from CH-1A: `diagnoses.tooth_fdi` is a different, unconstrained column that this migration neither changes nor validates; any value found here is an integrity observation for a separate work package)**
```sql
SELECT count(*)                                              AS total_diagnoses,
       count(*) FILTER (WHERE d.tooth_id IS NOT NULL)        AS with_tooth_id,
       count(*) FILTER (WHERE d.tooth_fdi IS NOT NULL)       AS with_tooth_fdi,
       count(*) FILTER (WHERE d.tooth_fdi IS NOT NULL
                          AND NOT (d.tooth_fdi = ANY (ARRAY[
    11,12,13,14,15,16,17,18,
    21,22,23,24,25,26,27,28,
    31,32,33,34,35,36,37,38,
    41,42,43,44,45,46,47,48,
    51,52,53,54,55,61,62,63,
    64,65,71,72,73,74,75,81,
    82,83,84,85
  ]::int[]))) AS tooth_fdi_not_in_supported_set,
       count(*) FILTER (WHERE d.tooth_id IS NOT NULL
                          AND NOT EXISTS (SELECT 1 FROM public.teeth t WHERE t.id = d.tooth_id)) AS orphan_tooth_id   -- expect 0 (foreign key)
  FROM public.diagnoses d;

SELECT d.tooth_fdi, count(*) AS row_count
  FROM public.diagnoses d
 WHERE d.tooth_fdi IS NOT NULL
   AND NOT (d.tooth_fdi = ANY (ARRAY[
    11,12,13,14,15,16,17,18,
    21,22,23,24,25,26,27,28,
    31,32,33,34,35,36,37,38,
    41,42,43,44,45,46,47,48,
    51,52,53,54,55,61,62,63,
    64,65,71,72,73,74,75,81,
    82,83,84,85
  ]::int[]))
 GROUP BY d.tooth_fdi
 ORDER BY d.tooth_fdi;
```

**10. Migration ledger.** `_prisma_migrations` is created by Prisma on the first `migrate deploy` / `migrate resolve` against a database; it is not in `database/schema.prisma`, and whether production has it is NOT VERIFIED (production baseline adoption has not occurred). Run the existence check first; run the ledger query only if it returns `true` (the second statement errors on a database without the table, which is harmless but would abort a scripted run).
```sql
SELECT to_regclass('public._prisma_migrations') IS NOT NULL AS ledger_exists;
```
Only if `ledger_exists` is true (the `logs` column is deliberately omitted, because it can contain error text):
```sql
SELECT migration_name, started_at, finished_at, rolled_back_at, applied_steps_count
  FROM public._prisma_migrations
 ORDER BY started_at, migration_name;
```
Interpret: every row of the earlier folders should be finished (`finished_at` not NULL, `rolled_back_at` NULL); a row with `finished_at` NULL and `rolled_back_at` NULL is a failed migration (stop; see "Prisma migration considerations"). If the table does not exist, the database has no Prisma history: baseline adoption must be decided first (production adoption blocker).

**11. Migration identity: `LOCK`, `ALTER TABLE` and ledger permissions (three separate requirements; query 1 covers `ALTER TABLE` ownership only).** Documented for PostgreSQL 16: `LOCK TABLE ... ACCESS EXCLUSIVE` needs the privilege for that mode, or table ownership, or superuser, and `UPDATE`, `DELETE` or `TRUNCATE` on the table permit any lock mode; it must run inside a transaction (the migration's `DO` statement is one). Holding `UPDATE`/`DELETE`/`TRUNCATE` therefore does NOT imply the right to `ALTER TABLE`, which needs ownership. The privileges Prisma 5.22.0 needed on `_prisma_migrations` and on schema `public` were observed on a disposable PostgreSQL 18.6 cluster (see "Role and Prisma runner evidence"); they are NOT VERIFIED for any other Prisma or PostgreSQL version or for production, and must be demonstrated by a non-production run with the intended migration identity. The query below only reports what the connected role currently holds.
```sql
SELECT has_table_privilege(current_user, 'public.teeth', 'UPDATE')   AS teeth_update,
       has_table_privilege(current_user, 'public.teeth', 'DELETE')   AS teeth_delete,
       has_table_privilege(current_user, 'public.teeth', 'TRUNCATE') AS teeth_truncate,   -- any of these three permits LOCK in any mode; none is evidence of ALTER TABLE rights
       has_schema_privilege(current_user, 'public', 'USAGE')  AS schema_usage,
       has_schema_privilege(current_user, 'public', 'CREATE') AS schema_create,           -- needed when Prisma must create the ledger (observed: Prisma 5.22.0, PostgreSQL 18.6)
       to_regclass('public._prisma_migrations') IS NOT NULL   AS ledger_exists,
       (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = to_regclass('public._prisma_migrations')) AS ledger_owner,
       has_table_privilege(current_user, to_regclass('public._prisma_migrations'), 'SELECT') AS ledger_select,
       has_table_privilege(current_user, to_regclass('public._prisma_migrations'), 'INSERT') AS ledger_insert,
       has_table_privilege(current_user, to_regclass('public._prisma_migrations'), 'UPDATE') AS ledger_update;
```
When the ledger does not exist, `to_regclass` returns NULL, so `ledger_owner` and the three `ledger_*` columns are NULL (the privilege-inquiry functions return NULL for a NULL argument; as observed on PostgreSQL 18.6 with synthetic roles) and the statement does not fail. Not executed on any real database; PostgreSQL 15 and 16 behaviour NOT VERIFIED.

## Prisma migration considerations
`prisma migrate deploy` applies pending folders in lexicographic order and does not re-apply finished ones; `migrate status` reports pending/failed state [reported, Prisma 5.22.0 on PG 18.6; the lifecycle and failure diagnostics also passed on PostgreSQL 16.16 in CI (checks P0-P8, Q1-Q4, R0-R2, run 48173869958); role and ledger-privilege behaviour on 16 NOT VERIFIED]. A failed deploy is recorded and blocks further deploys until a DBA runs `prisma migrate resolve --rolled-back 20261208120000_teeth_fdi_supported_set` (production-affecting, DBA procedure; never run by CI). Because the migration is atomic, a lock-timeout or legacy-row failure leaves `teeth` unchanged; confirm that in the catalog before resolving. If the constraint was applied but the ledger row is unfinished, do not guess: verify the constraint text and escalate (`--applied` versus `--rolled-back` is a DBA decision). Do not edit the migration after a deploy attempt without a DBA decision. How production tracks migrations is NOT VERIFIED.

**Migration runner and effective role.** Repository facts [repo]: Prisma 5.x (`^5.20.0` in `apps/api/package.json`); `database/schema.prisma` reads the connection from `env("DATABASE_URL")`; the API workspace script is `prisma migrate deploy --schema=../../database/schema.prisma`; the repository contains no `SET ROLE`, no role-setting connection option and no connection-pooler configuration. The production runner, its connection configuration and any pooler are NOT VERIFIED. The permission preflight (queries 1a-1c and 11) must be run with the same effective connection configuration (same login role, connection-string options and pooler path) as the actual deployment.

## Role and Prisma runner evidence (PostgreSQL 18.6 and Prisma 5.22.0 ONLY)
Source: two disposable-cluster work packages (WP-CH1A-DBA-07 and WP-CH1A-DBA-08) using synthetic roles, one scratch table shaped like `teeth` and a scratch Prisma project; no real database was used. **This is PostgreSQL 18.6 evidence. It is not PostgreSQL 15 or 16 verification.**

Observed (each point was executed, not taken from documentation):
1. A role that directly owns the table can `ALTER TABLE` and take `LOCK TABLE ... ACCESS EXCLUSIVE`.
2. A member that inherits the owner's privileges (`INHERIT TRUE`) can `ALTER TABLE` and `LOCK` without `SET ROLE`; `pg_has_role(..., 'USAGE')` was true, direct ownership false. A chain with `INHERIT` missing on any hop does not inherit (`USAGE` false); `SET ROLE` through a chain needs `SET` on every hop.
3. A member with `INHERIT FALSE, SET TRUE` cannot `ALTER TABLE` or `LOCK` (SQLSTATE 42501: "must be owner of table" and "permission denied for table") until the session runs `SET ROLE <owner>`; after it, both succeed. A member with neither option cannot `SET ROLE` (42501).
4. `LOCK TABLE ... ACCESS EXCLUSIVE` permission is independent of the `ALTER TABLE` ownership requirement: a role holding only `UPDATE`, `DELETE` and `TRUNCATE` on the table could `LOCK` but could not `ALTER` (42501).
5. Prisma 5.22.0 connects as the supplied login and does not itself issue `SET ROLE`: inside migrations `session_user` and `current_user` were both the login role.
6. Prisma honours the connection option `options=-c role=owner_r`: a probe migration recorded `session_user = login_d`, `current_user = owner_r`, `current_setting('role') = owner_r`; the migration and the ledger operations then ran as the owner role (an `ALTER TABLE` that fails without the option succeeded with it). The login in that test held `SET` on the owner role.
7. Ledger privileges apply to the effective role: `SELECT`, `INSERT` and `UPDATE` on `_prisma_migrations` were required; removing `UPDATE` or `INSERT` failed the deploy ("permission denied for table _prisma_migrations"); `DELETE` was not needed. With the role option, granting the ledger only to the login (not the owner role) failed before any migration ran, and granting it only to the owner role succeeded.
8. Schema `CREATE` on `public` was needed only when Prisma had to create the ledger (empty database): with it the ledger was created and owned by the runner; without it the deploy failed ("permission denied for schema public"). When the ledger already existed, schema `CREATE` was not needed. A non-empty database with no ledger is refused by Prisma (`P3005`).
9. A statement failing inside a migration leaves a ledger row that is started but not finished (`finished_at` NULL, `applied_steps_count` 0); a later `migrate deploy` then fails with `P3009`, and `migrate status` prints both `migrate resolve --rolled-back` and `--applied` hints. A ledger-permission failure before the first migration leaves no ledger row and no failed state.
10. Recovery from a failed migration therefore requires controlled DBA review (see "Prisma migration considerations"); no `migrate resolve` command was run in any test.

Correction of an earlier finding: a Prisma `LOCK` failure for a role with only `UPDATE`/`DELETE`/`TRUNCATE` was first reported as a discrepancy between psql and Prisma. It was caused by missing grants in the separate Prisma test database. With identical grants, psql in an explicit transaction, psql in a `DO` block and Prisma (minimal one-migration project) all succeeded, and without the grants all failed with 42501. Neither Prisma nor `DO`-block execution differs from psql here.

Limitations (not tested): PostgreSQL 15 runtime; PostgreSQL 16 role and `SET` option semantics (the CI run used a superuser service role; those semantics are evidenced only on 18.6); other PostgreSQL 16 minor versions (only 16.16 ran); production data volume and lock duration; any connection pooler (startup options are often restricted by poolers); other Prisma versions; the role option when the login lacks `SET` on the target role; the production migration runner, connection configuration and role setup (NOT VERIFIED). Any decision to rely on the role option is a DBA and security decision.

## PostgreSQL version verification status
PostgreSQL 18.6 (disposable): reported PASS in the original working tree for the migration, rollback, Prisma 5.22.0 scratch-project rehearsals and repository harness. **PostgreSQL 16.16 compatibility: PASS - GitHub Actions run 48173869958, commit 6f059ed. All 56 compatibility assertions and 17 self-test checks passed.** Scope: forward migration and rollback; the exact 52-value FDI constraint (probe -1..100); legacy-data rejection; lock timeout (55P03) and fail-closed refusals; Prisma 5.22 migration lifecycle and failure diagnostics; disposable-database cleanup (5 databases dropped after identity verification); evidence artifact `ch1a-pg16-evidence`. The job used the floating `postgres:16` tag, a superuser service role, synthetic data and no pooler. NOT covered: PostgreSQL 15 runtime; other PostgreSQL 16 minor versions; the production migration role (this run is superuser-based); pooler compatibility; production data volume and lock duration. **CI success is not DBA approval and does not authorise production adoption or execution; all production blockers below remain open.** Production PostgreSQL version and minor: NOT VERIFIED; whether 16 is the required baseline, and which minor is approved, are DBA decisions.

## Production adoption blockers (all NOT VERIFIED; production execution not authorised)
Production PostgreSQL version and minor version; `teeth` table size and row count; legacy FDI values (query 3); duplicate/NULL audit (queries 2 and 4); effect on diagnosis and chart workflows (lock-wait data, maintenance window); migration role, ownership and permissions; `_prisma_migrations` state, baseline adoption and the status of each earlier dated folder; backup completed, integrity-checked and restore tested; five-second lock policy and the need for a statement-duration bound; monitoring and an abort procedure with a named decision owner; schema equivalence evidence; deployment owner and approval. CH-1 must stay unpushed until this migration is deployed and verified.

## DBA review requirements (pending, not performed)
Confirm the constraint-discovery predicate and definition comparison; the 5 s lock timeout, the absence of a statement timeout and any maintenance window; plain ADD CONSTRAINT versus NOT VALID/VALIDATE for the real table size and the referencing-table lock effect on `diagnoses`; the fail-closed (non-idempotent) policy; rollback policy (pre-adoption only, application compatibility) and forward-fix as the post-adoption strategy; PostgreSQL 16 and production-version behaviour; the failed-Prisma-migration recovery procedure; the preflight SQL above (it has not been run anywhere).

## Not covered
`database/setup.sql` does not include this folder (existing `setup.sql` omissions are a separate workstream); `ehr_schema.sql` and the baseline are intentionally unchanged; `diagnoses.tooth_fdi` has no CHECK (separate work package).
