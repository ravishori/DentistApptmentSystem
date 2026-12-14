#!/usr/bin/env node
/**
 * LOCAL DEVELOPMENT ONLY. Provisions admin accounts in the DISPOSABLE local DB (127.0.0.1:55432, name contains "disposable").
 *
 *   node scripts/local-development/provision-local-admins.mjs                       create missing accounts
 *   node scripts/local-development/provision-local-admins.mjs --inventory           list users (no hashes)
 *   node scripts/local-development/provision-local-admins.mjs --reset-password <email> --confirm-local-reset
 *   flags: --overwrite-credentials-file   allow updating an existing credentials file (old copy is backed up)
 *
 * Reads ONLY local-secrets/local-dev.env (never the root .env). Existing users are never modified unless an explicit
 * --reset-password is given. Passwords are random, hashed with bcryptjs cost 12 (same as AuthService), and are written only to
 * local-secrets/LOCAL_ADMIN_CREDENTIALS.txt - never printed.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const req = createRequire(path.join(root, 'apps', 'api', 'package.json'));
const { PrismaClient } = req('@prisma/client');
const bcrypt = req('bcryptjs');

const envFile = path.join(root, 'local-secrets', 'local-dev.env');
const credFile = path.join(root, 'local-secrets', 'LOCAL_ADMIN_CREDENTIALS.txt');
const die = (m) => { console.error('ERROR: ' + m); process.exit(1); };

// ---- guards -------------------------------------------------------------------------------------------------------
if (!fs.existsSync(envFile)) die('local-secrets/local-dev.env missing. Run scripts/local-development/local-db.ps1 init first.');
const env = Object.fromEntries(fs.readFileSync(envFile, 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_0-9]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
if (env.DENTALEASE_LOCAL_DEV !== '1') die('DENTALEASE_LOCAL_DEV != 1');
if (process.env.NODE_ENV === 'production') die('NODE_ENV=production');
let url;
try { url = new URL(env.DATABASE_URL); } catch { die('DATABASE_URL in local-dev.env is invalid'); }
if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) die(`host "${url.hostname}" is not local`);
if (url.port !== '55432') die(`port "${url.port}" is not 55432`);
if (!/disposable/.test(url.pathname)) die('database name must contain "disposable"');

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const prisma = new PrismaClient({ datasources: { db: { url: env.DATABASE_URL } }, log: [] });

const PASSWORD_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*-_=+';
function genPassword(len = 24) {
  let out = '';
  while (out.length < len) { const b = crypto.randomBytes(1)[0]; if (b < 256 - (256 % PASSWORD_CHARS.length)) out += PASSWORD_CHARS[b % PASSWORD_CHARS.length]; }
  return /[a-z]/.test(out) && /[A-Z]/.test(out) && /\d/.test(out) && /[^A-Za-z0-9]/.test(out) ? out : genPassword(len);
}

const ACCOUNTS = [
  { email: 'superadmin@dentalease.test', role: 'super_admin', fullName: 'Local Super Admin',
    clinic: { slug: 'platform', name: 'DentalEase Platform (local)', email: 'platform@dentalease.test' } },
  { email: 'clinicadmin@dentalease.test', role: 'clinic_admin', fullName: 'Local Clinic Admin',
    clinic: { slug: 'local-demo-clinic', name: 'Local Demo Clinic', email: 'clinic@dentalease.test' } },
];

async function ensureClinic(c) {
  const found = await prisma.clinic.findUnique({ where: { slug: c.slug } });
  if (found) return found;
  const trialEndsAt = new Date(Date.now() + 14 * 864e5);
  return prisma.clinic.create({ data: { slug: c.slug, name: c.name, email: c.email, plan: 'starter', subStatus: 'trial', trialEndsAt } });
}

// ---- credentials file (blocks keyed by email) -----------------------------------------------------------------------
const BANNER = '=== LOCAL DEVELOPMENT ONLY - DO NOT COMMIT, SHARE OR USE IN PRODUCTION ===';
function parseBlocks() {
  if (!fs.existsSync(credFile)) return new Map();
  const m = new Map();
  for (const blk of fs.readFileSync(credFile, 'utf8').split(/\r?\n\r?\n/)) {
    const e = /^Email:\s*(.+)$/m.exec(blk); if (e && /^User ID:/m.test(blk)) m.set(e[1].trim(), blk.trim());
  }
  return m;
}
function writeCreds(entries) {
  const blocks = parseBlocks();
  for (const x of entries) blocks.set(x.email, `User ID: ${x.id}\nEmail: ${x.email}\nRole: ${x.role}\nClinic: ${x.clinicSlug} (${x.clinicId})\nPassword: ${x.password}\nLogin clinicSlug: ${x.clinicSlug}`);
  if (fs.existsSync(credFile)) fs.copyFileSync(credFile, `${credFile}.bak-${Date.now()}`);
  fs.mkdirSync(path.dirname(credFile), { recursive: true });
  fs.writeFileSync(credFile, `${BANNER}\nGenerated ${new Date().toISOString()} for the disposable DB on 127.0.0.1:55432.\n\n${[...blocks.values()].join('\n\n')}\n`, { mode: 0o600 });
  try { execFileSync('icacls', [credFile, '/inheritance:r', '/grant:r', `${process.env.USERNAME}:F`], { stdio: 'ignore' }); } catch { /* best effort on non-Windows */ }
}
function assertCanWriteCreds() {
  if (fs.existsSync(credFile) && !flag('--overwrite-credentials-file'))
    die('LOCAL_ADMIN_CREDENTIALS.txt exists. Re-run with --overwrite-credentials-file to update it (a backup is kept).');
}

try {
  if (flag('--inventory')) {
    const users = await prisma.user.findMany({ select: { id: true, email: true, role: true, isActive: true, lockedUntil: true, clinic: { select: { slug: true, name: true } } }, orderBy: [{ role: 'asc' }, { email: 'asc' }] });
    console.log(`Users in disposable DB: ${users.length}`);
    console.table(users.map((u) => ({ id: u.id, email: u.email, role: u.role, clinic: u.clinic.slug, active: u.isActive, locked: !!(u.lockedUntil && u.lockedUntil > new Date()) })));
  } else if (flag('--reset-password')) {
    const email = args[args.indexOf('--reset-password') + 1];
    if (!email || email.startsWith('--')) die('--reset-password needs an email');
    if (!flag('--confirm-local-reset')) die('Add --confirm-local-reset to confirm resetting this LOCAL account password.');
    assertCanWriteCreds();
    const matches = await prisma.user.findMany({ where: { email: email.toLowerCase() }, include: { clinic: true } });
    if (matches.length !== 1) die(`Expected exactly 1 user for that email, found ${matches.length}.`);
    const u = matches[0]; const password = genPassword();
    await prisma.user.update({ where: { id: u.id }, data: { passwordHash: await bcrypt.hash(password, 12), failedLoginCount: 0, lockedUntil: null, refreshTokenHash: null } });
    writeCreds([{ id: u.id, email: u.email, role: u.role, clinicId: u.clinicId, clinicSlug: u.clinic.slug, password }]);
    console.log(`Password reset for ${u.email}; new password written to local-secrets/LOCAL_ADMIN_CREDENTIALS.txt (not printed).`);
  } else {
    const created = []; const kept = [];
    for (const a of ACCOUNTS) {
      const clinic = await ensureClinic(a.clinic);
      const existing = await prisma.user.findUnique({ where: { clinicId_email: { clinicId: clinic.id, email: a.email } } });
      if (existing) { kept.push(`${a.email} (${existing.role}) - exists, password unchanged`); continue; }
      created.push({ a, clinic });
    }
    if (created.length) assertCanWriteCreds();
    const entries = [];
    for (const { a, clinic } of created) {
      const password = genPassword();
      const u = await prisma.user.create({ data: { clinicId: clinic.id, fullName: a.fullName, email: a.email, role: a.role, passwordHash: await bcrypt.hash(password, 12), isActive: true, emailVerified: true, activatedAt: new Date() } });
      entries.push({ id: u.id, email: u.email, role: u.role, clinicId: clinic.id, clinicSlug: clinic.slug, password });
    }
    if (entries.length) writeCreds(entries);
    console.log(`Created: ${entries.map((e) => `${e.email} (${e.role})`).join(', ') || 'none'}`);
    kept.forEach((k) => console.log('Kept:    ' + k));
    if (entries.length) console.log('Credentials written to local-secrets/LOCAL_ADMIN_CREDENTIALS.txt (not printed).');
  }
} finally {
  await prisma.$disconnect();
}
