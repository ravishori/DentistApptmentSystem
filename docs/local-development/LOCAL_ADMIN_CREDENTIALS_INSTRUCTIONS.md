# Local Admin Credentials — Instructions

**LOCAL DEVELOPMENT ONLY.** These accounts exist only in the disposable DB (`127.0.0.1:55432`, `dentalease_disposable_dev`). Never reuse them or their passwords anywhere else.

## Where the credentials are

`D:\ravishori\DentistAptSystem\local-secrets\LOCAL_ADMIN_CREDENTIALS.txt`

- Git-ignored (`local-secrets/` in `.gitignore`), ACL-restricted to the current Windows user (`icacls`), labelled LOCAL DEVELOPMENT ONLY.
- Per account: user ID, email, role, clinic (slug + id), password, login clinic slug.
- Passwords are random (24 chars, mixed classes), hashed with bcryptjs cost 12 (same as `AuthService`). They are never printed by the scripts.

## Accounts

| Email | Role | Clinic |
|---|---|---|
| `superadmin@dentalease.test` | super_admin | `platform` |
| `clinicadmin@dentalease.test` | clinic_admin | `local-demo-clinic` |

## Commands

```powershell
node scripts\local-development\provision-local-admins.mjs            # create missing accounts only
node scripts\local-development\provision-local-admins.mjs --inventory   # list users, no hashes
node scripts\local-development\provision-local-admins.mjs --reset-password clinicadmin@dentalease.test --confirm-local-reset --overwrite-credentials-file
```

## Rules the script enforces

- Reads only `local-secrets\local-dev.env`; refuses unless host is localhost/127.0.0.1, port is 55432, DB name contains `disposable`, `DENTALEASE_LOCAL_DEV=1`, and `NODE_ENV` is not production.
- Existing users are **never** modified by a normal run ("exists, password unchanged").
- A password changes only with `--reset-password <email> --confirm-local-reset` (also clears lockout and refresh token).
- An existing credentials file is not overwritten without `--overwrite-credentials-file`; the previous file is kept as `LOCAL_ADMIN_CREDENTIALS.txt.bak-<timestamp>` (also in `local-secrets`, also ignored). Untouched accounts' blocks are preserved.
- The existing `apps/api` `db:seed` is **not** used: it silently overwrites the super-admin password.

## Not covered

Production/shared accounts are out of scope: no production DB was queried, and no production credential was created, read or reset.
