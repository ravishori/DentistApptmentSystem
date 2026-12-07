# DentalEase local demo guide

A disposable, fictional demo: two independent clinics, nine accounts, sample patients and appointments in every status. Everything runs on this machine. Nothing here touches production, port 5432, or any real email/SMS/payment provider.

Credentials are **not** in this file. They are in `local-secrets/DENTALEASE_LOCAL_DEMO_CREDENTIALS.md` (Git-ignored). Run every command from the repository root in PowerShell.

## What exists

| | Clinic A | Clinic B |
|---|---|---|
| Name | Demo Smile Dental Clinic (Mumbai) | Demo Bright Teeth Care (Pune) |
| Staff | clinic admin, receptionist, 2 dentists, assistant | clinic admin, receptionist, dentist, assistant |
| Patients | 6 fictional | 4 fictional |
| Appointments | scheduled, confirmed, in progress, completed, cancelled, no-show (+ extras) | one of each status |

Mon-Sun availability (09:00-13:00, 30-minute slots) exists for every dentist; slots were generated for the 7 days from setup (6-12 Dec 2026). Regenerate later from **Appointments > Manage slots**. Billing/payments were not seeded.

## Start

1. PostgreSQL (disposable cluster, port 55432) and Redis (6379) must be running:
   ```powershell
   powershell -File scripts/local-development/local-db.ps1 start
   powershell -File scripts/local-development/local-db.ps1 status
   ```
   Redis must already be listening on 6379; these scripts do not start it.
2. API (3001) and web (3000) against the demo database:
   ```powershell
   powershell -File scripts/local-development/start-demo.ps1
   ```
   It reads the database name from `local-secrets/demo-db-name.txt`, refuses anything that is not `dentalease_local_demo_<date>_<time>` on 127.0.0.1:55432, and forces mail to capture mode. First start takes about a minute (dev compile). Logs: `local-secrets/logs/`.
3. Open http://localhost:3000/login.

## Log in and navigate

Use any email/password from the credentials file. After sign-in you land on the Dashboard. Sidebar: Dashboard, Appointments, Patients, Treatments, Billing, Clinic Mgmt, WhatsApp, Reports, Settings (the list depends on role). Staff management: Settings > Staff (`/settings/staff`). Sign out: open the navigation menu and choose **Sign out**.

## What each role can do (as observed in the browser)

| Role | Staff page | Appointments | Sidebar |
|---|---|---|---|
| Clinic admin | full roster, Invite staff, resend/revoke | list, Manage slots, New appointment, Confirm/Start/Complete/No-show/Reschedule/Cancel | everything |
| Receptionist | "Not available" | same as admin incl. Manage slots and New appointment | Patients, Billing, Settings visible |
| Dentist | "Not available" | New appointment and status buttons (e.g. Complete on in-progress), no Manage slots | Patients, Billing, Settings visible |
| Assistant | "Not available" | read-only: no New appointment, no status buttons | no Patients or Billing |

The API remains the authority; the UI only hides what the API would refuse.

## Appointment workflow

Allowed transitions: scheduled > confirmed > in progress > completed; scheduled/confirmed > no-show; scheduled/confirmed/in progress > cancelled. Completed, cancelled and no-show are final. Try it as the receptionist or admin: click **Confirm** on a scheduled row, then **Start visit**, then **Complete**. No-show asks for confirmation.

## Clinic isolation

Sign in as Clinic A and Clinic B in turn: each sees only its own staff, patients, dentists and appointments. Direct requests across clinics (reading a patient or appointment, changing an appointment status) return 404.

## Stop

```powershell
powershell -File scripts/local-development/stop-local.ps1
powershell -File scripts/local-development/local-db.ps1 stop
```
The first stops API and web only; the second stops PostgreSQL (skip it if you want the database left running).

## Restart without losing data

Data lives in the cluster's data directory, not in the processes. Run **Start** again (steps 1-2): the same demo database and all accounts, patients and appointments are still there. Never run `local-db.ps1 reset` or `init` for this; they are for the other disposable database and can wipe the cluster.

## Adding another staff member

Admin > Settings > Staff > Invite staff. Invitation emails are written as JSON files to `local-secrets/mail-capture/` (the link is in the `text` field, after `#token=`). Open that link in the browser to set a password. No real email is sent.

## Known limits

- Passwords and names are scanned by the API's SQL-injection filter: avoid words such as select, union, update, drop, delete, exec, `--`, `/*` and quotes followed by "or"/"and" in passwords and names.
- No `super_admin` account: no supported workflow creates one.
- The Dashboard "Today's appointments" tile showed 0 although 5 appointments exist today (probably a local-midnight vs stored-date mismatch in the clinic stats query; not investigated or changed).
- Billing, payments, treatments and WhatsApp were not seeded or exercised.
