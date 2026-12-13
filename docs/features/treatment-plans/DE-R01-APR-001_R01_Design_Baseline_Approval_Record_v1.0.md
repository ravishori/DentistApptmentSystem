# DENTALEASE
# R-01 Design Baseline Approval Record and Implementation Readiness

**Document ID:** DE-R01-APR-001
**Version:** 1.0
**Date:** 13 December 2026
**Status:** RECORDED – DESIGN BASELINE APPROVED; IMPLEMENTATION NOT AUTHORISED
**Classification:** Internal – Project Governance Document
**Work package:** DE-R01-TPI-001 (Treatment Plan to Invoice Integration)
**Subject specification:** DE-R01-TDS-001 version 1.5 – Proposed (unchanged by this record)
**Implementation authorisation:** NOT GRANTED
**Production readiness:** NO-GO

## Revision History

| Version | Date | Description | Status |
|---|---|---|---|
| 1.0 | 13 December 2026 | Records the owner's approval of DE-R01-TDS-001 v1.5 as the R-01 proposed technical design baseline, the approval of D-11, the continued pending status of D-14, the preserved gate evidence, and an implementation-readiness assessment. Documentation only. | Recorded |

## 1. Purpose and Effect

This record captures the owner's decisions on DE-R01-TDS-001 v1.5 and classifies what remains before R-01 can be implemented. It is a documentation record only. **Design approval is not implementation authorisation.** Nothing here authorises application code, Prisma schema, migration, database, dependency or infrastructure changes, and nothing is staged, committed or pushed by it.

DE-R01-TDS-001 v1.5 is **not modified** by this record. Its revision history and approval traceability are preserved as written. Where v1.5 section 18 (Decision Register) or section 23 (Approval Status) still shows a status that this record changes, **this record governs** for D-11 and for the design-baseline status; v1.5 remains the authoritative design text. A later specification revision may synchronise those status cells; none is made here.

## 2. Owner Decisions Recorded

| # | Decision | Recorded outcome |
|---|---|---|
| 1 | Technical specification | The owner approves DE-R01-TDS-001 v1.5 as the **R-01 proposed technical design baseline**. |
| 2 | D-11 | **APPROVED.** Immediate foreign key from `treatment_plan_items.invoice_item_id` to `invoice_items(id)`, `ON DELETE NO ACTION`, `ON UPDATE NO ACTION`, plain unique indexes, no deferrable constraint, no partial unique index. The technical rationale and evidence limitations in v1.5 sections 6.2 and 21.1 stand: the scratch spike did not reproduce the cascade-order hazard, immediate constraints enforced the tested deletion restrictions, and the evidence is limited to a single connection, sequential scenarios and small data, without concurrency or an investigation of why the control passed. G-3 and G-4 are not described as passed. |
| 3 | D-14 | **REMAINS PENDING OWNER APPROVAL.** The flagged-payment resolution workflow in v1.5 section 11.4 is a proposal, not an approved implementation decision. |
| 4 | Evidence status | Preserved exactly as in section 4 below. No gate is upgraded. |

**Not restated by the owner's instruction.** The instruction records Decisions 1 to 4 only. It does not restate D-01 to D-09, D-12 or D-13, whose v1.5 status is PENDING OWNER APPROVAL, nor D-10 (PROVISIONAL), nor the D-05 flagged-payment safeguard (APPROVED in v1.3 and unchanged). This record does **not** infer that approving the design baseline approves those decisions individually. See section 6, item 1.

## 3. Status After This Record

| Item | Status |
|---|---|
| DE-R01-TDS-001 v1.5 | Approved as the R-01 proposed technical design baseline (unchanged file) |
| D-11 | APPROVED (immediate key, plain unique indexes) |
| D-05 flagged-payment safeguard | APPROVED (unchanged) |
| D-10 | PROVISIONAL (unchanged) |
| D-14 | PENDING OWNER APPROVAL |
| D-01 to D-04, D-06 to D-09, D-12, D-13 | PENDING OWNER APPROVAL as recorded in v1.5; owner confirmation requested (section 6) |
| Implementation | NOT AUTHORISED |
| Schema and migration | Not created; DBA approval required |
| Production readiness | NO-GO |

## 4. Validation Gate Status (preserved)

| Gate | Requirement (v1.5 section 21) | Status |
|---|---|---|
| G-1 | Runtime transaction and lock-order concurrency | NOT RUN |
| G-2 | PostgreSQL 18.6 patient, clinic and plan cascade deletion | PASSED (scratch spike) |
| G-3 | Foreign-key enforcement and cascade-order control | PARTIAL: enforcement confirmed; hazard not reproduced; single connection, small data |
| G-4 | Prisma schema and migration drift | PARTIAL: validate clean, no added drift; `db pull`, `migrate dev` and client error behaviour untested |
| G-5 | Idempotency and lost-response retry | NOT RUN |
| G-6 | Cancellation, partial-payment and refund integrity | NOT RUN |
| G-7 | Appointment uniqueness under concurrent requests | NOT RUN |
| G-8 | Permission, ownership and cross-clinic negatives | NOT RUN |

The G-2 to G-4 evidence is in the temporary session scratch folder cited in v1.5 section 21.1, outside the repository. It is not durable; copying it into the repository is a separate owner decision.

## 5. D-14 Outstanding Decisions

D-14 (v1.5 section 11.4) stays pending. The following are unresolved and are **not** decided by assumption:

| Matter | State |
|---|---|
| Resolution-record storage model | Not decided: additive table or audit rows only; needs DBA approval |
| Permission model | Not decided: `billing:write` or a new dedicated permission; none is created |
| Permitted resolution outcomes | Not decided: the candidate list (refunded to payer, applied to another invoice, written off) is a proposal |
| Accountant approval requirements | Not decided, including the approval reference required for a write-off |
| Release action | The explicit release action and its narrow exception to "no manual unlink in v1" depend on D-14 |

**Effect on R-01 scope while D-14 is pending (as designed in v1.5):** items on an invoice with any flagged-payment row stay linked, there is no resolution endpoint and no explicit release endpoint, and the only exit is the DBA exceptional recovery runbook (v1.5 section 6.5). The core R-01 flow (invoice creation, idempotency, cancellation release when no flagged payment exists) does not depend on D-14.

## 6. Implementation-Readiness Assessment

Classification: **A** Approved; **P** Pending owner decision; **I** Implementation task; **V** Validation gate; **D** Separate DBA or deployment approval. Everything below is taken from v1.5; nothing is added to it.

### 6.1 Approved technical decisions

| Item | Class | v1.5 reference |
|---|---|---|
| Design baseline (v1.5) | A | whole document |
| D-11: immediate `NO ACTION` key, plain unique indexes | A | 6.1, 6.2, 18 |
| D-05 flagged-payment safeguard: items stay linked while any unresolved flagged payment exists | A | 11.2, 18 |

### 6.2 Pending owner decisions

| Item | Class | Reference |
|---|---|---|
| Confirmation that baseline approval covers D-01 to D-04, D-06 to D-09, D-12, D-13 (including `plans:invoice` roles, completed-items-only, price snapshot, rate batches, key and fingerprint, historical invoices, appointment rule, own-plans-only for dentists, one-to-one reconciliation, plan-cancellation 409) | P | 18 |
| D-10 lock timeout (provisional, 5 seconds, subject to testing) | P | 7.3, 18 |
| D-14 and its four unresolved matters | P | 11.4, section 5 above |
| Remaining D-05 conditions (release only if paid is zero; refunds keep the link) | P | 11.2, 18 |
| Formal written authorisation to start implementation | P | 20, 23 |

### 6.3 Implementation tasks (all unstarted; each step needs separate approval, v1.5 section 20)

| Area | Task | Reference |
|---|---|---|
| Characterisation | Characterisation test of the manual invoice path; extract `createInvoiceInTx` with no behaviour change | 20 step 2, T-11 |
| API and permission | Add `plans:invoice` to the `Permission` union and to `CLINICAL_PERMISSIONS`; grant to dentist, receptionist, clinic_admin; none to assistant or super_admin; routes require `plans:read` and `plans:invoice` | 5.1, 5.2 |
| API | `POST /v1/treatments/:id/invoice`; `GET /v1/treatments/:id/invoices`; `POST /v1/treatments/:id/items/:itemId/link-invoice-line`; item payloads gain `invoiceId`, `invoiceNumber`, `invoiceStatus`; validation, ownership (`not_plan_owner`) and error mapping as tabulated | 14.1 |
| Database and migration | One additive migration: `treatment_plan_items.invoice_item_id` with the immediate foreign key and plain unique index; `invoices.idempotency_key` and `request_fingerprint` with a plain unique index on `(clinic_id, idempotency_key)` and a both-null-or-both-set check; explicit names; Prisma model; `migration.sql`, `rollback.sql`, README | 6.1, 6.4 |
| Rollback safety | Normal rollback refuses if any link or key exists; no override, no archive; exceptional recovery is a separate DBA runbook | 6.4, 6.5 |
| Transaction and locking | Canonical lock order invoice, patient, plan, items (ascending id), counter; `lock_timeout` with lock-timeout and `40P01` mapped to 409 and full rollback; transaction steps 1 to 9 | 7.2 to 7.5 |
| Price and money | Snapshot lines from locked items; `calculateInvoice`; no tax default; zero totals rejected | 8, 14.1, 19 |
| Idempotency | Required `Idempotency-Key`, per clinic; SHA-256 fingerprint; replay 200 with `Idempotent-Replayed`; reuse 409; stored with the invoice | 9 |
| Mixed rates | One call and one invoice per rate batch | 10 |
| Cancellation, refund and release | Release step in cancellation under the canonical order; release only when invoice cancelled, paid zero and no flagged-payment row of any kind; partially paid, refunded and flagged cases stay linked; existing ledger arithmetic unchanged | 11.2, 11.3 |
| Plan cancellation | 409 `plan_has_invoiced_items` when any item is linked; nothing unlinked or deleted | 14.4 (D-13) |
| Audit | `items_invoiced`, `items_released`, `items_held`, `item_linked_to_existing_invoice`; append-only | 7.4, 11.2, 12 |
| Reconciliation of manual invoices | One-to-one link of an item to a manual line, reason 10 to 500 characters, discrepancies reported, no money change, no backfill | 12 |
| Appointment rule | `appointment_id` only when unambiguous; uniqueness violations roll back fully and return 409 `appointment_already_invoiced` | 13 |
| Frontend | Invoice dialog, key reuse on retry, role-aware visibility, 409 handling | 14.3, T-10 |
| Documentation | PFSR rows H3 and F1 updated only with obtained evidence | 19, 20 step 8 |

### 6.4 Validation gates still required

| Gate | Class | Needs |
|---|---|---|
| G-1 | V | The implementation; repeated race runs (proposed 200 iterations per race) |
| G-3, G-4 (remaining parts) | V | Re-proof on the implemented schema (T-19, T-22); `db pull`, `migrate dev` and client error behaviour; concurrency |
| G-5 to G-8 | V | The implementation |

### 6.5 Separate DBA and deployment approvals

| Item | Class |
|---|---|
| Review and approval of the R-01 migration before any persistent database use | D |
| Rehearsal on a disposable database (forward, rollback refusal, re-apply, drift) | D (rehearsal is part of step 4; persistent application is separate) |
| Storage model for the D-14 resolution record, if approved | D |
| Backup and restore drill and production adoption of the PR #4 baseline (existing, unchanged blockers) | D |

### 6.6 Required automated tests (v1.5 section 16)

| Group | Tests |
|---|---|
| Without a database | T-01 to T-11 (eligibility, snapshot, totals, DTO, HTTP mapping, five-role permission matrix with negatives, fingerprint stability, rollback with a fake client, release helper, web behaviour, unchanged existing suites) |
| Disposable PostgreSQL (port 55432 only) | T-12 to T-26 (success, concurrency, lock ordering and deadlock, cross-clinic isolation, rollback, idempotency, cancellation, uniqueness and cascade deletion, reconciliation, appointment rules, migration forward and rollback and drift, existing suites, browser run, plan cancellation, flagged-payment hold) |
| Scenarios | X-01 to X-15 (retry, race and concurrency scenarios in v1.5 section 16.3) |

### 6.7 Design approval versus implementation readiness

The design baseline is approved. Implementation is **not ready to start** until the owner (a) gives explicit written implementation authorisation, (b) confirms the status of the decisions listed in section 6.2, and (c) approves the sequence in v1.5 section 20 step by step. D-14 does not block the core flow but blocks any resolution or explicit-release work. G-1 and G-5 to G-8 can only be run during implementation. No gate has been upgraded by this record.

## 7. Outstanding Owner Decisions and Approval Gates

1. Confirm whether approving the v1.5 baseline also approves D-01 to D-04, D-06 to D-09, D-12 and D-13, or whether each stays pending until separately approved.
2. Confirm D-10 (lock timeout) or leave it provisional pending G-1.
3. Decide D-14 and its storage, permission, outcome and accountant-approval matters, or confirm R-01 proceeds without the resolution and release endpoints.
4. Decide the remaining D-05 conditions.
5. Decide whether the spike evidence should be copied into the repository.
6. Issue explicit written implementation authorisation, and authorise each implementation step.
7. DBA approval of the migration before any persistent database use.

## 8. Approval Status

| Item | Status |
|---|---|
| This record | RECORDED (version 1.0) |
| DE-R01-TDS-001 v1.5 | Approved as the R-01 proposed technical design baseline; file unchanged |
| D-11 | APPROVED |
| D-14 | PENDING OWNER APPROVAL |
| Validation gates | G-2 passed; G-3 and G-4 partial; G-1 and G-5 to G-8 not run |
| Implementation authorisation | NOT GRANTED |
| Schema and migration | Not created; DBA approval required |
| Production readiness | NO-GO |

End of Document.
