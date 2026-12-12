# Local User Inventory

**Data source:** the disposable local DB (`127.0.0.1:55432`, `dentalease_disposable_dev`), queried with `provision-local-admins.mjs --inventory` on 2026-12-05. No hashes or tokens are shown.

**What was NOT inspected:** the existing PostgreSQL on 5432 (`dentalease_db`) and any production/external DB — deliberately not queried. No pre-existing local DB, seed data file or fixture containing users was found, so before this setup there were **no known local users** (the seed script only creates a super-admin from root `.env` values, which were not read).

## Users at creation (all newly provisioned by this setup)

| Email | Role | Clinic slug | Active |
|---|---|---|---|
| `superadmin@dentalease.test` | super_admin | `platform` | yes |
| `clinicadmin@dentalease.test` | clinic_admin | `local-demo-clinic` | yes |

User IDs are generated at creation and listed in `local-secrets\LOCAL_ADMIN_CREDENTIALS.txt` (not tracked).

## Regenerate any time

```powershell
node scripts\local-development\provision-local-admins.mjs --inventory
```

Output: id, email, role, clinic slug, active, locked. To inventory a different (e.g. restored) local DB, you must first point `local-secrets\local-dev.env` at it — and the script will still refuse anything outside the 55432 `disposable` database.
