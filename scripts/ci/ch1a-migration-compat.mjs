#!/usr/bin/env node
/**
 * CH-1A migration compatibility checks (WP-PG16-CI-02). Runs in CI against the job-local PostgreSQL service container; ADDITIVE to
 * `npm run test:api:db` (it does not replace or alter any existing database suite).
 *
 *   1. SQL scenarios (psql, one disposable database each): normal apply, legacy-row failure, lock timeout, fail-closed states,
 *      rollback (permitted / refused / modified constraint / data preserved), re-application, 52-value probe.
 *   2. Prisma scenarios (Prisma CLI 5.22 on an ISOLATED scratch COPY of schema + migrations, separate databases): discovery, deploy, status,
 *      repeat deploy, failure diagnostics (legacy row, lock timeout), failed-migration state and recovery text. `migrate resolve` is NEVER run.
 *
 * Safety (every rule is enforced in code):
 *   - credentials ONLY from TEST_DB_USER / TEST_DB_PASS; never reads local-secrets/*, never reads .env, no fallback;
 *   - refuses to run unless GITHUB_ACTIONS=true, or CH1A_COMPAT_LOCAL=1 is set explicitly;
 *   - host 127.0.0.1 and port 55432 are constants (never configurable); port 5432 is refused;
 *   - every database is created by this script, marked (COMMENT ON DATABASE), and its identity (name, port, marker) is verified FROM THE SERVER
 *     before use and again before it is dropped; nothing else is ever dropped;
 *   - Prisma runs with cwd = a fresh scratch directory that has no .env, DATABASE_URL only in the child environment, never printed.
 * Output: <EVIDENCE_DIR>/ch1a-compat-results.json, ch1a-compat.log, pg-version.json (no credentials, no connection strings).
 * Exit: 0 only if every check passed and exactly EXPECTED_CHECKS ran; 1 otherwise (no skips exist); 2 refused/setup failure.
 * `--self-test`: pure checks only (no database, no network): supported-set derivation, migration/rollback text, guard refusals.
 */
import { spawnSync, spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const HOST = '127.0.0.1';
const PORT = '55432';                       // fixed: never configurable, never 5432
const PREFIX = 'dentalease_disposable_it_ch1a_';
const MIG_DIR = join(ROOT, 'database', 'migrations');
const CH1A = '20261208120000_teeth_fdi_supported_set';
const EXPECTED_CHECKS = 56;                 // cross-checked against EXPECTED_IDS (and against the source in --self-test); both must change together
// Manifest of check ids: the run must execute exactly these (each once). Detects a vanished, renamed, duplicated or extra check, not only a count change.
export const EXPECTED_IDS = ['V0', 'V1', 'V2', 'A1', 'B1', 'B2', 'B3', 'C0', 'C1', 'C2', 'C3', 'A2', 'A3', 'A4', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'F1',
  'E1', 'E2', 'E3', 'E4', 'E5', 'E6', 'F2', 'F3', 'G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'H1', 'H2', 'H3', 'H4',
  'P0', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'Q1', 'Q2', 'Q3', 'Q4', 'R0', 'R1', 'R2'];
const EXPECT_MAJOR = Number(process.env.EXPECT_PG_MAJOR || 16);
const SELF_TEST = process.argv.includes('--self-test');

// ---------------------------------------------------------------------------------------------------------------- pure helpers
/** The 52 supported FDI numbers derived from the dentition RULE (not copied from the application or the migration). */
export function deriveSupported() {
  const out = [];
  for (const q of [1, 2, 3, 4]) for (let t = 1; t <= 8; t++) out.push(q * 10 + t);   // permanent: quadrants 1-4, positions 1-8
  for (const q of [5, 6, 7, 8]) for (let t = 1; t <= 5; t++) out.push(q * 10 + t);   // primary: quadrants 5-8, positions 1-5
  return out;
}
export function parseArrayLiteral(sqlText) {
  const m = /ARRAY\[([\d,\s]+)\]/.exec(sqlText);
  return m ? m[1].split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n)) : [];
}
export function guard(env, hostArg = HOST, portArg = PORT) {
  const why = [];
  if (!(env.GITHUB_ACTIONS === 'true' || env.CH1A_COMPAT_LOCAL === '1')) why.push('not running in GitHub Actions and CH1A_COMPAT_LOCAL=1 is not set');
  if (!env.TEST_DB_USER || env.TEST_DB_PASS === undefined || env.TEST_DB_PASS === '') why.push('TEST_DB_USER / TEST_DB_PASS are not set');
  if (hostArg !== '127.0.0.1') why.push('host is not 127.0.0.1');
  if (portArg === '5432') why.push('port 5432 is refused');
  if (portArg !== '55432') why.push('port is not 55432');
  return why;
}
const redactWith = (secret) => (s) => { let t = String(s); if (secret) for (const v of new Set([secret, encodeURIComponent(secret)])) t = t.split(v).join('<pw>'); return t.replace(/postgres(?:ql)?:\/\/\S+/gi, '<url>'); };
const supportedSql = (list) => list.join(',');

if (SELF_TEST) {
  const results = [];
  const t = (id, ok) => { results.push([id, ok]); console.log(`${ok ? 'PASS' : 'FAIL'}  ${id}`); };
  const derived = deriveSupported();
  const mig = readFileSync(join(MIG_DIR, CH1A, 'migration.sql'), 'utf8');
  const rb = readFileSync(join(MIG_DIR, CH1A, 'rollback.sql'), 'utf8');
  t('derived set has 52 values (32 permanent + 20 primary)', derived.length === 52 && derived.filter((n) => n < 51).length === 32 && new Set(derived).size === 52);
  t('migration.sql ARRAY literal equals the rule-derived set', JSON.stringify(parseArrayLiteral(mig)) === JSON.stringify(derived));
  t('migration has no explicit BEGIN/COMMIT (Prisma diagnostics stay visible)', !/^\s*(BEGIN|COMMIT)\s*;/mi.test(mig) && !/^\s*(BEGIN|COMMIT)\s*;/mi.test(rb));
  t('migration sets lock_timeout 5s transaction-locally', /set_config\('lock_timeout',\s*'5s',\s*true\)/.test(mig) && /set_config\('lock_timeout',\s*'5s',\s*true\)/.test(rb));
  t('migration refuses an existing replacement constraint', /already exists/.test(mig));
  t('guard refuses outside CI without explicit opt-in', guard({ TEST_DB_USER: 'u', TEST_DB_PASS: 'p' }).length > 0);
  t('guard refuses missing credentials', guard({ GITHUB_ACTIONS: 'true' }).length > 0);
  t('guard refuses port 5432 and any non-55432 port', guard({ GITHUB_ACTIONS: 'true', TEST_DB_USER: 'u', TEST_DB_PASS: 'p' }, '127.0.0.1', '5432').length >= 2 && guard({ GITHUB_ACTIONS: 'true', TEST_DB_USER: 'u', TEST_DB_PASS: 'p' }, '127.0.0.1', '5433').length > 0);
  t('guard refuses a non-local host', guard({ GITHUB_ACTIONS: 'true', TEST_DB_USER: 'u', TEST_DB_PASS: 'p' }, 'db.example.com').length > 0);
  t('guard accepts CI with synthetic credentials on 127.0.0.1:55432', guard({ GITHUB_ACTIONS: 'true', TEST_DB_USER: 'u', TEST_DB_PASS: 'p' }).length === 0);
  t('redaction removes the password and connection strings', redactWith('s3cret')('x s3cret postgresql://u:s3cret@h/db y') === 'x <pw> <url> y');
  const code = readFileSync(fileURLToPath(import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').split(String.fromCharCode(10)).filter((l) => !/^\s*\/\//.test(l));
  const reads = code.filter((l) => /readFileSync\(/.test(l));
  t('every readFileSync call reads only this script or a migration file (no secrets/.env reads)', reads.length > 0 && reads.every((l) => /(MIG_DIR|import\.meta\.url)/.test(l)));
  t('credentials come only from TEST_DB_USER / TEST_DB_PASS', !code.some((l) => /process\.env\.(DB_USER|DB_PASS|DATABASE_URL|PGPASSWORD)/.test(l)));
  t('EXPECTED_CHECKS equals the manifest size and the manifest has no duplicates', EXPECTED_IDS.length === EXPECTED_CHECKS && new Set(EXPECTED_IDS).size === EXPECTED_IDS.length);
  const src = code.join(String.fromCharCode(10));
  const inSource = new Set([...src.matchAll(/\bcheck\(\s*[`']([A-Z]\d+)\b/g)].map((m) => m[1]).concat([...src.matchAll(/\[\s*'([GH]\d)\s/g)].map((m) => m[1])));
  t('every manifest id is implemented in the source and no unlisted check exists', EXPECTED_IDS.every((i) => inSource.has(i)) && [...inSource].every((i) => EXPECTED_IDS.includes(i)));
  t('migrate resolve is never invoked', !/\[\s*'migrate'\s*,\s*'resolve'/.test(src) && !/prisma\([^)]*'resolve'/.test(src));
  t('every external process call has a timeout', (src.match(/spawnSync\(/g) || []).length === 3 && (src.match(/timeout: \d+/g) || []).length === 2);   // the --version probe is the third, trivial call
  const bad = results.filter(([, ok]) => !ok).length;
  console.log(`SELF-TEST: ${results.length - bad}/${results.length} passed`);
  process.exit(bad ? 1 : 0);
}

// ---------------------------------------------------------------------------------------------------------------------- setup
const refusal = guard(process.env);
if (refusal.length) { console.error('REFUSED: ' + refusal.join('; ')); process.exit(2); }
const USER = process.env.TEST_DB_USER; const PASS = process.env.TEST_DB_PASS;
const redact = redactWith(PASS);
const EVIDENCE = resolve(process.env.EVIDENCE_DIR || join(tmpdir(), 'ch1a-evidence'));
mkdirSync(EVIDENCE, { recursive: true });
const LOG = []; const log = (s = '') => { const line = redact(s); LOG.push(line); console.log(line); };
const results = [];

const PSQL = process.env.PSQL || 'psql';
if (spawnSync(PSQL, ['--version']).status !== 0) { console.error('REFUSED: psql not found'); process.exit(2); }
const baseEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^PG/i.test(k)));   // no inherited PGHOST/PGOPTIONS/PGSERVICE etc.
const penv = { ...baseEnv, PGPASSWORD: PASS, PGCONNECT_TIMEOUT: '10' };
function psql(db, args, { file, app } = {}) {
  const base = ['-w', '-X', '-h', HOST, '-p', PORT, '-U', USER, '-d', db, '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose', '-q', '-At'];
  const r = spawnSync(PSQL, file ? [...base, '-f', file] : [...base, ...args], { encoding: 'utf8', env: app ? { ...penv, PGAPPNAME: app } : penv, maxBuffer: 64 * 1024 * 1024, timeout: 120000 });
  return { ok: r.status === 0, out: (r.stdout || '').trim(), err: redact((r.stderr || '').trim()) };
}
const q = (db, text) => psql(db, ['-c', text]);
const one = (db, text) => q(db, text).out;

// ------------------------------------------------------------------------------------------------------------ disposable databases
const created = [];
const holders = [];   // lock-holder child processes; always killed in cleanup
const startHolder = (db, sql) => { const h = spawn(PSQL, ['-w', '-X', '-h', HOST, '-p', PORT, '-U', USER, '-d', db, '-q', '-At', '-c', sql], { env: { ...penv, PGAPPNAME: 'ch1a-holder' }, stdio: 'ignore' }); holders.push(h); return h; };
function mkdb(tag) {
  const name = `${PREFIX}${tag}_${randomBytes(3).toString('hex')}`; const marker = `ch1a-compat:${randomUUID()}`;
  if (!/^[a-z0-9_]+$/.test(name) || !name.startsWith(PREFIX)) throw new Error('unsafe database name');
  const c = q('postgres', `create database "${name}"`); if (!c.ok) throw new Error('could not create database: ' + c.err.slice(0, 200));
  created.push({ name, marker });
  if (!q('postgres', `comment on database "${name}" is '${marker}'`).ok) throw new Error('could not mark database');
  const id = one(name, `select current_database()||'|'||inet_server_port()||'|'||coalesce(shobj_description((select oid from pg_database where datname=current_database()),'pg_database'),'')`).split('|');
  if (id[0] !== name || id[1] !== PORT || id[2] !== marker) throw new Error('database identity check failed');
  return name;
}
function dropAll() {
  for (const { name, marker } of created) {
    const m = one('postgres', `select coalesce(shobj_description(oid,'pg_database'),'')||'|'||current_setting('port') from pg_database where datname='${name}'`).split('|');
    if (name.startsWith(PREFIX) && m[0] === marker && m[1] === PORT) log(`cleanup ${name}: ${q('postgres', `drop database "${name}" with (force)`).ok ? 'dropped' : 'DROP FAILED'}`);
    else log(`cleanup ${name}: identity not verified, PRESERVED`);
  }
}
const folders = readdirSync(MIG_DIR, { withFileTypes: true }).filter((e) => e.isDirectory() && existsSync(join(MIG_DIR, e.name, 'migration.sql'))).map((e) => e.name).sort();
const CH1A_IDX = folders.indexOf(CH1A);
const BEFORE = folders.slice(0, Math.max(CH1A_IDX, 0));   // migrations that sort before CH-1A (chronological)
const AFTER = folders.slice(CH1A_IDX + 1);                // migrations that sort after CH-1A; applied only AFTER it, never before
const replay = (db, list) => { for (const f of list) { const r = psql(db, [], { file: join(MIG_DIR, f, 'migration.sql') }); if (!r.ok) throw new Error(`replay ${f} failed: ${r.err.slice(0, 200)}`); } };
const applyM = (db) => psql(db, [], { file: join(MIG_DIR, CH1A, 'migration.sql') });
const applyR = (db) => psql(db, [], { file: join(MIG_DIR, CH1A, 'rollback.sql') });
const SUPPORTED = deriveSupported();
const FDI_CHECKS = (db) => one(db, `select coalesce(string_agg(conname||':'||pg_get_constraintdef(oid), ';' order by conname),'') from pg_constraint where conrelid='public.teeth'::regclass and contype='c'`);
const SHAPE = (db) => one(db, `select (select coalesce(string_agg(conname||':'||pg_get_constraintdef(oid), ';' order by conname),'') from pg_constraint where conrelid='public.teeth'::regclass)||' | idx='||(select coalesce(string_agg(indexname, ',' order by indexname),'') from pg_indexes where tablename='teeth')||' | cols='||(select string_agg(column_name||':'||data_type, ',' order by ordinal_position) from information_schema.columns where table_name='teeth')`);
const stripFdi = (s) => s.replace(/teeth_fdi_number_(supported_)?(chk|check):[^;|]*;?/g, '');
const REPL = 'set session_replication_role = replica;';          // disposable DB only: lets tests insert teeth without parent rows (superuser service user)
const seedTooth = (db, n) => q(db, `${REPL} insert into teeth(clinic_id,chart_id,fdi_number) values ('${randomUUID()}','${randomUUID()}',${n})`);
const rowCount = (db) => one(db, 'select count(*) from teeth');
const rowsHash = (db) => one(db, `select md5(coalesce(string_agg(t::text,'|' order by id),'')) from teeth t`);

async function check(id, fn) {
  let ok = false; let detail = '';
  try { const r = await fn(); ok = r === true || (r && r.ok === true); detail = r && r.detail ? String(r.detail) : ''; } catch (e) { detail = 'EXCEPTION: ' + redact(e.message).slice(0, 300); }
  results.push({ id, ok, detail: detail.slice(0, 400) });
  log(`${ok ? 'PASS' : 'FAIL'}  ${id}${detail ? '  :: ' + detail.split('\n')[0].slice(0, 200) : ''}`);
}
const fail = (r, re) => !r.ok && re.test(r.err);

// ------------------------------------------------------------------------------------------------------------------ Prisma helpers
const PRISMA_BIN = (() => { const p = join(ROOT, 'node_modules', 'prisma', 'build', 'index.js'); return existsSync(p) ? p : null; })();
function prismaEnv(db) {
  const url = `postgresql://${encodeURIComponent(USER)}:${encodeURIComponent(PASS)}@${HOST}:${PORT}/${db}?schema=public`;
  return { ...baseEnv, DATABASE_URL: url, PRISMA_HIDE_UPDATE_MESSAGE: '1', CHECKPOINT_DISABLE: '1' };
}
let WORK;
function prisma(db, args) {
  const r = spawnSync(process.execPath, [PRISMA_BIN, ...args, '--schema', join(WORK, 'database', 'schema.prisma')], { cwd: WORK, encoding: 'utf8', env: prismaEnv(db), timeout: 240000 });
  return { code: r.status, out: redact((r.stdout || '') + (r.stderr || '')) };
}
const pending = (out) => out.split(String.fromCharCode(10)).map((l) => l.trim()).filter((l) => /^\d{14}_/.test(l));
const waitFor = async (fn, ms = 30000) => { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return true; await new Promise((r) => setTimeout(r, 200)); } return false; };

// -------------------------------------------------------------------------------------------------------------------------- main
async function main() {
  // version evidence
  const vdb = 'postgres';
  const full = one(vdb, 'select version()'); const num = one(vdb, 'show server_version_num');
  const major = Math.floor(Number(num) / 10000); const minor = Number(num) % 10000;
  writeFileSync(join(EVIDENCE, 'pg-version.json'), JSON.stringify({ version: full, server_version_num: Number(num), major, minor }, null, 2));
  log(`PostgreSQL ${major}.${minor} (${full.slice(0, 80)}) at ${HOST}:${PORT}`);
  await check(`V0 server major version is ${EXPECT_MAJOR}`, () => ({ ok: major === EXPECT_MAJOR, detail: `major ${major}, minor ${minor}` }));
  await check('V1 migration.sql supported array equals the rule-derived 52-value set', () => JSON.stringify(parseArrayLiteral(readFileSync(join(MIG_DIR, CH1A, 'migration.sql'), 'utf8'))) === JSON.stringify(SUPPORTED));
  // V2 (was: 'CH-1A is the last folder', obsolete once later migrations exist): CH-1A is present exactly once at its chronological position, and the nine known folders are all discovered in order.
  const KNOWN = ['00000000000000_init', '20261205000000_drop_sync_invoice_paid_trigger', '20261205000100_restore_idx_inv_outstanding', '20261206120000_staff_invitations', '20261207120000_invoice_dentist_ownership', CH1A, '20261212120000_treatment_attribution', '20261212140000_invoice_counters', '20261212160000_payments_idempotency_key'];
  await check('V2 CH-1A appears once at its chronological position and all nine known migration folders are discovered', () => {
    const sorted = [...folders].sort(); const idx = KNOWN.map((k) => folders.indexOf(k));
    const ok = CH1A === '20261208120000_teeth_fdi_supported_set' && folders.filter((f) => f === CH1A).length === 1 && JSON.stringify(folders) === JSON.stringify(sorted)
      && idx.every((i, k) => i >= 0 && (k === 0 || i > idx[k - 1])) && BEFORE.length === folders.indexOf(CH1A) && BEFORE.concat([CH1A], AFTER).join() === folders.join() && BEFORE.every((f) => f < CH1A) && AFTER.every((f) => f > CH1A);
    return { ok, detail: `${folders.length} folders: ${folders.join(' < ')}` };
  });

  // ---------- scenario DB1: lifecycle
  const d1 = mkdb('s1'); replay(d1, BEFORE);
  const oldDef = FDI_CHECKS(d1); const shapeBefore = SHAPE(d1);
  await check('A1 baseline has exactly one fdi CHECK equal to BETWEEN 11 AND 48', () => ({ ok: (oldDef.match(/;/g) || []).length === 0 && /fdi_number >= 11\) AND \(fdi_number <= 48/.test(oldDef), detail: oldDef }));
  seedTooth(d1, 11); seedTooth(d1, 19); seedTooth(d1, 40);
  const hashLegacy = rowsHash(d1); const nLegacy = rowCount(d1);
  const f1 = applyM(d1);
  await check('B1 legacy rows 19 and 40: migration fails with the diagnostic listing them', () => ({ ok: fail(f1, /violate the supported FDI set: 19 \(x1\), 40 \(x1\)/), detail: f1.err.split('\n')[0] }));
  await check('B2 legacy failure: original constraint intact, schema shape unchanged', () => SHAPE(d1) === shapeBefore && FDI_CHECKS(d1) === oldDef);
  await check('B3 legacy failure: rows not deleted or modified', () => rowCount(d1) === nLegacy && rowsHash(d1) === hashLegacy);
  q(d1, 'delete from teeth where fdi_number in (19,40)');
  // lock timeout: a disposable session holds a row lock on teeth until we terminate it
  const holder = startHolder(d1, `begin; update teeth set notes='x' where fdi_number=11; select pg_sleep(300);`);
  try {
    const held = await waitFor(() => one(d1, `select count(*) from pg_locks l join pg_class c on c.oid=l.relation join pg_stat_activity a on a.pid=l.pid where c.relname='teeth' and l.granted and l.mode='RowExclusiveLock' and a.application_name='ch1a-holder'`) === '1');
    await check('C0 lock holder is in place (row lock on teeth observed in pg_locks)', () => held);
    const shapeLocked = SHAPE(d1);
    const fl = applyM(d1);
    await check('C1 lock timeout: migration fails with SQLSTATE 55P03', () => ({ ok: fail(fl, /55P03|lock timeout/), detail: fl.err.split('\n')[0] }));
    await check('C2 lock timeout: original constraint intact, nothing changed', () => SHAPE(d1) === shapeLocked && FDI_CHECKS(d1) === oldDef);
  } finally {
    q(d1, `select pg_terminate_backend(pid) from pg_stat_activity where application_name='ch1a-holder' and datname=current_database()`);
    holder.kill();
  }
  await check('C3 lock holder session is gone', async () => waitFor(() => one(d1, `select count(*) from pg_stat_activity where application_name='ch1a-holder'`) === '0', 15000));
  const ok1 = applyM(d1);
  await check('A2 migration applies on clean data', () => ({ ok: ok1.ok, detail: ok1.err.split('\n')[0] }));
  const newDef = FDI_CHECKS(d1);
  await check('A3 exactly one fdi CHECK, named teeth_fdi_number_supported_chk, old one replaced', () => ({ ok: /^teeth_fdi_number_supported_chk:CHECK \(\(fdi_number = ANY \(ARRAY\[11, 12, 13/.test(newDef) && (newDef.match(/;/g) || []).length === 0, detail: newDef.slice(0, 120) }));
  const a4ok = stripFdi(SHAPE(d1)) === stripFdi(shapeBefore) && /teeth_fdi_number_supported_chk/.test(SHAPE(d1));
  // chronological full replay on its own database (init .. CH-1A, then every later migration), so d1 stays untouched for the probes below
  let laterErr = ''; const dLater = mkdb('sc');
  try { replay(dLater, BEFORE); const rc = applyM(dLater); if (!rc.ok) throw new Error(`CH-1A: ${rc.err.slice(0, 160)}`); replay(dLater, AFTER); } catch (e) { laterErr = String(e.message || e); }
  await check('A4 everything except the fdi CHECK is identical before/after (constraints, indexes, columns); later migrations replay cleanly after CH-1A', () => ({ ok: a4ok && !laterErr, detail: laterErr || `${AFTER.length} later migrations replayed after CH-1A` }));
  q(d1, 'delete from teeth');
  const accepted = []; const wrongError = [];
  for (let n = -1; n <= 100; n++) {
    const r = seedTooth(d1, n);
    if (r.ok) accepted.push(n); else if (!/23514|teeth_fdi_number_supported_chk/.test(r.err) && !(/unique|23505/.test(r.err))) wrongError.push(n);
  }
  await check('D1 probe -1..100: accepted set equals the 52 supported values (each insert on its own chart)', () => ({ ok: JSON.stringify(accepted) === JSON.stringify([...SUPPORTED].sort((a, b) => a - b)) && wrongError.length === 0, detail: `accepted ${accepted.length}; unexpected errors for: ${wrongError.join(',') || 'none'}` }));
  await check('D2 permanent 32 and primary 20 accepted', () => accepted.filter((n) => n < 51).length === 32 && accepted.filter((n) => n >= 51).length === 20);
  const ov = seedTooth(d1, 32768); await check('D3 SMALLINT overflow rejected (22003)', () => fail(ov, /22003|out of range/));
  const nl = q(d1, `${REPL} insert into teeth(clinic_id,chart_id,fdi_number) values ('${randomUUID()}','${randomUUID()}',NULL)`); await check('D4 NULL rejected (23502)', () => fail(nl, /23502|null value/));
  const ch = randomUUID(); const cl = randomUUID(); q(d1, `${REPL} insert into teeth(clinic_id,chart_id,fdi_number) values ('${cl}','${ch}',54)`);
  const du = q(d1, `${REPL} insert into teeth(clinic_id,chart_id,fdi_number) values ('${cl}','${ch}',54)`); await check('D5 duplicate (chart_id, fdi_number) rejected (23505)', () => fail(du, /23505|unique|duplicate/));
  const dn = q(d1, `${REPL} insert into teeth(clinic_id,chart_id,fdi_number) values ('${cl}','${ch}',54) on conflict (chart_id, fdi_number) do nothing`); await check('D6 ON CONFLICT DO NOTHING tolerates an existing primary tooth', () => dn.ok);
  const dc = q(d1, `${REPL} insert into teeth(clinic_id,chart_id,fdi_number) values ('${cl}','${ch}',56) on conflict (chart_id, fdi_number) do nothing`); await check('D7 ON CONFLICT does not suppress the CHECK for 56 (23514)', () => fail(dc, /23514|teeth_fdi_number_supported_chk/));
  const re = applyM(d1); await check('F1 re-running the migration SQL fails loudly (replacement constraint exists)', () => ({ ok: fail(re, /already exists/), detail: re.err.split('\n')[0] }));

  // ---------- rollback
  const stateApplied = SHAPE(d1); const nApplied = rowCount(d1);
  const rb1 = applyR(d1); await check('E1 rollback REFUSED while primary-tooth rows exist (54)', () => ({ ok: fail(rb1, /rollback refused/), detail: rb1.err.split('\n')[0] }));
  await check('E2 refused rollback changed nothing and deleted nothing', () => SHAPE(d1) === stateApplied && rowCount(d1) === nApplied);
  q(d1, 'delete from teeth where fdi_number > 48');
  const permanentRows = rowsHash(d1); const permanentN = rowCount(d1);
  const rb2 = applyR(d1); await check('E3 rollback succeeds when only permanent (11-48) rows exist', () => ({ ok: rb2.ok, detail: rb2.err.split('\n')[0] }));
  await check('E4 rollback restored the original definition (BETWEEN 11 AND 48) under teeth_fdi_number_check', () => /^teeth_fdi_number_check:CHECK \(\(\(fdi_number >= 11\) AND \(fdi_number <= 48\)\)\)$/.test(FDI_CHECKS(d1)) && FDI_CHECKS(d1).replace('teeth_fdi_number_check:', '') === oldDef.replace(/^[^:]*:/, ''));
  await check('E5 rollback preserved the permanent-tooth data', () => rowsHash(d1) === permanentRows && rowCount(d1) === permanentN);
  const rb3 = applyR(d1); await check('E6 second rollback refuses (replacement constraint missing)', () => ({ ok: fail(rb3, /missing/), detail: rb3.err.split('\n')[0] }));
  const re2 = applyM(d1); await check('F2 re-application after a safe rollback succeeds', () => ({ ok: re2.ok, detail: re2.err.split('\n')[0] }));
  await check('F3 constraint after re-application equals the first application', () => FDI_CHECKS(d1) === newDef);

  // ---------- fail-closed states
  const d3 = mkdb('s3'); replay(d3, BEFORE);
  const oldName = one(d3, `select conname from pg_constraint where conrelid='public.teeth'::regclass and contype='c'`);
  const cases = [
    ['G1 additional CHECK on fdi_number', `alter table teeth add constraint extra_chk check (fdi_number > 0)`, /found 2/, `alter table teeth drop constraint extra_chk`],
    ['G2 old constraint missing', `alter table teeth drop constraint "${oldName}"`, /found 0/, `alter table teeth add constraint "${oldName}" check (fdi_number between 11 and 48)`],
    ['G3 unexpected old definition', `alter table teeth drop constraint "${oldName}"; alter table teeth add constraint odd_chk check (fdi_number between 11 and 49)`, /unexpected definition/, `alter table teeth drop constraint odd_chk; alter table teeth add constraint "${oldName}" check (fdi_number between 11 and 48)`],
    ['G4 replacement constraint already exists', `alter table teeth add constraint teeth_fdi_number_supported_chk check (fdi_number > 0)`, /already exists/, `alter table teeth drop constraint teeth_fdi_number_supported_chk`],
  ];
  for (const [id, mut, rx, undo] of cases) {
    q(d3, mut); const s0 = SHAPE(d3); const r = applyM(d3);
    await check(`${id}: migration refuses and changes nothing`, () => ({ ok: fail(r, rx) && SHAPE(d3) === s0, detail: r.err.split('\n')[0] }));
    q(d3, undo);
  }
  q(d3, 'alter table teeth rename column fdi_number to fdi_x'); const rm = applyM(d3);
  await check('G5 missing fdi_number column: migration refuses', () => ({ ok: fail(rm, /not found/), detail: rm.err.split('\n')[0] })); q(d3, 'alter table teeth rename column fdi_x to fdi_number');
  const ok3 = applyM(d3); await check('G6 migration still applies after every refused state was restored', () => ({ ok: ok3.ok, detail: ok3.err.split('\n')[0] }));
  const s3 = SHAPE(d3);
  const rcases = [
    ['H1 rollback refuses a second CHECK on fdi_number', `alter table teeth add constraint extra_chk check (fdi_number > 0)`, /only CHECK/, `alter table teeth drop constraint extra_chk`],
    ['H2 rollback refuses a modified replacement constraint', `alter table teeth drop constraint teeth_fdi_number_supported_chk; alter table teeth add constraint teeth_fdi_number_supported_chk check (fdi_number in (11,12))`, /unexpected definition/, `alter table teeth drop constraint teeth_fdi_number_supported_chk; alter table teeth add constraint teeth_fdi_number_supported_chk check (fdi_number in (${supportedSql(SUPPORTED)}))`],
    ['H3 rollback refuses when teeth_fdi_number_check already exists', `alter table teeth add constraint teeth_fdi_number_check check (fdi_number > 0)`, /already exists/, `alter table teeth drop constraint teeth_fdi_number_check`],
  ];
  for (const [id, mut, rx, undo] of rcases) {
    q(d3, mut); const s0 = SHAPE(d3); const r = applyR(d3);
    await check(`${id}`, () => ({ ok: fail(r, rx) && SHAPE(d3) === s0, detail: r.err.split('\n')[0] }));
    q(d3, undo);
  }
  await check('H4 state restored after the rollback refusal cases', () => SHAPE(d3) === s3);

  // ---------- Prisma (isolated scratch copy; separate databases; no .env on Prisma's search path; migrate resolve is never run)
  if (!PRISMA_BIN) { await check('P0 Prisma CLI is installed', () => false); return; }
  WORK = mkdtempSync(join(tmpdir(), 'ch1a-prisma-'));
  mkdirSync(join(WORK, 'database', 'migrations'), { recursive: true });
  cpSync(join(ROOT, 'database', 'schema.prisma'), join(WORK, 'database', 'schema.prisma'));
  cpSync(join(MIG_DIR, 'migration_lock.toml'), join(WORK, 'database', 'migrations', 'migration_lock.toml'));
  for (const f of BEFORE) cpSync(join(MIG_DIR, f), join(WORK, 'database', 'migrations', f), { recursive: true });
  await check('P0 isolation: scratch directory has no .env and holds the schema copy', () => !existsSync(join(WORK, '.env')) && !existsSync(join(WORK, 'database', '.env')) && existsSync(join(WORK, 'database', 'schema.prisma')));
  const p1 = mkdb('p1');
  const s1 = prisma(p1, ['migrate', 'status']);
  await check('P1 discovery: status on a fresh database lists every earlier folder as pending', () => ({ ok: s1.code === 1 && JSON.stringify(pending(s1.out)) === JSON.stringify(BEFORE), detail: `exit ${s1.code}` }));
  const d5 = prisma(p1, ['migrate', 'deploy']);
  await check('P2 deploy applies the earlier folders in order', () => ({ ok: d5.code === 0 && BEFORE.map((f) => d5.out.indexOf(`Applying migration \`${f}\``)).every((i, k, a) => i >= 0 && (k === 0 || i > a[k - 1])), detail: `exit ${d5.code}` }));
  const st = prisma(p1, ['migrate', 'status']); await check('P3 status: database schema is up to date', () => st.code === 0 && /up to date/i.test(st.out));
  cpSync(join(MIG_DIR, CH1A), join(WORK, 'database', 'migrations', CH1A), { recursive: true });
  const st2 = prisma(p1, ['migrate', 'status']);
  await check('P4 discovery: after adding the CH-1A folder, exactly CH-1A is pending', () => ({ ok: st2.code === 1 && JSON.stringify(pending(st2.out)) === JSON.stringify([CH1A]), detail: `exit ${st2.code}` }));
  const d6 = prisma(p1, ['migrate', 'deploy']); await check('P5 deploy applies CH-1A', () => ({ ok: d6.code === 0 && d6.out.includes(`Applying migration \`${CH1A}\``), detail: `exit ${d6.code}` }));
  for (const f of AFTER) cpSync(join(MIG_DIR, f), join(WORK, 'database', 'migrations', f), { recursive: true });
  const d6b = prisma(p1, ['migrate', 'deploy']);   // the later migrations, applied after CH-1A in chronological order
  const st3 = prisma(p1, ['migrate', 'status']); await check('P6 later migrations deploy after CH-1A in order; status: up to date, all migrations found', () => ({ ok: d6b.code === 0 && AFTER.map((f) => d6b.out.indexOf(`Applying migration \`${f}\``)).every((i, k, a) => i >= 0 && (k === 0 || i > a[k - 1])) && st3.code === 0 && /up to date/i.test(st3.out) && new RegExp(`${folders.length} migrations found`).test(st3.out), detail: `deploy exit ${d6b.code}, status exit ${st3.code}` }));
  const d7 = prisma(p1, ['migrate', 'deploy']); await check('P7 repeat deploy: nothing to apply (CH-1A is not applied twice)', () => d7.code === 0 && /No pending migrations/i.test(d7.out));
  await check('P8 ledger: CH-1A recorded once, finished; constraint replaced', () => one(p1, `select count(*) from _prisma_migrations where migration_name='${CH1A}' and finished_at is not null and rolled_back_at is null`) === '1' && /^teeth_fdi_number_supported_chk:/.test(FDI_CHECKS(p1)));
  // failure diagnostics: legacy row
  for (const f of AFTER) rmSync(join(WORK, 'database', 'migrations', f), { recursive: true, force: true });   // p2/p3 model 'everything before CH-1A deployed, then CH-1A fails'
  const p2 = mkdb('p2'); rmSync(join(WORK, 'database', 'migrations', CH1A), { recursive: true, force: true });
  prisma(p2, ['migrate', 'deploy']); seedTooth(p2, 19); const hashP2 = rowsHash(p2); const shapeP2 = SHAPE(p2);
  cpSync(join(MIG_DIR, CH1A), join(WORK, 'database', 'migrations', CH1A), { recursive: true });
  const f2 = prisma(p2, ['migrate', 'deploy']);
  await check('Q1 legacy row under Prisma: P3018 with the migration diagnostic (not a generic aborted-transaction error)', () => ({ ok: f2.code !== 0 && /P3018/.test(f2.out) && /violate the supported FDI set: 19 \(x1\)/.test(f2.out) && !/current transaction is aborted/.test(f2.out), detail: `exit ${f2.code}` }));
  await check('Q2 legacy failure under Prisma: constraint and row unchanged', () => SHAPE(p2) === shapeP2 && rowsHash(p2) === hashP2);
  const f2s = prisma(p2, ['migrate', 'status']);
  await check('Q3 failed-migration state: status reports CH-1A failed and prints the recovery instructions (not executed)', () => ({ ok: f2s.code !== 0 && /failed/i.test(f2s.out) && f2s.out.includes(CH1A) && /migrate resolve --rolled-back/.test(f2s.out), detail: `exit ${f2s.code}` }));
  await check('Q4 ledger records the failed attempt (finished_at null) and no resolve was run', () => one(p2, `select count(*) from _prisma_migrations where migration_name='${CH1A}' and finished_at is null and rolled_back_at is null`) === '1');
  // failure diagnostics: lock timeout
  const p3 = mkdb('p3'); rmSync(join(WORK, 'database', 'migrations', CH1A), { recursive: true, force: true });
  prisma(p3, ['migrate', 'deploy']); seedTooth(p3, 11);
  cpSync(join(MIG_DIR, CH1A), join(WORK, 'database', 'migrations', CH1A), { recursive: true });
  const shapeP3 = SHAPE(p3);
  const holder2 = startHolder(p3, `begin; update teeth set notes='x'; select pg_sleep(300);`);
  try {
    const held = await waitFor(() => one(p3, `select count(*) from pg_locks l join pg_class c on c.oid=l.relation join pg_stat_activity a on a.pid=l.pid where c.relname='teeth' and l.granted and l.mode='RowExclusiveLock' and a.application_name='ch1a-holder'`) === '1');
    await check('R0 Prisma lock holder is in place', () => held);
    const fl = prisma(p3, ['migrate', 'deploy']);
    await check('R1 lock timeout under Prisma: P3018 with SQLSTATE 55P03 / lock timeout text', () => ({ ok: fl.code !== 0 && /P3018/.test(fl.out) && /55P03|lock timeout/.test(fl.out), detail: `exit ${fl.code}` }));
    await check('R2 lock timeout under Prisma: constraint unchanged', () => SHAPE(p3) === shapeP3);
  } finally {
    q(p3, `select pg_terminate_backend(pid) from pg_stat_activity where application_name='ch1a-holder' and datname=current_database()`);
    holder2.kill();
  }
}

function cleanup() {
  for (const h of holders) { try { h.kill(); } catch { /* already gone */ } }
  try { dropAll(); } catch (e) { log('cleanup error: ' + redact(e.message)); }       // DROP ... WITH (FORCE) also ends any remaining session
  try { if (WORK) rmSync(WORK, { recursive: true, force: true }); } catch (e) { log('scratch cleanup error: ' + redact(e.message)); }
}
let cleaned = false;
for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143]]) process.on(sig, () => { if (!cleaned) { cleaned = true; log(`INTERRUPTED (${sig}): cleaning up`); cleanup(); } process.exit(code); });
let fatal = null;
try { await main(); } catch (e) { fatal = redact(e.message); log('FATAL: ' + fatal); }
finally { if (!cleaned) { cleaned = true; cleanup(); } }
const failed = results.filter((r) => !r.ok).length;
const ran = results.map((r) => r.id.split(' ')[0]);
const missing = EXPECTED_IDS.filter((i) => !ran.includes(i)); const extra = ran.filter((i, k) => !EXPECTED_IDS.includes(i) || ran.indexOf(i) !== k);
const countOk = results.length === EXPECTED_CHECKS && !missing.length && !extra.length;
if (missing.length || extra.length) log(`check manifest mismatch: missing [${missing.join(',')}] unexpected/duplicate [${extra.join(',')}]`);
const summary = { total: results.length, passed: results.length - failed, failed, expected: EXPECTED_CHECKS, countMatches: countOk, fatal, results };
writeFileSync(join(EVIDENCE, 'ch1a-compat-results.json'), JSON.stringify(summary, null, 2));
writeFileSync(join(EVIDENCE, 'ch1a-compat.log'), LOG.join('\n') + '\n');
log(`SUMMARY: ${summary.passed}/${summary.total} passed, ${failed} failed, expected ${EXPECTED_CHECKS} checks (${countOk ? 'count ok' : 'COUNT MISMATCH'})${fatal ? ', FATAL' : ''}`);
if (summary.fatal || failed || !countOk) { log('RESULT: FAIL'); process.exit(1); }
log('RESULT: PASS');
