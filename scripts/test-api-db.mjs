#!/usr/bin/env node
/**
 * npm run test:api:db  -  reproducible DB-backed API tests on a DISPOSABLE PostgreSQL database (Continuous Testing, phase 0).
 *
 *   1. creates ONE uniquely named database  dentalease_disposable_it_<timestamp>_<random>  on 127.0.0.1:55432 (the port is fixed here and
 *      cannot be overridden; 5432 is never contacted) and stamps it with a per-invocation marker (COMMENT ON DATABASE);
 *   2. verifies the identity FROM THE SERVER (current_database(), inet_server_port(), the marker) before doing anything else;
 *   3. replays database/migrations/<dated folder>/migration.sql in folder-name order (ON_ERROR_STOP) and checks the result;
 *   4. runs the API *.int.spec.ts specs with TEST_DATABASE_URL (jest --runInBand, so specs sharing one database never interleave);
 *   5. prints passed / failed / skipped / blocked, separating KNOWN failures from new ones;
 *   6. drops ONLY the database created by this invocation, after re-verifying name + marker. If that cannot be verified the database is
 *      PRESERVED and its name is printed.
 *
 * Credentials are read from the environment (TEST_DB_USER / TEST_DB_PASS) or the git-ignored local-secrets/local-dev.env
 * (DB_USER / DB_PASS). They are never printed and the repository .env is never read.
 *
 * Usage:  npm run test:api:db [-- --keep] [-- --strict] [-- --all] [-- <jest path patterns / args>]
 *   --keep    do not drop the database (its name is printed)         --strict  known failures also fail the run
 *   --all     run every API spec (unit + integration), not only *.int.spec.ts
 * Exit codes: 0 ok (known failures only is still 0 unless --strict), 1 new test failures, 2 blocked (setup failed or a suite could not run),
 *             3 database preserved because cleanup could not be verified (also set when tests failed).
 */
import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const API = join(ROOT, 'apps', 'api');
const HOST = '127.0.0.1';
const PORT = '55432';                                   // fixed: never configurable, never 5432
const PREFIX = 'dentalease_disposable_it_';
const KNOWN = {                                          // failures already recorded in docs/PROJECT_FEATURE_STATUS.md; reported separately
  'reminder-dedupe.int.spec.ts': 'check constraint appt_time_order (appears only with TEST_DATABASE_URL set); unrelated, recorded',
  'patients-rbac.http.spec.ts': 'intermittent failure recorded earlier (not a DB-backed spec)',
};

const argv = process.argv.slice(2);
const flag = (f) => { const i = argv.indexOf(f); if (i >= 0) { argv.splice(i, 1); return true; } return false; };
const KEEP = flag('--keep'); const STRICT = flag('--strict'); const ALL = flag('--all');
const jestArgs = argv.filter((a) => a !== '--');

const out = (s = '') => process.stdout.write(s + '\n');
const redact = (s) => String(s).replace(/postgres(?:ql)?:\/\/\S+/gi, '<url>');
const hr = '-'.repeat(78);

// ---------------------------------------------------------------------------------------------------------------- credentials
function readCreds() {
  let user = process.env.TEST_DB_USER; let pass = process.env.TEST_DB_PASS;
  if (!user || pass === undefined) {
    const f = join(ROOT, 'local-secrets', 'local-dev.env');
    if (existsSync(f)) {
      const kv = {};
      for (const line of readFileSync(f, 'utf8').split(/\r?\n/)) { const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line); if (m) kv[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2'); }
      user = user || kv.DB_USER; pass = pass ?? kv.DB_PASS;
    }
  }
  if (!user || pass === undefined) return null;
  return { user, pass };
}

// ---------------------------------------------------------------------------------------------------------------------- psql
function findPsql() {
  const cands = [process.env.PSQL, 'psql', 'C:/Program Files/PostgreSQL/18/bin/psql.exe', 'C:/Program Files/PostgreSQL/17/bin/psql.exe', 'C:/Program Files/PostgreSQL/16/bin/psql.exe'].filter(Boolean);
  for (const c of cands) { const r = spawnSync(c, ['--version'], { encoding: 'utf8' }); if (r.status === 0) return c; }
  return null;
}
let PSQL; let CREDS;
function psql(db, args, { file } = {}) {
  const base = ['-w', '-X', '-h', HOST, '-p', PORT, '-U', CREDS.user, '-d', db, '-v', 'ON_ERROR_STOP=1', '-q', '-At'];
  const r = spawnSync(PSQL, file ? [...base, '-f', file] : [...base, ...args], {
    encoding: 'utf8', env: { ...process.env, PGPASSWORD: CREDS.pass, PGCONNECT_TIMEOUT: '10' }, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024,
  });
  return { ok: r.status === 0, out: (r.stdout || '').trim(), err: redact((r.stderr || '').trim()) };
}
const sql = (db, text) => psql(db, ['-c', text]);

// ----------------------------------------------------------------------------------------------------------------------- state
const stampNow = new Date().toISOString().replace(/[-:]/g, '').replace('T', '_').slice(0, 15);   // YYYYMMDD_HHMMSS (UTC)
const NAME = `${PREFIX}${stampNow}_${randomBytes(3).toString('hex')}`;
const MARKER = `dentalease-test-api-db:${randomUUID()}`;
let created = false; let cleaned = false; let preserved = false; let exitCode = 0;

function cleanup() {
  if (cleaned || !created) return;
  cleaned = true;
  if (KEEP) { preserved = true; out(`DATABASE PRESERVED (--keep): ${NAME}  (drop it yourself when done; marker ${MARKER.slice(-8)})`); return; }
  // 1. identity: the name is the one we generated AND the server-side marker is the one we stamped
  const ownName = NAME.startsWith(PREFIX) && /^[a-z0-9_]+$/.test(NAME);
  const q = sql('postgres', `select current_setting('port'), coalesce(shobj_description(d.oid,'pg_database'),'') from pg_database d where d.datname='${NAME}'`);
  const [port, marker] = q.ok ? q.out.split('|') : ['', ''];
  if (!ownName || !q.ok || port !== PORT || marker !== MARKER) {
    preserved = true; exitCode = exitCode || 3;
    out(`CLEANUP NOT VERIFIED: could not confirm that ${NAME} is the database created by this run (${q.ok ? 'marker/port mismatch' : 'server check failed: ' + q.err.slice(0, 160)}). DATABASE PRESERVED, nothing was dropped.`);
    return;
  }
  // 2. drop exactly that database, then verify it is gone
  const drop = sql('postgres', `drop database "${NAME}" with (force)`);
  const gone = sql('postgres', `select count(*) from pg_database where datname='${NAME}'`);
  if (drop.ok && gone.ok && gone.out === '0') out(`Cleanup: dropped ${NAME} (identity and marker verified first); verified gone.`);
  else { preserved = true; exitCode = exitCode || 3; out(`CLEANUP FAILED for ${NAME}: ${drop.err.slice(0, 200) || 'still present'}. DATABASE PRESERVED.`); }
}
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { out(`\n${sig}: stopping and cleaning up...`); cleanup(); process.exit(exitCode || 130); });

function blocked(why) { out(`\nBLOCKED: ${why}`); exitCode = 2; cleanup(); finish(); }
function finish() { out(hr); out(preserved ? 'Result: database PRESERVED (see above).' : created ? 'Result: disposable database removed.' : 'Result: no database was created.'); process.exit(exitCode); }

// ------------------------------------------------------------------------------------------------------------------------ main
out(hr); out('DentalEase API DB-backed tests (disposable PostgreSQL)'); out(hr);
PSQL = findPsql(); if (!PSQL) { blocked('psql was not found (set PSQL=<path to psql>).'); }
CREDS = readCreds(); if (!CREDS) { blocked('database credentials not found: set TEST_DB_USER/TEST_DB_PASS or provide local-secrets/local-dev.env (DB_USER/DB_PASS).'); }

// 1. create + stamp
const create = sql('postgres', `create database "${NAME}"`);
if (!create.ok) blocked(`could not create the database on ${HOST}:${PORT} (is the disposable cluster running?): ${create.err.slice(0, 200)}`);
created = true;
const stamp = sql('postgres', `comment on database "${NAME}" is '${MARKER}'`);
if (!stamp.ok) blocked(`could not stamp the new database: ${stamp.err.slice(0, 200)}`);

// 2. identity from the server
const id = psql(NAME, ['-c', `select current_database() || '|' || inet_server_port() || '|' || coalesce(shobj_description((select oid from pg_database where datname=current_database()),'pg_database'),'')`]);
const [idDb, idPort, idMarker] = id.ok ? id.out.split('|') : [];
if (!id.ok || idDb !== NAME || idPort !== PORT || idMarker !== MARKER) blocked(`database identity check failed (${id.ok ? `db=${idDb} port=${idPort}` : id.err.slice(0, 160)}); refusing to continue.`);
out(`Database : ${NAME}`); out(`Server   : ${HOST}:${idPort} (identity + marker verified from the server)`);

// 3. migrations
const migDir = join(ROOT, 'database', 'migrations');
const folders = readdirSync(migDir, { withFileTypes: true }).filter((e) => e.isDirectory() && existsSync(join(migDir, e.name, 'migration.sql'))).map((e) => e.name).sort();
if (!folders.length) blocked('no database/migrations/*/migration.sql found.');
for (const f of folders) {
  const r = psql(NAME, [], { file: join(migDir, f, 'migration.sql') });
  if (!r.ok) blocked(`migration ${f} failed: ${r.err.slice(0, 300)}`);
  out(`Migration: ${f}  applied`);
}
const tables = sql(NAME, `select count(*) from information_schema.tables where table_schema='public' and table_type='BASE TABLE'`);
const trigger = sql(NAME, `select count(*) from pg_trigger where tgname='trg_payments_sync_invoice'`);
if (!tables.ok || Number(tables.out) < 30) blocked(`schema check failed after replay (public tables: ${tables.out || 'unknown'}).`);
const ledgerMode = trigger.ok && trigger.out === '0' ? 'migrated' : 'baseline';
out(`Schema   : ${tables.out} public tables, ${folders.length} migration folder(s); billing-ledger mode = ${ledgerMode}`);

// 4. jest
const url = `postgresql://${encodeURIComponent(CREDS.user)}:${encodeURIComponent(CREDS.pass)}@${HOST}:${PORT}/${NAME}`;
const require_ = createRequire(join(API, 'package.json'));
let jestBin; try { jestBin = require_.resolve('jest/bin/jest'); } catch { blocked('jest is not installed (run npm install).'); }
const jsonFile = join(tmpdir(), `dentalease-it-${randomBytes(4).toString('hex')}.json`);
const logFile = join(tmpdir(), `dentalease-it-${randomBytes(4).toString('hex')}.log`);
const patterns = jestArgs.length ? jestArgs : (ALL ? [] : ['\\.int\\.spec\\.ts$']);
out(`Jest     : ${ALL ? 'all specs' : jestArgs.length ? 'custom: ' + jestArgs.join(' ') : '*.int.spec.ts'} (--runInBand)`); out('Running... (full jest log: ' + logFile + ')');
const t0 = Date.now();
const run = spawnSync(process.execPath, [jestBin, '--runInBand', '--json', `--outputFile=${jsonFile}`, ...patterns], {
  cwd: API, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024,
  env: { ...process.env, TEST_DATABASE_URL: url, LEDGER_TEST_MODE: ledgerMode, CI: '1' },
});
try { writeFileSync(logFile, redact((run.stdout || '') + String.fromCharCode(10) + (run.stderr || ''))); } catch { /* ignore */ }

// 5. report
let report = null; try { report = JSON.parse(readFileSync(jsonFile, 'utf8')); } catch { /* handled below */ }
try { rmSync(jsonFile, { force: true }); } catch { /* ignore */ }
out(hr);
if (!report) { out(redact(((run.stderr || '') + (run.stdout || '')).split('\n').slice(-25).join('\n'))); blocked('jest produced no result file (it did not run to completion).'); }
else {
  const rel = (p) => p.replace(/\\/g, '/').replace(/^.*\/apps\/api\/src\//, '');
  const base = (p) => rel(p).split('/').pop();
  const suites = report.testResults.map((s) => {
    const tests = s.assertionResults || [];
    const failedTests = tests.filter((t) => t.status === 'failed');
    const passed = tests.filter((t) => t.status === 'passed').length;
    const skipped = tests.filter((t) => t.status === 'pending' || t.status === 'skipped' || t.status === 'todo' || t.status === 'disabled').length;
    const ranNothing = tests.length === 0;
    let kind;
    if (s.status === 'failed' && ranNothing) kind = 'blocked';                      // "Test suite failed to run" (syntax/import/DI/setup error)
    else if (failedTests.length) kind = 'failed';
    else if (passed === 0 && skipped > 0) kind = 'skipped';
    else kind = 'passed';
    return { file: rel(s.name), name: base(s.name), kind, passed, skipped, failed: failedTests.length, failedTests, message: s.message || '' };
  });
  const by = (k) => suites.filter((s) => s.kind === k);
  const sum = (f) => suites.reduce((a, s) => a + s[f], 0);
  out(`Suites : ${by('passed').length} passed | ${by('failed').length} failed | ${by('skipped').length} skipped (all tests skipped) | ${by('blocked').length} blocked (could not run)   [${suites.length} total]`);
  out(`Tests  : ${sum('passed')} passed | ${sum('failed')} failed | ${sum('skipped')} skipped   [${((Date.now() - t0) / 1000).toFixed(0)} s]`);
  const dbSuites = suites.filter((s) => /\.int\.spec\.ts$/.test(s.name));
  out(`DB-backed specs: ${dbSuites.filter((s) => s.kind === 'passed').length}/${dbSuites.length} passed; still skipped: ${dbSuites.filter((s) => s.kind === 'skipped').map((s) => s.name).join(', ') || 'none'}`);
  const allSkipped = by('skipped');
  if (allSkipped.length) out(`Skipped suites: ${allSkipped.map((s) => s.name).join(', ')}`);
  const partly = suites.filter((s) => s.kind === 'passed' && s.skipped > 0);
  if (partly.length) out(`Partly skipped (mode/permission gated): ${partly.map((s) => `${s.name} (${s.skipped})`).join(', ')}`);

  const isKnown = (s) => Object.keys(KNOWN).some((k) => s.name === k);
  const failing = [...by('failed'), ...by('blocked')];
  const newFail = failing.filter((s) => !isKnown(s)); const knownFail = failing.filter(isKnown);
  const detail = (s) => {
    out(`  - ${s.file}  [${s.kind}]`);
    if (s.kind === 'blocked') out('      ' + redact(s.message.split('\n').filter(Boolean).slice(0, 6).join('\n      ')));
    for (const t of s.failedTests.slice(0, 8)) out(`      x ${t.fullName || t.title}\n        ${redact((t.failureMessages?.[0] || '').split('\n').slice(0, 4).join('\n        '))}`);
    if (s.failedTests.length > 8) out(`      ... ${s.failedTests.length - 8} more failed test(s)`);
  };
  if (newFail.length) { out(hr); out('NEW FAILURES / BLOCKED SUITES:'); newFail.forEach(detail); }
  if (knownFail.length) { out(hr); out('KNOWN FAILURES (already recorded; reported separately):'); knownFail.forEach((s) => { detail(s); out(`      known: ${KNOWN[s.name]}`); }); }
  const blockedNew = newFail.some((s) => s.kind === 'blocked');
  if (blockedNew) exitCode = 2; else if (newFail.length || (STRICT && knownFail.length)) exitCode = 1;
  out(hr);
  out(exitCode === 0 ? (knownFail.length ? 'Verdict: PASS with known failures (see above).' : 'Verdict: PASS') : exitCode === 2 ? 'Verdict: BLOCKED (a suite could not run).' : 'Verdict: FAIL');
}

// 6. cleanup (only our database, after identity + marker verification)
cleanup();
finish();
