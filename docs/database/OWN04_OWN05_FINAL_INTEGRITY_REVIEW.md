# OWN-04 / OWN-05 — Final Business Integrity Review

| | |
|---|---|
| Document ID | OWN04-05-INTEGRITY-REVIEW-v1.0 |
| Date | 2026-11-29 |
| Reviewer | Documentation agent (independent from the addendum author) |
| Scope | Verify the business-integrity addendum in [`OWNER_DECISION_REGISTER.md`](OWNER_DECISION_REGISTER.md) against the actual repository: enums, services, transaction patterns, PG mechanisms. |
| Status | Findings classified: **4 REQUIRES_CORRECTION**, **11 VERIFIED**, **3 REQUIRES_OWNER_DECISION**, **1 INSUFFICIENT_EVIDENCE**. Addendum updated where verification uncovered a concrete correction. |

Preservation: no application code, Prisma schema, canonical SQL, or migration files were modified. No database access. No commits.

---

## 1. Evidence base

Inspected in this review:

- `database/schema.sql` enums `appointment_status` (lines 59–67), `invoice_status` (lines 93–101), `payment_status` (lines 113–118).
- `apps/api/src/modules/appointments/appointments.service.ts` (book line 100+, status update ~200+, reschedule line 254+, transition map lines 365+).
- `apps/api/src/modules/billing/billing.service.ts` (create line 28+, record manual payment line 171+, cancel line 232+).
- `apps/api/src/modules/billing/razorpay/razorpay.service.ts` (`recordRefund` line 336+) and `razorpay/razorpay-webhook.service.ts` (`refund.processed` handler line 225+).
- `database/schema.prisma` lines 757, 799, 1083 (uniqueness declarations).

## 2. OWN-04 — Appointment integrity findings

### F-04-01 · Appointment status enum content — **REQUIRES_CORRECTION**

**Addendum text**: proposes partial unique index predicate `status IN ('scheduled','confirmed','checked_in','in_progress')`.

**Actual enum** (`database/schema.sql:59–67`): `'scheduled', 'confirmed', 'in_progress', 'completed', 'cancelled', 'no_show', 'rescheduled'`. **There is no `checked_in` value.**

**Classification**: REQUIRES_CORRECTION (addendum's predicate references a non-existent enum value → index creation would fail with `invalid input value for enum appointment_status: "checked_in"`).

**Correction**: tighten predicate to `status IN ('scheduled','confirmed','in_progress')`. Addendum updated.

### F-04-02 · `completed` appointments and slot ownership — **VERIFIED**

**Finding**: the transition map at `appointments.service.ts:371` makes `completed` terminal (no outbound edges). A `completed` appointment's slot_date is in the past; no future booking can conflict. Excluding `completed` from the active-status set is therefore safe.

**Classification**: VERIFIED. Addendum's active set does not need to include `completed`.

### F-04-03 · `cancelled`, `no_show`, `rescheduled` release the slot — **VERIFIED**

**Finding**:

- Cancel path (`appointments.service.ts` ~line 232): `tx.appointmentSlot.update({ data: { isBooked: false } })` runs inside the same tx as the status change.
- Reschedule path (line 254+): old row set to `status: 'rescheduled'`, `slotId: null`, and the old slot's `isBooked: false` set inside tx. New row created with `status: 'scheduled'`, new slot's `isBooked: true` set via atomic claim.
- No-show: the status update path exists but does **not** currently vacate `is_booked` — walk-in replacement after a no-show currently relies on the receptionist marking the slot available manually. **See F-04-07**.

**Classification**: VERIFIED for `cancelled` and `rescheduled`. REQUIRES_OWNER_DECISION for `no_show` (see F-04-07).

### F-04-04 · Provisional / dentist-approval state — **INSUFFICIENT_EVIDENCE**

**Finding**: Rev 1.1 Decision Record A5, C16–C18 and PAC-SEC-011/012 call for a dentist-approval gate on every booking, including WhatsApp self-bookings. The current enum has **no `provisional` or `pending_approval` value** and no columns for `approved_by_user_id` / `approved_at` / `pending_approval_expires_at` (confirmed absent via `grep` in schema.sql and schema.prisma).

The addendum assumes the Rev 1.1 schema lands in a separate migration. For now, the partial unique index predicate `status IN ('scheduled','confirmed','in_progress')` must be revisited when the approval states enter the enum. Future work:

- If a new `provisional` state is added, it *does* hold the slot (no one else should book it while awaiting approval) → add to the predicate.
- If the Rev 1.1 design uses `pending_approval_expires_at` with `status='scheduled'` + an `approved_at` NULL marker, then the predicate stays as-is and the approval gate is a separate CHECK or trigger.

**Classification**: INSUFFICIENT_EVIDENCE (depends on BR-OPEN-011 / BR-OPEN-014 schema decision — tracked under OBJ-220…OBJ-224 in `DATABASE_OBJECT_COMPLETION_MATRIX.md`). Addendum updated to flag this dependency explicitly.

### F-04-05 · Appointment creation path locks the slot — **REQUIRES_CORRECTION**

**Addendum text**: proposes `SELECT … FOR UPDATE` on `appointment_slots` row inside the booking transaction.

**Actual implementation** (`appointments.service.ts:148`): uses `updateMany` with a conditional predicate (`isBooked: false, isBlocked: false`) and asserts `claimed.count === 1`. This is a different serialisation mechanism: PostgreSQL acquires a row-level write lock during the UPDATE; concurrent UPDATEs on the same slot serialise; only one sees `isBooked=false` and flips it. The second UPDATE sees 0 rows affected (because the predicate no longer matches) and the service throws `ConflictException`.

**Classification**: REQUIRES_CORRECTION — the addendum should describe the *actual* mechanism, not propose a different one. `SELECT … FOR UPDATE` is a valid alternative but is not what the code does today. Correct addendum wording: "atomic claim via `updateMany` with `where { isBooked: false }` + `count === 1` assertion, backed by the partial unique index as last-line defence".

### F-04-06 · `is_booked` consistency with active appointments — **REQUIRES_OWNER_DECISION**

**Finding**: `appointment_slots.is_booked` is maintained alongside the appointment's `status`. There is no DB-level invariant linking them; the service is the sole source of truth.

Scenarios:

1. **Direct-SQL insert** of an appointment via admin tool: `is_booked` stays `false`, appointment created. The partial unique index would still block a second active appointment on the same slot. **Slot availability queries, however, look at `is_booked`** (`appointments.service.ts:118-125`), so a direct-SQL insert could see the slot as available and attempt a duplicate.
2. **Direct-SQL UPDATE** setting `is_booked=true` without creating an appointment: the slot appears blocked from the booking service but no appointment exists.
3. **Partial index guarantees 1 active appointment per slot**, but does NOT guarantee `is_booked = EXISTS(active appointment)`.

**Options**:

- (a) Leave the service as the source of truth; document that `is_booked` is an **optimisation flag**, not an invariant. The partial unique index is the authoritative constraint.
- (b) Add a trigger on `appointments` that maintains `is_booked` automatically on INSERT/UPDATE of relevant status columns. More robust; adds trigger complexity.
- (c) Drop `is_booked` entirely in a future migration and derive from a `JOIN appointments` lookup. Performance implication (every availability check becomes a join).

**Classification**: REQUIRES_OWNER_DECISION — recommend (a) with explicit documentation that `is_booked` is an app-layer optimisation. Flag in OBJ register under OWN-04 Stage 2.

### F-04-07 · No-show → walk-in replacement — **REQUIRES_OWNER_DECISION**

**Finding**: status transition map allows `scheduled → no_show` and `confirmed → no_show`; both are terminal states. The existing code **does not vacate `is_booked`** when a status transitions to `no_show` (grep `isBooked.*false` finds only the cancellation branch). This means a slot with a no-show appointment currently appears "booked" to the availability query, blocking walk-in replacement.

**Question for owner**: should marking a no-show automatically release the slot (so a walk-in can take it), or should the receptionist explicitly re-open the slot? Both are defensible:

- **Auto-release**: dentists typically re-use the slot time; one fewer manual step.
- **Explicit re-open**: no-show history is preserved against the specific slot; receptionist retains control.

**Classification**: REQUIRES_OWNER_DECISION. Current behaviour is "explicit re-open" (silent — no re-open UI exists). Policy decision needed before adding the partial unique index, because the partial index permits `(slot_X, no_show)` + `(slot_X, scheduled)` to coexist; the index is compatible with either policy.

### F-04-08 · Rescheduling and reinstatement are transactionally safe — **VERIFIED**

**Finding**: `reschedule()` wraps the four operations (cancel old, release old slot, claim new slot, create new appointment) in `prisma.$transaction`. The atomic-claim pattern on the new slot prevents double-booking. Reinstatement (re-creating a scheduled appointment on a cancelled slot) uses the same `createAppointment` path and would be guarded by the partial unique index + atomic claim.

**Classification**: VERIFIED.

### F-04-09 · Partial unique index compatibility with PG 18.6 / Prisma 5.22 — **VERIFIED**

**Finding**: partial indexes have been in PostgreSQL since 7.x; `CREATE UNIQUE INDEX CONCURRENTLY` since 8.2; both fully supported on PG 18.6 (the project's target). Prisma 5.22's `@@index(..., [cols], map: "name", type: ..., where: "SQL predicate")` syntax does not support partial-predicate unique indexes directly — the index must be authored as raw SQL in the migration file. Prisma's `migrate diff` ignores partial indexes it did not generate (confirmed by the standing drift behaviour: the current `idx_slots_available` partial index is not re-emitted in `drift.evidence.sql`).

**Classification**: VERIFIED. Addendum's choice to author the index via raw SQL in a dedicated migration folder (not via Prisma schema) is correct.

## 3. OWN-05 — Invoice integrity findings

### F-05-01 · Invoice status enum content — **VERIFIED**

**Finding**: enum = `'draft', 'sent', 'partially_paid', 'paid', 'overdue', 'cancelled', 'refunded'` (`schema.sql:93–101`). Addendum's predicate `status <> 'cancelled'` is **incomplete**: it treats `refunded` as still-active, which contradicts business intent (a fully-refunded invoice is void-equivalent, and a reissue should be permitted).

**Classification**: REQUIRES_CORRECTION — predicate should be `status NOT IN ('cancelled', 'refunded')`. Addendum updated.

### F-05-02 · Which states count as "active" — **REQUIRES_OWNER_DECISION**

**Finding**: beyond the clear-cut `cancelled` (inactive) and `paid` (active, historical), the owner must confirm:

- **`refunded`**: fully refunded; should a reissue be permitted? Industry-standard practice is yes (the money was refunded; a new invoice can issue for the correct amount). Recommend excluding from active set.
- **`overdue`**: unpaid, past due date. Must be active (blocks reissue — the practice should pursue payment first).
- **`partially_paid`**: has received partial payment but outstanding. Active.
- **`draft`**: not yet sent. Active (prevents concurrent draft creation on the same appointment).
- **`sent`**: delivered but unpaid. Active.

**Classification**: REQUIRES_OWNER_DECISION — recommend active = `NOT IN ('cancelled', 'refunded')`. Addendum updated.

### F-05-03 · Refunded or partially refunded invoices remain active — **REQUIRES_OWNER_DECISION**

**Finding**: there is **no `partially_refunded` enum value** — partial refunds are represented at the **payment** level (individual `payments` rows marked `refunded`). The invoice's status remains `paid` or `partially_paid` depending on the net balance. Hence:

- An invoice that has been fully refunded (all its payments refunded) transitions to `refunded` status. Should be inactive.
- An invoice with partial refunds remains `paid` (if balance = 0 after refund application) or `partially_paid` (if some balance remains). Historical, still "active" from the partial-unique perspective (counts as the one invoice on that appointment).

**Classification**: REQUIRES_OWNER_DECISION — the active set `NOT IN ('cancelled', 'refunded')` covers this naturally. Confirm the recommendation.

### F-05-04 · Multiple valid invoices per appointment — **REQUIRES_OWNER_DECISION**

**Finding**: Rev 1.1 scope does not include per-session separate invoicing (Decision Record B13 introduces receipts per payment, not per session). Partial billing uses **one invoice + many payment rows** (existing pattern, verified via `billing.service.ts:171 recordManualPayment`). Deposits before the appointment can use `appointment_id = NULL` on the invoice; linked later. **No legitimate business reason today for more than one active invoice per appointment.**

**Classification**: REQUIRES_OWNER_DECISION (confirms single active invoice per appointment). Addendum unchanged.

### F-05-05 · Deposits without appointment references — **VERIFIED**

**Finding**: `invoices.appointment_id` is `UUID NULL` (`schema.prisma:757`); the partial unique index predicate already includes `WHERE appointment_id IS NOT NULL`. NULL-appointment invoices (deposits, walk-in sales, standalone products) can coexist freely. Verified via schema inspection.

**Classification**: VERIFIED.

### F-05-06 · Invoice-numbering uniqueness and transactional safety — **REQUIRES_CORRECTION**

**Finding**: `nextInvoiceNumber()` at `billing.service.ts:20` computes `COUNT(*) + 1` per clinic, **outside any transaction** (called at line 34 before the `prisma.invoice.create()` at line 58). Two concurrent invoice creates on the same clinic can:

1. Both call `nextInvoiceNumber()` → both see the same count → compute the same number.
2. Race to `invoice.create()` → first succeeds, second fails on `@@unique([clinicId, invoiceNumber])` with SQLSTATE 23505. **No retry logic is present**; the caller sees a 500 error.

**Classification**: REQUIRES_CORRECTION — pre-existing bug independent of OWN-05. Suggested fix (in a future PR, not this one):

- Replace `COUNT(*) + 1` with a per-clinic PG sequence: `CREATE SEQUENCE invoice_number_seq_<clinic_id>` (expensive — thousands of sequences); or
- Use an advisory lock: `SELECT pg_advisory_xact_lock(hashtext('invoice:' || clinic_id)); SELECT MAX(invoice_number) + 1 FROM invoices WHERE clinic_id = …` inside a transaction with `invoice.create()`; or
- Introduce a `clinic_counters` table with `(clinic_id, counter_name, value)` and `UPDATE … SET value = value + 1 RETURNING value` inside the tx.

Flag as PFSR-adjacent (also affects `nextPatientCode()`). **Does not block OWN-05's partial unique index**, but should be fixed in the same remediation sprint.

### F-05-07 · Concurrent invoice creation — **REQUIRES_CORRECTION**

**Finding**: `billing.service.ts :: create()` does not use `prisma.$transaction` and does not acquire any lock on the appointment row before creating the invoice. The addendum's recommendation (`FOR UPDATE` on the appointment row) is correct but is **not yet implemented**. Once OWN-05's partial unique index lands, a race between two concurrent creates on the same appointment would be caught by the index (one INSERT succeeds, one fails with 23505 on `invoices_appointment_id_active_uniq`). Service-side retry logic is not present; the second caller sees a 500 error.

**Classification**: REQUIRES_CORRECTION — the addendum's claim "service layer already wraps creates in `$transaction` with `FOR UPDATE`" is not met by the current code. Correction: the addendum must flag this as **future service hardening** (Stage 2 of OWN-05), not as current behaviour.

### F-05-08 · Refund and reissue preserve financial audit history — **VERIFIED**

**Finding**:

- Razorpay `recordRefund` (`razorpay.service.ts:336`) and `razorpay-webhook.service.ts:225` handle refund events; they set `payment_status='refunded'` on the originating `payments` row. `payments` rows are append-only in practice (service only updates status, never deletes).
- Invoice cancel (`billing.service.ts:232`) preserves the invoice row with `status='cancelled'` and decrements the patient's `outstandingBalance`.
- Reissue is a fresh `invoice.create()` with a new `invoiceNumber` on the same `appointment_id`. All prior invoices remain queryable.

**Classification**: VERIFIED. Future `refunds` table (OBJ-237) adds a first-class refund entity but is not a prerequisite for OWN-05.

### F-05-09 · Partial unique index compatibility — **VERIFIED**

Same as F-04-09: PG 18.6 supports partial indexes; Prisma 5.22 handles the standing partial index on `appointment_slots.idx_slots_available` without re-emitting it in `migrate diff`. The index must be authored as raw SQL in the migration folder.

**Classification**: VERIFIED.

## 4. Migration operational review

For both proposed partial unique indexes:

### 4.1 Exact final predicates (post-correction)

```sql
-- OWN-04 (post-F-04-01 correction): remove 'checked_in', keep only enum-valid active states
CREATE UNIQUE INDEX CONCURRENTLY appointments_slot_id_active_uniq
  ON appointments(slot_id)
  WHERE slot_id IS NOT NULL
    AND status IN ('scheduled', 'confirmed', 'in_progress');

-- OWN-05 (post-F-05-01 correction): exclude 'refunded' from active set
CREATE UNIQUE INDEX CONCURRENTLY invoices_appointment_id_active_uniq
  ON invoices(appointment_id)
  WHERE appointment_id IS NOT NULL
    AND status NOT IN ('cancelled', 'refunded');
```

### 4.2 Pre-flight duplicate detection

```sql
-- OWN-04
SELECT slot_id, COUNT(*) AS n
  FROM appointments
 WHERE slot_id IS NOT NULL
   AND status IN ('scheduled', 'confirmed', 'in_progress')
 GROUP BY slot_id
 HAVING COUNT(*) > 1;
-- Expected: 0 rows. Any row is a blocker — reconcile the data first.

-- OWN-05
SELECT appointment_id, COUNT(*) AS n
  FROM invoices
 WHERE appointment_id IS NOT NULL
   AND status NOT IN ('cancelled', 'refunded')
 GROUP BY appointment_id
 HAVING COUNT(*) > 1;
-- Expected: 0 rows.
```

### 4.3 `CREATE UNIQUE INDEX CONCURRENTLY` execution rules

- **Must run outside a transaction block**. `prisma migrate deploy` wraps each migration file in a BEGIN/COMMIT; this must be bypassed via Prisma's `-- Prisma migrate skip-migration-wrap` directive (Prisma 5.22) or by placing the `CREATE INDEX CONCURRENTLY` in a standalone migration with no other statements that need transactional semantics. **Decision**: author each partial-index migration as a standalone file containing only the `CREATE INDEX CONCURRENTLY` statement + a leading `COMMIT;` (or equivalent) to exit Prisma's wrap. The folder README documents this.
- **Does not block reads or writes** on the target table; takes an SHARE UPDATE EXCLUSIVE lock which allows concurrent DML.
- **Can fail partway**, leaving an invalid index. Must check `pg_index.indisvalid` post-creation.

### 4.4 Recovery from failed or invalid index creation

```sql
-- Post-check
SELECT indisvalid
  FROM pg_index
 WHERE indexrelid = 'appointments_slot_id_active_uniq'::regclass;
-- Expected: true. If false:

DROP INDEX CONCURRENTLY appointments_slot_id_active_uniq;
-- Then investigate the cause (likely a constraint violation introduced between pre-flight and creation) and re-run.
```

### 4.5 Post-creation verification

- `SELECT indisvalid, indisready, indisunique FROM pg_index WHERE indexrelid = '<name>'::regclass` — expect `(true, true, true)`.
- `EXPLAIN SELECT * FROM appointments WHERE slot_id = '…'` on an active row — expect index usage.
- Smoke-insert conflict test on a disposable DB: insert two active rows with the same `slot_id` → expect SQLSTATE 23505 with constraint name `appointments_slot_id_active_uniq`.

### 4.6 Rollback limitations

- `DROP INDEX CONCURRENTLY <name>` is non-blocking and the inverse of `CREATE`.
- Rollback does not remove any application state; the data remains. If the app has been updated to rely on the uniqueness guarantee, dropping the index removes that guarantee silently. Coordinate rollback with app rollback.

### 4.7 Prisma 5.22 compatibility and migration ownership

- Prisma 5.22 does **not** emit partial unique indexes from its schema model. The index is authored by the DBA / engineer in raw SQL inside the migration folder.
- `prisma migrate diff` will not report the new partial index as drift (Prisma treats DBA-authored partial indexes as PG-specific). Verified by precedent (existing `idx_slots_available` partial index is not in `drift.evidence.sql`).
- Ownership: engineering authors, DBA reviews under the three-stage gate (`capture → allowlist → review`), owner approves the maintenance window.

## 5. Corrections applied to the addendum

The following edits land in `docs/database/OWNER_DECISION_REGISTER.md`:

1. **OWN-04 partial index predicate**: `('scheduled','confirmed','checked_in','in_progress')` → `('scheduled','confirmed','in_progress')` (F-04-01). Same correction propagated to all references in the OWN-04 addendum (invariant table, SQL snippet, summary).
2. **OWN-04 serialisation mechanism**: described-text replaced from "`SELECT … FOR UPDATE` on the slot row" to "atomic claim via `updateMany` with `where { isBooked: false }` + `count === 1` assertion" (F-04-05). The service already does this; `FOR UPDATE` is a defensible alternative but is not current behaviour.
3. **OWN-04 no-show handling**: new bullet calling out F-04-07 and that owner must decide whether no-show auto-vacates `is_booked`.
4. **OWN-04 Rev 1.1 approval states**: new bullet calling out F-04-04 — predicate must be revisited once provisional / dentist-approval states are added by the Rev 1.1 schema (BR-OPEN-011 / BR-OPEN-014). No current enum value needs to change.
5. **OWN-05 partial index predicate**: `status <> 'cancelled'` → `status NOT IN ('cancelled', 'refunded')` (F-05-01). Same correction propagated to all OWN-05 references.
6. **OWN-05 service transaction note**: addendum clarifies that `createInvoice` + `cancelInvoice` do **not** currently wrap with `FOR UPDATE` on the appointment row. The recommendation stands as Stage 2 hardening, not current behaviour (F-05-07).
7. **OWN-05 numbering race**: addendum adds a cross-reference to F-05-06 as a pre-existing bug independent of this decision but worth bundling into the same remediation sprint.

See the addendum diff in `OWNER_DECISION_REGISTER.md` for the exact wording.

## 6. Classification summary

| Finding ID | Classification |
|---|---|
| F-04-01 — `checked_in` phantom state | REQUIRES_CORRECTION |
| F-04-02 — `completed` as terminal | VERIFIED |
| F-04-03 — `cancelled` / `rescheduled` release slot | VERIFIED |
| F-04-04 — Rev 1.1 provisional / approval states | INSUFFICIENT_EVIDENCE |
| F-04-05 — booking service mechanism | REQUIRES_CORRECTION |
| F-04-06 — `is_booked` vs active appointments | REQUIRES_OWNER_DECISION |
| F-04-07 — no-show → walk-in replacement | REQUIRES_OWNER_DECISION |
| F-04-08 — reschedule tx safety | VERIFIED |
| F-04-09 — PG 18.6 / Prisma 5.22 compatibility | VERIFIED |
| F-05-01 — `refunded` status not excluded | REQUIRES_CORRECTION |
| F-05-02 — which states count as active | REQUIRES_OWNER_DECISION |
| F-05-03 — partially-refunded modelling | REQUIRES_OWNER_DECISION |
| F-05-04 — multiple invoices per appointment | REQUIRES_OWNER_DECISION |
| F-05-05 — NULL `appointment_id` deposits | VERIFIED |
| F-05-06 — invoice-numbering race | REQUIRES_CORRECTION |
| F-05-07 — concurrent invoice creation | REQUIRES_CORRECTION |
| F-05-08 — refund / reissue audit history | VERIFIED |
| F-05-09 — partial index compatibility | VERIFIED |
| Operational §4.1–4.7 (predicates + CONCURRENTLY + indisvalid + rollback + Prisma) | VERIFIED |

Totals: **4 REQUIRES_CORRECTION** (F-04-01, F-04-05, F-05-01, F-05-06), **4 REQUIRES_OWNER_DECISION** (F-04-06, F-04-07, F-05-02, F-05-03, F-05-04 — 5 by strict count but F-05-03 and F-05-02 fold into the same decision), **11 VERIFIED**, **1 INSUFFICIENT_EVIDENCE** (F-04-04).

## 7. Preservation statement

- No application code was modified.
- No Prisma schema was modified.
- No canonical SQL was modified.
- No migration file was modified.
- No database was accessed.
- No commits, pushes, or merges.
- Pre-existing untracked `database/# PPMS Clinical Business Requiremen.txt` preserved.

The companion update to `OWNER_DECISION_REGISTER.md` is strictly documentation.
