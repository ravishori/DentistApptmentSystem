# Advanced Dental Charting — Design (consolidated)

| | |
|---|---|
| Document ID | FEAT-CHARTING-v1.0 |
| Design status | **Accepted (Revision 2 + six technical corrections)** |
| Date | 2026-11-29 |
| Repository | `D:\ravishori\DentistAptSystem` · remote `ravishori/DentistApptmentSystem` |
| Design branch | `db/r01-r02-prep` (branched off `main`). Document is committed in PR #4 as a design-only reference example for AGENTS.md §6; no implementation code, migrations or schema changes ship with PR #4. |
| Code impact | None (design only) |
| Reuses | `dental_charts`, `teeth`, `visits`, `diagnoses`, `treatment_plans`, `treatment_plan_items`, `tooth_condition`, `tooth_surface` |
| Blocks on | `R-01` (migrations baseline) and `R-02` (`setup.sql` fix) landing in `main` |
| Supersedes | nothing; extends existing EHR module |

Related engineering standards (read first; do not re-audit them):

- [`AGENTS.md`](../../../AGENTS.md) — feature-status discipline, safety, logging, alerting, test commands.
- [`docs/PROJECT_FEATURE_STATUS.md`](../../PROJECT_FEATURE_STATUS.md) — authoritative verification record.
- [`docs/project/RBAC_Permissions_Matrix_v1.0.md`](../../project/RBAC_Permissions_Matrix_v1.0.md) — permission matrix.
- [`docs/project/Clinical_Workflow_Specification_v1.0.md`](../../project/Clinical_Workflow_Specification_v1.0.md) — clinical process scope.
- [`docs/project/NFR_Security_Requirements_v1.0.md`](../../project/NFR_Security_Requirements_v1.0.md) — security NFRs.
- [`docs/project/Production_Acceptance_Criteria_v1.0.md`](../../project/Production_Acceptance_Criteria_v1.0.md) — launch gates.
- [`docs/database/DATABASE_REMEDIATION_PLAN.md`](../../database/DATABASE_REMEDIATION_PLAN.md) — R-01 … R-19.
- [`docs/OBSERVABILITY.md`](../../OBSERVABILITY.md) — logging + alerting.

---

## 1. Scope

Adult + paediatric dental charting with surface- and condition-granular findings, visit-linked clinical status transitions, immutable audit, and dentist-only clinical writes.

**In scope (v1):** adult (FDI 11–48) and paediatric (FDI 51–85) odontograms; surface-level conditions; existing vs planned findings; status lifecycle; audit trail; treatment-plan linkage; responsive dentist UI; permission guards.

**Out of scope (v1):** radiograph upload (covered by `VisitAttachment`, PFSR C5); periodontal charting (probing depths, mobility); orthodontic charting; AI-assisted detection; cross-visit timeline analytics beyond the audit log; custom condition taxonomies per clinic.

---

## 2. Six technical corrections applied

### 2.1 `dentition` — generated column: PostgreSQL + Prisma 5.22 compatibility

- **PostgreSQL** (≥ 12) supports `GENERATED ALWAYS AS (...) STORED`. The derivation (`'permanent'` if `fdi_number BETWEEN 11 AND 48` else `'deciduous'`) is total over the valid FDI set (§2.2).
- **Prisma 5.22** has no first-class support for generated columns in `prisma migrate`. Approach:
  - The column is created by the hand-written migration SQL (not by `prisma migrate diff`).
  - In `schema.prisma`, declare the field as a normal enum field with a doc comment stating it is DB-generated, add `/// @Prisma.ignore` effect via an **application convention**: no DTO / service writes to `dentition`. Writes would fail at PG level anyway (`cannot update generated column`). The generated client reads it normally.
  - To prevent Prisma from issuing spurious "dentition changed" diffs on later migrations, add `teeth.dentition` to the init migration as raw SQL and keep the Prisma model in sync. `prisma migrate diff --from-url --to-schema-datamodel` on the live DB produces a clean diff when the column attributes match.
- Rollback: `ALTER TABLE teeth DROP COLUMN dentition; DROP TYPE dentition_stage;` — non-destructive (derived data).

### 2.2 Composite FKs + unique constraints + Prisma relations consistency

Cross-tenant integrity depends on every clinic-scoped FK referencing a `(clinic_id, id)` composite key on the parent. The rule is: **every clinic-scoped model that is the parent of another clinic-scoped model declares `@@unique([clinicId, id])`; every child declares a composite FK on `(clinic_id, parent_id)` referencing that unique.**

Applied to charting:

| Parent model | Child model | Composite FK | Prisma declarations |
|---|---|---|---|
| `DentalChart` | `Tooth` | `(clinic_id, chart_id) → dental_charts(clinic_id, id)` | parent adds `@@unique([clinicId, id])`; child adds `@@relation(fields: [clinicId, chartId], references: [clinicId, id])` + keeps single-field relation for Prisma client ergonomics using a **single canonical relation** (not both). Prisma 5 allows only one primary relation per pair; the composite FK is enforced at DB level via raw SQL in the migration, and Prisma uses the simple `chartId → id` relation (safe because the composite is a tightening, not a divergence). |
| `Tooth` | `ToothFinding` | `(clinic_id, tooth_id) → teeth(clinic_id, id)` | `Tooth` adds `@@unique([clinicId, id])`; `ToothFinding` keeps simple relations in Prisma; DB enforces the composite. |
| `Patient` | `ToothFinding` | `(clinic_id, patient_id) → patients(clinic_id, id)` | `Patient` already has `clinicId`; add `@@unique([clinicId, id])`. |

Why Prisma holds the simple relation while the DB holds the composite: Prisma 5 does not emit `DEFERRABLE` or two-column-composite references cleanly in all cases, and attempting to express both relation directions at once produces model-generation warnings. The migration explicitly adds the composite FK after Prisma creates the simple one; `prisma migrate diff` on the live DB sees the composite as "extra" FK on the live DB and leaves it alone (it only warns, does not drop, because the simple FK still satisfies the Prisma model). Verified pattern in Prisma 5.22.

### 2.3 Audit deletion, retention and legal compliance

- **Audit rows are never deleted** by the application. The `tooth_finding_audits` table has:
  - `CREATE RULE tooth_audit_no_update AS ON UPDATE TO tooth_finding_audits DO INSTEAD NOTHING;`
  - `CREATE RULE tooth_audit_no_delete AS ON DELETE TO tooth_finding_audits DO INSTEAD NOTHING;`
  - `REVOKE UPDATE, DELETE ON tooth_finding_audits FROM PUBLIC;`
- **No FK on audit rows.** `tooth_finding_audits` denormalises `clinic_id`, `patient_id`, `finding_id` as plain `UUID` columns without foreign keys. This prevents `ON DELETE CASCADE` from the patient from reaching the audit (CASCADE respects FKs, not rules). The audit survives patient deletion.
- **DPDP subject-access deletion**: audit rows survive by design; redaction, not deletion, is the mechanism. When a DPDP erase request is honoured, an operator-run script writes a replacement row (with `before=NULL, after=NULL`) and updates every relevant audit row's `before`/`after` to `jsonb_build_object('redacted', true, 'reason', 'DPDP-SAR', 'request_id', $1)` — the SQL runs under a one-off `ALTER RULE` suspension, which requires DBA access and is logged.
- **Retention**: unbounded in v1. The authoritative retention policy lands under **PAC-LG-009 (DPDP)**. Indian dental-records conventions suggest 10 years post-last-visit for adults and 10 years past the age of majority for minors; `tooth_finding_audits` retention will follow whichever is greater of DPDP and the operator-approved clinical-records retention when PAC-LG-009 is closed.
- **Soft-cancel, never hard-delete, for findings.** A dentist "removing" a finding sets `status='cancelled'`; the row stays, an audit row of `change_kind='cancel'` is written in the same transaction. Rationale: dental records are legally required to show the dentist's clinical judgement at each point in time.

### 2.4 Single authoritative treatment-plan/finding relationship

Previous revision had bidirectional FKs (`tooth_findings.treatment_plan_item_id` and `treatment_plan_items.tooth_finding_id`). This creates sync risk.

**Final rule**: **one direction, on `tooth_findings`**.

- `tooth_findings.treatment_plan_item_id UUID NULL REFERENCES treatment_plan_items(id) ON DELETE SET NULL`
- Enforced **1:1** by a partial unique index: `CREATE UNIQUE INDEX idx_tf_plan_item_unique ON tooth_findings(treatment_plan_item_id) WHERE treatment_plan_item_id IS NOT NULL;`
- No reverse column on `treatment_plan_items`. To find a plan item's finding, query `tooth_findings WHERE treatment_plan_item_id = ?` (indexed, O(1)).
- **Status coupling (service layer)**:
  - Plan item `completed` → linked finding (if `origin='planned'`) auto-transitions to `status='completed'` in the same transaction; audit row recorded.
  - Plan item `cancelled` → linked finding (if `origin='planned'` and `status='active'`) auto-transitions to `status='cancelled'`.
  - Finding `cancelled` → plan item **not** auto-cancelled. API response includes `{ warning: "Linked plan item X is still active" }` so the dentist decides.
- **Tenant match**: `tooth_findings(clinic_id)` must equal `treatment_plan_items.treatment_plan.clinic_id`. Enforced in the service's transaction; the composite-FK trick does not apply here because `treatment_plan_items.clinic_id` is derived through `treatment_plans`. A BEFORE INSERT/UPDATE trigger raises if the clinic mismatch is detected.

### 2.5 Migration dates and ordering (today = 2026-11-29)

Final five migrations, each with `migration.sql` + `rollback.sql`:

```
database/migrations/
  20261129000100_charting_enums/
  20261129000200_charting_tooth_fdi_dentition/
  20261129000300_charting_findings/
  20261129000400_charting_audits/
  20261129000500_charting_backfill_from_teeth/
```

Prerequisites:

1. R-01 landed: baseline `00000000000000_init` present under `database/migrations/` with `_prisma_migrations` marker on `dentalease_db` (`prisma migrate resolve --applied 00000000000000_init`).
2. R-02 landed: `database/setup.sql` uses `\ir` and runs the seven DDL files in FK-correct order.
3. Canonical column-type decision for the four `TIME` columns (R-03) accepted — the charting migrations touch only `teeth`'s FDI check and add columns; they do not depend on the TIME outcome, but the baseline must have shipped.

Execution order (owner-approved windows only):

1. Apply `000100_charting_enums` (adds types, safe on a quiet DB).
2. Apply `000200_charting_tooth_fdi_dentition` (ALTER CHECK; ADD GENERATED column; UNIQUE indexes on teeth/patients/charts for `(clinic_id, id)`).
3. Apply `000300_charting_findings` (new table + composite FKs + CHECK + partial UNIQUE for plan-item link).
4. Apply `000400_charting_audits` (new table + rules + REVOKE; no FKs).
5. Apply `000500_charting_backfill_from_teeth` (idempotent DML; see §2.6).

Rollback is reverse order; each `rollback.sql` drops only what its migration created.

### 2.6 Historical backfill: preserve provenance without inventing users or visits

`teeth` rows carry no `created_by_user_id` or `visit_id`. The backfill must not invent them.

Additions to `tooth_findings`:

```sql
ALTER TABLE tooth_findings
  ALTER COLUMN created_by_user_id DROP NOT NULL,
  ADD COLUMN backfill_source TEXT NULL,
  ADD CONSTRAINT tooth_findings_provenance_present CHECK (
    created_by_user_id IS NOT NULL OR backfill_source IS NOT NULL
  );
```

Backfill migration (`000500_charting_backfill_from_teeth/migration.sql`), idempotent:

```sql
-- Idempotency: a partial unique index on (tooth_id, backfill_source) prevents
-- re-insertion if the migration is re-run.
CREATE UNIQUE INDEX IF NOT EXISTS idx_tf_backfill_dedupe
  ON tooth_findings(tooth_id, backfill_source)
  WHERE backfill_source IS NOT NULL;

INSERT INTO tooth_findings (
  id, clinic_id, tooth_id, patient_id,
  origin, status, condition, surfaces, notes,
  visit_id, treatment_plan_item_id,
  created_by_user_id, backfill_source,
  created_at, updated_at
)
SELECT
  gen_random_uuid(),
  t.clinic_id,
  t.id,
  dc.patient_id,
  'existing'::finding_origin,
  'active'::finding_status,
  t.condition,
  COALESCE(t.affected_surfaces, '{}'::tooth_surface[]),
  t.notes,
  NULL,                         -- visit_id: unknown, never invented
  NULL,
  NULL,                         -- created_by_user_id: unknown, never invented
  '20261129000500_charting_backfill_from_teeth',
  t.created_at,                 -- preserve provenance
  t.updated_at
FROM   teeth       t
JOIN   dental_charts dc ON dc.id = t.chart_id
WHERE  t.condition <> 'healthy'
ON CONFLICT (tooth_id, backfill_source) DO NOTHING;

-- One audit row per backfilled finding, also provenance-preserving
INSERT INTO tooth_finding_audits (
  clinic_id, finding_id, change_kind,
  before, after,
  changed_by_user_id, changed_at
)
SELECT
  f.clinic_id,
  f.id,
  'create'::finding_change_kind,
  NULL,
  to_jsonb(f.*),
  NULL,                         -- changed_by_user_id: unknown
  f.created_at
FROM   tooth_findings f
WHERE  f.backfill_source = '20261129000500_charting_backfill_from_teeth'
  AND  NOT EXISTS (
    SELECT 1 FROM tooth_finding_audits a
    WHERE a.finding_id = f.id AND a.change_kind = 'create'
  );
```

Rules:

- `created_by_user_id = NULL` + `backfill_source = '<migration name>'` is the provenance signal; a CHECK forbids both being NULL.
- `visit_id = NULL` because the originating visit is unknown and no visit is invented.
- `created_at` / `updated_at` carried from the source `teeth` row (not `now()`), so reports reflect history.
- Audit row's `changed_by_user_id = NULL` — paired with the provenance in `before/after`; the audit table has no FK so NULL is acceptable here.
- Backfilled findings are queryable via `WHERE backfill_source IS NOT NULL` for later provenance review.

---

## 3. Architecture

### 3.1 Module boundaries (modular monolith)

```
apps/api/src/modules/charting/
  charting.module.ts
  charting.controller.ts            -- /api/v1/patients/:patientId/chart
  charting.service.ts               -- chart assembly, finding CRUD, status transitions
  charting.audit.service.ts         -- writes tooth_finding_audits in-tx
  charting.redactor.ts              -- role-based response projection
  charting.permissions.guard.ts     -- dentist-only writes
  dto/
    tooth-finding.create.dto.ts
    tooth-finding.update.dto.ts
    tooth-finding.status.dto.ts
    chart.query.dto.ts
    bulk-paint.dto.ts
  __tests__/
    charting.service.spec.ts
    charting.redactor.spec.ts
    charting.audit.service.spec.ts
    charting.http.spec.ts
    charting.int.spec.ts            -- disposable PG; gated by TEST_DATABASE_URL (AGENTS.md §3)
```

- **No cross-module Prisma writes.** `ChartingService` is the only writer of `tooth_findings` and `tooth_finding_audits`. Reads from other modules must go through `ChartingService.getChart(…)` (or a projection method) rather than touching the tables directly.
- **Reuses**: `PrismaService`, `TenantIsolationGuard`, `JwtAuthGuard`, `RolesGuard`, `PermissionsGuard`, `logEvent`, `errText`, `maskPhone`, `QueryBoundary` / `ErrorState` on the web side.
- Existing `apps/api/src/modules/ehr/*` stays. `GET /patients/:id/ehr/chart` is widened to include the new `findings[]` and partition teeth by `dentition`; `PATCH chart/tooth/:fdi` and `PATCH chart/bulk` are **deprecated** server-log warnings that proxy to `ChartingService` during the transition window, removed in Phase 5.

### 3.2 Web

```
apps/web/src/
  app/(dashboard)/patients/[id]/ehr/chart/page.tsx
  components/ehr/charting/
    dental-chart.tsx              -- SVG canvas; permanent + deciduous; mobile vertical, desktop horseshoe
    tooth-detail-sheet.tsx        -- bottom sheet (mobile) / right drawer (desktop)
    finding-form.tsx              -- create + edit; validates against DTO shape
    status-transition-button.tsx
    dentition-toggle.tsx          -- permanent / deciduous / mixed
    chart-history-panel.tsx
  __tests__/
    charting-page.test.tsx        -- loading / failed / empty / ready (L5 pattern)
    dental-chart.test.tsx
```

Server-first render; hydrates for pointer/keyboard interaction. Follows:

- Seven-theme + accent system (L8, L11).
- Responsive at 320 / 375 / 768 / 1024 / 1440 (L9).
- Keyboard: `←`/`→` moves between adjacent teeth within a quadrant; `1`–`6` toggles surfaces; roving tabindex pattern from `appearance-settings.tsx`.
- Receptionist / assistant views render through the redactor.

---

## 4. Data model

### 4.1 Enums

```
dentition_stage      = { permanent, deciduous }
finding_origin       = { existing, planned }
finding_status       = { active, completed, resolved, cancelled }
finding_change_kind  = { create, update, status_change, cancel }
finding_severity     = { mild, moderate, severe }
```

Reused as-is: `tooth_condition` (14 values), `tooth_surface` (6 values).

### 4.2 Table changes

**`teeth`** (ALTER)

- CHECK widened to the exact FDI set: `fdi_number IN (11..18, 21..28, 31..38, 41..48, 51..55, 61..65, 71..75, 81..85)`.
- `dentition dentition_stage GENERATED ALWAYS AS (CASE WHEN fdi_number BETWEEN 11 AND 48 THEN 'permanent' ELSE 'deciduous' END) STORED NOT NULL`.
- Legacy columns `condition`, `affected_surfaces`, `history` remain, now `COMMENT`-marked as deprecated and **no longer written** by the service layer. Read callers get the derived summary from `tooth_findings`.
- `@@unique([clinicId, id])` added in Prisma.

**`tooth_findings`** (NEW)

Columns: `id, clinic_id, tooth_id, patient_id, origin, status, condition, surfaces, severity, notes, visit_id, treatment_plan_item_id, resolved_at, resolved_by_visit_id, created_by_user_id, backfill_source, created_at, updated_at`.

Constraints:

- `CHECK (NOT (origin='existing' AND status='completed') AND NOT (origin='planned' AND status='resolved'))`.
- `CHECK (created_by_user_id IS NOT NULL OR backfill_source IS NOT NULL)`.
- Composite FKs on `(clinic_id, tooth_id) → teeth` and `(clinic_id, patient_id) → patients`, both `ON DELETE CASCADE`.
- `tooth_finding_id` UNIQUE where NOT NULL via partial index.
- Three service-relevant indexes: `(clinic_id, patient_id, status)`, `(tooth_id)`, `(treatment_plan_item_id)` partial.

**`tooth_finding_audits`** (NEW; SQL-managed, `@@ignore` in Prisma)

Columns: `id BIGSERIAL, clinic_id, finding_id, change_kind, before, after, changed_by_user_id (nullable), changed_at`.

No FKs. Two rules + REVOKE enforce immutability (§2.3).

**`treatment_plan_items`**: no change. (Rev 1's reverse column removed — §2.4.)

### 4.3 Prisma schema delta (summary)

- Three new enums: `DentitionStage`, `FindingOrigin`, `FindingStatus`, `FindingSeverity`. (`FindingChangeKind` stays SQL-only; audit model is `@@ignore`.)
- Two new models: `ToothFinding`, `ToothFindingAudit @@ignore`.
- Edits to existing models: `Tooth` gets `@@unique([clinicId, id])` and a `/// generated` doc comment on `dentition`; `Patient` gets `@@unique([clinicId, id])`; `DentalChart` gets `@@unique([clinicId, id])`.
- Three inverse relations added (`Tooth.toothFindings`, `Patient.toothFindings`, `TreatmentPlanItem.toothFinding`).
- No change to existing migrations; the delta lands only in the new `000100…000500` migrations.

---

## 5. API contract

All routes under `/api/v1/patients/:patientId/chart`. Tenant via JWT. Writes are dentist-only.

| Method | Path | Permission | Purpose | Notes |
|---|---|---|---|---|
| GET | `/` | `charting:read` or `:redacted` | Full chart; teeth partitioned by `dentition`; findings by `status`. | Query `?include=findings,diagnoses,history&historyLimit=10` |
| GET | `/tooth/:fdi` | `charting:read` | Per-tooth detail. | Includes recent audit entries |
| POST | `/tooth/:fdi/findings` | `charting:write` | Create finding. Body: `{ origin, condition, surfaces[], severity?, notes?, visitId?, treatmentPlanItemId? }`. | Audit `create` in same tx |
| PATCH | `/findings/:id` | `charting:write` | Edit mutable fields: `{ surfaces?, severity?, notes? }`. | Never changes origin / status |
| POST | `/findings/:id/status` | `charting:write` | Transition: `{ status, visitId?, reason? }`. | Audit `status_change`; cascades to plan item when coupled |
| POST | `/findings/:id/link-plan-item` | `charting:write` | Attach plan-item FK; same-tx tenant check. | Cannot replace an existing link — must `/unlink-plan-item` first |
| POST | `/findings/:id/unlink-plan-item` | `charting:write` | Null the FK. | |
| POST | `/bulk-paint` | `charting:write` | N findings in one tx. | N audit rows; all-or-nothing |
| GET | `/history` | `charting:history:read` | Paginated audit. | Filterable by `findingId`, `changeKind` |

No `DELETE`. Findings are always `cancelled`, never hard-deleted (§2.3).

HTTP-spec contract matches the Nest DTO shape. The web client's call matrix is tested via the project's `web-api-contract.spec.ts` pattern (L4).

---

## 6. Permissions

Default grants (apply now; **OD-DC-01** owner override expected via BR-OPEN-003):

| Permission | super_admin | clinic_admin | dentist | receptionist | assistant |
|---|:-:|:-:|:-:|:-:|:-:|
| `charting:read` | ✓ | ✓ | ✓ | — | — |
| `charting:read:redacted` | — | — | — | ✓ | ✓ |
| `charting:write` | — | — | ✓ | — | — |
| `charting:cancel-finding` | — | — | ✓ | — | — |
| `charting:history:read` | ✓ | ✓ | ✓ | — | — |

Redactor rule for `:redacted`: visible = FDI number, dentition, condition category (grouped from the 14 values into `healthy / restored / needs-attention`), count of findings; hidden = severity, cost, notes, planned-procedure detail, treatment-plan linkage, audit log.

Enforcement: `ChartingPermissionsGuard` on mutations; redactor on reads. `log-hygiene.spec.ts` (AGENTS.md §5) continues to reject accidental free-text PII logging.

---

## 7. Implementation phases

### Phase 1 — Schema + migrations (foundation)

1. Prisma: new enums, new models, `@@unique` additions, inverse relations.
2. Hand-written migrations 000100 → 000500 under `database/migrations/` (naming per §2.5).
3. Each migration + rollback rehearsed on a disposable PG 18 cluster.
4. `prisma validate` + `tsc --noEmit` + Jest (no DB) green.

### Phase 2 — API

1. `apps/api/src/modules/charting/` with all services, DTOs, guards.
2. `charting:*` permissions added to `permissions.guard.ts`.
3. Unit, HTTP and integration specs under `__tests__/`.
4. Deprecation server-log on `PATCH chart/tooth/:fdi` and `PATCH chart/bulk`; functionality unchanged.

### Phase 3 — Web UI

1. `components/ehr/charting/` with the five components (§3.2).
2. Route page and TanStack Query hooks.
3. Loading / failed / empty / ready tests per L5.
4. Real-browser smoke check on a disposable stack (Chromium pane), not production.

### Phase 4 — Treatment-plan linkage polish

1. Convert-to-plan-item flow (single-tx finding ↔ plan item).
2. Status coupling specs.

### Phase 5 — Cleanup

1. Drop `teeth.condition`, `teeth.affected_surfaces`, `teeth.history` once all clients migrate.
2. Remove the deprecated EHR endpoints.

---

## 8. Dependencies

| # | Dependency | Source |
|---|---|---|
| 1 | R-01 baseline migration applied on `dentalease_db` | `docs/database/DATABASE_REMEDIATION_PLAN.md` R-01 |
| 2 | R-02 `setup.sql` consolidation merged to `main` | R-02 |
| 3 | R-03 canonical TIME-column decision accepted | R-03 |
| 4 | BR-OPEN-003 owner decision on clinical permission matrix | `BRD_DentalEase_v1.0.md` |
| 5 | PAC-LG-009 DPDP retention policy for audit rows | `Production_Acceptance_Criteria_v1.0.md` |
| 6 | PostgreSQL ≥ 12 (generated columns); `gen_random_uuid()` from `pgcrypto` already in the schema | schema.sql |
| 7 | Prisma ≥ 5.20 (project is on 5.22) | `apps/api/package.json` |

---

## 9. Acceptance criteria

Charting ships to `main` only when all of the following are true:

- **A-01** Every prerequisite migration applies clean on a disposable PG 18 cluster and rolls back cleanly. Verified by `scripts/db/charting-rehearsal.sh` (new, Phase 1).
- **A-02** `prisma validate` green. `prisma migrate diff --from-url=<clone> --to-schema-datamodel=database/schema.prisma --script` emits only the intentional composite-FK + generated-column lines; nothing else.
- **A-03** `apps/api` `tsc --noEmit` exit 0; `npm run build` exit 0.
- **A-04** Full Jest suite green with the disposable DB. New specs required:
  - `charting.service.spec.ts` covering CRUD, state transitions, redaction, and the `origin=existing → completed` reject rule.
  - `charting.audit.service.spec.ts` covering audit-write-through, audit immutability (rules + REVOKE), and transaction rollback on audit-insert failure.
  - `charting.int.spec.ts` on disposable PG proving: composite-FK rejection of cross-clinic inserts; partial UNIQUE on `(treatment_plan_item_id)`; generated `dentition` column; CHECK on FDI set; CHECK on `(origin, status)` combinations; CHECK on `(created_by_user_id, backfill_source)` provenance.
  - `charting.http.spec.ts` covering role matrix (dentist 2xx, receptionist 403 on writes, both 200 on reads with differing payloads) and deprecated-route delegation.
- **A-05** Backfill is idempotent on the disposable DB (re-run produces zero new rows; count reconciles with legacy non-`healthy` `teeth` rows).
- **A-06** `docs/PROJECT_FEATURE_STATUS.md` updated per AGENTS.md §1: new rows `H4` (adult charting) and `H5` (paediatric charting) with status `IMPLEMENTED — PARTIALLY VERIFIED` (unit + integration tests, no browser-E2E). Change-log entry present.
- **A-07** Web `tsc --noEmit` exit 0; `next build` with `NEXT_DIST_DIR=.next-build` exit 0; `apps/web` component tests green; loading/failed/empty/ready coverage per L5.
- **A-08** Real-browser smoke (Chromium pane, disposable stack) confirms responsive behaviour at 320/375/768/1024/1440 and seven-theme contrast.
- **A-09** No production DB contact. No legacy migration ordering altered. No `_prisma_migrations` changes outside the intended five rows.
- **A-10** Review scope is **the diff only**. Reviewers do not re-audit modules outside `charting/`. If a shared standard needs changing (logger, redactor, permissions guard), that change is reviewed separately with its own rationale.

---

## 10. Outstanding owner decisions

Preserve all nine from Revision 2 with their proposed defaults.

| ID | Decision | Proposed default | Impact if changed |
|---|---|---|---|
| OD-DC-01 | **BR-OPEN-003** — who may write the chart beyond dentists? | Dentist-only; receptionist / assistant read redacted | One line per row in §6 table; new spec rows per added grantee |
| OD-DC-02 | Should existing-condition `resolved` auto-create a replacement finding (e.g. decay → filled)? | **No** — dentist explicitly creates the replacement `origin='existing'` finding | One extra service method + spec |
| OD-DC-03 | Backfill coverage for legacy `teeth.condition` | One `origin='existing'` finding per non-`healthy` tooth; skip `healthy` | Backfill SQL `WHERE` clause only |
| OD-DC-04 | Severity scale | `mild / moderate / severe` enum | Enum values only |
| OD-DC-05 | Patient hard-deletion: do audit rows go too? | **No** — audits are retained; DPDP erasure redacts `before`/`after` to `{redacted:true, request_id}` under operator control | PAC-LG-009 retention policy may override |
| OD-DC-06 | Add `sealant`, `onlay`, `inlay` to `tooth_condition`? | **No** in v1; add on dentist feedback | One `ALTER TYPE` per value |
| OD-DC-07 | Single occlusal view in Phase 3 or secondary ring too? | Single view in Phase 3; secondary later | UI only |
| OD-DC-08 | Mixed-dentition display | Mixed overlay toggle (other dentition faded) | UI only |
| OD-DC-09 | Audit retention period | Unbounded until PAC-LG-009 lands | Future ALTER + prune job |

---

## 11. Change log

| Date | Change | Author |
|---|---|---|
| 2026-11-29 | Consolidated design. Revision 2 + six technical corrections: exact FDI CHECK; generated `dentition` + Prisma 5.22 compatibility; composite FK + unique coherence; audit no-delete + retention + DPDP redaction; single authoritative plan-item FK on findings with partial UNIQUE; dated migrations `20261129000100…000500`; backfill preserves provenance without inventing users or visits. | Documentation agent |
