# F-04-APPX — Final Owner Decision Pack

**Status:** FINAL DECISION PACK — not an owner approval
**Author:** Claude (independent reconciliation)
**Project authority:** Ravindra Kumar Shori — Business Owner, Database Architect, DBA, Lead Programmer
**Date:** 2026-11-29
**Branch:** `db/r01-r02-prep` at HEAD `eaa948a0f834c1d147f24af17d86b6825599802e`
**Companion sources (unchanged by this pack):**
- [F04_APPX_APPOINTMENT_PARTIAL_UNIQUE_INDEX_OWNER_DECISION_BRIEF.md](docs/database/F04_APPX_APPOINTMENT_PARTIAL_UNIQUE_INDEX_OWNER_DECISION_BRIEF.md)
- [F04_APPX_TECHNICAL_CLARIFICATION_ADDENDUM.md](docs/database/F04_APPX_TECHNICAL_CLARIFICATION_ADDENDUM.md)
- [OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md)
- [OWN04_OWN05_OWNER_DECISION_BRIEF.md](docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md)
- [CORE_CLINIC_FEATURE_PRIORITISATION.md](docs/database/CORE_CLINIC_FEATURE_PRIORITISATION.md)

Implementation authorisation: **NOT GRANTED.** Every approval field in §10 is **blank**.

Evidence labels: **VERIFIED / PARTIALLY VERIFIED / NOT VERIFIED / CONTRADICTED / REQUIRES OWNER DECISION**.

---

## 1. Executive summary

Four distinct owner decisions must be approved before F-04-APPX can land. Three are new or re-framed by this reconciliation:

| ID | Decision | Recommended | Status |
|---|---|---|---|
| **OWN-04** | `appointments.slot_id` cardinality: 1:1 vs 1:N | **1:N** | **PENDING** |
| **F-04-APPX** | DB uniqueness design: partial unique vs straight UNIQUE vs keep-current | **Partial unique index**, predicate per F-04-APPX-NS | **PENDING** |
| **F-04-APPX-REC** | Reconciliation scope + repair authority | **Clarification A — manual-only, read-only job** | **PENDING** |
| **F-04-APPX-NS** | No-show and slot-release invariant | **Option 2 — service-layer releases `is_booked` on `no_show` inside `$transaction`**, status predicate unchanged | **PENDING** |

One **documentation-accuracy correction** is surfaced (Investigation A): the original F-04-APPX brief described 1:N as "preserving historical slot references". Schema cardinality **permits** that preservation, but the **current application code** sets `slot_id = NULL` on cancellation and reschedule. Choosing OWN-04 = 1:N does **not by itself** change that application behaviour; a separate service-layer change would be required to actually preserve the slot pointer. The owner should be aware of the gap before voting OWN-04 = 1:N on the "audit history" rationale alone.

Nothing in this pack is approved. All historical approvals (F-04-06, F-04-07, F-05-02, F-05-03 + sub-decisions, F-02, F-04, F-05-03e, F-05-03f) remain unchanged.

---

## 2. Source documents and source-code evidence

Source documents inspected (no modifications):
- [docs/database/F04_APPX_APPOINTMENT_PARTIAL_UNIQUE_INDEX_OWNER_DECISION_BRIEF.md](docs/database/F04_APPX_APPOINTMENT_PARTIAL_UNIQUE_INDEX_OWNER_DECISION_BRIEF.md)
- [docs/database/F04_APPX_TECHNICAL_CLARIFICATION_ADDENDUM.md](docs/database/F04_APPX_TECHNICAL_CLARIFICATION_ADDENDUM.md)
- [docs/database/OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md) (§167 OWN-04, §252 OWN-04/OWN-05 addendum, §528 F-04-06)
- [docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md](docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md)
- [docs/database/CORE_CLINIC_FEATURE_PRIORITISATION.md](docs/database/CORE_CLINIC_FEATURE_PRIORITISATION.md)

Source-code evidence inspected (read-only):
- [apps/api/src/modules/appointments/appointments.service.ts](apps/api/src/modules/appointments/appointments.service.ts) — cancel path L215–245 (`slot = { disconnect: true }` L221 + `is_booked=false` L234); reschedule path L253–335 (`slotId: null` on old row L295; old slot release L304; new slot atomic claim L287); state machine L371–380; booking atomic claim L150; patient active-booking filter L141 (`status: { notIn: ['cancelled','no_show'] }`).
- [apps/api/src/modules/appointments/appointment.entity.ts](apps/api/src/modules/appointments/appointment.entity.ts) L10 — `NO_SHOW = 'no_show'`.
- [apps/api/src/common/interceptors/audit.interceptor.ts](apps/api/src/common/interceptors/audit.interceptor.ts) L23, L70 — `this.prisma.auditLog.create` (out-of-transaction HTTP path).
- [database/schema.prisma](database/schema.prisma) — AuditLog L1251–1269 (field `meta Json?` at L1262); `AuditAction` L245–255 (7 values; no `reconcile`).
- [apps/api/package.json](apps/api/package.json) — `prisma: ^5.20.0`; `db:migrate: prisma migrate deploy`.
- [database/migrations/00000000000000_init/README.md](database/migrations/00000000000000_init/README.md) §"Future migration-generation policy", three-stage gate.
- `.github/workflows/` — **absent** (no CI).

Working-tree state: branch `db/r01-r02-prep` at `eaa948a0`; `git status --short` shows only pre-existing untracked paths; `git diff --stat` empty.

---

## 3. OWN-04 cardinality decision analysis

### 3.1 Current state (VERIFIED)

- Canonical SQL: `appointments.slot_id UUID REFERENCES appointment_slots(id) ON DELETE SET NULL` — **not unique** ([OWNER_DECISION_REGISTER.md:171](docs/database/OWNER_DECISION_REGISTER.md:171)).
- Prisma: `Appointment.slotId` carries `@unique` (OWN-04 §236 recommendation is to remove it).
- Appendix formal approvals do **not** include OWN-04 — it remains **PENDING OWNER APPROVAL**.

### 3.2 Alternatives and technical consequences

| Property | 1:1 (keep `@unique` in Prisma; add straight UNIQUE in SQL) | 1:N (remove `@unique`; add partial unique index per F-04-APPX) |
|---|---|---|
| Multiple appointment rows referencing the same `slot_id` allowed | NO | YES (any status) |
| Partial-unique predicate possible | — | YES |
| Historical row retention of `slot_id` possible at **schema** level | NO (unless moved to a separate column) | YES |
| Historical row retention of `slot_id` **today in the application** | NO (code explicitly NULLs it — §4) | NO under current code (same) — **owner must choose: accept gap or authorise service-layer change** |
| `rescheduled_from_id` audit pointer | Works | Works |
| Migration risk | ALTER TABLE ADD CONSTRAINT UNIQUE; lock | `CREATE UNIQUE INDEX CONCURRENTLY`; non-locking (subject to Prisma 5.20 auto-detection — §9) |
| Rollback | ALTER TABLE DROP CONSTRAINT | `DROP INDEX IF EXISTS` |

### 3.3 Recommendation

**1:N** — matches the OWNER_DECISION_REGISTER §236 recommendation, fits Rev 1.1 B11 audit expectation, and uses the lower-risk `CREATE INDEX CONCURRENTLY` migration pattern. But see §4 for an important caveat.

---

## 4. Historical slot-reference analysis (Investigation A)

### 4.1 Claim under review

Original F-04-APPX brief §7.1 (under OWN-04 = 1:N):
> *"`cancelled`, `no_show`, `rescheduled`, `completed` rows are retained with their original `slot_id`, excluded from the index by predicate. [...] `rescheduled_from_id` audit pointer continues to function. No historical mutation required."*

### 4.2 Code evidence (VERIFIED)

Cancel path at [appointments.service.ts:215–245](apps/api/src/modules/appointments/appointments.service.ts:215):

- L220 comment reads *"appointments.slot_id is UNIQUE: detach so the freed slot can be booked again"*.
- L221 `data.slot = { disconnect: true }` — sets `slot_id = NULL` on the cancelled row.
- L234 `tx.appointmentSlot.update({ data: { isBooked: false } })` — releases the slot.

Reschedule path at [appointments.service.ts:253–335](apps/api/src/modules/appointments/appointments.service.ts:253):

- L295 `slotId: null` on the old row (now transitioning to `rescheduled`).
- L304 `tx.appointmentSlot.update({ data: { isBooked: false } })` on the original slot.
- L287 atomic claim on the new slot; L319 the new row carries the new `slot_id`.

**Conclusion (CORRECTED vs original brief):** Under the **current application code**, cancelled and rescheduled appointments **do not retain their original `slot_id`** — the pointer is NULLed. OWN-04 = 1:N permits retention at the schema level; it does **not** enact it at the application level. The "historical slot preservation" benefit claimed in the original brief is not produced by schema cardinality alone.

### 4.3 Four distinct concepts (keep separated)

| Concept | Where enforced | Status today |
|---|---|---|
| Database cardinality | SQL / Prisma schema | SQL already 1:N; Prisma declares 1:1 |
| Application retention behaviour | service-layer code | NULLs `slot_id` on cancel + reschedule |
| Historical audit traceability | `audit_logs` rows written per state change | Not written on cancel/reschedule today (AuditInterceptor only captures HTTP mutations) |
| `rescheduled_from_id` pointer | `appointments.rescheduled_from_id` column | Preserved by reschedule path (L326) |
| Original slot identifier preservation | `appointments.slot_id` or a dedicated `historic_slot_id` column | Lost on cancel + reschedule under current code |

### 4.4 Proposed owner-decision pack wording (not applied to original brief)

Add to F-04-APPX §7.1 as an owner-review note:

> *Caveat 2026-11-29 (per Final Owner Decision Pack §4): OWN-04 = 1:N permits historical `slot_id` retention at the schema level, but the current service-layer code (cancel at L215–245, reschedule at L253–335) explicitly sets `slot_id = NULL` on both paths. If the owner chooses OWN-04 = 1:N on a "historical slot preservation" rationale, a separate service-layer change is required to stop NULLing the pointer (and, optionally, to introduce a `historic_slot_id` column if the live `slot_id` must remain NULL to preserve a different invariant). That service-layer change is NOT included in F-04-APPX; it is a follow-on authorisation.*

### 4.5 Required follow-on decision (surfaces here — not pre-approved)

**F-04-APPX-HIST — Historical slot pointer preservation policy.** Three options:

1. **Keep current NULLing behaviour.** Under 1:N the slot column is NULL on cancelled/rescheduled rows; audit history relies solely on `rescheduled_from_id` and future audit_logs rows. **Simplest; retains current code.**
2. **Preserve `slot_id` on cancel/reschedule.** Service-layer change: do not disconnect on cancel; do not null on reschedule. Requires predicate correctness audit (the partial-unique predicate already excludes `cancelled | no_show | rescheduled | completed`, so DB is safe).
3. **Add `historic_slot_id` column.** Null-out `slot_id` on terminal states but copy the value to `historic_slot_id` for audit. Requires new column migration (NOT authorised).

**Recommendation:** Option 2 **only if** the owner intends OWN-04 = 1:N to materially preserve historical references; otherwise Option 1 keeps the status quo. Owner approval required.

---

## 5. Integrated no-show lifecycle matrix (Investigation B)

### 5.1 Verified transitions

From [appointments.service.ts:371–380](apps/api/src/modules/appointments/appointments.service.ts:371) (`assertValidTransition`):
`scheduled → {confirmed, cancelled, no_show, in_progress}`; `confirmed → {in_progress, cancelled, no_show}`; `in_progress → {completed, cancelled}`; all of `completed, cancelled, no_show, rescheduled` are terminal (no outgoing transitions).

### 5.2 Lifecycle matrix — current code + each F-04-APPX-NS option

Columns under proposed F-04-APPX partial unique index with predicate P = `status IN ('scheduled','confirmed','in_progress')`.

**Assumption for columns labelled "NS-Opt 2" and "NS-Opt 1":** F-04-APPX-NS has not been approved; these columns show what each option would produce.

| Appointment status | Current `slot_id` | Current `is_booked` | In index under P? | NS-Opt 1 (widen predicate to include `no_show`): in index? | NS-Opt 2 (release `is_booked` on `no_show`): `is_booked` | Eligibility for NEW booking on same slot (app path) | Direct-SQL bypass risk? |
|---|---|---|---|---|---|---|---|
| `scheduled` | set | `true` | ✅ in | ✅ in | `true` | NO (atomic claim fails) | No (index enforces) |
| `confirmed` | set | `true` | ✅ in | ✅ in | `true` | NO | No |
| `in_progress` | set | `true` | ✅ in | ✅ in | `true` | NO | No |
| `no_show` (TODAY) | set | **`true`** (not released) | ❌ out | ✅ in (if Opt 1) | **`false`** (if Opt 2) | NO under current code (atomic claim fails); YES under Opt 2 once `is_booked` released | **YES** today — direct SQL could insert active row on same slot while `no_show` row sits with `is_booked=true` |
| `cancelled` | **NULL** (today's code) | `false` (released) | ❌ out (slot_id NULL) | ❌ out (slot_id NULL) | `false` | YES — slot free | No |
| `rescheduled` | **NULL** (today's code) | `false` (released on original slot) | ❌ out (slot_id NULL) | ❌ out (slot_id NULL) | `false` | YES — slot free | No |
| `completed` | set | `true` (never released by code) | ❌ out | ❌ out | `true` | NO under current code (atomic claim fails) | **YES** — direct SQL could insert active row on same slot after `completed` without the completed row blocking it |

### 5.3 Observations that surface additional decisions

- **Completed appointments have the same direct-SQL hole as no_show.** The current code never releases `is_booked` on `completed`. This is not within F-04-APPX-NS's scope as originally written; the owner should extend NS to cover `completed` as well, or approve an additional decision (**F-04-APPX-CMPL**) with the same options.
- **Reschedule covers its own slot release** (atomic within `$transaction`). OK.
- **Cancel covers its own slot release.** OK.
- **The direct-SQL bypass risk** applies to any terminal status where the application leaves `is_booked=true`. Today that is `no_show` **and** `completed`.

### 5.4 F-04-APPX-NS — four options × F-04-07 interaction

Applying the four options from the technical addendum §3.4:

| Option | Predicate | Service change | `is_booked` on `no_show` | F-04-07 Option C interaction | Direct-SQL defence |
|---|---|---|---|---|---|
| **1 — widen predicate to include `no_show`** | `IN ('scheduled','confirmed','in_progress','no_show')` | none | unchanged | Conflicts: F-04-07's optional automation releases `is_booked` on `no_show`, but the index still blocks new booking until the row transitions away from `no_show` (and `no_show` is terminal). Needs a new status or a `released_at` flag — significant redesign. | Strong — index covers `no_show` |
| **2 — service-layer: release `is_booked` on `no_show` inside `$transaction`** | unchanged `IN ('scheduled','confirmed','in_progress')` | status-update path: on `→ no_show`, also update slot `is_booked=false` inside the same tx | released | Compatible: default "no automation" clinic now releases on classification itself; F-04-07 configurable automation still applies for other release triggers (manual release of a lingering `no_show` is unnecessary once this change lands) | **Weaker** — index does not cover `no_show`; direct-SQL hole remains for `no_show` rows that have **not yet** had `is_booked` updated by a committing transaction (brief window only) |
| **3 — trigger / computed CHECK** | custom | PL/pgSQL trigger | unchanged | Compatible but adds trigger complexity | Strong |
| **4 — accept gap, document** | unchanged | none | unchanged | Compatible | **None** — same as today |

**Recommendation:** **Option 2.** It is honest about the invariant ("`no_show` means the slot is now available"), compatible with F-04-07 Option C's automation layer, requires only a small service-layer change bundled with the index landing, and keeps the predicate simple. The small direct-SQL hole (the gap between classifying `no_show` and committing) is a theoretical rather than operational concern given that all classification runs inside `$transaction`. Owner may choose Option 1 if direct-SQL protection is paramount, or Option 3 if trigger complexity is acceptable.

### 5.5 Additional decision if Option 2 approved

**F-04-APPX-CMPL — `completed` status + `is_booked` policy.** Same four options; recommended **Option 2 (release on `completed`)** for symmetry. `completed` is treatment-complete; the slot has served its purpose.

### 5.6 F-04-06 and F-04-07 are unchanged

This pack does not modify either. F-04-06 principle 3 (transactional maintenance of appointment + `is_booked`) **requires** that the chosen F-04-APPX-NS option — if it involves a service-layer change — honours the `$transaction` discipline. F-04-07 Option C's configurable automation is a parallel release surface; it does not substitute for the per-event release encoded by Option 2.

---

## 6. F-04-APPX — index options and recommendation

Three forms distinguished by OWN-04 outcome:

| Form | OWN-04 | Predicate | Enforcement under Option 2 (recommended NS) |
|---|---|---|---|
| **Partial unique** | 1:N | `slot_id IS NOT NULL AND status IN ('scheduled','confirmed','in_progress')` | DB-enforced for 3 active statuses; app-enforced (atomic claim + Option 2 release) for `no_show`, `completed` |
| Straight UNIQUE | 1:1 | — | Full DB uniqueness; requires moving `slot_id` to NULL on every terminal transition (current code already does this) |
| Keep current | either | — | App-enforced only; no DB safety net |

**Recommendation: Partial unique + OWN-04 = 1:N + F-04-APPX-NS Option 2 + (recommended) F-04-APPX-CMPL Option 2.**

---

## 7. F-04-APPX-REC — reconciliation and controlled repair (Investigation C)

### 7.1 F-04-06 principle 5 (preserved)

> *"A reconciliation mechanism must detect and report inconsistencies and support controlled repair."* ([OWNER_DECISION_REGISTER.md:540](docs/database/OWNER_DECISION_REGISTER.md:540))

### 7.2 Five responsibilities kept distinct

| Responsibility | Mechanism | Who authorises |
|---|---|---|
| **Detection** | Nightly read-only job comparing `appointment_slots.is_booked` against the active `Appointment` set | Automated |
| **Reporting** | `audit_logs` row per discrepancy with `meta.discrepancy_class` | Automated (audit row is append-only) |
| **Alerting** | Route to operator channel on any discrepancy > 0 | Automated |
| **Authorisation** | Owner-approved manual repair ticket per discrepancy class | **Human — `clinic_admin` or `super_admin`** |
| **Repair** | Script run under owner approval; writes repair `audit_logs` row with `meta.event_name='reconcile.repair'`; never automatic | **Human, with owner approval** |

### 7.3 Options (unchanged from brief)

- **Clarification A** — Manual-only repair; job is read-only. **Recommended.**
- **Clarification B** — Automated repair for an owner-approved enumerated set of discrepancy classes; any other class remains manual.
- **Clarification C** — Owner-defined boundary.

### 7.4 Recommendation

**Clarification A.** Minimises blast radius. Clarification B may be revisited later as operator load justifies; it requires a second owner decision at that time to enumerate classes.

---

## 8. AuditLog compatibility and transactional requirements (Investigation C continued)

### 8.1 Verified facts

| Element | Value |
|---|---|
| Prisma field for arbitrary JSON payload | **`meta`** (not `metadata`) — [schema.prisma:1262](database/schema.prisma:1262) |
| `AuditAction` enum values | `create, update, delete, login, logout, payment, export` — no `reconcile` |
| `entityType` type | free-form String; any value accepted |
| Existing audit-write pattern (HTTP interceptor) | `this.prisma.auditLog.create` — out of transaction |

### 8.2 Transactional requirement

All reconciliation and refund audit rows must use `tx.auditLog.create({ data: {...} })` inside the relevant `$transaction` so audit rolls back with state on failure. This is a **usage convention correction** to the brief; **no schema change required**.

Reconciliation row shape (compatible today):

```ts
tx.auditLog.create({
  data: {
    clinicId,
    userId: null, // system-initiated
    action: 'update',             // AuditAction enum — no new value
    entityType: 'appointment_slots',
    entityId: slotId,
    meta: {
      event_name: 'reconcile.appointment_slots',
      job_run_id,
      discrepancy_class,
      detected_at,
      detail: { /* class-specific */ }
    }
  }
})
```

### 8.3 Non-authorisation

No AuditAction enum change is authorised. F-04's approved enum expansion (`approve, reject, reverse, reconcile, refund`) remains **design-only** and a separate future migration.

---

## 9. Migration and operational controls (Investigation D)

### 9.1 Evidence

- Prisma version: **5.20.0** ([apps/api/package.json](apps/api/package.json)).
- Deploy command: `prisma migrate deploy`.
- Prisma ≥5.9 **documented** to auto-detect top-level `CREATE INDEX CONCURRENTLY`/`DROP INDEX CONCURRENTLY`/`REINDEX CONCURRENTLY` and execute them outside a transaction. **PARTIALLY VERIFIED** — behaviour must be rehearsed on a disposable PG 18.6 + Prisma 5.20 cluster. **Not verified until rehearsal.**
- CI: **absent** (`.github/workflows/` does not exist).

### 9.2 Required controls

1. **Single-statement migration:** the F-04-APPX migration file contains ONLY the `CREATE UNIQUE INDEX CONCURRENTLY` statement. Any companion DDL (ALTER TABLE, DML cleanup) rides in a **separate preceding** migration.
2. **Disposable-DB validation (mandatory rehearsal):** `createdb` → `prisma migrate deploy --schema=…` on PG 18.6 with Prisma 5.20; verify no `25001` transaction-block error; verify the index becomes `indisvalid=true`; verify `prisma migrate diff` shows no new drift post-migration.
3. **Failed concurrent-index recovery:** if the operation fails mid-build (leaves `indisvalid=false`), the next attempt must execute `DROP INDEX IF EXISTS appointments_slot_id_active_uniq;` before re-running the migration.
4. **No CI gate:** manual three-stage review (DBA + owner + ops) is the only gate. Adding `.github/workflows/` migration-gating is a **separate** owner concern.
5. **Three-stage sign-off** per [DATABASE_MIGRATION_STRATEGY.md §1](docs/database/DATABASE_MIGRATION_STRATEGY.md): engineering drafts; DBA approves; owner + ops authorise the production window.
6. **Backup / restore prerequisite** (PAC-LG-007 referenced in prior docs): current backup verified before migration; restore drill in the last approved window.

### 9.3 Explicit non-claim

The pack **does not claim** Prisma 5.20's `migrate deploy` has been **verified** against `CREATE INDEX CONCURRENTLY` in this repository. The behaviour is documented; the rehearsal is a mandatory preconditional step and is not a part of this documentation task.

---

## 10. Consolidated owner decision matrix

Approval fields are **blank**. The owner retains final authority.

### 10.1 OWN-04 — `appointments.slot_id` cardinality

- **Options:** 1:1 (keep `@unique`) · 1:N (remove `@unique` — recommended)
- **Technical consequences:**
  - 1:1 → full UNIQUE at DB; requires NULLing `slot_id` on every terminal row (current code already does this).
  - 1:N → enables partial unique index (F-04-APPX) + preserves cardinality that permits historical reference retention (but see §4 for the application-level caveat).
- **Recommendation:** **1:N**.
- **Dependencies:** none upstream.
- **Implementation authorisation:** **NOT GRANTED**.

**Owner approval (blank):**
- Selected option: ______
- Approved by: ______ Date: ______
- Rationale: ______

### 10.2 F-04-APPX — DB uniqueness design

- **Options:** Partial unique index (1:N; recommended) · Straight UNIQUE (1:1) · Trigger-based CHECK · Keep current (no DB safety net)
- **Technical consequences:**
  - Partial unique — `CREATE UNIQUE INDEX CONCURRENTLY appointments_slot_id_active_uniq ON appointments(slot_id) WHERE slot_id IS NOT NULL AND status IN ('scheduled','confirmed','in_progress')`.
  - DB enforces for 3 active statuses; `no_show`/`completed` depend on F-04-APPX-NS / F-04-APPX-CMPL.
- **Recommendation:** **Partial unique**, predicate as above.
- **Dependencies:** OWN-04 = 1:N; F-04-APPX-NS; F-04-APPX-REC; disposable-DB rehearsal.
- **Implementation authorisation:** **NOT GRANTED**.

**Owner approval (blank):**
- Selected option: ______
- Approved by: ______ Date: ______
- Rationale: ______
- Conditions: ______

### 10.3 F-04-APPX-REC — reconciliation and controlled repair

- **Options:** Clarification A — manual-only, read-only job (recommended) · Clarification B — enumerated automated classes · Clarification C — owner-defined
- **Technical consequences:** job writes `audit_logs` row with `meta.event_name='reconcile.appointment_slots'`; no AuditAction enum change; repair under A is strictly manual with human-approved tickets.
- **Recommendation:** **Clarification A**.
- **Dependencies:** F-04 audit contract design (approved); AuditLog schema as-is.
- **Implementation authorisation:** **NOT GRANTED**.

**Owner approval (blank):**
- Selected clarification: ______
- Approved by: ______ Date: ______

### 10.4 F-04-APPX-NS — no-show and slot-release invariant

- **Options:** 1 (widen predicate to include `no_show`) · 2 (service-layer releases `is_booked` on `no_show` in `$transaction` — recommended) · 3 (trigger) · 4 (accept gap, document)
- **Technical consequences:** Option 2 bundles a small service-layer change with the index landing; preserves simple predicate; compatible with F-04-07 Option C.
- **Recommendation:** **Option 2**.
- **Dependencies:** F-04-06 transactional contract (approved); F-04-07 Option C (approved — configurable automation remains in addition).
- **Implementation authorisation:** **NOT GRANTED**.

**Owner approval (blank):**
- Selected option: ______
- Approved by: ______ Date: ______

### 10.5 F-04-APPX-CMPL — `completed` status + `is_booked` policy (NEW, surfaced here)

- **Options:** 1 (widen predicate to include `completed`) · 2 (service-layer release on `completed` in `$transaction` — recommended) · 3 (trigger) · 4 (accept gap)
- **Technical consequences:** symmetric with NS; closes the equivalent direct-SQL hole for `completed` rows. Without this, `completed` remains a direct-SQL bypass surface identical to the no_show gap.
- **Recommendation:** **Option 2**.
- **Dependencies:** F-04-06; F-04-APPX-NS choice (symmetry recommended).
- **Implementation authorisation:** **NOT GRANTED**.

**Owner approval (blank):**
- Selected option: ______
- Approved by: ______ Date: ______

### 10.6 F-04-APPX-HIST — historical slot pointer preservation (NEW, surfaced here)

- **Options:** 1 (keep NULLing, current behaviour — simplest) · 2 (preserve `slot_id` on cancel + reschedule) · 3 (add `historic_slot_id` column — requires new migration)
- **Technical consequences:** Options 2 and 3 materialise the "1:N preserves history" claim; Option 1 does not. Option 1 is a honest status quo.
- **Recommendation:** **Option 1** (default) unless owner intends 1:N to materially preserve historical references — then Option 2.
- **Dependencies:** OWN-04 = 1:N for Options 2/3 to be meaningful.
- **Implementation authorisation:** **NOT GRANTED**.

**Owner approval (blank):**
- Selected option: ______
- Approved by: ______ Date: ______

---

## 11. Dependencies and implementation prerequisites

Hard prerequisites before any Stage 2 migration execution:

1. **OWN-04** approved.
2. **F-04-APPX** approved with predicate finalised.
3. **F-04-APPX-REC** clarified.
4. **F-04-APPX-NS** approved.
5. **F-04-APPX-CMPL** approved (if symmetry is desired — recommended).
6. **F-04-APPX-HIST** approved.
7. Pre-flight read-only duplicate check on `appointments` returns zero rows (or owner-reviewed reconciliation precedes).
8. Disposable PG 18.6 + Prisma 5.20 rehearsal confirms `migrate deploy` + `CREATE INDEX CONCURRENTLY` auto-detection.
9. Migration file contains ONLY the single `CONCURRENTLY` statement.
10. Service-layer changes for NS Option 2 (and CMPL Option 2 if approved) in a **separate preceding** PR, with `tx.auditLog.create` audit rows inside the relevant `$transaction`.
11. Three-stage DBA + owner + ops sign-off recorded.
12. Backup / restore drill current (PAC-LG-007).
13. No CI gate exists — manual three-stage review substitutes; whether CI workflows should be added is a separate owner concern.
14. No `AuditAction` enum change authorised by this pack (F-04 enum expansion remains separate).
15. No refund workstream change authorised (Gate 2 governance held; Stage 2 refund NOT AUTHORISED).

---

## 12. Explicit exclusions and governance status

- No application source, Prisma schema, canonical SQL, enum, column, migration, Razorpay configuration, or database state modified by this pack.
- No commit, push, merge, reset, stash, clean, or branch switch.
- No database connection, test execution, or production credential inspection.
- No historical owner approval modified. OWNER_DECISION_REGISTER, OWN04_OWN05 brief, CORE_CLINIC_FEATURE_PRIORITISATION, original F-04-APPX brief, F-04-APPX technical addendum — all **unchanged**.
- No owner approval field filled in this pack.
- Stage 2 implementation: **NOT AUTHORISED**.
- PR #4 merge: **NOT AUTHORISED**.
- Gate 4 production adoption: **NO-GO**.
- Refund workstream (F-05-03 and children, GOV-01/01b/02): held, unchanged.
- Repository is **not production-ready**.

---

## 13. Related documents

- [docs/database/F04_APPX_APPOINTMENT_PARTIAL_UNIQUE_INDEX_OWNER_DECISION_BRIEF.md](docs/database/F04_APPX_APPOINTMENT_PARTIAL_UNIQUE_INDEX_OWNER_DECISION_BRIEF.md)
- [docs/database/F04_APPX_TECHNICAL_CLARIFICATION_ADDENDUM.md](docs/database/F04_APPX_TECHNICAL_CLARIFICATION_ADDENDUM.md)
- [docs/database/OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md)
- [docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md](docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md)
- [docs/database/CORE_CLINIC_FEATURE_PRIORITISATION.md](docs/database/CORE_CLINIC_FEATURE_PRIORITISATION.md)
- [docs/database/DATABASE_MIGRATION_STRATEGY.md](docs/database/DATABASE_MIGRATION_STRATEGY.md)
- [database/migrations/00000000000000_init/README.md](database/migrations/00000000000000_init/README.md)
