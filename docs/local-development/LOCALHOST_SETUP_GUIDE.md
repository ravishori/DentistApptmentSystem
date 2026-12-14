# DentalEase — Localhost Setup Guide (Windows)

Runs DentalEase on your laptop against a **separate disposable PostgreSQL on port 55432**. The existing PostgreSQL service on 5432 (`dentalease_db`) is never used, stopped or modified. Root `.env` is never read or changed. No real passwords appear in this guide.

## A. Prerequisites (versions from the repo + verified on this machine)

| Tool | Required | Verified here |
|---|---|---|
| Node.js | >= 20 (root `engines`) | v24.15.0 |
| npm | 10.9.2 (`packageManager`) | 11.12.1 (works) |
| PostgreSQL 18 binaries | any 16+; PG 18.6 rehearsed | `D:\Program Files\PostgreSQL\18\bin` (contrib extensions uuid-ossp, pg_trgm, btree_gin, pgcrypto present) |
| Redis | listening on 6379 | `C:\Program Files\Redis` (already running here) |
| Docker | not needed | not installed |

If PostgreSQL is elsewhere, pass `-PgBin "<path>\bin"` to `local-db.ps1`.

## B. Initial setup (once)

From the repo root in PowerShell:

```powershell
npm install
npm run db:generate --workspace=apps/api
powershell -File scripts\local-development\local-db.ps1 init
powershell -File scripts\local-development\local-db.ps1 migrate
node scripts\local-development\provision-local-admins.mjs
```

- `init` creates the cluster in `local-secrets\pgdata`, DB `dentalease_disposable_dev`, role `dentalease_local` (superuser **inside this disposable cluster only**; needed for `CREATE EXTENSION`), and `local-secrets\local-dev.env` (random secrets).
- `migrate` runs `prisma migrate deploy` (baseline `00000000000000_init`) against that URL only. Never use `prisma migrate dev`.
- `provision-local-admins.mjs` creates the two admin accounts and writes `local-secrets\LOCAL_ADMIN_CREDENTIALS.txt` (see `LOCAL_ADMIN_CREDENTIALS_INSTRUCTIONS.md`).

Do **not** use root `npm run db:migrate` / `db:seed`: they call npm scripts that do not exist, and `apps/api` `db:seed` overwrites passwords from the root `.env`.

## C. Start

```powershell
powershell -File scripts\local-development\local-db.ps1 start     # if the DB is not running
powershell -File scripts\local-development\start-local.ps1
```

| Service | URL / port |
|---|---|
| Web | http://localhost:3000 (login: http://localhost:3000/login) |
| API | http://localhost:3001/api/v1 |
| Disposable PostgreSQL | 127.0.0.1:55432, db `dentalease_disposable_dev` |
| Redis | localhost:6379 (shared local instance) |

`start-local.ps1` loads `local-dev.env` into the child processes only (overrides the root `.env`), blanks external-provider keys (Twilio, Razorpay, SES, Gmail…) so nothing external is called, and logs to `local-secrets\logs\`. API takes ~30–60 s to come up (Nest watch build).

## D. Log in

Open http://localhost:3000/login. Take email, password and clinic slug from `local-secrets\LOCAL_ADMIN_CREDENTIALS.txt` (open it locally; do not paste it anywhere).

| Account | Role | Clinic slug |
|---|---|---|
| `superadmin@dentalease.test` | super_admin | `platform` |
| `clinicadmin@dentalease.test` | clinic_admin | `local-demo-clinic` |

## E. Stop / restart

```powershell
powershell -File scripts\local-development\stop-local.ps1          # API + web
powershell -File scripts\local-development\local-db.ps1 stop       # disposable DB only (port 55432)
powershell -File scripts\local-development\local-db.ps1 status
powershell -File scripts\local-development\local-db.ps1 reset -ConfirmReset   # DROP + recreate EMPTY local DB, then migrate + provision again
```

`stop-local.ps1` kills the recorded process trees; if a dev server was started elsewhere, stop it with Ctrl+C.

## F. Troubleshooting

| Symptom | Check |
|---|---|
| API not up on 3001 | `Get-Content local-secrets\logs\api.err.log -Tail 30`; wait 60 s; confirm Redis: `Get-NetTCPConnection -LocalPort 6379 -State Listen` |
| "Redis server does not require a password" warnings | Harmless (root `.env` supplies `REDIS_PASS`) |
| `local-db.ps1` says port in use | `Get-NetTCPConnection -LocalPort 55432 -State Listen` — something already holds it; do not kill 5432 |
| Login 401 | Wrong clinic slug or password; 5 failures lock the account — re-check via `provision-local-admins.mjs --inventory` (shows `locked`) |
| Account locked / forgot password | `node scripts\local-development\provision-local-admins.mjs --reset-password <email> --confirm-local-reset --overwrite-credentials-file` |
| DB log | `local-secrets\pg55432.log` |
| Verify which DB the scripts target | They refuse anything but 127.0.0.1/localhost:55432 with `disposable` in the name |
