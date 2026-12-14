# DentalEase — OWN-04 / OWN-05 Documentation Consistency Report

| | |
|---|---|
| Document ID | OWN04-05-CONSIST-REPORT-v1.0 |
| Date | 2026-11-29 |
| Auditor | Documentation agent (final cross-document pass) |
| Scope | Consistency audit across `OWNER_DECISION_REGISTER.md`, `OWN04_OWN05_FINAL_INTEGRITY_REVIEW.md`, `PR4_DRIFT_OPERATION_REGISTER.md` on the OWN-04 and OWN-05 topics |
| Classifications used | CONSISTENT · CORRECTED · OWNER DECISION REQUIRED · IMPLEMENTATION REQUIRED · INSUFFICIENT EVIDENCE |

Preservation: no application code, Prisma schema, canonical SQL, migration files or database touched. No commits, pushes, merges.

---

## 1. Documents and sections reviewed

| Document | Sections inspected |
|---|---|
| `docs/database/OWNER_DECISION_REGISTER.md` | OWN-04 entry (§OWN-04 1–8), OWN-05 entry (§OWN-05 1–8), the 2026-11-29 business-integrity addendum (§"OWN-04 + OWN-05 — Business-integrity addendum"), summary table |
| `docs/database/OWN04_OWN05_FINAL_INTEGRITY_REVIEW.md` | §1–§7 (findings F-04-01…F-05-09, migration operational §4, corrections §5, classification summary §6) |
| `docs/database/PR4_DRIFT_OPERATION_REGISTER.md` | Cluster-5 entries CAT5-001, CAT5-002 |

Cross-reference targets sampled: FOR UPDATE wording, appointment-status predicate, invoice-status predicate, `nextInvoiceNumber` / `nextPatientCode` race notes, `is_booked` ownership notes, no-show policy, provisional/approval state remarks, operational CONCURRENTLY rules, `pg_index.indisvalid`, rollback limitations, Prisma 5.22 compatibility, summary table.

## 2. Consistency matrix

| Topic | OWNER_DECISION_REGISTER.md | OWN04_OWN05_FINAL_INTEGRITY_REVIEW.md | PR4_DRIFT_OPERATION_REGISTER.md | Classification |
|---|---|---|---|---|
| Appointment active-status predicate `IN ('scheduled','confirmed','in_progress')` | Line 263, 277, 370, 376, 490 — **uniform** | Lines 35, 57, 202, 218, 273 — states correction applied; three remaining `checked_in` mentions are **historical quotations** of the pre-correction wording, intentional for traceability | n/a (drift register predates the predicate decision) | CONSISTENT |
| Current appointment enum has no `checked_in` | Lines 263, 273 (both reference F-04-01 for rationale) | Lines 31, 287 — enum content inspected from `schema.sql:59–67` | n/a | CONSISTENT |
| Actual booking concurrency mechanism (atomic `updateMany` + `claimed.count === 1`) | Line 266 ("Current implementation: atomic claim via `tx.appointmentSlot.updateMany(...)`"); line 380 (Stage 2 note clarifies the atomic-claim is already correct) | Lines 66–70 (F-04-05), 274 (correction §5 item 2) | n/a | CONSISTENT **(after correction C-1 applied in this audit)** |
| No document describes the existing mechanism incorrectly as `SELECT FOR UPDATE` | Earlier wording corrected: line 266 explicitly labels `FOR UPDATE` as "a valid alternative but not what the code does today". Code snippets at lines 306, 357, 429 are clearly **proposed Stage-2 patterns**, not current. | Lines 66, 70, 274 explicitly contrast proposed vs current | n/a | CONSISTENT |
| `is_booked` ownership is an owner decision | Not yet surfaced directly in OWNER_DECISION_REGISTER.md body; referenced in the addendum via F-04-06 | Finding F-04-06 (lines 92–108) classified `REQUIRES_OWNER_DECISION`; three options (optimisation flag / trigger / drop) spelled out | n/a | OWNER DECISION REQUIRED |
| No-show release policy is an owner decision | Addendum notes "walk-in replacement after a no-show" edge case | Finding F-04-07 (lines 110–122) classified `REQUIRES_OWNER_DECISION`; two policy options (auto-release vs explicit re-open) | n/a | OWNER DECISION REQUIRED |
| Provisional / dentist-approval states not in current enum; predicate revisit on landing | Addendum summary table flags "No-show vacating is an owner decision (F-04-07)"; also references F-04-04 | Finding F-04-04 (lines 50–60) classified `INSUFFICIENT_EVIDENCE`; depends on BR-OPEN-011 / BR-OPEN-014 | n/a | INSUFFICIENT EVIDENCE |
| Invoice active-state predicate `NOT IN ('cancelled', 'refunded')` | Lines 390, 406, 473, 479, 491 — **uniform** | Lines 115–120 (F-05-01), 198, 211–221, 277 — states correction applied; two historical `status <> 'cancelled'` mentions are quotations of what was corrected | n/a | CONSISTENT **(after correction C-2 applied in previous addendum pass)** |
| Owner approval required for which invoice statuses count as active | Addendum § on "which states" lists each enum value | Finding F-05-02 (lines 125–137) classified `REQUIRES_OWNER_DECISION`; recommendation `NOT IN ('cancelled','refunded')` | n/a | OWNER DECISION REQUIRED |
| `billing.service.ts::create()` does NOT currently wrap in `$transaction` + does NOT lock appointment row | Addendum summary row for OWN-05 now explicitly states "Stage-2 hardening required: current `billing.service.ts::create()` does NOT wrap with `$transaction` or lock the appointment row (F-05-07)". The invariant row corrected in this audit (C-3) to say "Current implementation: ... does not wrap ... Stage 2 adds both". | Finding F-05-07 (lines 168–174) classified `REQUIRES_CORRECTION`; fully verified from `billing.service.ts:28–66` and corrected in the addendum | n/a | CONSISTENT **(after correction C-3 + C-4 applied in this audit)** |
| `nextInvoiceNumber()` COUNT(\*)+1 race (F-05-06) | Addendum summary row for OWN-05 flags it; step 4 of OWN-05 implementation now includes it (corrected in this audit, C-4) | Lines 152–167 (F-05-06) classified `REQUIRES_CORRECTION`; three fix options proposed | n/a | IMPLEMENTATION REQUIRED |
| `nextPatientCode()` similar race | Addendum step 4 (OWN-05) cross-references it after this audit (C-4) | Line 167 mentions it as "also affects `nextPatientCode()`" | n/a | IMPLEMENTATION REQUIRED |
| Partial-refund modelling + multi-invoice policy | Addendum text; summary doesn't preselect | Findings F-05-03, F-05-04 classified `REQUIRES_OWNER_DECISION` | n/a | OWNER DECISION REQUIRED |
| NULL-appointment-id deposits supported by the partial index | Addendum explicitly covers via `WHERE appointment_id IS NOT NULL` | Finding F-05-05 classified `VERIFIED` | n/a | CONSISTENT |
| PG 18.6 + Prisma 5.22 compatibility for partial unique indexes | Addendum § "Partial-index creation on the live DB" + § "Prisma 5.22 compatibility" | Findings F-04-09, F-05-09 classified `VERIFIED`; §4.7 operational review confirms Prisma 5.22 does not emit partial unique indexes from schema model | n/a | CONSISTENT |
| `CREATE UNIQUE INDEX CONCURRENTLY` operational rules (outside transaction, non-blocking, `pg_index.indisvalid` check, DROP ... CONCURRENTLY rollback) | Addendum covers in migration implementation + edge-cases sections | §4.3–4.6 covers exact predicates, pre-flight, CONCURRENTLY rules, failed-index recovery, `pg_index.indisvalid` verification, rollback | n/a | CONSISTENT |
| Pre-flight duplicate-detection queries | Addendum lines 370 (OWN-04) and 473 (OWN-05) | §4.2 provides both queries verbatim with the corrected predicates | n/a | CONSISTENT |
| Finding IDs F-04-01 through F-05-09 cross-referenced | Addendum references F-04-01, F-04-05, F-04-07, F-05-01, F-05-06, F-05-07 | All F-IDs defined in review doc | n/a | CONSISTENT |
| Drift-register CAT5 uniqueness entries reflect 1:N recommendation | n/a | §4 (lines 183–189) describes OWN-04/OWN-05 uniqueness decisions | CAT5-001 (line 191): says "owner decision required (business-policy change)"; CAT5-002 (line 192): same | CONSISTENT (register predates the explicit OWN-04/OWN-05 numbering but reaches the same conclusion; no cross-reference loop needed) |
| Summary-table operation counts | Row for OWN-04 + OWN-05 — correct operation counts (1 partial index per decision) | §6 classification totals: 4 REQUIRES_CORRECTION + 11 VERIFIED + 3 REQUIRES_OWNER_DECISION + 1 INSUFFICIENT_EVIDENCE | PR4 register §Grand total 345; CAT5 total 2 | CONSISTENT |

## 3. Contradictions or stale references identified

Three demonstrable inconsistencies existed before this audit; all resolved (see §4). None remain.

| # | Location (pre-audit) | Issue | Resolution |
|---|---|---|---|
| I-1 | `OWNER_DECISION_REGISTER.md` line 395 — OWN-05 invariant row "No concurrent double-invoice" | Originally stated `SELECT … FOR UPDATE` on the appointment row as the mechanism, without the "Current implementation does not do this" qualifier that OWN-04's parallel row (line 266) already carried | Corrected (C-3 below) |
| I-2 | `OWNER_DECISION_REGISTER.md` line 380 — OWN-04 implementation step 4 | Said "confirm `createAppointment` ... wrap with `prisma.$transaction` + `FOR UPDATE` ... Likely already present in some form; verify" — conflated the existing atomic-claim pattern with a proposed `FOR UPDATE` wrap | Corrected (C-1 below) |
| I-3 | `OWNER_DECISION_REGISTER.md` line 483 — OWN-05 implementation step 4 | Said "confirm `createInvoice` + `voidInvoice` wrap with ..." — but F-05-07 verified the code does NOT currently wrap; "confirm" misleads | Corrected (C-4 below) |

Historical quotations of pre-correction wording (`checked_in` in OWN04_OWN05_FINAL_INTEGRITY_REVIEW.md lines 29, 198, 273; `status <> 'cancelled'` at lines 117, 277) are **not inconsistencies** — they are preserved deliberately to document what was corrected and why. Removing them would obscure the audit trail.

## 4. Corrections applied in this audit

Only `docs/database/OWNER_DECISION_REGISTER.md` was edited; the final integrity review and the drift register are unchanged (their content was already consistent and classified).

| ID | Target | Edit |
|---|---|---|
| C-1 | OWNER_DECISION_REGISTER.md §"OWN-04 proposed implementation scope" step 4 (line 380) | Replaced the misleading "confirm ... Likely already present in some form; verify" wording. New text clarifies that `appointments.service.ts` **already** uses `prisma.$transaction` + the atomic-claim pattern (`updateMany` + `claimed.count === 1`), that this is a different mechanism from `SELECT … FOR UPDATE` and is correct as-is; Stage 2 adds the partial unique index as last-line defence or optionally promotes the claim to `FOR UPDATE` for symmetry; lists exact integration-spec cases. |
| C-2 | *(No change needed — the OWN-04 invariant row at line 266 was already corrected in the previous pass.)* | — |
| C-3 | OWNER_DECISION_REGISTER.md §"OWN-05 Invoice-to-appointment integrity rules" invariant row at line 395 | Replaced `SELECT … FOR UPDATE on the appointment row ...` with explicit "Current implementation: `billing.service.ts::create()` does **not** wrap the invoice creation in `prisma.$transaction` and does **not** acquire a row lock on the appointment (F-05-07). The partial unique index above is the sole guarantee today. Stage 2 adds a service-layer `prisma.$transaction` with `SELECT … FOR UPDATE` on the appointment row for defence in depth." |
| C-4 | OWNER_DECISION_REGISTER.md §"OWN-05 proposed implementation scope" step 4 (line 483) | Replaced "confirm ..." with "Stage 2 **adds** both (not 'confirms' — they are absent today)". Added explicit bundling of the `nextInvoiceNumber()` COUNT(\*)+1 race fix (F-05-06) and the parallel `nextPatientCode()` race; lists exact integration-spec cases. |

No edit touched `OWN04_OWN05_FINAL_INTEGRITY_REVIEW.md` or `PR4_DRIFT_OPERATION_REGISTER.md`; both already contain the authoritative facts in classified form.

## 5. Unresolved owner decisions (preserved verbatim from the review)

| ID | Decision pending | Classification |
|---|---|---|
| F-04-04 | Rev 1.1 provisional / dentist-approval states — enum change schedule | INSUFFICIENT_EVIDENCE |
| F-04-06 | `is_booked` ownership policy (optimisation flag / trigger-maintained / drop) | OWNER DECISION REQUIRED |
| F-04-07 | No-show → walk-in replacement policy (auto-release vs explicit re-open) | OWNER DECISION REQUIRED |
| F-05-02 / F-05-03 / F-05-04 | Which invoice statuses count as active; partial-refund modelling; multi-invoice-per-appointment policy | OWNER DECISION REQUIRED |

These remain owner decisions. The recommendation (if asked) is recorded in the respective addendum section of OWNER_DECISION_REGISTER.md but **no owner approval has been recorded** — the decision rows in §12 "Appendix — decision records" of the register are intentionally empty.

## 6. Remaining technical implementation dependencies

| Dependency | Scope | Classification |
|---|---|---|
| F-04-01 — appointment predicate correction | Addendum SQL / pre-flight query | CORRECTED (prior pass) — no further work |
| F-04-05 — booking mechanism description | Addendum invariant table | CORRECTED (prior pass + C-1 in this audit) |
| F-05-01 — invoice predicate correction | Addendum SQL / pre-flight query | CORRECTED (prior pass) |
| F-05-06 — `nextInvoiceNumber()` race + parallel `nextPatientCode()` race | `billing.service.ts:20`, `patients.service.ts` / `stored_procedures.sql` | IMPLEMENTATION REQUIRED (Stage 2) |
| F-05-07 — `createInvoice`/`cancelInvoice` wrap with `$transaction` + lock the appointment row | `billing.service.ts:28`, `:232` | IMPLEMENTATION REQUIRED (Stage 2) |
| OWN-04 Stage 2 partial unique index | `database/migrations/YYYYMMDDHHMMSS_appointments_slot_id_active_partial_unique/` | IMPLEMENTATION REQUIRED (gated on owner approval of 1:N decision) |
| OWN-05 Stage 2 partial unique index | `database/migrations/YYYYMMDDHHMMSS_invoices_appointment_id_active_partial_unique/` | IMPLEMENTATION REQUIRED (gated on owner approval of 1:N decision + F-05-02) |
| Addition of `SELECT … FOR UPDATE` to `createAppointment` (optional symmetry upgrade) | `apps/api/src/modules/appointments/appointments.service.ts` | OWNER DECISION REQUIRED (purely a style decision — the existing atomic-claim is correct) |

## 7. Readiness assessment

Owner-decision package is **ready for review**:

- OWN-01 through OWN-05 are individually documented with technical recommendation, approver(s), affected workflows, and exact post-approval file scope.
- OWN-04 and OWN-05 additionally carry a Stage-2 implementation plan with pre-flight, migration SQL, operational rules, rollback, and recovery.
- Cross-document inconsistencies identified before this audit (I-1, I-2, I-3) are corrected.
- Historical quotations are preserved in the review doc for traceability.
- No owner approval is implied or recorded anywhere; the decision records in `OWNER_DECISION_REGISTER.md` §12 remain empty for the owner to fill.

## 8. Files changed by this audit

- `docs/database/OWNER_DECISION_REGISTER.md` — three surgical edits (C-1, C-3, C-4) restoring the "current vs Stage-2" distinction in OWN-05's invariant table and in both decisions' implementation-step narratives. No semantic drift from prior documents.
- `docs/database/OWN04_OWN05_DOCUMENTATION_CONSISTENCY_REPORT.md` — this document, new.

No other file touched. Working tree status: `?? "database/# PPMS Clinical Business Requiremen.txt"`, `?? database/proposals/reconciliation/`, `?? docs/database/` — unchanged.

## 9. Preservation confirmations

- ✅ No application code modified (`apps/**` untouched).
- ✅ No Prisma schema modified (`database/schema.prisma` untouched).
- ✅ No canonical SQL modified (`database/schema.sql` + addon DDL files untouched).
- ✅ No migration file modified (baseline `migration.sql`, `drift.evidence.sql`, `rollback.sql`, `migration_lock.toml` untouched).
- ✅ No `database/proposals/migrations/*` touched.
- ✅ No database accessed.
- ✅ No production credentials inspected.
- ✅ No commits, pushes, merges, branch switches.
- ✅ Pre-existing untracked `database/# PPMS Clinical Business Requiremen.txt` preserved untouched.
- ✅ No historical finding rewritten merely to improve consistency — the three edits (C-1, C-3, C-4) correct demonstrable mismatches between the addendum's own earlier wording and the facts verified in `OWN04_OWN05_FINAL_INTEGRITY_REVIEW.md`.
