# DentalEase — Owner Decision Register (OWN-01 … OWN-05)

| | |
|---|---|
| Document ID | OWNER-DECISIONS-v1.0 |
| Date | 2026-11-29 |
| Audience | Owner (business + technical approver); DBA (co-approver for OWN-02 / OWN-03); engineering (implementers once approved) |
| Companion | [`PRISMA_POSTGRESQL_RECONCILIATION.md`](PRISMA_POSTGRESQL_RECONCILIATION.md) — detailed cluster view · [`DATABASE_OBJECT_COMPLETION_MATRIX.md`](DATABASE_OBJECT_COMPLETION_MATRIX.md) — tracking register |
| Status | **Awaiting decision.** No code / schema / migration change is authorised by this document. |

Five pending owner decisions that block the Prisma-side drift alignment described in `PRISMA_POSTGRESQL_RECONCILIATION.md`. Each decision is a Prisma-schema-only change once approved — no SQL executes against `dentalease_db`, no production action follows from recording the decision here.

---

## How to read each decision

Each entry below answers:

1. **Current PostgreSQL design** — what the DB enforces today.
2. **What Prisma proposes** — the shape Prisma would write if `prisma migrate dev` were run.
3. **Affected application workflows** — which services / UI are impacted.
4. **Business consequence of each alternative** — plain-English outcome.
5. **Data integrity, concurrency, migration risk** — technical gotchas.
6. **Recommendation** — engineering's technical pick, with reason.
7. **Approver(s)** — who must sign off.
8. **Exact files + proposed changes** — what lands if approved.

---

## OWN-01 — `audit_logs.ip_address` column type

### 1. Current PostgreSQL design

`audit_logs.ip_address` is `VARCHAR(n)` (length-bounded) with a preserved CHECK on format. Current rows store IPv4 dotted-quad and IPv6 strings up to the declared length.

### 2. What Prisma proposes

`ALTER COLUMN "ip_address" SET DATA TYPE TEXT` — remove the length bound, keep the format CHECK.

### 3. Affected workflows

- `AuditInterceptor` (writes `audit_logs` on every POST/PATCH/PUT/DELETE).
- `error-classifier.ts` / `structured-logger.ts` (read-side presentation of audit entries).
- Observability dashboards (no change expected — display is string-based).

### 4. Business consequence

- **Widen to TEXT**: future-proofs against very long IPv6 CIDR / notation edge cases without a second migration. No visible user-facing change.
- **Keep VARCHAR**: documents a maximum expected length; costs effectively zero storage on PG; blocks pathologically long strings at the DB layer.

### 5. Risk

- Data integrity: none either way — the format CHECK is preserved.
- Concurrency: none.
- Migration risk: `VARCHAR(n) → TEXT` is **binary-compatible** on PG 12+ when the length CHECK is preserved; no physical table rewrite; brief `ACCESS EXCLUSIVE` on the catalog only. `audit_logs` is append-only, so the lock window is a function of concurrent write pressure (minimal at most clinics).

### 6. Recommendation

**KEEP_EXISTING (VARCHAR)** unless the clinic begins logging full IPv6-with-CIDR strings that approach the current VARCHAR length. The current bound is cheap documentation and prevents accidental very-long strings from logger bugs. Widen if monitoring surfaces a length-related truncation event.

### 7. Approver(s)

Business owner — reasonable default is "keep". DBA concurs.

### 8. If approved to widen

- File: `database/schema.prisma` and `database/schema.sql`.
- Change: change the Prisma field's `@db.VarChar(n)` annotation to no annotation (Prisma `String` defaults to TEXT); SQL change to `ALTER COLUMN "ip_address" SET DATA TYPE TEXT`.
- Scope: one future migration folder `database/migrations/YYYYMMDDHHMMSS_audit_logs_ip_address_text/`.
- Validation: re-run the standing drift capture; expect the row at `drift.evidence.sql:339` to disappear from future `migrate diff` outputs.

---

## OWN-02 — `clinics.settings` default value placement

### 1. Current PostgreSQL design

`clinics.settings` is `JSONB NOT NULL` with **no DB-side default**. The application service always writes an explicit value on clinic creation.

### 2. What Prisma proposes

`ALTER COLUMN "settings" SET DEFAULT '{}'` — add `'{}'` as the DB-side default.

### 3. Affected workflows

- Clinic onboarding (`ClinicController.create()` / `AuthService.register()`): currently supplies `settings` explicitly.
- Any future admin script that bulk-creates clinics.
- Prisma Client creation flows.

### 4. Business consequence

- **Add default**: new clinic rows created via direct SQL (admin tools, seeds, operator scripts) that omit `settings` succeed with an empty JSON object instead of raising a NOT NULL error. Removes a minor sharp edge; no application behaviour change.
- **No default**: direct-SQL creates must explicitly supply `settings` or fail NOT NULL. Keeps the application layer as the single source of truth for settings initialisation.

### 5. Risk

- Data integrity: none either way — `'{}'` is the empty state; the application overwrites it immediately for real clinics.
- Concurrency: none.
- Migration risk: adding a DEFAULT on an existing column is metadata-only; brief `ACCESS EXCLUSIVE` on the catalog; no rewrite.

### 6. Recommendation

**ADJUST_PRISMA** — add `@default("{}")` to the `Clinic.settings` field in `schema.prisma` so both Prisma and the DB agree. This is cheaper than adding a DB default (one Prisma edit, no SQL migration) and sufficient for the application path. If owner prefers DB-layer defence, also add the SQL default. Engineering preference: Prisma-side only.

### 7. Approver(s)

Business owner (direction choice: Prisma-side / DB-side / both). DBA concurs on either path.

### 8. If approved (Prisma-side)

- File: `database/schema.prisma`.
- Change: `model Clinic { … settings Json @default("{}") … }`.
- No SQL migration needed (DB stays as-is; Prisma Client continues to read the column; the `@default` only affects Prisma-generated inserts).
- Validation: `prisma validate` → schema valid.

### If approved (DB-side also)

- Additional file: `database/schema.sql` + a future migration folder `database/migrations/YYYYMMDDHHMMSS_clinics_settings_default_empty_json/`.
- SQL: `ALTER TABLE "clinics" ALTER COLUMN "settings" SET DEFAULT '{}';`.
- The drift line at `drift.evidence.sql:351` disappears from future `migrate diff` outputs.

---

## OWN-03 — `chairs.color` NULL vs NOT NULL

### 1. Current PostgreSQL design

`chairs.color TEXT NOT NULL` — every chair must carry a colour string.

### 2. What Prisma proposes

`ALTER COLUMN "color" DROP NOT NULL` — because the Prisma schema declares `color String?` (optional).

### 3. Affected workflows

- Clinic UI → settings → chairs: chair-chip rendering assumes a non-null colour (defaults to a theme palette slot keyed off the colour value).
- Dentist dashboard schedule view: chairs labelled by colour.
- Any multi-doctor / chair-allocation workflow that groups by colour.

### 4. Business consequence

- **Keep NOT NULL** (and tighten Prisma to `color String`): every chair always has a visible colour. UI never needs a fallback render path. Admin UI must enforce supplying a colour on chair creation (it already does).
- **Allow NULL** (adopt Prisma's current shape): a chair created with no colour renders as a blank/transparent chip. UI needs an explicit fallback. Admin UI remains unchanged but the create-chair form should warn users that colour is optional. Minor UX regression.

### 5. Risk

- Data integrity: `DROP NOT NULL` on an existing NOT NULL column with no NULL rows is metadata-only, brief `ACCESS EXCLUSIVE`. Reverting later (re-adding NOT NULL) requires scanning the table for NULLs and either backfilling or failing the migration.
- Concurrency: none.
- Migration risk: low either way.

### 6. Recommendation

**ADJUST_PRISMA — tighten Prisma to `color String` (non-optional)** to match the DB and the UI contract. Chair colour is a UX affordance, not an optional data point; the UI already requires it and the DB already enforces it. Keep the enforcement.

### 7. Approver(s)

Business owner (UX decision — is a colourless chair valid?). Recommendation: no.

### 8. If approved

- File: `database/schema.prisma`.
- Change: `model Chair { … color String … }` (remove `?`).
- Future PR: `prisma validate` → schema valid. No SQL migration required. Drift line at `drift.evidence.sql:343` disappears from future `migrate diff` outputs.

---

## OWN-04 — `appointments.slot_id` uniqueness

### 1. Current PostgreSQL design

`appointments.slot_id UUID REFERENCES appointment_slots(id) ON DELETE SET NULL` — **not unique**. Multiple `appointments` rows may point at the same `appointment_slot` (supports audit-trail pairs: a `cancelled` appointment + its `scheduled` replacement can share the originating slot id while the old row remains for audit; `rescheduled_from_id` relies on the many-to-one relationship).

### 2. What Prisma proposes

`CREATE UNIQUE INDEX "appointments_slot_id_key" ON "appointments"("slot_id")` — because the Prisma schema declares `slotId @unique`. Would enforce one `appointments` row per `appointment_slot`.

### 3. Affected workflows

- Appointment cancel + rebook flow (PFSR D3): the old row is marked `cancelled`, a new row created for the same slot. Keeps full audit of what was cancelled and when.
- Reschedule flow (PFSR D4): the old row's `cancelled_at` + `cancel_reason` are set; a new row references `rescheduled_from_id`.
- Dentist-approval gate (Rev 1.1): provisional + expired appointments on the same slot could co-exist with the final approved one.

### 4. Business consequence

- **Keep 1:N (adopt Prisma to match the DB — remove `@unique`)**: audit history is preserved; cancel-and-rebook on the same slot is permitted; dentist approval workflow has flexibility.
- **Enforce 1:1 (apply the unique index)**: each slot can hold at most one `appointments` row. Cancel-and-rebook would require either (a) hard-deleting the cancelled row (loses audit), or (b) reassigning the new appointment to a different slot (breaks the slot-appointment identity). Breaks the current reschedule pattern.

### 5. Risk

- Data integrity: applying the unique index **would fail** if any slot already has > 1 appointment in `dentalease_db` today. Needs a pre-flight count (`SELECT slot_id, COUNT(*) FROM appointments WHERE slot_id IS NOT NULL GROUP BY slot_id HAVING COUNT(*) > 1`) on a clone before any attempt.
- Concurrency: the unique index would make concurrent cancel-then-rebook inserts conflict unless the service re-assigns slot ids, forcing a different workflow.
- Migration risk: adding a unique index on an existing column with duplicates fails the migration atomically — safe failure, but a hard block until the duplicates are resolved.

### 6. Recommendation

**ADJUST_PRISMA — remove `@unique` from `Appointment.slotId`** to match the DB and the audit-preserving workflow. The business model is 1:N (one slot can host multiple appointment lifecycle rows for audit).

### 7. Approver(s)

Business owner (clinical workflow policy decision). DBA confirms either path's technical feasibility. Recommendation is 1:N.

### 8. If approved

- File: `database/schema.prisma`.
- Change: `model Appointment { … slotId String? @map("slot_id") @db.Uuid … }` — remove `@unique`.
- No SQL migration required. Drift line at `drift.evidence.sql:495` disappears from future `migrate diff` outputs.

---

## OWN-05 — `invoices.appointment_id` uniqueness

### 1. Current PostgreSQL design

`invoices.appointment_id UUID REFERENCES appointments(id) ON DELETE SET NULL` — **not unique**. Multiple `invoices` rows may reference the same appointment (supports void-and-reissue: an invoice marked `cancelled` + a reissued correct invoice can share the originating `appointment_id` while the voided row remains for audit).

### 2. What Prisma proposes

`CREATE UNIQUE INDEX "invoices_appointment_id_key" ON "invoices"("appointment_id")` — because the Prisma schema declares `appointmentId @unique`.

### 3. Affected workflows

- Invoice reissue (PFSR F1): current practice is to mark the wrong invoice `cancelled` and create a new one with the correct line items; both point at the same `appointment_id`.
- Rev 1.1 split-payment / per-payment receipts (PAC-SEC-016): the receipts attach to payments, not invoices, so this is not directly affected — but the invoice-reissue pattern remains valuable.

### 4. Business consequence

- **Keep 1:N (adopt Prisma to match the DB — remove `@unique`)**: invoice history with void-and-reissue preserved; multiple historical invoices per appointment allowed.
- **Enforce 1:1 (apply the unique index)**: each appointment can have at most one invoice. Reissues require hard-deleting or re-pointing the invoice (loses audit). Would force a separate audit table for void history.

### 5. Risk

- Data integrity: applying the unique index **would fail** if any appointment already has > 1 invoice. Pre-flight count required on a clone.
- Concurrency: unique index would make concurrent "void + reissue" sequences conflict.
- Migration risk: as OWN-04 — safe failure on duplicates, hard block until resolved.

### 6. Recommendation

**ADJUST_PRISMA — remove `@unique` from `Invoice.appointmentId`**. Business model is 1:N with audit history.

### 7. Approver(s)

Business owner (billing-reissue policy). DBA confirms technical feasibility. Recommendation is 1:N.

### 8. If approved

- File: `database/schema.prisma`.
- Change: `model Invoice { … appointmentId String? @map("appointment_id") @db.Uuid … }` — remove `@unique`.
- No SQL migration required. Drift line at `drift.evidence.sql:513` disappears from future `migrate diff` outputs.

---

## OWN-04 + OWN-05 — Business-integrity addendum (2026-11-29)

Removing `@unique` on `appointments.slot_id` and `invoices.appointment_id` preserves the 1:N audit relationship but creates a second question: **how is "no duplicate active row" enforced** when the relational constraint is 1:N? This addendum answers that per decision, with concrete PostgreSQL mechanisms and service-layer requirements.

### OWN-04 · Appointment-slot integrity rules

The rule set:

| Invariant | Mechanism | Where enforced |
|---|---|---|
| **One slot can host many historical appointment rows** (cancelled, rescheduled, no-show) | FK `slot_id` + 1:N relationship | DB |
| **At most one active appointment per slot at any moment** | Partial unique index on `appointments(slot_id) WHERE status IN ('scheduled','confirmed','in_progress')` — corrected per F-04-01 (the enum has no `checked_in` value). See `OWN04_OWN05_FINAL_INTEGRITY_REVIEW.md` for the complete enum content and correction rationale. | DB |
| **Cancelling vacates the slot** | Service writes `status='cancelled'`, `cancelled_at=NOW()`, `cancelled_by=<user>`, `cancel_reason=…` in a transaction | Application + DB |
| **Reinstating a cancelled appointment requires a fresh active row, not an UPDATE back to active** | Partial index would fail-safe on a cancelled → scheduled UPDATE if another active row exists | DB (fail-safe) + Application (explicit new-row discipline) |
| **No concurrent double-book on the same slot** | Current implementation: atomic claim via `tx.appointmentSlot.updateMany({ where: { id, isBooked: false, isBlocked: false }, data: { isBooked: true } })` + `claimed.count === 1` assertion (`appointments.service.ts:148`); the UPDATE's row-level write lock serialises concurrent attempts. The partial unique index (above) is defence in depth. `SELECT … FOR UPDATE` is a valid alternative but not what the code does today (F-04-05). | Application + DB |

**Required DB objects (future migration, not in this PR)**:

```sql
-- Partial unique index: one active appointment per slot
-- Active set covers only statuses present in appointment_status enum
-- (enum excludes 'checked_in' — see OWN04_OWN05_FINAL_INTEGRITY_REVIEW F-04-01).
CREATE UNIQUE INDEX appointments_slot_id_active_uniq
  ON appointments(slot_id)
  WHERE slot_id IS NOT NULL
    AND status IN ('scheduled','confirmed','in_progress');

-- Optional supporting index for the active-status lookup
-- (already covered by idx_appt_status in schema.sql if present; verify before adding)
```

The partial index is the authoritative guarantor. It permits:

- `(slot_X, status=cancelled)` + `(slot_X, status=scheduled)` — reinstatement after cancel.
- `(slot_X, status=rescheduled)` + `(slot_X, status=scheduled)` — old row flagged, new row created (the canonical reschedule path).
- `(slot_X, status=no_show)` + `(slot_X, status=scheduled)` — walk-in replacement after a no-show.

It blocks:

- Two concurrent `scheduled` rows on the same `slot_X` — the second INSERT fails with `23505 unique_violation` on `appointments_slot_id_active_uniq`.
- An UPDATE that would move a second row into an active status while another already-active row exists on the same slot.

**Application transaction requirements**:

Booking flow (`appointments.service.ts :: createAppointment`):

```ts
await prisma.$transaction(async (tx) => {
  // 1. Lock the slot row to serialise concurrent booking attempts
  const slot = await tx.$queryRaw<SlotRow[]>`
    SELECT id, is_booked, is_blocked
      FROM appointment_slots
     WHERE id = ${dto.slotId}
       AND clinic_id = ${clinicId}
     FOR UPDATE
  `;
  if (!slot[0] || slot[0].is_booked || slot[0].is_blocked) {
    throw new ConflictException('Slot no longer available');
  }

  // 2. Create the appointment (partial unique index is the final guard)
  const appt = await tx.appointment.create({ data: { ..., slotId: slot[0].id, status: 'scheduled' } });

  // 3. Mark the slot booked
  await tx.appointmentSlot.update({ where: { id: slot[0].id }, data: { isBooked: true } });

  return appt;
}, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
```

The `FOR UPDATE` lock serialises concurrent inserts for the same `slot_id`; the partial unique index is defence in depth against races that bypass the service (direct SQL, admin scripts).

Cancel flow (`appointments.service.ts :: cancelAppointment`):

```ts
await prisma.$transaction(async (tx) => {
  const appt = await tx.appointment.findUniqueOrThrow({ where: { id, clinicId } });
  if (appt.status === 'cancelled') return appt; // idempotent

  await tx.appointment.update({
    where: { id },
    data: { status: 'cancelled', cancelledAt: new Date(), cancelledBy: userId, cancelReason: reason },
  });

  // Vacate the slot so a replacement booking can use the partial unique index safely
  if (appt.slotId) {
    await tx.appointmentSlot.update({ where: { id: appt.slotId }, data: { isBooked: false } });
  }
});
```

Reschedule flow (`appointments.service.ts :: rescheduleAppointment`):

```ts
await prisma.$transaction(async (tx) => {
  // 1. Mark the old appointment as rescheduled; vacate its slot
  await tx.appointment.update({
    where: { id: oldId },
    data: { status: 'rescheduled', cancelledAt: new Date(), cancelReason: 'rescheduled' },
  });
  if (oldAppt.slotId) {
    await tx.appointmentSlot.update({ where: { id: oldAppt.slotId }, data: { isBooked: false } });
  }

  // 2. Lock + book the new slot (FOR UPDATE), create new appointment with rescheduled_from_id
  const [newSlot] = await tx.$queryRaw<SlotRow[]>`SELECT id FROM appointment_slots WHERE id = ${newSlotId} FOR UPDATE`;
  // ... same guards as booking flow ...
  const newAppt = await tx.appointment.create({ data: { ..., slotId: newSlot.id, status: 'scheduled', rescheduledFromId: oldId } });
  await tx.appointmentSlot.update({ where: { id: newSlot.id }, data: { isBooked: true } });
});
```

**Edge cases + risks**:

- **No-show replacement**: if `(slot_X, status=no_show)` exists and a walk-in replacement is inserted as `(slot_X, status=scheduled)`, the partial index permits it. Policy: the receptionist marks the no-show first (one UPDATE), then books the replacement (one INSERT). Two statements in the same session; no race.
- **Concurrent cancel + reinstatement**: unlikely but possible. If user A cancels and user B reinstates in overlapping transactions, serialisability is preserved by the `FOR UPDATE` on the slot row.
- **Direct-SQL admin fixups** that bypass the service layer are still bound by the partial unique index — a bulk reinstatement that forgets to cancel the active row elsewhere will fail with `23505` and roll back cleanly.
- **Partial-index creation on the live DB**: `CREATE UNIQUE INDEX` without `CONCURRENTLY` takes `ACCESS EXCLUSIVE` and blocks writes; on `appointments` (a hot table) this is noticeable. **Recommended**: `CREATE UNIQUE INDEX CONCURRENTLY appointments_slot_id_active_uniq …` — slower but non-blocking. Must run outside a transaction (own migration file, no implicit BEGIN).
- **Existing data violations**: before adding the partial index, run `SELECT slot_id, COUNT(*) FROM appointments WHERE slot_id IS NOT NULL AND status IN ('scheduled','confirmed','in_progress') GROUP BY slot_id HAVING COUNT(*) > 1`. Any hit blocks the migration; reconciliation must happen first.

**Proposed implementation scope (gated on OWN-04 approved + separate migration PR)**:

1. `database/schema.prisma`: remove `@unique` from `Appointment.slotId`.
2. Future migration folder `database/migrations/YYYYMMDDHHMMSS_appointments_slot_id_active_partial_unique/`:
   - `migration.sql`: `CREATE UNIQUE INDEX CONCURRENTLY appointments_slot_id_active_uniq ON appointments(slot_id) WHERE slot_id IS NOT NULL AND status IN ('scheduled','confirmed','in_progress');`.
   - `rollback.sql`: `DROP INDEX IF EXISTS appointments_slot_id_active_uniq;`.
   - README with the pre-flight violation check SQL.
3. `database/schema.sql`: mirror the partial index so `setup.sql` reproduces it.
4. Service transaction audit (`apps/api/src/modules/appointments/appointments.service.ts`): the booking flow already uses `prisma.$transaction` + the atomic-claim pattern (`updateMany` with `isBooked: false` + `claimed.count === 1`) — this is a different serialisation mechanism from `SELECT … FOR UPDATE` and is correct as-is. Stage 2 adds either (a) the partial unique index as last-line defence (minimal change), or (b) optionally promotes the atomic claim to an explicit `SELECT … FOR UPDATE` for symmetry with OWN-05; the TypeScript snippets above illustrate option (b). Add integration specs (`appointments-slot-active-partial-unique.int.spec.ts`) covering: successful atomic claim, second concurrent insert blocked by the partial index with SQLSTATE 23505, cancel-then-rebook round-trip.
5. Validation: on disposable PG 18.6, insert two `(slot_X, status=scheduled)` rows → expect second INSERT fails with `23505 unique_violation` on `appointments_slot_id_active_uniq`; cancel the first, then insert a new `scheduled` → expect success.

### OWN-05 · Invoice-to-appointment integrity rules

The rule set:

| Invariant | Mechanism | Where enforced |
|---|---|---|
| **One appointment can host many historical invoice rows** (cancelled / voided) | FK `appointment_id` + 1:N relationship | DB |
| **At most one active invoice per appointment at any moment** | Partial unique index on `invoices(appointment_id) WHERE status NOT IN ('cancelled','refunded')` — corrected per F-05-01 (`refunded` is a void-equivalent terminal state and must not block reissue). | DB |
| **Legitimate multiple invoices per appointment** (deposit + balance, inter-session billing) | NULL `appointment_id` for deposits, OR dedicated field (e.g. `invoice_sequence` + `parent_invoice_id`) if the business later needs it | Application + schema (future enhancement) |
| **Voiding an invoice preserves its row, creates a new active one** | `status='cancelled'` on the old row; new row with `status='draft'→'open'` | Application + DB |
| **Refunds + credit notes track back to the originating payment** | `refunds` table (future, OBJ-237) with FK to `payments(id)` | DB (future) |
| **Partial billing / instalments** | One active invoice per appointment; the invoice may carry multiple `payments` rows reflecting instalments (existing pattern) | Application |
| **No concurrent double-invoice on the same appointment** | Current implementation: `billing.service.ts::create()` does **not** wrap the invoice creation in `prisma.$transaction` and does **not** acquire a row lock on the appointment (F-05-07). The partial unique index above is the sole guarantee today. Stage 2 adds a service-layer `prisma.$transaction` with `SELECT … FOR UPDATE` on the appointment row for defence in depth. | Application (Stage 2) + DB (now) |

**Required DB objects (future migration, not in this PR)**:

```sql
-- Partial unique index: one active invoice per appointment
-- Excludes both 'cancelled' and 'refunded' terminal states so reissue after
-- a full refund is permitted (F-05-01).
CREATE UNIQUE INDEX invoices_appointment_id_active_uniq
  ON invoices(appointment_id)
  WHERE appointment_id IS NOT NULL
    AND status NOT IN ('cancelled','refunded');
```

The partial index permits:

- `(appt_X, status=cancelled)` + `(appt_X, status=open)` — void and reissue.
- `(appt_X, status=cancelled)` + `(appt_X, status=cancelled)` + `(appt_X, status=open)` — multiple failed reissue attempts + the final correct invoice.
- `(appt_X, status=open)` with multiple `payments` rows against it — the existing deposit + balance pattern via the `payments` table (not a second invoice).
- `(NULL, status=open)` — a one-off invoice not tied to an appointment (standalone sale, future scope).

It blocks:

- Two concurrent `status='open'` invoices on the same `appt_X` — the second INSERT fails with `23505`.
- Reissuing a wrong invoice without first voiding the active one.

**Application transaction requirements**:

Invoice creation (`billing.service.ts :: createInvoice`):

```ts
await prisma.$transaction(async (tx) => {
  // 1. Lock the appointment row (if the invoice is appointment-anchored)
  if (dto.appointmentId) {
    const appt = await tx.$queryRaw`SELECT id FROM appointments WHERE id = ${dto.appointmentId} AND clinic_id = ${clinicId} FOR UPDATE`;
    if (!appt.length) throw new NotFoundException('Appointment not found');
  }

  // 2. Create the invoice (partial unique index is the final guard)
  const invoice = await tx.invoice.create({ data: { ..., status: 'draft' } });
  return invoice;
});
```

Void + reissue flow (`billing.service.ts :: voidInvoice` + `createInvoice`):

```ts
// Two separate transactions, in order: void first, then reissue.
// The void MUST complete before the reissue so the partial unique index is honoured.
await voidInvoice(id, userId, reason);      // UPDATE sets status='cancelled'
const reissued = await createInvoice(...);  // INSERT with status='draft'
```

Refund flow (gated on Rev 1.1 OBJ-237 landing):

```ts
await prisma.$transaction(async (tx) => {
  // Dentist approval precondition checked outside the tx or earlier in this tx
  const refund = await tx.refund.create({
    data: {
      paymentId, clinicId, amount, approvedByDentistId, approvedAt,
      executedByUserId: userId, reason, ...
    },
  });
  // Mark the originating payment refunded (existing semantic)
  await tx.payment.update({ where: { id: paymentId }, data: { status: 'refunded' } });
  // Recompute invoice balance via existing service
  await recomputeInvoiceBalance(tx, invoiceId);
});
```

**Edge cases + risks**:

- **Partial billing / instalments**: existing pattern uses one invoice + many `payments` rows. Partial index permits this. If business later needs separate invoices per instalment, the schema needs a `parent_invoice_id` or `invoice_series_id` (not in this PR).
- **Deposit before appointment**: if a deposit invoice is required before the appointment exists, create the invoice with `appointment_id = NULL`; link the appointment later via UPDATE. Partial index condition `WHERE appointment_id IS NOT NULL` lets multiple NULL-appointment invoices coexist (fine for deposits), then the link adds the appointment uniquely.
- **Reissue chain**: `(appt_X, cancelled)` × N + `(appt_X, open)` × 1 is permitted. The chain can grow long on much-reissued appointments; add a reporting query to flag reissue chains > 3 for audit.
- **Credit notes** (future): a separate `credit_notes` table referencing the originating invoice; not a second invoice row. Not in this PR.
- **Direct-SQL admin fixups**: still bound by the partial unique index.
- **Partial-index creation on a live DB**: use `CREATE UNIQUE INDEX CONCURRENTLY` as above; pre-flight violation check: `SELECT appointment_id, COUNT(*) FROM invoices WHERE appointment_id IS NOT NULL AND status NOT IN ('cancelled','refunded') GROUP BY appointment_id HAVING COUNT(*) > 1`.

**Proposed implementation scope (gated on OWN-05 approved + separate migration PR)**:

1. `database/schema.prisma`: remove `@unique` from `Invoice.appointmentId`.
2. Future migration folder `database/migrations/YYYYMMDDHHMMSS_invoices_appointment_id_active_partial_unique/`:
   - `migration.sql`: `CREATE UNIQUE INDEX CONCURRENTLY invoices_appointment_id_active_uniq ON invoices(appointment_id) WHERE appointment_id IS NOT NULL AND status NOT IN ('cancelled','refunded');`.
   - `rollback.sql`: `DROP INDEX IF EXISTS invoices_appointment_id_active_uniq;`.
   - README with pre-flight check SQL + reissue-chain audit query.
3. `database/schema.sql`: mirror the partial index.
4. Service transaction audit (`apps/api/src/modules/billing/billing.service.ts`): current `create()` does **not** wrap in `prisma.$transaction` and does **not** lock the appointment row (F-05-07). Stage 2 **adds** both (not "confirms" — they are absent today). Also bundle the `nextInvoiceNumber()` `COUNT(*) + 1` race fix (F-05-06) and the parallel `nextPatientCode()` race, since the same fix shape (per-clinic advisory lock or a `clinic_counters` table) addresses both. Add integration specs (`invoices-appointment-active-partial-unique.int.spec.ts`) covering: successful first invoice, second concurrent create blocked by the partial index with SQLSTATE 23505, void-and-reissue round-trip.
5. Validation: on disposable PG 18.6, insert two `(appt_X, status=open)` rows → second fails with `23505`; cancel the first, insert → success.

### Summary addendum

| ID | Partial unique index | Pre-flight check | App transaction | New migration folder |
|---|---|---|---|---|
| OWN-04 | `appointments_slot_id_active_uniq` ON `appointments(slot_id) WHERE slot_id IS NOT NULL AND status IN ('scheduled','confirmed','in_progress')` | `SELECT slot_id, COUNT(*) … HAVING COUNT(*) > 1` | Existing atomic-claim (`updateMany` + `count===1`) on `appointment_slots`; verify `createAppointment` / `rescheduleAppointment`; cancel vacates `is_booked`. No-show vacating is an owner decision (F-04-07). | `appointments_slot_id_active_partial_unique/` |
| OWN-05 | `invoices_appointment_id_active_uniq` ON `invoices(appointment_id) WHERE appointment_id IS NOT NULL AND status NOT IN ('cancelled','refunded')` | Same shape on `invoices` | **Stage-2 hardening required**: current `billing.service.ts::create()` does NOT wrap with `$transaction` or lock the appointment row (F-05-07). Also: `nextInvoiceNumber()` has a known `COUNT(*)+1` race (F-05-06) that should be bundled. | `invoices_appointment_id_active_partial_unique/` |

Approval of OWN-04 and OWN-05 as recommended (1:N) is a **two-stage** decision:

- **Stage 1 (Prisma alignment)**: 1-char `schema.prisma` edit per decision; zero SQL executes. Can land immediately in the Prisma-side alignment PR.
- **Stage 2 (partial unique index + service hardening)**: separate PR per index, with pre-flight violation check, `CREATE INDEX CONCURRENTLY`, service-layer transaction audit, and integration specs. Gated on backup / restore drill (PAC-LG-007) because the index creation touches a production hot table.

Stage 1 is risk-free and testable in isolation. Stage 2 is the business-integrity guarantee the partial index provides.

---

## Summary table — decisions

| ID | Decision | Recommendation | Approver(s) | Files if approved |
|---|---|---|---|---|
| OWN-01 | `audit_logs.ip_address` VARCHAR(n) → TEXT? | **KEEP_EXISTING (VARCHAR)** unless IPv6 CIDR usage grows | Owner | None (keep) or `schema.prisma` + `schema.sql` + one SQL migration (widen) |
| OWN-02 | `clinics.settings` add `'{}'` default? | **ADJUST_PRISMA** — add `@default("{}")` only | Owner + DBA | `database/schema.prisma` |
| OWN-03 | `chairs.color` NOT NULL or NULLable? | **ADJUST_PRISMA** — `color String` (non-optional) | Owner + DBA | `database/schema.prisma` |
| OWN-04 | `appointments.slot_id` 1:1 or 1:N? | **ADJUST_PRISMA** — remove `@unique` (1:N) **+** add partial unique index `appointments_slot_id_active_uniq` as Stage 2 (see addendum) | Owner | Stage 1: `database/schema.prisma`; Stage 2: new migration folder + `database/schema.sql` mirror + service transaction audit |
| OWN-05 | `invoices.appointment_id` 1:1 or 1:N? | **ADJUST_PRISMA** — remove `@unique` (1:N) **+** add partial unique index `invoices_appointment_id_active_uniq` as Stage 2 (see addendum) | Owner | Stage 1: `database/schema.prisma`; Stage 2: new migration folder + `database/schema.sql` mirror + service transaction audit |

If all five recommendations are approved: **zero SQL executes against any database**; four edits land in `database/schema.prisma`; the net Prisma-side alignment PR is small, focused, and testable on disposable PG 18.6 before any production consideration.

## How to record decisions

For each ID above, record the outcome in a project ticket or in this document's §Appendix below:

```
OWN-01: <KEEP_EXISTING | ADJUST_SQL (widen)>  — approved by <name> on <date>
OWN-02: <ADJUST_PRISMA | ADJUST_SQL | BOTH>   — approved by <name> on <date>
OWN-03: <ADJUST_PRISMA | ADJUST_SQL (allow NULL) | KEEP_EXISTING>  — approved by <name> on <date>
OWN-04: <ADJUST_PRISMA (1:N) | ADOPT_PRISMA (1:1 — requires workflow rework)>  — approved by <name> on <date>
OWN-05: <ADJUST_PRISMA (1:N) | ADOPT_PRISMA (1:1 — requires workflow rework)>  — approved by <name> on <date>
```

## Appendix — decision records

### F-04-06 — Ownership of `appointment_slots.is_booked`

- Selected option: **A** — appointment records authoritative, flag is a transactionally maintained consistency marker
- Decision status: **APPROVED**
- Approved by: **Ravindra Kumar Shori** (Business Owner, Database Architect, DBA, Lead Programmer)
- Decision date: **2026-11-29**
- Rationale: Appointment records must remain the single authoritative source of booking state. The operational flag improves availability-query efficiency without creating a second independent authority.
- Approved architectural principles (from the decision statement):
  1. Appointment records remain authoritative.
  2. `is_booked` is not an independent source of truth.
  3. Booking, cancellation and rescheduling must maintain appointment records and `is_booked` consistently within the same database transaction.
  4. Transaction failures must not leave partially updated booking state.
  5. A reconciliation mechanism must detect and report inconsistencies and support controlled repair.
  6. The appointment partial unique index remains a separate implementation safeguard subject to its applicable approval gates (F-04-APPX).

### F-04-07 — No-show slot release policy

- Selected option: **C** — configurable hybrid policy (per-clinic grace period; optional automatic release; manual release by authorised staff; auditable)
- Decision status: **APPROVED**
- Approved by: **Ravindra Kumar Shori** (Business Owner, Database Architect, DBA, Lead Programmer)
- Decision date: **2026-11-29**
- Rationale: the hybrid policy provides clinics with operational flexibility while retaining staff oversight, configurable automation, appointment history and reliable booking integrity.
- Approved policy (10 provisions):
  1. Each clinic may configure its own no-show grace period.
  2. Authorised clinic staff may review and manually release eligible no-show appointment slots.
  3. Automatic slot release may be enabled or disabled independently by each clinic.
  4. Automatic release must respect the clinic's configured grace period and approved eligibility conditions.
  5. Appointments already cancelled, completed, rescheduled or in progress must not be released by the no-show process.
  6. No-show classification and slot release must remain distinguishable operations.
  7. Every manual or automatic release must be auditable: appointment id, clinic id, action, timestamp, actor or automation identity, applicable policy.
  8. Release operations must be concurrency-safe and idempotent.
  9. Appointment records remain the authoritative source of booking state in accordance with approved decision F-04-06.
  10. `appointment_slots.is_booked` must be maintained transactionally with the appointment lifecycle.
- Conditions / implementation notes: Implementation status NOT IMPLEMENTED; production status NOT AUTHORISED. Stage 2 implementation must define (a) valid grace-period configuration bounds, (b) the complete no-show eligibility state machine, (c) staff permissions and automated-job identity, (d) automatic release configuration + audit, (e) transactional consistency + concurrent-booking behaviour, (f) reconciliation and recovery procedures. Depends on landing of F-04-APPX appointment partial unique index.

### F-05-02 — Active invoice status policy

- Selected option: **Approve the proposed predicate** — `status NOT IN ('cancelled', 'refunded')`
- Decision status: **APPROVED**
- Approved by: **Ravindra Kumar Shori** (Business Owner, Database Architect, DBA, Lead Programmer)
- Decision date: **2026-11-29**
- Approved business interpretation:
  - Statuses that occupy appointment-level active invoice uniqueness: `draft`, `sent`, `partially_paid`, `paid`, `overdue`.
  - Statuses that do not: `cancelled`, `refunded`.
- Approved architectural principles:
  1. Cancelled and fully refunded invoices remain preserved as historical financial records.
  2. Partial refunds do not automatically release appointment-level invoice uniqueness. The invoice remains active through its `partially_paid` state.
  3. A replacement invoice may be created after the original invoice reaches an approved terminal state.
  4. Deposits with `appointment_id IS NULL` are excluded from appointment-specific uniqueness enforcement.
  5. The database partial unique index is a separate implementation safeguard, subject to F-05-APPX approval.
  6. The predicate must be revisited if future invoice statuses or lifecycle transitions are introduced.
- Conditions / implementation notes: Implementation status NOT IMPLEMENTED; production status NOT AUTHORISED. Implementation dependencies: implement the `overdue` transition mechanism (currently an orphan enum — written nowhere, read by reports/analytics); define and test the complete invoice state machine; populate `invoices.cancelled_at` during cancellation; add deposit workflow tests (NULL `appointment_id`); remediate invoice numbering concurrency (`nextInvoiceNumber()` COUNT(\*)+1 race, F-05-06 — plus parallel `nextPatientCode()` race); add transactional invoice creation safeguards (F-05-07 — wrap `billing.service.ts::create()` in `prisma.$transaction` + `SELECT … FOR UPDATE` on the appointment row); validate PostgreSQL 18.6 and Prisma 5.22 compatibility.

### F-05-03 — Partial refund modelling (architectural direction)

- Selected option: **B** — Dedicated Refund Ledger
- Decision status: **APPROVED — CONDITIONS APPLY**
- Approved by: **Ravindra Kumar Shori** (Business Owner, Database Architect, DBA, Lead Programmer)
- Decision date: **2026-11-29**
- Mandatory conditions:
  1. Payments and refunds remain distinct financial records.
  2. Refund amounts are positive values in the refund ledger.
  3. Multiple partial refunds per payment must be supported.
  4. Gateway refund identifiers are stored separately from payment identifiers.
  5. Refund request, approval, gateway acceptance, processing, successful completion and failure are distinct lifecycle events.
  6. Only successfully processed refunds affect refunded totals and invoice/payment accounting.
  7. Cumulative refund limits must be protected against concurrent requests.
  8. A cached aggregate or CHECK constraint alone is **not** sufficient to guarantee ledger consistency — serialisation under concurrency is required.
  9. Auditability and reconciliation are mandatory.
- Governance scope granted: **Owner decision approved only.** Architecture/design technical verification, implementation completion and production adoption remain **NOT AUTHORISED**.

### F-05-03a — Historical refund backfill strategy

- Selected option: **3** — Read-only shadow backfill (additive)
- Decision status: **APPROVED — CONDITIONS APPLY**
- Approved by: **Ravindra Kumar Shori**
- Decision date: **2026-11-29**
- Mandatory conditions:
  1. Preserve original negative Payment records unchanged.
  2. Do not delete, rewrite, deactivate or mutate historical financial rows.
  3. Backfilled refund ledger rows must be identifiable as historical/backfill-originated.
  4. Reconcile source and shadow records by count, amount, payment reference and available identifiers.
  5. Define a single authoritative reporting source and prevent double-counting.
  6. Any later archival or removal of historical negative Payment rows requires **separate owner approval**.
- Governance scope granted: Owner decision approved only.

### F-05-03b — `payment_method` enum reconciliation

- Selected option: **2** — Separate migration
- Decision status: **APPROVED — CONDITIONS APPLY**
- Approved by: **Ravindra Kumar Shori**
- Decision date: **2026-11-29**
- Mandatory conditions:
  1. First reconcile the committed SQL enum vs application code discrepancy around `razorpay`.
  2. Review committed schema, migration DDL, Prisma schema, application code and generated client as part of that reconciliation.
  3. Do not access production databases or credentials.
  4. If production introspection becomes necessary, obtain **separate explicit owner approval** first.
  5. Do not widen the enum on an unverified assumption.
  6. Validate chosen resolution and PostgreSQL 18.6 migration behaviour on a disposable database.
  7. This migration is **separate** from the refund-ledger migration.
- Governance scope granted: Owner decision approved only.

### F-05-03c — Webhook-initiated refund approver semantics

- Selected option: **2** — Nullable approver with source-specific rules
- Decision status: **APPROVED — CONDITIONS APPLY**
- Approved by: **Ravindra Kumar Shori**
- Decision date: **2026-11-29**
- Mandatory conditions:
  1. `source` represents refund **initiation** source, not the channel through which later gateway events arrive.
  2. A manually initiated refund requiring dentist approval must retain its dentist approver identity and approval timestamp when a Razorpay webhook later reports processing or completion.
  3. A gateway-originated refund may have a NULL dentist approver where business policy permits.
  4. Consistency between initiation source, approver identity and approval timestamp must be defined and enforced.
  5. Gateway event identity and processing-actor records are kept **separate** from initiation source and approval record.
  6. Do **not** create a fictional system user to satisfy an approver requirement.
- Governance scope granted: Owner decision approved only.

### F-05-03d — `refund.failed` webhook handling

- Selected option: **1** — Include in the same future Stage 2 refund-ledger PR
- Decision status: **APPROVED — CONDITIONS APPLY**
- Approved by: **Ravindra Kumar Shori**
- Decision date: **2026-11-29**
- Mandatory conditions:
  1. Webhook signature validation.
  2. Reliable payment/refund matching.
  3. Duplicate event and delivery handling.
  4. Out-of-order event handling.
  5. Valid state-transition enforcement.
  6. Protection against stale events overwriting later authoritative states.
  7. Retention of failure details and controlled retry semantics.
  8. Event-level idempotency and reconciliation.
  9. A unique refund id alone is **not** a complete webhook-idempotency solution.
  10. Gateway acceptance must **not** be treated as successful cash movement.
- Governance scope granted: Owner decision approved only.

---

### Governance distinctions (apply to all F-05-03* approvals above)

| Gate | Status |
|---|---|
| 1. Owner decision approved | ✅ APPROVED — CONDITIONS APPLY (2026-11-29) |
| 2. Architecture / design technically verified | ❌ NOT AUTHORISED |
| 3. Implementation completed and tested | ❌ NOT AUTHORISED |
| 4. Production adoption authorised | ❌ NOT AUTHORISED (NO-GO) |

Only Gate 1 is granted by this approval. Stage 2 implementation and PR #4 merge remain **NOT AUTHORISED**.

---

### F-02 — Refund concurrency protection (Gate 2 design approval)

- Selected option: **B — Atomic conditional claim**
- Decision status: **APPROVED — CONDITIONS APPLY**
- Approved by: **Ravindra Kumar Shori** (Business Owner, Database Architect, DBA, Lead Programmer)
- Decision date: **2026-11-29**
- Approval scope: **design approval only**. Implementation status: **NOT IMPLEMENTED**. Production adoption: **NOT AUTHORISED**.
- Mandatory conditions:
  1. Use an atomic conditional database update to protect cumulative refund amounts.
  2. Enforce invariant `refunded_amount + reserved_refund_amount <= payment.amount`.
  3. Verify the affected-row count; a failed claim must abort the transaction.
  4. Apply the mechanism within the refund `$transaction`.
  5. Preserve the approved reservation model under F-05-03f.
  6. Follow the documented lock acquisition order: `payments → invoices → patients`.
  7. Use the documented `ReadCommitted` transaction strategy.
  8. Document retry handling for genuinely retryable database errors — do **not** assume every transaction failure is a serialisation failure.
  9. Database CHECK constraints are defence-in-depth, not the primary concurrency mechanism.
  10. Include reconciliation between payment aggregates and the refund ledger.
- Replacement constraint: the approved atomic-claim design may not be replaced by an alternative without further owner approval.
- Governance scope granted: Gate 2 design only. Gates 3 (implementation + tests) and 4 (production) remain NOT AUTHORISED.
- Source: [docs/database/F05_03_GATE2_REMEDIATION_ANALYSIS.md](docs/database/F05_03_GATE2_REMEDIATION_ANALYSIS.md) §5.

### F-04 — Refund audit contract (Gate 2 design approval)

- Selected option: **Documented refund audit contract, including AuditAction enum expansion**
- Decision status: **APPROVED — CONDITIONS APPLY**
- Approved by: **Ravindra Kumar Shori**
- Decision date: **2026-11-29**
- Approval scope: **design approval only**. Implementation status: **NOT IMPLEMENTED**. Production adoption: **NOT AUTHORISED**. No schema or migration changes are authorised by this approval.
- Mandatory conditions:
  1. Record every material refund lifecycle transition.
  2. Insert audit records within the same `$transaction` as the corresponding refund state mutation.
  3. Preserve actor identity, clinic identity, entity identity, old/new state, correlation identifiers, and relevant gateway references.
  4. System/webhook actions must **not** use fictional user identities (consistent with F-05-03c).
  5. Redact sensitive gateway information.
  6. Adopt the documented 12-event audit matrix (remediation §6.3).
  7. Expand `AuditAction` to include `approve`, `reject`, `reverse`, `reconcile`, `refund`. Preserve existing values (`create`, `update`, `delete`, `login`, `logout`, `payment`, `export`).
  8. Document the required enum migration as **future implementation work only** — no migration is authorised by this approval.
- Governance scope granted: Gate 2 design only.
- Source: [docs/database/F05_03_GATE2_REMEDIATION_ANALYSIS.md](docs/database/F05_03_GATE2_REMEDIATION_ANALYSIS.md) §6.

### F-05-03e — Maker-checker policy for refunds

- Selected option: **B — Configurable clinic-level policy, default ON**
- Decision status: **APPROVED — CONDITIONS APPLY**
- Approved by: **Ravindra Kumar Shori**
- Decision date: **2026-11-29**
- Approval scope: **owner decision only**. Implementation status: **NOT IMPLEMENTED**. Production adoption: **NOT AUTHORISED**.
- Mandatory conditions:
  1. Default `maker_checker_required = true`.
  2. Default `self_approval_threshold_inr = null`.
  3. Default approver roles: `dentist`, `clinic_admin`, `super_admin`.
  4. Only `clinic_admin` may modify clinic-level refund policy.
  5. Policy changes must be audited (via the F-04 audit contract).
  6. Every refund approval must capture the resolved policy snapshot in the audit row.
  7. Receptionist and assistant roles must **never** approve refunds.
  8. Webhook-originated refunds are exempt from maker-checker.
  9. Preserve the documented policy-change controls, including audit trail and rate limiting.
  10. Record any policy override and its reason.
- Dependencies: F-05-03 Option B ✅; F-04 audit contract ✅ (design-only).
- Source: [docs/database/F05_03e_MAKER_CHECKER_OWNER_DECISION_BRIEF.md](docs/database/F05_03e_MAKER_CHECKER_OWNER_DECISION_BRIEF.md).

### F-05-03f — Refund reservation semantics

- Selected option: **A — Reserve on approval**
- Decision status: **APPROVED — CONDITIONS APPLY**
- Approved by: **Ravindra Kumar Shori**
- Decision date: **2026-11-29**
- Approval scope: **owner decision only**. Implementation status: **NOT IMPLEMENTED**. Production adoption: **NOT AUTHORISED**.
- Mandatory conditions:
  1. Additive design requirement: `payments.reserved_refund_amount Decimal(12,2)`.
  2. Maintain invariant `refunded_amount + reserved_refund_amount <= amount`.
  3. `pending → approved` atomically reserves the approved refund amount.
  4. `approved → processed` releases reservation and increases successfully refunded amount **in the same `$transaction`**.
  5. `approved → failed` releases reservation.
  6. `approved → cancelled` releases reservation where cancellation is permitted.
  7. Pending requests do **not** reserve funds.
  8. Reservation must **not** alter invoice `paidAmount` or invoice `status`.
  9. Gateway-originated refunds may transition directly to `processed` under the approved F-05-03c source-specific rules.
  10. Reconcile the reserved aggregate against refunds in `approved` status.
  11. Unresolved gateway outcomes must follow the documented quarantine and owner-review policy — **never release a reservation merely because a timeout elapsed**.
- Dependencies: F-05-03 Option B ✅; F-02 concurrency mechanism ✅ (design-only); F-04 audit contract ✅ (design-only).
- Source: [docs/database/F05_03f_REFUND_RESERVATION_OWNER_DECISION_BRIEF.md](docs/database/F05_03f_REFUND_RESERVATION_OWNER_DECISION_BRIEF.md).

---

### Pending documentation corrections (NOT APPROVALS)

- **F-01** — `payment_method` enum premise withdrawn. `razorpay` is present in both SQL and Prisma. F-05-03b's specific migration has no work to do. **Applicability correction pending separate owner review.** F-05-03b's historical approval record is preserved unchanged.
- **F-03** — `refund.failed` webhook branch exists as a log-only no-op at [razorpay-webhook.service.ts:76–78](apps/api/src/modules/billing/razorpay/razorpay-webhook.service.ts:76), not an absent handler. F-05-03d's approved implementation intent (handle `refund.failed` in Stage 2 PR) is preserved. **Factual correction pending separate owner review.**

---

Other decisions still **PENDING OWNER APPROVAL**: F-05-04, F-04-APPX, F-05-APPX, OWN-01, OWN-02, OWN-03.

---

## Non-goals (preservation statement)

This document does not:

- Modify Prisma schema, canonical SQL, or application code.
- Create or execute migrations.
- Access any database.
- Commit or push.
- Supersede `PRISMA_POSTGRESQL_RECONCILIATION.md`; it summarises its OWN-* items in plain-English form for the owner's convenience.

Existing documentation (DBA review pack, migration READMEs, PR #4 artefacts) remains untouched.
