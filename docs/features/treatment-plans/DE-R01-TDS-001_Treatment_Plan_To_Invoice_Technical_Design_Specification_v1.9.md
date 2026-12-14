# DENTALEase
# Treatment Plan to Invoice Integration – Technical Design Specification

**Document ID:** DE-R01-TDS-001
**Version:** 1.9 – APPROVED amendment (prepared 13 December 2026; formally approved by the Project Owner on 14 December 2026). Supersession: Upon approval, Version 1.9 supersedes Version 1.8 only for the sections expressly amended in Version 1.9. All provisions of Version 1.8 not amended by Version 1.9 remain applicable. Version 1.8 is preserved unchanged as the historical approved baseline. Amendment record: DE-R01-APR-002 v0.3 (APPROVED 14 December 2026)
**Date:** 13 December 2026
**Approval:** APPROVED by the Project Owner on 14 December 2026, together with DE-R01-APR-002 v0.3 and decisions D-32 to D-38. Version 1.8 is preserved unchanged as the historical approved baseline and remains applicable for everything not amended here. This approval covers the design documents only: it is NOT implementation authorisation (Steps 5C and 5B remain unauthorised)
**Status:** APPROVED (14 December 2026). Records owner decisions P2 to P8 of 13 December 2026 (stated in principle by the owner) as D-32 to D-38 and corrects two statements of version 1.8 (section 7.5 `removeItem` lock order; section 12.2 ownership wording). Changes nothing else; D-01 to D-31 are unchanged
**Classification:** Internal – Project Governance Document
**Roadmap item:** R-01 (DE-PRODUCT-ROADMAP-001), implements TD-01 of DE-P1-TDS-001 v1.2
**Implementation authorisation:** NOT GRANTED (this approval covers the design documents only; Step 5 code, schema, migration, persistent database and production operations need a separate explicit authorisation for each increment)
**Production readiness:** NO-GO

## Revision History

| Version | Date | Change | Approval status |
|---|---|---|---|
| 1.0 – Proposed | 13 December 2026 | Initial proposed design. Superseded in place by 1.1 (never approved, never committed). | Superseded |
| 1.1 – Proposed | 13 December 2026 | Superseded in place by 1.2 (never approved, never committed). Addresses the owner's eight required revisions and the mandatory clarifications. Corrects the lock order of 1.0 (it would have deadlocked against invoice cancellation). Replaces the single link column with a link plus an invoice idempotency key. Adds cancellation and release, reconciliation of manual invoices, rollback guard, and a lock-order proof. | Superseded |
| 1.2 – Proposed | 13 December 2026 | Superseded in place by 1.3 (never approved, never committed). Final design review: all ten decisions restored to PENDING (D-01 to D-04 were recommendations, not approvals); complete cancellation, refund and re-invoicing state transitions; reconciliation verified control by control; appointment-uniqueness concurrency analysis (cancelled invoices also hold the unique key); foreign key changed to deferrable so cascades are safe; normal rollback never archives or destroys links, exceptional recovery moved to a separate DBA runbook; lock order verified against every transaction path; retry scenario matrix; complete API and permission matrix. | Superseded |
| 1.3 – Proposed | 13 December 2026 | Records the owner's twelve stated decisions D-01 to D-12 as conditional and adds D-13 (plan cancellation returns 409 when linked items exist). D-05 now also holds items while an unresolved reconciliation-flagged payment exists on the invoice (a gap found while applying the owner's refund-obligation rule). D-09 defined (dentists invoice only their own plans). D-11 is gated on PostgreSQL 18.6 and Prisma drift evidence. Adds the eight mandatory validation gates (section 21) and the separate billing work item for the missing cancellation audit (section 22). No implementation, schema or migration changed. Superseded in place by 1.4 (never approved, never committed). | Superseded |
| 1.4 – Proposed | 13 December 2026 | Corrects the decision register: recommendations are not owner approvals, so D-01 to D-09, D-12 and D-13 return to PENDING OWNER APPROVAL; D-10 stays provisional; D-11 stays conditional. Only the D-05 flagged-payment safeguard is recorded as approved. Defines flagged-payment resolution and an explicit, audited release step (section 11.4, proposed decision D-14) and removes automatic release whenever a flagged payment row exists. Records the G-2 to G-4 scratch spike on PostgreSQL 18.6 (section 21.1): the cascade-order hazard was NOT demonstrated, so reconsideration of D-11 is requested. Registers WI-BILL-AUD-01 in the feature register. No implementation, schema or migration changed. Superseded in place by 1.5 (never approved, never committed). | Superseded |
| 1.5 – Proposed | 13 December 2026 | Updates the D-11 recommendation to an immediate `ON DELETE NO ACTION` foreign key and plain unique indexes, removing the deferrable constraint and both partial unique indexes from the design, because the scratch spike did not reproduce the cascade-order hazard while immediate constraints enforced the tested deletion restrictions. G-3 and G-4 stay PARTIAL, with the single-connection, small-data limits stated. D-14 stays pending and its flagged-payment resolution workflow is now specified (section 11.4). No implementation, schema, migration or database change. | Approved as the design baseline (DE-R01-APR-001 v1.0). Preserved unchanged as its own file; status synchronised in 1.6 |
| 1.6 – Approved design baseline | 13 December 2026 | Controlled documentation revision authorised by the owner. Records the consolidated owner decision of 13 December 2026: D-01, D-02, D-03, D-04, D-06, D-07, D-08, D-09, D-12 and D-13 approved; D-05 approved with the clarified wording of section 18; D-10 five seconds accepted as the provisional initial value, final behaviour validated at G-1; D-11 approved and not reopened; D-12 stays inside R-01; D-14 pending and a separate work item. Synchronises the statuses and headers that still read pending in 1.5, aligns D-05 and section 11.4 with the rule that manual unlinking is not permitted in R-01, updates section 20, and records the document inconsistencies found. No design change. Version 1.5 is preserved unchanged. | Approved design baseline; implementation not authorised |
| 1.7 – Proposed amendment | 13 December 2026 | Controlled documentation amendment authorised by the owner. Incorporates six owner-stated decisions as D-15 to D-20: refund and release in one transaction (D-15); dedicated `plans:reconcile` for clinic administrators and the responsible dentist (D-16); duplicate-visit acknowledgement in reconciliation (D-17); manual release never bypasses a flagged payment (D-18); explicit release restricted to clinic administrators and the responsible dentist (D-19); five-second lock timeout for cancellation and refund, subject to technical validation (D-20). Documents `POST /v1/treatments/:id/invoice-release` and `POST /v1/treatments/:id/items/:itemId/link-invoice-line`, the webhook-retry and recovery implications of D-15, and the new validation gate G-9. Seven clarifications remain open (OC-1 to OC-7). D-05, D-09, D-10, D-11, D-12 and D-13 are preserved; D-14 and WebhookInbox stay excluded. Where this version differs from 1.6 or from DE-R01-APR-001 v1.0 the difference is stated in section 2.3. Version 1.6 is preserved unchanged. | DRAFT, never approved; superseded by 1.8 (file preserved unchanged; amendment record DE-R01-APR-002 v0.1 preserved unchanged) |
| 1.8 – Proposed amendment | 13 December 2026 | Controlled documentation revision. Records the owner decision on refund scope as **D-21**: existing refund, payment, invoice-cancellation and related functionality is preserved exactly as implemented; additional refund automation is DEFERRED / OUT OF SCOPE for R-01 (no refund-triggered plan-item release, no refund-event recovery mechanism, no refund-specific tables, migrations, endpoints or workflows). Reassesses D-15 (the refund half is withdrawn; atomicity is kept only for cancellation release and explicit release), D-20 (the refund half is deferred) and removes refund-triggered release from the design (v1.6 section 11.2 row 7). Raised OC-8 (whether the cancellation release hook remains in scope), **now decided by the owner: Option A, the hook is retained (section 11.7)**; withdraws OC-5 and the refund part of OC-6. D-05 and every existing financial safeguard are preserved. Versions 1.6 and 1.7 are preserved unchanged. **Later the same day (still version 1.8, edited in place before any approval):** the owner approved the six recommendations OC-1, OC-2, OC-3, OC-4, OC-6 and OC-7, recorded as **D-22 to D-27** (section 11.8, 18, 2.3). All conditional and "recommended" wording removed. **Final owner clarification of D-26 (same day):** DECIDED — IMPLEMENTATION VALUES SUBJECT TO G-9 VALIDATION; the 5 s `maxWait` and 20 s timeout are candidates only and no value may be substituted silently. **Final design review corrections (same day, still version 1.8):** the owner decided D-28 (`plans:reconcile` moves into 5A), D-29 (a refunded invoice never releases items automatically when later cancelled), D-30 (`55P03` to 409 on the cancellation path only) and D-31 (gates G-1 to G-9 are increment acceptance gates); review findings F-6 to F-12 were corrected (section 11.9). **Owner approval, 13 December 2026:** this version and DE-R01-APR-002 v0.2 were formally approved; the owner approved the final D-29 interpretation (an invoice is refunded if its status is `refunded` or at least one refund record exists; a later cancellation keeps the items linked; release only through the explicit action of section 11.6). Document ID and version unchanged. | **APPROVED (owner, 13 December 2026)**; amendment record DE-R01-APR-002 v0.2 APPROVED |
| 1.9 – Amendment | 13 December 2026 (approved 14 December 2026) | Controlled documentation revision. Records owner decisions P2 to P8 as **D-32 to D-38** (discrepancy schema; eligible plan statuses; ownership and scope responses; repeated link; reconciliation UI deferred; plan-view flag deferred; D-29 applied to link targets). Corrects section 7.5 (`removeItem` takes the patient lock first, the D2 correction) and section 12.2 (ownership wording), supersedes the link column of section 14.1, adds tests T-45 to T-50 (T-50 is the 200-iteration link-versus-cancellation race, supporting evidence for Step 5B, not a gate) and corrects the lock-order evidence scope. D-01 to D-31 unchanged. Step sequence unchanged (5C before 5B, section 20.1). Version 1.8 preserved unchanged. | **APPROVED by the Project Owner on 14 December 2026** (design documentation only; not implementation authorisation). Amendment record DE-R01-APR-002 v0.3 is APPROVED |

## 1. Executive Summary

A dentist can create, present and accept a treatment plan and mark its items completed. A receptionist can create an invoice. Nothing connects the two: a completed item cannot be billed from the plan, and nothing stops it being billed twice or never.

This design adds one endpoint that turns selected, completed, not-yet-invoiced plan items into **one invoice at one tax rate** in a single database transaction, and a durable one-to-one link from each plan item to the invoice line made from it. Plans with mixed tax rates are invoiced in several batches, one call per rate. Existing invoice calculation, numbering and patient-balance logic are reused unchanged.

Changes in 1.1 and 1.2, in brief:

- **Lock order corrected.** 1.0 locked the plan before the patient; invoice cancellation (new release step) locks patient then plan, which is a deadlock cycle. The canonical order is now invoice, patient, plan, plan items, invoice counter (section 7).
- **Idempotency is in scope.** A required `Idempotency-Key`, stored on the invoice with a request fingerprint, gives safe retry and retrieval of the original invoice (section 9).
- **Link deletion behaviour changed** from `SET NULL` to `NO ACTION`, so a linked invoice line can no longer be removed silently (section 6).
- **Rollback no longer destroys links silently.** It refuses to run while links exist (section 6.4).
- **Manual invoices are preserved** and can be reconciled with plan items by an audited link operation; the appointment link is now used when it is provably the same visit (sections 11 and 12).
- A narrow `plans:invoice` permission is defined with exact role assignments (section 5).
- **1.2:** every decision D-01 to D-12 is pending; the link foreign key is deferrable so patient and clinic cascades are safe; normal rollback refuses and never archives live relationships; a refund that brings a cancelled invoice's payments to zero releases its items; cancelled invoices are counted in the appointment uniqueness check; the full API, role, ownership, validation and audit matrix is in section 14.
- **1.3:** the owner's decisions are recorded as stated and conditional (not as approval to build); plan cancellation with linked items returns 409 (D-13); a flagged, unapplied payment on a cancelled invoice now also keeps its items linked; eight validation gates must pass on a disposable database before formal approval; the missing invoice-level cancellation audit is a separate billing work item.
- **1.4:** decision statuses corrected (only the D-05 flagged-payment safeguard is approved); a flagged payment, resolved or not, never causes automatic release, and an authorised, audited explicit release is proposed (D-14); the G-2 to G-4 spike did not demonstrate the cascade-order hazard, so D-11 is put back to the owner with a recommendation to drop the deferrable key; WI-BILL-AUD-01 is registered in the feature register.
- **1.5:** D-11 recommendation: immediate `ON DELETE NO ACTION` key and plain unique indexes, with no deferrable constraint and no partial unique index; G-3 and G-4 remain partial; D-14 resolution workflow specified and still pending owner approval.
- **1.6:** status and wording synchronisation only. Owner decisions of 13 December 2026 recorded in section 18; D-05 wording aligned (any flagged-payment record, no manual unlinking in R-01); section 11.4 restated as the separate D-14 proposal; the G-1 validation of D-10 (Prisma transaction timeouts and HTTP error mapping) added; section 20 updated. The design itself is unchanged.
- **1.7 (proposed amendment):** six owner decisions recorded as D-15 to D-20 (sections 2.3, 5.3, 7.6, 11.5, 11.6, 12.4, 14.5). Refund processing and treatment-item release stay in one transaction; `plans:reconcile` is a new dedicated permission for clinic administrators and the responsible dentist; reconciliation warns on a duplicate visit and requires acknowledgement; manual release (`POST /v1/treatments/:id/invoice-release`) never overrides a flagged payment and is limited to clinic administrators and the responsible dentist; cancellation and refund processing get a five-second lock timeout that must pass technical validation (G-9) before it is relied on. D-14 and WebhookInbox remain excluded.
- **1.8 (proposed amendment):** owner decision D-21. Refund functionality that exists today is preserved exactly; further refund automation is deferred and out of scope for R-01, so refund processing never releases plan items and no refund-event recovery mechanism is built. D-15 and D-20 are narrowed accordingly (sections 7.6, 11.5). The cancellation release hook in `cancelInvoice` is retained: owner decision OC-8, Option A (section 11.7). The owner also approved the six recommendations OC-1, OC-2, OC-3, OC-4, OC-6 and OC-7 as decisions D-22 to D-27 (section 11.8), and decided D-28 to D-31 at the final design review (section 11.9).
- **1.9 (amendment, approved 14 December 2026):** owner decisions P2 to P8 recorded as D-32 to D-38; two corrections (section 7.5 `removeItem` lock order, section 12.2 ownership); reconciliation UI and the plan-view flag explicitly deferred; tests T-45 to T-50. D-01 to D-31 and the 5C-before-5B sequence are unchanged.

Version 1.8 was approved by the owner on 13 December 2026. Versions 1.6 and 1.7 are preserved unchanged (1.7 was never approved). No code, schema or migration has been changed.

Version 1.9 was formally approved by the Project Owner on 14 December 2026 (design documentation only; implementation is not authorised). Version 1.8 and all earlier versions are preserved unchanged.

## 2. Governance

| Tag | Meaning |
|---|---|
| **[V]** | Verified in source on 13 December 2026, reference given |
| **[P]** | Design content of this document: approved as design (version 1.8, 13 December 2026), not yet implemented or verified |
| **[W]** | Awaiting an owner decision (section 18) |

### 2.1 Owner decisions and status (version 1.6)

The owner's consolidated decision of 13 December 2026 and DE-R01-APR-001 v1.0 close the decisions below. Wording in versions 1.0 to 1.5 that treated them as stated, conditional or pending is superseded by the status column of section 18; those versions are preserved as history.

- Approved on 13 December 2026: D-01, D-02, D-03, D-04, D-06, D-07, D-08, D-09, D-12 and D-13 as documented in version 1.5; D-05 with the clarification recorded in section 18 (the earlier flagged-payment safeguard is unchanged); D-11 under DE-R01-APR-001 v1.0, which must not be reopened.
- D-10: provisional. Five seconds is accepted as the initial value; its final behaviour is validated at G-1.
- D-14: pending owner approval, tracked as a separate work item; its unresolved matters must not be assumed or implemented.
- Approval of this specification is approval as the R-01 design baseline. It is **not** authority to implement.

| Review item | Where addressed | Decision |
|---|---|---|
| Narrow `plans:invoice` permission | Section 5 | D-01 |
| Completed items only | Section 4 | D-02 |
| Invoice-time price snapshot | Section 8 | D-03 |
| Mixed GST by batches | Section 10 | D-04 |
| Release rules | Section 11 | D-05 |
| Idempotency | Section 9 | D-06 |
| Manual invoices and reconciliation | Section 12 | D-07 |
| `appointment_id` | Section 13 | D-08 |
| Dentists invoice own plans only | Sections 5, 14 | D-09 |
| Lock timeout | Section 7.3 | D-10 |
| Immediate foreign key and plain unique indexes | Sections 6.1, 6.2 | D-11 |
| Reconciliation limits | Section 12 | D-12 |
| Plan cancellation with linked items | Section 14.4 | D-13 |

### 2.2 Conflicts and gaps found

| Item | Finding |
|---|---|
| TD-01 has no owner decision | DE-P1-ODR-001 v1.2 section 8 states "None" for TD-01. The R-01 brief and the review of 13 December supply the direction used here. |
| "Approved" versus "completed" items | TD-01 says approved items; this design uses completed items only (D-02, approved). TD-01 wording is not changed by this document. |
| Dentists cannot invoice today | The dentist role holds `billing:read` only (`common/guards/permissions.guard.ts:17-27`); `plans:invoice` resolves this without widening billing. |
| Invoice cancellation allows partially paid invoices | `cancelInvoice` rejects only paid and already-cancelled invoices (`billing-ledger.service.ts:299-308`). The release rules in section 11 respond to this existing behaviour and do not change it. |
| Naming overlap in the feature register | `docs/PROJECT_FEATURE_STATUS.md` uses "R-01 / R-02 / R-03" for the PR #4 database foundation, a different item from roadmap item R-01 (treatment plan to invoice) used here. No change is made by this document. |

### 2.3 Changes in version 1.7 and owner-decision mapping [P]

The owner's instruction of 13 December 2026 stated six decisions. They are recorded here as new decision IDs so that D-01 to D-14 keep their meaning. **They are owner decisions recorded in this document; version 1.8 as a whole was approved by the owner on 13 December 2026.**

| Owner instruction | ID | Summary | Sections |
|---|---|---|---|
| D1 | D-15 | Refund processing and treatment-item release in one transaction. **Reassessed by D-21 (1.8): the refund component is withdrawn; atomicity remains for cancellation release and explicit release** | 11.5 |
| D2 | D-16 | `plans:reconcile`: clinic administrator and the responsible dentist only | 5.3, 12.2, 14.1, 14.5 |
| D3 | D-17 | Reconciliation detects a completion appointment already tied to another non-cancelled invoice and requires explicit acknowledgement | 12.4 |
| D4 | D-18 | Manual release never bypasses an unresolved flagged-payment record; held until the separate D-14 process exists | 11.6 |
| D5 | D-19 | Explicit invoice release for clinic administrators and the responsible dentist only | 11.6, 14.5 |
| D6 | D-20 | Five-second lock timeout for cancellation and refund, subject to technical validation. **Refund half deferred by D-21; the cancellation half applies (OC-8 Option A)** | 7.6, 21 (G-9) |
| Owner decision (refund scope) | D-21 | Existing refund functionality preserved unchanged; additional refund automation DEFERRED / OUT OF SCOPE for R-01 | 11.5 |
| Owner decision OC-8 | – (decided, section 11.7) | Cancellation release or hold hook retained (Option A) | 11.7 |
| Owner approval of OC-1 | D-22 | `invoice-release` gated by `plans:read` + `plans:reconcile` | 11.6, 11.8 |
| Owner approval of OC-2 | D-23 | `invoice-release` is all-or-nothing | 11.6, 11.8 |
| Owner approval of OC-3 | D-24 | Manual invoices with no owner and no appointment are reconciled by clinic administrators only | 5.3, 12.4, 11.8 |
| Owner approval of OC-4 | D-25 | Duplicate-visit check uses `invoices.appointment_id` only | 12.4, 11.8 |
| Owner approval of OC-6 | D-26 | Explicit Prisma transaction options are used on the cancel transaction only; values subject to G-9 validation | 7.6, 11.8 |
| Owner approval of OC-7 | D-27 | Plan-side guard for linked items verified first and implemented in the cancellation increment only if missing | 11.3, 11.8 |
| Final review F-1 | D-28 | `plans:reconcile` is introduced in Step 5A so 5C can use it | 5.3, 11.9, 20.1 |
| Final review F-2 | D-29 | A refunded invoice never releases items automatically when later cancelled; links stay until explicit release | 11.2, 11.7, 11.9 |
| Final review F-3 | D-30 | `55P03` maps to 409 on the invoice cancellation path only | 7.6, 11.9 |
| Final review F-5 | D-31 | G-1 to G-9 are acceptance gates per increment, not prerequisites to start | 21, 11.9 |

**Differences from version 1.6 and DE-R01-APR-001 v1.0 (stated, not silently resolved):**

1. **Release endpoint.** Version 1.6 section 11.4 (item 6) proposed the explicit release as `POST /v1/treatments/:id/items/:itemId/release-invoice-link`, inside D-14, and APR-001 section 5 records "no explicit release endpoint" while D-14 is pending. The owner has since approved `POST /v1/treatments/:id/invoice-release`. This version specifies a **narrow** release that works without D-14 because it never overrides a flagged payment (section 11.6). The resolution-based release that depends on a flagged-payment resolution record stays inside D-14 and is not designed further here.
2. **Reconciliation permission.** Version 1.6 section 12.2 and 14.1 gave reconciliation to `plans:read` + `plans:invoice` (so receptionists could reconcile). D-16 replaces that with `plans:reconcile`; **receptionists lose reconciliation**.
3. **Lock timeout scope.** Version 1.6 applied the five-second timeout to plan invoicing only (D-10, section 7.3). D-20 extends it, for evaluation and implementation, to invoice cancellation and refund processing, which changes existing billing behaviour and therefore needs the validation in section 7.6. **Version 1.8:** the refund half is deferred by D-21.
4. **Release helper location.** Version 1.6 section 14.2 placed release helpers in the treatments module while also calling them from `BillingLedgerService`. The treatments module imports the billing module, so that would create a module cycle. Version 1.7 proposes a plain helper module inside billing (section 14.2 note).
5. **Refund scope (1.8, D-21).** Version 1.6 section 11.2 row 7 and version 1.7 section 11.5 added a release step and a recovery procedure to refund processing. D-21 defers all of that: refund processing is not modified, and refunds never change plan-item links.
6. **Cancellation (1.8, OC-8).** D-21 asks that invoice-cancellation functionality be preserved "exactly as currently implemented". Version 1.6 (D-05, section 11.2 rows 1 and 6) adds a release step to `cancelInvoice`. **Decided (OC-8, Option A, 13 December 2026):** the hook is retained as an additive step; the cancellation money logic is unchanged (section 11.7).

**Clarifications.** OC-1 to OC-4, OC-6 and OC-7 were answered by the owner and are recorded as D-22 to D-27 (section 11.8); OC-8 is decided (section 11.7); OC-5 is withdrawn. The clarification register in section 18 keeps all eight IDs for traceability. **No clarification is open.**

## 3. Current Implementation Evidence [V]

| Area | Finding | Evidence |
|---|---|---|
| Plan and items | Plan statuses draft, presented, accepted, in_progress, completed, cancelled. Item has quantity, `unit_price`, `discount_pct`, status, completion fields. **No link to any invoice.** | `database/schema.prisma:667-722` |
| Completion | Only on an accepted plan; plan row locked; audited; plan status derived | `modules/treatments/treatments.service.ts:320-355` |
| Price change after acceptance | Requires a reason and is audited | `treatments.service.ts` (`needReason`, `addItem`, `updateItem`, `removeItem`) |
| Item removal | Open plans delete the item; accepted plans cancel it with a reason; completed items cannot be removed | `treatments.service.ts:296-318` |
| Invoice header and line | `Invoice` has unique `(clinic_id, invoice_number)` and unique nullable `appointment_id`; `InvoiceItem` has nullable `treatment_id` and `procedure_id` | `schema.prisma:767-845` |
| Delivered-treatment model | `Treatment` requires an appointment; completing a plan item creates no `Treatment` row, so `InvoiceItem.treatment_id` cannot reference plan items | `schema.prisma:729-760`; `treatments.service.ts:333-338` |
| Invoice creation | One transaction: patient row lock, counter upsert, invoice and lines, patient balance increment | `modules/billing/billing.service.ts:43-130` |
| Calculation | Integer paise, half-up, per-line discount, invoice discount, required tax 0 to 28, rejects empty and zero-total | `billing/invoice-calculation.ts:66-96` |
| Payments, refunds, cancellation | Each locks the invoice row first, then updates the patient row | `billing-ledger.service.ts:87-95, 102-215, 233-296, 299-308` |
| Cancellation scope | Rejects paid and already-cancelled; permits draft, sent, overdue and **partially paid**; releases only `balance_amount` from the patient balance | `billing-ledger.service.ts:299-308` |
| Refunds | Gateway refunds are negative payment rows; a fully refunded invoice becomes `refunded`; a cancelled invoice stays cancelled | `billing-ledger.service.ts:222-296` |
| Idempotency precedent | `payments.idempotency_key`, request-level header, 8 to 128 characters, serialised under the invoice lock | `billing.controller.ts:169-172`; `billing-ledger.service.ts:62, 110-116`; `schema.prisma:867` |
| Rollback-guard precedent | `20261207120000_invoice_dentist_ownership/rollback.sql` raises an exception unless an explicit setting is supplied | `rollback.sql:14-16` |
| Permissions | `plans:*` are clinical permissions outside the administrator bypass; clinic administrators hold only `plans:read` through `ADMIN_CLINICAL_GRANTS`; `RequirePermission(a, b)` requires all listed | `permissions.guard.ts:16-51`; `permissions.decorator.ts:34-38` |
| Deletions | No application code deletes invoices, invoice lines, patients or plans; deletion occurs only through database cascades (clinic or patient removal) | search of `apps/api/src` |
| Catalogue | `Procedure` has no tax or HSN fields; tax rate is user-supplied per invoice | `schema.prisma` `Procedure` |

## 4. Target Workflow and Eligibility [P]

1. Dentist plans, presents and records acceptance; dentist completes items (existing).
2. Authorised staff open the plan, see completed items that are not yet invoiced, select a batch with one tax rate, and confirm.
3. One transaction creates the invoice, links the items, and updates the patient balance.
4. The plan shows invoiced items with invoice numbers; payment follows the existing billing workflow.

**Eligibility (D-02 approved):** an item is billable only if its status is `completed`, it has no invoice link, and its plan is accepted, in progress or completed. Planned, in-progress and cancelled items are never billable. No advance or deposit billing. Plans may produce many invoices; any non-empty subset of eligible items may be invoiced.

## 5. Permission Model: `plans:invoice` [P, D-01 approved]

### 5.1 Definition and assignment

| Role | `plans:invoice` | How it is held | Also needs |
|---|---|---|---|
| dentist | yes | `ROLE_PERMISSIONS.dentist` | `plans:read` (held) |
| receptionist | yes | `ROLE_PERMISSIONS.receptionist` | `plans:read` (held) |
| clinic_admin | yes | `ADMIN_CLINICAL_GRANTS.clinic_admin = ['plans:read', 'plans:invoice']` | `plans:read` (held) |
| super_admin | no | no grant; no routine access to patient clinical details | – |
| assistant | no | not in `ROLE_PERMISSIONS`; denied by default | – |

Rationale: invoicing from a plan reads clinical item detail and creates a financial record; the permission is a deliberate third thing, so it widens neither billing (dentists keep `billing:read` only and cannot create manual invoices or take payments) nor clinical editing (receptionists and administrators still cannot edit plans).

### 5.2 Enforcement requirements

- Add `'plans:invoice'` to the `Permission` union and to `CLINICAL_PERMISSIONS` so the administrator bypass does not cover it.
- Route decorator `@RequirePermission('plans:read', 'plans:invoice')`; both are required.
- The permission matrix test for this route covers all five roles (dentist, receptionist, clinic_admin 200 path; assistant and super_admin 403), and a web test mirrors the API matrix, as done for WhatsApp read.
- Tenant checks are independent of permission: a permitted user still gets 404 for another clinic's plan.
- **Ownership edge case:** the invoice is owned by the plan's dentist (existing owner rule). A dentist who invoices a colleague's plan therefore cannot open the invoice afterwards. The response for this endpoint returns a summary (invoice id, number, totals, status) regardless of ownership; later viewing follows existing billing visibility. **D-09** asks whether dentists may invoice only their own plans.

### 5.3 `plans:reconcile` [P, D-16]

| Role | `plans:reconcile` | How it is held | Notes |
|---|---|---|---|
| clinic_admin | yes | `ADMIN_CLINICAL_GRANTS.clinic_admin` adds `'plans:reconcile'` | Not restricted by plan owner |
| dentist | yes, **for plans where `plan.dentist_id` equals their own id** | `ROLE_PERMISSIONS.dentist` | The responsible dentist; ownership enforced in the service (D-09), 403 `not_plan_owner` otherwise |
| receptionist | **no** | no grant | Holds `plans:invoice` but not this permission |
| assistant | no | denied by default | |
| super_admin | no | no grant | No routine access to patient clinical details |

- Add `'plans:reconcile'` to the `Permission` union and to `CLINICAL_PERMISSIONS`, so the administrator bypass does not cover it (same pattern as `plans:invoice`, section 5.2). Mirror it in the web permission map and its parity test.
- A permission never replaces tenant or ownership checks: a permitted user still gets 404 for another clinic's plan.
- A dentist's reconciliation additionally requires that the invoice is visible to them under the existing invoice owner scope (`invoiceOwnerScope`, `billing-privacy.ts`). A manual invoice with no owner and no appointment is therefore reconcilable by a clinic administrator only (D-24, approved owner position). The same scope limits the invoice information that `invoice-release` returns to a dentist (review correction F-11, section 11.6). `plans:reconcile` is introduced in Step 5A (D-28).
- `POST /v1/treatments/:id/invoice-release` is gated by `plans:read` + `plans:reconcile` (D-22, approved owner position, OC-1). No role check beyond that pair and the ownership rule is added, and `plans:invoice` holders such as receptionists are not admitted.

## 6. Database Design [P]

### 6.1 Changes (one additive migration)

Table `treatment_plan_items`:

- `invoice_item_id uuid NULL`
- foreign key to `invoice_items(id)` **ON DELETE NO ACTION ON UPDATE NO ACTION** (immediate; not deferrable)
- plain unique index on `(invoice_item_id)` (PostgreSQL treats NULLs as distinct, so unlinked items do not collide; documented behaviour, not exercised in the spike)

Table `invoices`:

- `idempotency_key text NULL`
- `request_fingerprint text NULL` (SHA-256 hex of the canonical request)
- plain unique index on `(clinic_id, idempotency_key)` (keyless invoices have NULL keys, which do not collide; documented behaviour, not exercised in the spike)
- check constraint: `idempotency_key` and `request_fingerprint` are both null or both set

No change to existing columns, triggers, counters or the `Treatment` model. All new columns are nullable, so every existing row, including all manual invoices, remains valid with no data transformation and **no backfill**.

### 6.2 Uniqueness, foreign-key behaviour and deletion restrictions

**Version 1.5 note (D-11).** This section now describes the recommended form: an immediate `NO ACTION` foreign key and plain unique indexes. The scratch spike (section 21.1) did not reproduce the cascade-order hazard that justified a deferrable key, and immediate constraints enforced the tested deletion restrictions; a plain unique index also produced no Prisma drift while a partial one did. The evidence is limited (single connection, small data, no concurrency), G-3 and G-4 remain PARTIAL, and D-11 awaits owner approval.

| Rule | Mechanism |
|---|---|
| An invoice line is linked from at most one plan item | Plain unique index on `invoice_item_id` |
| A plan item is linked to at most one line | Single nullable column |
| An invoice line cannot be deleted while a plan item references it | Immediate `NO ACTION` foreign key: a direct delete of a linked line fails at the statement (observed in the spike, variant B) |
| Whole-patient or whole-clinic removal still works | A patient delete cascades down two branches (invoices to invoice lines; plans to plan items). The hypothesised hazard, that an immediate check on the invoice-line branch fires before the plan-item branch has been deleted and fails the whole delete, was **not reproduced** on PostgreSQL 18.6 with both declaration orders (section 21.1). This is limited evidence, not proof: single connection, small data, no concurrency, and the reason the control passed was not investigated. Test T-19 must re-prove patient, clinic and plan deletion and blocked direct line deletion on the implemented schema |
| Prisma representation | Prisma models the relation with `onDelete: NoAction` and plain unique indexes; with an immediate key and plain unique indexes the spike showed no additional drift against the baseline (section 21.1). The schema comparison in T-22 must re-confirm this on the implemented migration |
| No code path nulls a link silently | Links change only through the audited operations in sections 11 and 12; a test greps and asserts no other write to the column |
| Same-key reuse within a clinic | Plain unique index on `(clinic_id, idempotency_key)`; a violation maps to 409, never 500 |

### 6.3 Referential integrity not expressible in the database

Plan item, plan, invoice line, invoice and patient must all belong to the same clinic and patient. The foreign key cannot enforce this; the transaction asserts it (plan, patient and invoice lines are all loaded with the clinic and patient predicate), and the cross-clinic and wrong-patient tests (T-15, T-16) prove it. A composite-key constraint was considered and rejected as a larger schema change.

### 6.4 Migration and rollback

- New migration folder after `20261215000000_webhook_inbox`, with `migration.sql`, `rollback.sql`, README, explicit constraint and index names, and the Prisma model in the D-6 style.
- **Normal rollback refuses.** `rollback.sql` raises an exception, naming the counts, if any `treatment_plan_items.invoice_item_id` or `invoices.idempotency_key` is non-null. It has **no override switch, no archiving and no forced path**: it can only run against a database where the feature has never linked an item or stored a key, so it can never destroy an established relationship or idempotency record. It touches no invoice, line, payment or audit row.
- **Exceptional recovery is a separate procedure, not part of the migration package scripts** (section 6.5).
- The migration depends on DBA approval of the PR #4 baseline (approved with conditions for development and disposable rehearsal only). It may be applied to a disposable database only until the production gates in the roadmap clear. Drift evidence belongs to the baseline capture and is not expected to change; T-22 confirms this on a fresh disposable database.
- The working tree's `database/schema.prisma` carries unrelated whitespace-only changes that must not be committed; implementation edits by hunk.

### 6.5 Exceptional recovery (separate DBA runbook, documentation only)

Applies only if links or keys exist and the columns must nevertheless be removed. The preferred response is **restore-forward**: leave the columns in place and fix the code. If removal is unavoidable, a DBA-controlled runbook, to be written and approved separately before first production use, must require: a verified backup and a completed restore drill; owner written approval; writes to treatments and billing stopped; a reviewed export of every link pair and idempotency key to durable storage outside the database being changed; manual, reviewed statements run by the DBA (not by a repository script); and a post-change reconciliation of invoices, payments and audit rows. Nothing in this specification authorises that runbook; it is listed as a production gate.

## 7. Transaction, Lock Ordering and Deadlock Handling [P]

### 7.1 Existing lock orders [V]

| Workflow | Order of row locks | Evidence |
|---|---|---|
| Manual invoice creation | patient, then counter, then new rows | `billing.service.ts:86-101` |
| Payment, refund, cancel | invoice, then patient (single-statement update) | `billing-ledger.service.ts:87-95, 192, 283, 307` |
| Plan operations (create item, change status, complete) | plan only; item updates in the same transaction (by inspection) | `treatments.service.ts:86-95` and callers |
| Plan item removal (corrected in 1.9, D2) | patient (key share), then plan; item changes in the same transaction. Version 1.8 listed removal under "plan only", which was wrong (section 7.5) | `treatments.service.ts`, `removeItem`; DE-R01-IMP-001 v1.1 section 5 |
| Appointment booking, EHR visits | a single-statement patient update, no plan or invoice lock | `appointments.service.ts:196`; `ehr.service.ts:154` |
| Patient-balance writers | all four writers are listed above; no other code updates `outstandingBalance` | search of `apps/api/src` |

### 7.2 Canonical order

**invoice, patient, treatment plan, plan items (ascending id), invoice counter.** Every transaction that takes more than one of these must take them in this order.

- New plan-to-invoice path: patient, plan, items, counter. It creates the invoice itself, so it holds no earlier invoice lock; a new invoice is invisible to others until commit.
- Cancellation (new release step): invoice, patient, plan, items. The plan is found from the links of the invoice's lines before releasing; plans are locked in ascending id order, then the items.
- Release is performed only after the existing patient update, never before it.
- **Why 1.0 was wrong:** with plan-then-patient in the new path and patient-then-plan in cancellation, two transactions each hold one lock and wait for the other.
- To lock the patient first in the new path, the service reads the plan without a lock to learn its patient (a plan's patient never changes; no update path writes `patient_id`), locks the patient, locks the plan, then re-reads and asserts the patient is unchanged.
- Manual invoice creation, payments, refunds and plan operations are unchanged and remain consistent with the canonical order, because none of them acquires a lock earlier in the order after a later one.

### 7.3 Concurrency outcomes

- Two requests for the same items serialise on the patient lock (same patient); the second finds the items linked and receives 409.
- Requests for different patients or different items of one plan do not block each other beyond the plan and counter locks.
- A request racing with cancellation of the same invoice, a payment, or an item edit waits on the common row lock and then re-validates.
- **Deadlock handling:** the application sets `lock_timeout` (proposed 5 seconds) inside the transaction; a lock timeout or PostgreSQL deadlock error (`40P01`) is caught, the transaction rolls back, and the client receives 409 with a retry hint. Because the request carries an idempotency key, a retry is safe. No retry loop runs server-side.
- **D-10 (owner decision of 13 December 2026):** five seconds is accepted as the provisional initial value. Its final behaviour is validated at G-1, including its interaction with Prisma interactive-transaction timeouts and the HTTP error mapping of lock timeouts, `40P01` and transaction-timeout errors. Existing billing transactions pass no transaction options, so Prisma defaults apply there; the default values are to be verified at G-1. Whether the value is configurable is not decided here, and any configuration or monitoring requirement would be a new proposal.
- Counter allocation stays last, so a rolled-back request also rolls back its number (existing behaviour).

### 7.4 Transaction steps

1. Read the plan without a lock (clinic-scoped); not found: 404.
2. Lock the patient (clinic-scoped), then the plan; re-read the plan; assert patient unchanged and the plan is not cancelled and is accepted, in progress or completed (otherwise 409).
3. Look up the idempotency key (section 9). A match returns the original invoice; a mismatch returns 409.
4. Lock the requested items in ascending id order; each must belong to this plan (else 404, indistinguishable from not found), be `completed`, and be unlinked (else 409 listing the item ids and reasons).
5. Apply the duplicate-visit check (section 13).
6. Build lines from the locked items (snapshot), run `calculateInvoice`, allocate the invoice number, create the invoice and lines (shared `createInvoiceInTx`), set `appointment_id` per section 13, store the idempotency key and fingerprint.
7. Link each item with a conditional update (`WHERE invoice_item_id IS NULL`); any count other than one aborts.
8. Increment the patient's outstanding balance (inside the shared function).
9. Write one audit row per plan: `items_invoiced`, with invoice id, number, the pairs (item id, invoice line id), totals, key and actor.

### 7.5 Lock-order verification against every transaction path

Canonical order: invoice, patient, treatment plan, plan items (ascending id), invoice counter. A path is consistent if the locks it takes appear in that relative order.

| Path | Locks taken, in order | Consistent | Source |
|---|---|---|---|
| Manual invoice create (unchanged) | patient, counter | yes | `billing.service.ts:86-101` [V] |
| Payment (unchanged) | invoice, patient | yes | `billing-ledger.service.ts:87-95, 192` [V] |
| Refund on a non-cancelled invoice (unchanged money logic) | invoice, patient | yes | `billing-ledger.service.ts:233-290` [V] |
| Refund on a cancelled invoice (existing, **no release step: deferred, D-21**) | invoice | yes | `billing-ledger.service.ts:233-290` [V]; the 1.6 release step is not part of R-01 |
| Cancel invoice, **new release step** | invoice, patient, plan, items | yes | `billing-ledger.service.ts:299-308` plus proposal |
| Plan invoicing (new) | patient, plan, items, counter | yes | proposed |
| Reconciliation link (new) | invoice, plan, item. No patient lock is taken, which the relative order allows. The link updates an item row only and never the plan row, so the second-plan-update patient re-check that caused D2 does not occur. Setting `invoice_item_id` also takes a key-share lock on the referenced `invoice_items` row (inferred from PostgreSQL foreign-key behaviour; plan invoicing links items to lines it has just created and so takes the same kind of lock on uncontended rows). No contention on that lock was found by inspection of the paths listed in this table; this is **not runtime-verified** | yes, by inspection | proposed (section 12.2); **NOT VERIFIED at runtime** until T-50 passes once the endpoint exists |
| Explicit invoice release (new, v1.7) | invoices (ascending id), plan, items (ascending id); no patient lock because no money is written | yes | proposed, section 11.6 |
| Cancel with `lock_timeout` (D-20, applies under OC-8 Option A; the refund half is deferred, D-21) | unchanged order; `SET LOCAL lock_timeout` is the first statement of the transaction | yes | proposed, section 7.6 |
| Plan item **remove** (corrected in 1.9, D2) | patient (key share), plan, item. The status settle updates the plan row a second time in the same transaction, so PostgreSQL re-checks the plan foreign key to the patient and takes a key-share lock on the patient row. Version 1.8 recorded "plan, item" here, which was wrong: that order deadlocked against plan invoicing and invoice cancellation. The patient lock is now taken first (`FOR KEY SHARE`) | yes after the correction | `treatments.service.ts`, `removeItem`; runtime evidence (separate from the by-inspection reasoning above): DE-R01-IMP-001 v1.1 section 5, T-14 invoicing against item removal and plan completion, 400 iterations in total across the two variants (200 each), 0 PostgreSQL deadlocks after the correction; before the correction 101 of 200 removals deadlocked and returned HTTP 500. A deterministic lock-order test also passed. Local disposable PostgreSQL 18.6 only; no production or pooler evidence |
| Plan item create, update, complete, cancel (new link check reads the column only) | plan, item | yes, by inspection; plan completion is runtime-tested only by the 200-iteration completion variant of T-14 (0 deadlocks, local disposable database); create, update and cancel are **not** runtime-tested for lock order | `treatments.service.ts:86-95, 252-342` [V by inspection] |
| Plan status change | plan, item | yes, by inspection (not runtime-tested for lock order) | `treatments.service.ts:220-250` [V by inspection] |
| Appointment booking and EHR visit | single-statement patient update, no other lock | yes | `appointments.service.ts:196`; `ehr.service.ts:154` [V] |
| Razorpay webhook processing | calls payment and refund paths above | yes | `billing-ledger.service.ts` [V] |
| Future P1 inbox settlement (not implemented) | invoice, patient (payment path) | yes, if it keeps that path | P1 design v3 |

Each new path touches an earlier lock only before later ones; no path takes plan before patient, or items before plan, or any lock before an invoice. The proof is by inspection of source and is **NOT VERIFIED at runtime** for the paths not yet built. For the paths that exist, T-14 and the 5A races passed on a local disposable database only (DE-R01-IMP-001 v1.1); the reconciliation link is verified at runtime only when T-50 passes. The `removeItem` correction above was found by that runtime testing, not by inspection, which shows that this proof by inspection is not sufficient on its own. Adding any later transaction path that locks out of order breaks this guarantee; the order must be documented at each lock site.

### 7.6 Lock timeout for invoice cancellation [P, D-20, reassessed by D-21]

**Owner decision D6 (13 December 2026):** a five-second lock timeout is approved for evaluation and implementation in invoice cancellation and refund processing. **Owner decision D-21 (1.8):** existing refund code is preserved and not modified, so the **refund half of D-20 is deferred and out of scope for R-01**. The cancellation half applies: the owner retained the cancellation hook (OC-8, Option A), so the timeout is applied to `cancelInvoice`, subject to the testing below. Approval of the value never removes the need for technical validation (gate G-9).

- Mechanism (cancellation only): `SET LOCAL lock_timeout = '5s'` as the first statement of the cancel transaction.
- **Behaviour change to be validated.** The invoice row lock is the first lock cancellation takes. Today a cancellation waits behind a concurrent payment or refund on the same invoice; with the timeout it fails with SQLSTATE `55P03` after five seconds. Payment and refund transactions are not given a timeout.
- **Prisma interaction.** Existing billing transactions pass no transaction options, so Prisma defaults apply. A lock wait that reaches the Prisma transaction timeout first would surface as a transaction-timeout error (HTTP 503) instead of a conflict. **D-26 (DECIDED — IMPLEMENTATION VALUES SUBJECT TO G-9 VALIDATION; owner clarification of 13 December 2026):**
  1. Explicit Prisma transaction options **must** be used on the cancel transaction, and only on it. Payment, refund and every other billing transaction keep their existing defaults.
  2. The `maxWait` of 5 s and `timeout` of 20 s (the plan-invoicing values) are **candidates only**, not approved values.
  3. Gate G-9 must validate the appropriate values through lock-wait, transaction-duration, concurrency and regression tests (T-28, T-36, T-37, T-40, T-41).
  4. Existing cancellation financial calculations and behaviour remain unchanged (byte-identical balances, T-28).
  5. Any failed validation, or any proposed change in behaviour, is reported to the owner for review before anything is relied on.
  6. No alternative timeout value is substituted silently: a value other than the candidates is used only after the owner has seen the G-9 evidence and approved it.
- **Error mapping (D-30).** `PATCH /v1/billing/invoices/:id/cancel` returns 409 with a retry hint and no change on a lock timeout (SQLSTATE `55P03`, including when Prisma wraps it) or on a deadlock (`40P01`, already mapped globally). The `55P03` mapping is added **on the invoice cancellation path only**: the global error classifier (`error-classifier.ts`) and every unrelated route are not modified. The new R-01 endpoints map `55P03` inside their own services, as plan invoicing already does (`treatment-invoicing.service.ts:75`). T-36 includes a negative control showing that other routes and the classifier behave as before.
- **Required regression coverage (G-9):** unchanged payment, refund and cancel arithmetic against the characterised balances; a held invoice lock beyond five seconds; Prisma timeout versus lock timeout ordering; repeated cancel; no partial writes after a timeout; existing billing, ledger and tenant suites pass unchanged.

## 8. Price Snapshot and Financial Integrity [P]

- Lines copy description, tooth number, quantity, unit price, discount percent and procedure id from the locked item at invoicing time; the request carries no money fields. Later plan edits or catalogue changes never alter an issued invoice.
- Calculation, rounding, tax range, the required tax rate, zero-total rejection, CGST odd-paisa allocation, numbering and balance update are the existing functions, unchanged. A characterisation test of the manual path is written before the extraction of `createInvoiceInTx` and must pass identically after it.
- The sum of invoice line totals must equal the sum of the plan item line totals; the plan and invoice calculators are separate functions, so test T-03 guards their equality.
- A total of zero (for example every line discounted 100 percent) is rejected with 400, as for manual invoices; complimentary invoices remain out of scope.

## 9. Idempotency and Safe Retry [P, reassessed]

Reassessment: without a key, a client that loses the response after a successful commit can only retry and receive 409, with no way to know the invoice is its own. Database uniqueness prevents duplicate billing but not confusion or duplicate-looking retries. Idempotency is therefore **in scope** for v1, using the stored key from section 6.

| Aspect | Design |
|---|---|
| Header | `Idempotency-Key`, required for this endpoint, 8 to 128 characters, same pattern as payments; missing: 400 |
| Scope | per clinic |
| Fingerprint | SHA-256 of canonical JSON: plan id, sorted item ids, tax in basis points, invoice discount in basis points, due date, notes |
| Same key, same fingerprint | 200 with the original invoice summary, header `Idempotent-Replayed: true`, no writes |
| Same key, different fingerprint | 409 `idempotency_key_reuse`, no writes |
| Concurrent same key | Serialised by the patient lock when the same patient; for different patients the unique index rejects the second insert, mapped to 409, never 500 |
| New key, items already invoiced | 409 listing, for each item, the existing invoice number and id, so a user can find the earlier invoice |
| Retrieval without the original key | `GET /v1/treatments/:id/invoices` lists invoices created from the plan, with their items (read-only, `plans:read`, summary fields only; invoice detail follows billing visibility) |
| Key lifetime | Stored with the invoice, no expiry; no separate cleanup |
| Web | The dialog generates one key when opened and reuses it on retry; a new dialog open uses a new key |

## 10. Mixed GST: Batches [P]

The invoice supports one tax rate for all its lines, the catalogue carries no tax data, and per-line GST/HSN is a separate future feature needing accountant input. This design therefore models mixed rates as **batches, one invoice each**:

- One call invoices one batch of items at one explicitly chosen tax rate. There is no default rate and no silent assumption.
- A plan with items at different rates is invoiced by repeating the call with a different `itemIds` set and `taxPercent`, each with its own idempotency key.
- Each call is its own atomic transaction. A multi-batch request is not offered: partial completion across batches is visible and safe, because each invoice is complete and each item is linked at most once.
- The invoice discount applies per batch. A discount intended for the whole plan must be entered on each batch; the dialog states this.
- After each batch the plan view shows the remaining eligible items, so the user continues with the next rate.
- Totals across batches reconcile because every item belongs to exactly one invoice; a reconciliation view on the plan shows total invoiced against total of completed items.
- Multiple batches create multiple invoice numbers in the clinic sequence; nothing about numbering changes.

## 11. Cancellation, Refunds, Release and Re-invoicing [P, D-05]

Principle: **a link is released only when no money is retained against the invoice, and every release is an audited step inside the transaction that causes it.** No invoice, line, payment or audit row is ever deleted or edited; the release changes only the plan item's link.

### 11.1 Existing ledger behaviour [V]

| Operation | Effect | Source |
|---|---|---|
| Invoice created | Patient outstanding balance increases by the total; invoice draft, paid 0, balance equals total | `billing.service.ts:124-128` (increment at line 126) |
| Payment applied | Paid up, balance down, patient outstanding down by the amount; status partially_paid or paid. A payment on a cancelled, refunded, draft or already-paid invoice is recorded but blocked and flagged | `billing-ledger.service.ts:151-192` |
| Cancel | Allowed unless status is paid or cancelled (so draft, sent, overdue, partially paid and refunded are cancellable); status becomes cancelled; patient outstanding reduced by the invoice **balance amount** only; paid amount untouched; no audit row is written | `billing-ledger.service.ts:299-308` |
| Refund on a non-cancelled invoice | Negative payment row; paid down by the refund; balance becomes total minus paid; status becomes refunded if paid reaches zero, otherwise partially paid; patient outstanding increases by the refund | `billing-ledger.service.ts:266-285` |
| Refund on a cancelled invoice | Negative payment row; paid down; invoice stays cancelled; balance and patient untouched | `billing-ledger.service.ts:269-276` |
| Refund exceeding paid | Rejected | `billing-ledger.service.ts:266` |

### 11.2 State transitions with plan-item effect [P]

Notation: T total, p paid, r refund, B balance. "Items" are the plan items linked to the invoice's lines.

| # | Scenario | Invoice before to after | Patient outstanding | Payments and audit | Items |
|---|---|---|---|---|---|
| 1 | Unpaid cancel (draft, sent or overdue, p = 0, **no flagged-payment row of any kind** on the invoice) | to cancelled | decreases by T (= B) | no payment rows; one `items_released` audit row per plan | **Released** in the same transaction |
| 2 | Partially paid cancel (0 < p < T) | to cancelled | decreases by T - p | payments remain, no refund; audit row `items_held` (reason: payment held) | **Stay linked** ("invoice cancelled, payment held") |
| 2a | Cancel with p = 0 but an **unresolved reconciliation-flagged payment** on the invoice (money received but not applied) | to cancelled | decreases by T | flagged payment row remains; audit `items_held` (reason: unresolved flagged payment) | **Stay linked** |
| 2b | Invoice cancelled, p = 0, and **every** flagged payment on it now has a recorded resolution (section 11.4) | unchanged | unchanged | resolution audit row exists; `items_held` stands | **Stay linked until an authorised, audited explicit release (section 11.4).** Never released automatically when a resolution is recorded |
| 3 | Fully paid cancel (status paid) | **rejected, 400 (existing)** | unchanged | none | unchanged. Path to release: full refund (row 5), cancel the refunded invoice (row 6, items stay linked), then the explicit release of section 11.6 |
| 4 | Partial refund of a paid invoice (0 < r < p) | paid to partially paid | increases by r | negative payment row | Stay linked |
| 5 | Full refund (r brings p to 0) | to refunded, B = T | increases by the refund | negative payment row | Stay linked |
| 6 | Cancel a refunded invoice (status `refunded`, or at least one refund record exists against the invoice; approved interpretation D-29) | refunded to cancelled | decreases by B (= T) | no new payment rows; one `items_held` audit row per plan (reason: refunded invoice) | **Stay linked**; released only by the explicit action of section 11.6 once the invoice is cancelled, paid is zero and no flagged-payment row exists |
| 7 | **DEFERRED / OUT OF SCOPE for R-01 (D-21).** A refund on a cancelled invoice is processed by the existing ledger code only; it does **not** release plan items, whatever the resulting paid amount | stays cancelled | unchanged | negative payment row (existing behaviour); no release audit | Stay linked. Release, if wanted, is the explicit action of section 11.6 once paid is zero and no flagged-payment row exists |
| 8 | Refund on a cancelled invoice leaving p > 0 | stays cancelled | unchanged | negative payment row | Stay linked |
| 9 | Re-invoicing of released items | new invoice (new number) | increases by the new total | `items_invoiced` audit referencing the new invoice | Linked to the new lines; the old cancelled invoice and its lines are untouched |

Release rule in one sentence: **automatic release happens only when an invoice is cancelled, its paid amount is zero, it has never been refunded (status not `refunded`, no refund row) and no flagged-payment row of any kind exists on it (cancellation hook retained, OC-8 Option A; D-05, D-18, D-21, D-29); in every other case the items stay linked, a refund never causes release, and a flagged payment never causes an automatic release, whether it is unresolved or resolved.** A flagged payment is one whose gateway response carries `reconciliation.required = true` (`billing-ledger.service.ts:48-49`); money was received but not applied to the invoice, so an obligation to the payer exists. **NOT VERIFIED:** no resolution marker or workflow for a flagged payment was found in the billing code inspected; section 11.4 therefore proposes one, and until it exists such items stay linked. Rows 4, 5 and 6 deliberately keep the link: a refund returns money, it does not say the treatment was not delivered, and cancelling a refunded invoice does not change that (D-29). Re-billing after a refund is a deliberate act: cancel the refunded invoice (row 6) and then use the explicit release (section 11.6).

### 11.3 Consistency guarantees

- **Outstanding balances.** The release step reads and writes no money. Cancel, payment and refund keep their existing balance arithmetic byte for byte; test T-18 asserts the patient balance after every row above equals the existing behaviour captured by a characterisation run before the change.
- **Payment history.** No payment row is created, edited or removed by release. Rows 4, 5, 7 and 8 create refund rows through the existing ledger code only.
- **Audit.** Every release and every hold writes an append-only row on the plan (event, invoice id and number, item ids, reason, actor or "system cancellation"). `audit_logs` is append-only by database rules (`audit_no_update`, `audit_no_delete`, init migration lines 1165-1166); a table owner could drop those rules, so this is protection against application bugs, not against a privileged operator. The plan `history` endpoint already reads these rows, so an item's sequence of invoices stays visible after release and re-invoicing.
- **Known gap, not changed here:** `cancelInvoice` writes no audit row of its own (verified at `billing-ledger.service.ts:299-308`). The plan-side rows above cover item effects only. An invoice-level cancellation audit is a separate billing change (listed under risks).
- **Refunds (1.8, D-21).** Refunds, including webhook-originated ones, are processed by the existing ledger code and are not modified. They never read or change plan-item links.
- Plan side: a linked item cannot be cancelled or removed (409 naming the invoice); a completed item cannot be removed (existing). Cancelling a plan that has linked items returns 409 (section 14.4, D-13).
- **No manual unlink exists in v1.** A wrong link is corrected by cancelling the invoice it points to.

### 11.4 Flagged-payment resolution and explicit release [P, D-05, D-14]

> **Version 1.7 note.** The resolution workflow below stays the separate, unapproved D-14 proposal and is unchanged. The release action named in item 6 and item 8 is superseded in part by section 11.6: the owner approved `POST /v1/treatments/:id/invoice-release`, restricted so that it never overrides a flagged payment (D-18). Release that depends on a flagged-payment resolution record is still D-14 and is not designed or approved here.

The owner has approved the safeguard that treatment items stay linked while any flagged-payment record exists, and has decided (13 December 2026) that manual unlinking is not permitted in R-01 and that any exceptional release requires a separately approved and audited process. This section proposes that process for the separate follow-up **D-14**. **It is not part of R-01 scope. D-14 is pending owner approval and is tracked as a separate work item; its unresolved matters must not be assumed or implemented.**

1. **Current state [V, NOT VERIFIED beyond the code inspected].** A flagged payment is stored as a payment row whose gateway response carries `reconciliation.required = true` (`billing-ledger.service.ts:48-49`). No resolution marker, endpoint or status for it was found in `billing-ledger.service.ts` or `billing/reconciliation.ts`.
2. **Payment rows are never edited.** A resolution is a new, additive, append-only record referencing the flagged payment: who resolved it, when, the outcome, a mandatory reason of 10 to 500 characters, and any referenced refund or target invoice. The record's storage (a dedicated additive table, or audit rows only) is not decided here; it needs DBA approval and is a prerequisite that R-01 does not create. It must be registered as its own work item if the owner approves this design.
3. **Candidate outcomes, for owner and accountant confirmation:** refunded to the payer through the existing refund path; applied to another invoice of the same patient by a separate, audited ledger action; or written off with a recorded accountant approval. None of these is designed in R-01 and none changes money inside R-01.
4. **Who may resolve (proposed).** Clinic administrators only, within their own clinic. Dentists, receptionists, assistants and super administrators cannot. Every resolution writes an audit row. Cross-clinic ids return 404.
5. **Resolution does not release items.** Recording a resolution leaves the items linked (row 2b of section 11.2).
6. **Explicit release action (proposed).** A separate action, `POST /v1/treatments/:id/items/:itemId/release-invoice-link` (path provisional), releases one held item. It requires: the item is currently linked to a line of an invoice that is cancelled; the invoice paid amount is zero; every flagged payment on the invoice has a recorded resolution; the actor holds `plans:invoice` and satisfies the plan-ownership rule (D-09) or is a clinic administrator; a mandatory reason of 10 to 500 characters. It follows the canonical lock order, changes only the plan item link, writes an `items_released_explicit` audit row, and is idempotent for an item that is already released (returns the current state, writes nothing).
7. **Until resolution exists.** Items on an invoice that has any flagged-payment row stay linked. The only way out is the exceptional DBA recovery runbook (section 6.5). This conservative default is deliberate.
8. **Effect on D-05.** Manual unlinking is not permitted in R-01. The explicit release action above is the separately approved and audited process the owner has said any exceptional release requires; it exists only if D-14 is approved and is not built in R-01. Without D-14, such items remain held.

**Proposed resolution workflow (D-14; design only, not implemented; no database structure is created by this specification).**

| Aspect | Proposal |
|---|---|
| Authorised billing action | `POST /v1/billing/payments/:paymentId/resolve-reconciliation` (path provisional). Clinic administrators of the payment's own clinic only. Whether this uses `billing:write` or a new dedicated permission (for example `billing:reconcile`) is an open owner decision; no permission is created here |
| Inputs | Payment id (path); invoice id; outcome (candidate values: `refunded_to_payer`, `applied_to_other_invoice`, `written_off`); mandatory reason of 10 to 500 characters; referenced refund payment id or target invoice id where the outcome needs one; accountant approval reference for `written_off` |
| Payment and invoice references | The payment must exist in the caller's clinic, be flagged (`reconciliation.required = true`) and have no earlier resolution; the supplied invoice id must equal the payment's invoice; any referenced refund row or target invoice must belong to the same clinic and patient. Any mismatch returns 404 (other clinic) or 409 (state), and nothing is written |
| Writes | One append-only resolution record referencing the payment, and one audit event. No payment row, invoice, balance or plan item is changed |
| Audit event | `payment_reconciliation_resolved`: actor, clinic, payment id, invoice id and number, outcome, reason, referenced ids, timestamp |
| Idempotency | A second resolution of the same payment returns 409 with the existing resolution id and writes nothing |
| Release-eligibility re-evaluation | In the same transaction, after the record is written, the service re-evaluates every plan item linked to that invoice's lines and writes an `items_release_eligible` audit event for each item that now meets the conditions (invoice cancelled, paid amount zero, every flagged payment resolved). It changes no link. The response lists the eligible items |
| Release | Only through the explicit release action in item 6, which re-checks eligibility under the canonical locks. Resolution never releases items |
| Not decided | Storage of the resolution record (additive table or audit rows only), the permission name, the outcome list and the accountant approvals. Each needs DBA or owner approval before any implementation |

### 11.5 Refund scope: existing functionality preserved, new automation deferred [P, D-21; D-15 reassessed]

**Owner decision D-21 (13 December 2026).**

1. Preserve all existing refund, payment, invoice-cancellation and related functionality exactly as currently implemented.
2. No automated refund-to-treatment-plan release integration.
3. No new refund-event recovery mechanism for R-01.
4. No new refund-specific database tables, migrations, endpoints or workflows.
5. Refund automation is neither mandatory nor a release requirement for DentalEase.
6. Future refund enhancements are optional and separately scoped.
7. Existing refund-related code is not silently removed, disabled or modified.
8. Existing financial records, audit trails and payment safeguards are preserved.

**Existing functionality (preserved) versus proposed new automation (deferred):**

| Existing and preserved unchanged [V] | Proposed in 1.6 or 1.7 and now DEFERRED / OUT OF SCOPE for R-01 |
|---|---|
| Refunds arrive only through the Razorpay webhook into `recordRefund` (`billing-ledger.service.ts:222-296`; `razorpay.service.ts:305-312`); there is no staff refund route | Release of plan items when a refund brings a cancelled invoice to zero paid (v1.6 section 11.2 row 7) |
| Refund rows are negative payments; paid, balance, status and patient balance follow the existing arithmetic; a duplicate refund id is ignored; refunds of flagged payments are recorded and flagged | A release or hold step, or `items_released` / `items_held` audit rows, inside the refund transaction |
| `cancelInvoice` money logic (`billing-ledger.service.ts:299-308`); a paid invoice cannot be cancelled | A refund-event recovery or replay mechanism, runbook or alert built for R-01 (1.7 section 11.5 items 3 and 4) |
| The webhook controller returns 200 before processing and logs a processing failure (`razorpay-webhook.controller.ts:73-79`) | Any change to that acknowledgement behaviour (durable retry belongs to WebhookInbox, excluded, D-8) |
| Payment, refund and cancel safeguards, flagged-payment recording, append-only audit | A lock timeout in refund processing (D-20 refund half) |
| | Refund-specific tables, migrations, endpoints, workflows, or a staff refund route |
| | Flagged-payment resolution (D-14, separate and unapproved) |

**Effects of D-21 on the R-01 design**

- **Refunds never change plan-item links.** A refund leaves items linked in every case (v1.6 rows 4, 5, 7 and 8). This is more conservative than 1.6 and consistent with D-05 ("refund-related links remain protected").
- **Items stay linked after a refund to zero.** The way out is the explicit release of section 11.6, which is allowed when the invoice is cancelled, paid is zero and no flagged-payment row exists. No new refund code is needed for it.
- **D-15 reassessed.** The owner's D1 required refund processing and release in one transaction. Because refund processing no longer releases anything, there is nothing to make atomic on the refund side. **D-15 is narrowed to:** (a) the cancellation release or hold step and the cancellation itself in one transaction, under OC-8 Option A; (b) the explicit release and its audit row in one transaction (section 11.6). The refund component of D-15 is withdrawn by D-21.
- **D-20 reassessed.** The refund half is deferred (section 7.6).
- **OC-5 withdrawn.** The webhook-failure recovery question existed only because refund processing was to gain a release step. The existing acknowledgement behaviour is a pre-existing limitation that R-01 neither worsens nor fixes: no failure point is added to refund processing.
- **Safeguards.** D-05, D-09, D-10, D-11, D-12, D-13 and every existing payment, refund and cancellation safeguard are unchanged. Tests prove the existing refund behaviour is unchanged (T-28, T-38); they do not exercise any new refund feature.
- **Future.** Any refund enhancement (automatic release, recovery tooling, a staff refund workflow) needs its own scope, owner decision and approvals.

### 11.6 Explicit invoice release: `POST /v1/treatments/:id/invoice-release` [P, D-18, D-19]

**Owner decisions (13 December 2026):** the endpoint and path are approved (`:id` is the treatment-plan id); release is available to clinic administrators and the responsible dentist only; it never bypasses an unresolved flagged-payment record.

**Purpose.** Release plan items that are still linked to an invoice that is already cancelled and holds nothing: for example invoices cancelled before any automatic release existed, or invoices whose payments were refunded to zero (refund-triggered release is deferred, D-21). Automatic release (section 11.2) remains the normal path. This action is not a manual unlink: it clears a link only when every D-05 condition holds, and it is audited.

| Aspect | Specification |
|---|---|
| Permission | `plans:read` + `plans:reconcile` (D-22). Receptionist, assistant and super_admin 403 |
| Ownership | Clinic administrator: any plan of the clinic. Dentist: only plans where `plan.dentist_id` equals their id, otherwise 403 `not_plan_owner` (D-09). Other clinic's plan: 404 |
| Request | `{ itemIds: string[] (1 to 50, unique UUIDs), reason: string (10 to 500 characters after trimming) }`; unknown fields rejected. No idempotency header: the action is idempotent by state |
| Item eligibility (all required, per item) | The item belongs to the plan in the path; it is linked to an invoice line; that invoice is `cancelled`; the invoice `paid_amount` is zero; **no flagged-payment row of any kind exists on the invoice** (D-18, D-05) |
| Already released | An item that is not linked is reported under `alreadyReleased`; nothing is written for it. A repeated request is therefore a 200 no-op |
| All or nothing (D-23) | If any item is ineligible the whole request is refused with 409 and nothing is written; the body lists each item with its reason |
| Success 200 | `{ released: [{ itemId, invoiceId, invoiceNumber }], alreadyReleased: [itemId] }` |
| Errors | 400 validation or missing reason; 403 role or `not_plan_owner`; 404 plan, any item not in this plan or clinic, or (for a dentist) any item whose invoice is outside their owner scope, all indistinguishable from unknown; 409 `invoice_not_cancelled`, `payment_retained`, `flagged_payment_unresolved` (held until the separate D-14 process exists), `lock_timeout` (retryable); 401 unauthenticated |
| Money | None. No invoice, payment, balance, counter or total is written. Invoices are locked and read only to check eligibility and scope. Test T-31 compares a snapshot of those tables before and after |
| Invoice information scope (review correction F-11) | For a dentist the scope check runs before every eligibility check. If any selected item is linked to an invoice outside the caller's invoice owner scope (`invoiceOwnerScope`, `billing-privacy.ts`: the invoice's dentist is not the caller and it is not visible to the caller through their appointment), the whole request is refused with **404, the same body as an unknown item**; nothing is written and nothing about that invoice (number, id, status, amounts or reason code) is returned. Eligibility reasons, `released` entries and invoice numbers are returned only for invoices inside the caller's scope. Clinic administrators are not scoped and receive invoice numbers. Authorised access is unchanged. Ownerless manual invoices are therefore releasable by clinic administrators only (consistent with D-24); T-44 covers this |
| Locking | Invoices of the selected items in ascending id order, then the plan, then the items in ascending id order (section 7.5); `SET LOCAL lock_timeout = '5s'` |
| Transaction | One transaction: re-read eligibility under the locks, clear the links with conditional updates (`WHERE invoice_item_id = <expected line>`), write the audit row. Any count mismatch rolls back |
| Audit | One `items_released_explicit` row per plan, in the same transaction: clinic, actor id and role, plan, patient, invoice ids and numbers, item and line ids, reason, request time. Append-only (section 11.3) |
| Shared logic | Eligibility and the link update are the **same helper** used by cancellation (retained, OC-8 Option A; the refund path is not changed, D-21) (section 14.2). The endpoint adds only the reason, the actor checks and the explicit audit event; it does not duplicate or bypass the helper |

**Flagged payments (D-18).** An invoice that has any flagged-payment row, resolved or not, keeps its items linked and the request returns 409 `flagged_payment_unresolved`. There is no resolution record in the code today (section 11.4 item 1), so for such invoices the only exit remains the separate D-14 process or the exceptional DBA runbook (section 6.5). **D-14 stays pending and unimplemented.**

**Interaction with cancellation.** Cancelling an invoice releases items automatically when eligible. Items that stay held (partial payment, flagged payment) are never released by this action unless the same conditions later become true. The action cannot release an item of an invoice that is not cancelled; cancel the invoice first.

### 11.7 Cancellation hook retained – owner decision OC-8, Option A [P]

**Owner decision (13 December 2026): Option A is approved.** The approved R-01 invoice-cancellation release or hold hook is retained. This decision approved OC-8 only when made; this version and APR-002 v0.2 were approved on 13 December 2026 (section 23); no implementation is authorised.

1. **Existing behaviour preserved.** Invoice-cancellation financial calculations and behaviour are unchanged: status rules (a paid or cancelled invoice cannot be cancelled), the invoice-balance reduction of the patient outstanding amount, and every existing error. Test T-28 and acceptance criterion 4 prove it byte for byte.
2. **Additive.** The release or hold logic is an additional step inside the same cancellation transaction, after the existing updates. It reads and writes no money.
3. **Outcomes (as section 11.2, corrected by D-29):**

| Condition at cancellation | Result |
|---|---|
| Paid amount zero, never refunded (status not `refunded`, no refund row) and no flagged-payment record of any kind | Items released; `items_released` audit row |
| Invoice is refunded (status `refunded` or any refund row) | Items stay linked; `items_held` audit row (reason: refunded invoice, D-29); release only through the explicit action of section 11.6 |
| Paid amount above zero (partially paid) | Items stay linked; `items_held` audit row |
| Any flagged-payment record on the invoice | Items stay linked; `items_held` audit row (D-05, D-18) |

4. **Atomic.** Cancellation, link updates and audit rows commit or roll back together (reassessed D-15). A failed release rolls the cancellation back; the caller sees 409 (lock timeout, D-30) or 500 by cause and may retry.
5. **Lock timeout.** `SET LOCAL lock_timeout = '5s'` applies to the cancel transaction under D-20, subject to the testing of gate G-9; the cancel transaction carries explicit Prisma options whose values are subject to G-9 validation (D-26).
6. **Refunds untouched.** No refund automation is introduced and existing refund functionality is not modified (D-21).
7. **Not decided here.** D-14 remains separate and unapproved; WebhookInbox remains excluded. OC-1 to OC-4, OC-6 and OC-7 were answered separately (section 11.8).

### 11.8 Owner approval of recommendations OC-1, OC-2, OC-3, OC-4, OC-6 and OC-7 [P, D-22 to D-27]

**Owner decision (13 December 2026):** the owner approved all six outstanding recommendations. Each is recorded under its own ID so that the clarification register keeps its traceability. These decisions fix the design; this version and APR-002 v0.2 were approved on 13 December 2026 (section 23); no implementation is authorised.

| Decision | From | Approved position | Where applied |
|---|---|---|---|
| D-22 | OC-1 | `POST /v1/treatments/:id/invoice-release` requires `plans:read` + `plans:reconcile` (roles: clinic administrator, and the responsible dentist for own plans). `plans:invoice` does not admit receptionists to it | 5.3, 11.6, 14.5, T-27 |
| D-23 | OC-2 | Release is all-or-nothing: if any selected item is ineligible the whole request fails with 409 and per-item reasons, and nothing is written | 11.6, 14.5, T-31, T-34 |
| D-24 | OC-3 | A manual invoice with no owner and no appointment is invisible to dentists under the existing owner scope; clinic administrators alone reconcile it | 5.3, 12.4, T-27, T-35 |
| D-25 | OC-4 | The duplicate-visit check uses `invoices.appointment_id` on another non-cancelled invoice only. Sibling plan items linked to other invoices are not counted in R-01 | 12.4, T-32 |
| D-26 | OC-6 | **DECIDED — IMPLEMENTATION VALUES SUBJECT TO G-9 VALIDATION.** Explicit Prisma transaction options are used on the cancel transaction only; the 5 s `maxWait` and 20 s timeout are candidates, not approved values; G-9 validates the values; cancellation financial behaviour unchanged; failures or behaviour changes reported to the owner; no silent substitution | 7.6, G-9, T-36, T-41 |
| D-27 | OC-7 | The plan-side guard for linked items belongs to the cancellation increment (5A): verify first, implement only if missing. **Review result:** existing guards were verified [V] (see T-39); no new guard code is expected | 11.3, 20.1, T-39 |

**Consequences.**
- No new database object, endpoint or permission is created beyond those already in sections 5.3, 11.6, 12.4 and 14.5.
- Duplicate-visit sibling-item detection is not designed and is not part of R-01; it would be a separate, owner-approved enhancement.
- D-26 changes existing billing code in one transaction only, with values subject to G-9 validation and owner review of any failure or behaviour change; payment and refund code is unchanged (D-21).

### 11.9 Final design review: owner decisions D-28 to D-31 and corrections [P]

**Owner decisions on the final design review (13 December 2026).** Documentation corrections only; the version was approved on 13 December 2026 (section 23) and no implementation is authorised.

| ID | Review item | Decision | Applied in |
|---|---|---|---|
| D-28 | F-1 | `plans:reconcile` is introduced in Step 5A (permission union, `CLINICAL_PERMISSIONS`, role grants, web mirror, guard matrix), so Step 5C can use it without depending on 5B | 5.3, 20.1, T-27 |
| D-29 | F-2 | **Approved interpretation:** an invoice is refunded if its status is `refunded` or at least one refund record exists; when such an invoice is later cancelled its items must remain linked, with no automatic release; release only through the explicit action of section 11.6 under its safeguards. D-21 preserved; no refund automation and no change to refund behaviour | 11.2 rows 3 and 6, 11.7, 19 items 5 and 18, T-18, X-09 |
| D-30 | F-3 | SQLSTATE `55P03` maps to HTTP 409 on the invoice cancellation path only; the global error classifier and unrelated routes are not modified | 7.6, 11.7, G-9, T-36 |
| D-31 | F-5 | G-1 to G-9 are acceptance gates for their increments, not prerequisites to begin implementation; each must pass before its increment is accepted or the feature is declared complete | 21, 19 item 13, 23 |

**Corrections applied (review findings without an owner decision):**

| Finding | Correction | Where |
|---|---|---|
| F-6 | The release rule sentence is rewritten once, without repetition | 11.2 (rule paragraph) |
| F-7 | The `invoice-release` Money row now says nothing is written and that invoices are locked and read for eligibility and scope only | 11.6 |
| F-8 | Criterion 13 and the gate preamble say nine gates; G-9 is included in the not-run lists | 19 item 13, 21, 23 |
| F-9 | T-39, D-27 and OC-7 record the verified existing guards instead of an unverified-guard statement | T-39, 11.8, 18 |
| F-10 | Added T-42 (D-24), T-43 (D-25) and T-44 (F-11); T-27 is in the 5C and 5B test lists | 16.4, 20.1 |
| F-11 | A dentist receives nothing about an out-of-scope invoice: 404 identical to an unknown item, checked before eligibility; administrators unchanged | 11.6, 14.5, 5.3, T-44 |
| F-12 | The README history row for v1.8 now records the D-26 clarification and these corrections | PROJECT_DOCS_README.md |

**D-29 – final approved interpretation (owner, 13 December 2026).** An invoice is considered refunded if its status is `refunded` OR at least one refund record exists against the invoice. When such an invoice is subsequently cancelled, its treatment-plan items **must remain linked**: no automatic release is permitted, and release remains subject only to the separately authorised explicit release action (section 11.6) and its safeguards. This is the reading used in section 11.2 rows 3 and 6, section 11.7, acceptance criteria 5 and 18, T-18 and X-09.

## 12. Existing Manual Invoices and Reconciliation [P, D-07]

**Preservation.** Nothing in the migration or the endpoints reads, rewrites or reassigns an existing invoice. All manual and appointment-linked invoices keep their current shape. Existing completed plan items therefore start unlinked and look billable, even when staff have already billed them by hand.

**No automatic backfill.** A manual invoice line carries only free text; matching it to a plan item by description, tooth and price is unreliable and could link wrongly, so none is attempted.

### 12.1 Reconciliation operation

`POST /v1/treatments/:id/items/:itemId/link-invoice-line`, body `{ invoiceItemId, reason, acknowledgeExistingInvoice? }` (the optional acknowledgement is new in 1.7, D-17). It records that a completed item was already billed on an existing invoice line. It writes the link and one audit row and **changes no money**.

### 12.2 Verified controls

| Control | Rule | Enforced by | Test |
|---|---|---|---|
| Authentication | Valid JWT; the tenant guard compares the token's clinic with the request's clinic | existing guards | T-06 |
| Role | `plans:read` and `plans:reconcile` (v1.7, D-16): clinic administrator, and the responsible dentist for their own plans; receptionist, assistant and super admin 403 | permission guard | T-06, T-27 |
| Ownership (D-34, corrected in 1.9) | A dentist may reconcile only items of their own plans: another dentist's plan returns 403 `not_plan_owner` (D-09). The invoice must also be visible under the existing owner scope (`invoiceOwnerScope`): an invoice outside that scope, including an ownerless manual invoice (D-24), returns 404 with no invoice information, identical to an unknown line. Clinic administrators have neither restriction | service, existing `invoiceOwnerScope` | T-20, T-42, T-49 |
| Clinic consistency | Plan, item, invoice line and invoice must all belong to the path clinic; any other clinic's id returns 404, never 403 | clinic-scoped queries | T-15 |
| Patient consistency | The invoice's patient must equal the plan's patient; another patient in the same clinic returns 400 `invoice_patient_mismatch` | service | T-20 |
| Line and item consistency | Item must be `completed` and unlinked; the line must be unlinked. **Plan status (D-33):** the plan must be accepted, in progress or completed; draft, presented and cancelled plans return 409 `plan_not_reconcilable`. **Invoice (D-38, D-29):** the invoice status must be draft, sent, partially paid, paid or overdue; a cancelled invoice returns 409, and an invoice whose status is `refunded` or which has any refund record returns 409 `invoice_refunded`. **Discrepancies (D-32):** differences in description, tooth number, quantity or unit price are **reported** in the response and the audit row in the structured form of section 12.5 but do not block, because manual lines are free text | service | T-20, T-45, T-46, T-48 |
| One-to-one limit | One line links to one item. A manual line covering several items cannot be linked to all of them; staff link it to one and record the rest in the reason, or invoice the rest. Multi-item linking is out of scope (D-12) | unique index | T-19, T-20 |
| Duplicate-link prevention | Unique index on `invoice_item_id` plus a conditional update (`WHERE invoice_item_id IS NULL`); two concurrent links to one line yield one success and one 409; a repeated link of the same item and line returns 409 `already_linked` with no write and no audit row (D-35) | database | T-19, T-20 |
| Mandatory reason | `reason` required, 10 to 500 characters after trimming; otherwise 400 | DTO | T-04, T-20 |
| Duplicate visit (v1.7, D-17) | If the item has a completion appointment that is already associated with another non-cancelled invoice (not the target invoice), the request is refused with 409 `possible_duplicate_billing` until repeated with `acknowledgeExistingInvoice: true`; see section 12.4 | service | T-32, T-33 |
| Race with cancellation | The invoice row is locked first; if cancellation commits first the link request sees "cancelled" and returns 409; if the link commits first the later cancellation releases it under the normal rule | lock order invoice, plan, item (section 7.5) | T-20, T-50 (200-iteration race, both orderings; supporting Step 5B evidence, not a validation gate, section 21.2) |
| Audit | Row `item_linked_to_existing_invoice`: actor, invoice id and number, line id, item id, reason, discrepancies, timestamp. Append-only by database rules (section 11.3) | service | T-20 |
| Money | No write to invoices, payments, counters or the patient row | design | T-20 |

### 12.3 Further duplicate-billing protection

- Duplicate-visit check at invoicing (section 13): if the selected items' completion appointment already has an invoice, the request is refused with 409 `possible_duplicate_billing` until repeated with `acknowledgeExistingInvoice: true`; the acknowledgement is recorded in the audit row.
- **DEFERRED (D-37, 1.9):** the passive plan-view flag (completed, unlinked items whose completion appointment has a non-cancelled invoice) is not part of Step 5B. The duplicate-visit warning at the link endpoint (D-17) is unaffected.
- Residual risk: items never tied to an appointment, or billed by hand without an appointment link, cannot be detected automatically. Before enabling the feature for a clinic with billing history, staff reconcile completed items; this is an operational step recorded under risks.

### 12.4 Reconciliation: permission and duplicate-visit rule (version 1.7) [P, D-16, D-17]

**Permission and ownership (D-16).** `plans:read` + `plans:reconcile` (section 5.3). A dentist must be the plan's dentist and must be able to see the invoice under the existing owner scope; a clinic administrator has neither restriction. Receptionists are excluded.

**Duplicate-visit detection (D-17).** Reconciliation records that an item was already billed on an existing invoice line, so it must not silently create a second bill for the same visit.

| Step | Rule |
|---|---|
| Trigger | The item has a non-null `completed_appt_id` |
| Check | Another invoice of this clinic, different from the target invoice, with `appointment_id` equal to that appointment and `status` other than `cancelled` |
| No appointment | The check does not apply; the audit row records `duplicateVisitCheck: not_applicable_no_appointment` |
| Warning | Without acknowledgement: 409 `possible_duplicate_billing`, body lists the other invoice numbers (never amounts) |
| Acknowledgement | `acknowledgeExistingInvoice: true` (strict boolean) proceeds; the audit row records the acknowledgement and the other invoice numbers |
| Not a bypass | The acknowledgement never bypasses the other controls: status rules, patient match, one-to-one uniqueness, ownership and reason still apply |
| Money | Nothing is written to invoices, payments, balances or counters |

**Consistency with section 13.** Plan invoicing counts cancelled invoices because `appointment_id` is unique and a cancelled invoice still occupies it. Reconciliation sets no `appointment_id`, so the uniqueness reason does not apply and, per the owner's wording, only non-cancelled invoices count. Items linked on sibling lines of the same appointment are **not** counted (D-25, approved owner position, OC-4).

**Guarantee of no financial writes.** The reconciliation service has no dependency on the invoicing, billing or ledger services; its only writes are one conditional `treatment_plan_items` update and one audit row. Test T-30 wraps the transaction client and asserts that no other model is written, and a before/after snapshot of `invoices`, `invoice_items`, `payments`, `patients` and `invoice_counters` must be identical.

### 12.5 Version 1.9 reconciliation decisions [P, D-32 to D-38]

**Discrepancy response (D-32).** The link response and the audit row carry `discrepancies`, an array that is empty when nothing differs. Each element is `{ "field", "planItem", "invoiceLine" }`.

| `field` | Plan item value | Invoice line value | Comparison |
|---|---|---|---|
| `description` | `description` | `description` | exact match after trimming surrounding whitespace |
| `toothNumber` | `toothNumber` (may be null) | `toothNumber` (may be null) | exact match after trimming; null equals null only |
| `quantity` | `quantity` | `quantity` | integer equality |
| `unitPrice` | `unitPrice` | `unitPrice` | equality in paise; values are shown as two-decimal strings |

Surfaces are not compared because an invoice line has none. No other field is compared. A discrepancy never blocks the link.

**Error codes (D-33, D-35, D-38).**

| HTTP | Code | Condition |
|---|---|---|
| 409 | `plan_not_reconcilable` | plan status is draft, presented or cancelled (D-33) |
| 409 | `already_linked` | the item or the invoice line is already linked, including a repeat of the same pair; nothing is written and no audit row is created (D-35) |
| 409 | `invoice_refunded` | invoice status `refunded` or any refund record exists (D-38, applying the D-29 definition) |
| 409 | `possible_duplicate_billing` | section 12.4 (D-17) |
| 403 | `not_plan_owner` | another dentist's plan (D-34, D-09) |
| 404 | – | other clinic, unknown ids, or an invoice outside the dentist's scope; no invoice information in the body (D-34) |

**Deferred (D-36, D-37).** No reconciliation user interface is built in Step 5B (backend only). The plan-view reconciliation flag of section 12.3 is deferred.

## 13. `appointment_id` Reassessment and Concurrency [P, D-08]

Facts [V]: `invoices.appointment_id` is unique and nullable (`schema.prisma:771`); **a cancelled invoice keeps its `appointment_id`, so a cancelled invoice still occupies the unique value**; an appointment-linked invoice takes its dentist from the appointment; plan items record `completed_appt_id`; a plan commonly spans many visits. The global error classifier maps Prisma `P2002` to HTTP 409 (`common/observability/error-classifier.ts:85`), verified at source only.

### 13.1 Rule

- If **all selected items share the same non-null `completed_appt_id`**, that appointment belongs to this clinic and the plan's patient, and **no invoice of any status, cancelled included, exists for it**, set `invoices.appointment_id`. The dentist owner is the plan's dentist; if the appointment's dentist differs, the plan's dentist is kept and the mismatch is recorded in the audit row.
- If items span several appointments, or none is recorded, leave it null.
- If the shared appointment already has an invoice of any status, do not set it, and require the acknowledgement of section 12.3.

### 13.2 Concurrency analysis

The database unique index is the guard; no application check can bypass it. Because the appointment's patient is the plan's patient, **every invoice creation that could involve that appointment first locks the same patient row**: the manual path (`billing.service.ts:86-90`) and the plan path both do so. Creations for one appointment are therefore serialised.

| Race | Outcome |
|---|---|
| Two plan requests, same appointment, different item sets | Serialised by the patient lock. The second sees the appointment already invoiced and returns 409 `possible_duplicate_billing`; acknowledged retry proceeds with `appointment_id` null |
| Plan request versus manual invoice for the same appointment | Serialised by the same patient lock. If the manual invoice commits first, the plan request sees it and warns; if the plan request commits first, the manual request fails on the unique index with `P2002`, which the existing classifier returns as 409 (existing behaviour, not changed here) |
| Two requests that pass the application check at once | Impossible while the patient lock is held; if code ever changes so, the unique index rejects the second insert |
| Cancelled invoice holding the appointment | Counted by the check; the new invoice leaves `appointment_id` null after acknowledgement, so no unique violation can occur |

### 13.3 Controlled handling of a uniqueness violation

If a `P2002` on `invoices_appointment_id_key` still occurs inside plan invoicing, PostgreSQL has already aborted the transaction and Prisma rolls it back entirely: no invoice, number, link, balance or audit row persists. The service catches the error, identifies the constraint by name, and returns 409 `appointment_already_invoiced`. No savepoint is used and nothing partial is retried server-side. A client retry with the same idempotency key finds no stored key (rolled back), re-runs the check, receives the duplicate-billing warning, and proceeds only on acknowledgement. Violations of the idempotency-key index map to 409 `idempotency_key_conflict` in the same way. A test (T-21) forces each violation and asserts the rolled-back state.

## 14. Backend and Frontend Design [P]

### 14.1 API, authentication, scope, permission, ownership, validation and audit

All three endpoints require a valid JWT, pass the tenant isolation guard (the clinic comes only from the verified token), take the clinic from the token never from the body, and are subject to the global rate limit.

| | `POST /v1/treatments/:id/invoice` | `GET /v1/treatments/:id/invoices` | `POST /v1/treatments/:id/items/:itemId/link-invoice-line` |
|---|---|---|---|
| Purpose | Invoice one batch of completed items | List invoices created from or linked to the plan | Reconcile an item with an existing manual invoice line |
| Permission | `plans:read` and `plans:invoice` | `plans:read` | `plans:read` and `plans:reconcile` (v1.7, D-16) |
| Clinic scope | Plan, patient, items, lines, counter all clinic-scoped; other clinic's ids 404 | Plan clinic-scoped; 404 otherwise | Plan, item, invoice, line all clinic-scoped; 404 otherwise |
| Ownership | Invoice owned by the plan's dentist; a dentist may invoice only plans where `plan.dentist_id` equals their own user id, otherwise 403 `not_plan_owner` (D-09) | Dentists see invoice amounts only for invoices they own; invoice number and status are visible to all plan readers | A dentist may reconcile only items of their own plans and lines of invoices they own (D-09); clinic administrators are not restricted by plan owner; receptionists are excluded (v1.7, D-16) |
| Validation | `itemIds` 1 to 50 UUIDs, unique; `taxPercent` required, 0 to 28, at most two decimals; optional `discountPercent` 0 to 100, `dueDate`, `notes`, `acknowledgeExistingInvoice`; header `Idempotency-Key` required, 8 to 128 characters; unknown fields rejected | `:id` UUID | `invoiceItemId` UUID; `reason` required, 10 to 500 characters trimmed; unknown fields rejected |
| Audit | `items_invoiced` per plan (invoice, item-to-line pairs, totals, key, acknowledgement, actor) | none (read-only) | `item_linked_to_existing_invoice` (actor, invoice, line, item, reason, discrepancies) |
| Success | 201 new invoice summary; 200 replay of the same key and request | 200 | 200 |
| Errors | 400 validation, zero total; 403; 404; 409 for plan not billable, item not completed or already invoiced, duplicate-billing warning, key reuse or conflict, appointment conflict, lock timeout or deadlock | 403, 404 | 400 patient mismatch or reason; 403; 404; 409 line or item already linked, invoice cancelled or refunded, item not completed, possible duplicate billing (v1.7, D-17) |

The existing `GET /v1/treatments/:id` item payloads gain `invoiceId`, `invoiceNumber` and `invoiceStatus`.

**Role matrix (all three endpoints are tested for every role):**

| Role | POST invoice | GET invoices | POST link |
|---|---|---|---|
| dentist | 201 for own plans, 403 `not_plan_owner` otherwise (D-09) | 200 (amounts for own invoices) | 200 for own plans and own invoices; 403 `not_plan_owner` for another dentist's plan, 404 for an invoice outside their scope (D-34, supersedes the 1.8 wording) |
| receptionist | 201 | 200 | 403 (v1.7, D-16) |
| clinic_admin | 201 | 200 | 200 |
| super_admin | 403 | 403 | 403 |
| assistant | 403 | 403 | 403 |
| any role from another clinic | 404 | 404 | 404 |
| unauthenticated | 401 | 401 | 401 |

### 14.2 Service structure

- Extract the post-validation body of `BillingService.create` into `createInvoiceInTx(tx, clinicId, input)`, shared by the manual and plan paths. The public `create` keeps its signature and behaviour.
- New `TreatmentInvoicingService` in the treatments module owns eligibility, snapshot lines, linking, reconciliation and release helpers. `BillingLedgerService.cancelInvoice` calls a small release helper after its existing patient update (only under OC-8 Option A). **Version 1.7 [P]:** the helper is a plain function module inside the billing module, taking the transaction client, so that billing never imports the treatments module (which already imports billing); cancellation (retained, OC-8 Option A) and `invoice-release` call this one helper; the refund path is not changed (D-21).

### 14.3 Frontend

- Plan card: completed unlinked items are selectable; linked items show the invoice number as a link and status; "payment held" and "invoice cancelled" states are shown; planned and cancelled items are not selectable. The action appears only for users holding the permission.
- Invoice dialog: selected items with snapshot prices, **GST selection starting blank** (no 18 percent default, 0 percent valid), optional discount with the per-batch note, due date, notes. Estimate is labelled as an estimate; the server total is authoritative after creation.
- Submission: confirm disables while pending; one idempotency key per dialog open; a replay shows the original invoice; 409 shows item reasons or the duplicate-billing warning with an explicit acknowledgement control; 400 shows the message; the plan refetches after success or conflict.
- After a batch, the dialog offers "invoice remaining items", and the plan shows total completed versus total invoiced.

- **Reconciliation UI is deferred (D-36).** Step 5B is backend only; the plan card and invoice dialog above do not include a reconciliation control.

### 14.4 Plan cancellation with linked items [P, D-13]

`PATCH /v1/treatments/:id/status` to `cancelled` (existing endpoint, `plans:write`, existing reason rule for accepted plans) gains one check inside its existing transaction, after the plan lock: if any item of the plan has a non-null `invoice_item_id`, the request returns **HTTP 409** `plan_has_invoiced_items`, lists the invoice numbers, and **changes nothing**. There is no automatic unlinking, no deletion and no cascade to invoices. The plan can be cancelled only after those invoices have been cancelled and their items released under section 11; items held for payment keep the plan uncancellable until the money is resolved.

Concurrency: plan invoicing holds the plan lock until commit, and the status change takes the same plan lock, so either the cancellation commits first (invoicing then returns 409 because the plan is cancelled) or invoicing commits first (cancellation then sees the links and returns 409). Lock order is unchanged (plan, then items). Test T-25 covers both orders.

### 14.5 Version 1.7 endpoints [P, D-16 to D-19]

Both endpoints require a valid JWT, pass the tenant guard (clinic from the token only, never the body) and are subject to the global rate limit.

| | `POST /v1/treatments/:id/invoice-release` | `POST /v1/treatments/:id/items/:itemId/link-invoice-line` |
|---|---|---|
| Purpose | Release held items from a cancelled, fully unpaid invoice with no flagged payment | Link a completed item to an existing manual invoice line |
| Permission | `plans:read` + `plans:reconcile` (D-22) | `plans:read` + `plans:reconcile` (D-16) |
| Roles | clinic_admin; dentist for own plans | clinic_admin; dentist for own plans and own invoices |
| Excluded roles | receptionist, assistant, super_admin: 403 | receptionist, assistant, super_admin: 403 |
| Ownership | Dentist: `plan.dentist_id` = own id, else 403 `not_plan_owner` (D-09) | Dentist: own plan and invoice visible under the owner scope, else 404 with no invoice data (D-34); another dentist's plan is 403 `not_plan_owner` |
| Clinic scope | Plan, items, lines, invoices clinic-scoped; other clinic 404 | Plan, item, invoice, line clinic-scoped; other clinic 404 |
| Request | `itemIds` 1 to 50 unique UUIDs; `reason` 10 to 500 characters | `invoiceItemId` UUID; `reason` 10 to 500 characters; optional `acknowledgeExistingInvoice` (strict boolean) |
| Validation | Unknown fields rejected | Unknown fields rejected |
| Success | 200 `{ released, alreadyReleased }` | 200 link, discrepancies, duplicate-visit result |
| Errors | 400; 403; 404; 409 `invoice_not_cancelled`, `payment_retained`, `flagged_payment_unresolved`, `lock_timeout` | 400 reason, patient mismatch (`invoice_patient_mismatch`); 403; 404; 409 `already_linked` (D-35), `plan_not_reconcilable` (D-33), invoice cancelled, `invoice_refunded` (D-38), item not completed, `possible_duplicate_billing`, `lock_timeout` |
| Audit | `items_released_explicit` | `item_linked_to_existing_invoice` |
| Money writes | None | None |
| Invoice information scope | Dentist: 404 identical to an unknown item if any selected item's invoice is outside their owner scope; no invoice data returned (F-11) | Dentist must see the invoice, else 404 with no invoice data (existing) |
| Idempotency | By state (already released is a 200 no-op) | By state (a repeated link to the same pair is 409 `already_linked`, no writes and no audit row; D-35) |

**Role matrix (both endpoints):**

| Role | invoice-release | link-invoice-line |
|---|---|---|
| clinic_admin | 200 | 200 |
| dentist | 200 for own plans, 403 `not_plan_owner` otherwise | 200 for own plans and own invoices; 403 `not_plan_owner` for another dentist's plan; 404 for an invoice outside their scope (D-34) |
| receptionist | 403 | 403 |
| assistant | 403 | 403 |
| super_admin | 403 | 403 |
| any role from another clinic | 404 | 404 |
| unauthenticated | 401 | 401 |

Version 1.6's three-endpoint matrix in section 14.1 stays authoritative for `POST /invoice` and `GET /invoices`.

## 15. Security Considerations [P]

- Clinic comes only from the authenticated token; every read and write is clinic-scoped; cross-clinic ids return 404.
- No money, ownership or patient fields are accepted from the client.
- Duplicate billing is prevented in the database (unique link) and by the locked transaction, not only by application checks.
- Every invoicing, linking and release writes an audit row with actor, invoice, item pairs and reason; audit rows are append-only in existing practice.
- Normal rollback refuses while relationships or keys exist and never destroys them (section 6.4); exceptional recovery is a separate DBA runbook (section 6.5).
- Responses return summaries; invoice detail stays behind existing billing visibility; the ownership edge case is D-09.
- Existing rate limits apply; no new limit proposed.

## 16. Testing Strategy [P]

### 16.1 Without a database

| ID | Case |
|---|---|
| T-01 | Eligibility: completed and unlinked only; planned, in progress, cancelled, linked, cancelled plan rejected |
| T-02 | Snapshot lines copy item values and ignore any client-supplied values |
| T-03 | Sum of invoice lines equals sum of plan item lines; discount, tax, CGST, SGST reconcile |
| T-04 | DTO: missing tax or key, 0 percent accepted, over 28, empty, duplicate or more than 50 ids |
| T-05 | HTTP mapping: 400, 403, 404, 409, 200 replay, never 500, through the real validation pipe |
| T-06 | **Permission matrix**, five roles by every new route; **negative tests**: assistant, super_admin, a role with `plans:read` only, and a role with `billing:write` only, all 403 |
| T-07 | Fingerprint is stable under item reordering and differs on any field change |
| T-08 | Rollback with a fake transaction client: failure after invoice creation leaves no invoice, number, link or balance change |
| T-09 | Release helper: only unpaid cancelled invoices release; audit row content |
| T-10 | Web: selection, blank GST blocks submit, 0 percent allowed, disabled while pending, key reuse on retry, 409 and duplicate-warning handling, role-aware visibility |
| T-11 | Existing billing, treatment-plan and tenant suites pass unchanged; characterisation test of `create` before and after extraction |

### 16.2 Requiring a disposable PostgreSQL (port 55432 only)

| ID | Case |
|---|---|
| T-12 | Successful invoice: rows, links, balance, audit, number format; partial invoicing and a second batch at another rate reconcile |
| T-13 | **Concurrency:** parallel requests for the same items yield one invoice and a 409; parallel different batches of one plan; parallel manual and plan invoices for one patient; no duplicate number |
| T-14 | **Lock ordering and deadlock:** invoicing racing with cancellation of an invoice for the same plan, with a payment, with an item cancellation, and with plan completion, repeated many times; none hangs or deadlocks; lock timeout and `40P01` map to 409 |
| T-15 | **Cross-clinic isolation:** plan, item, line or patient from another clinic returns 404 and writes nothing; a line of another patient in the same clinic is rejected |
| T-16 | **Transaction rollback:** forced failure after number allocation and after linking leaves number, invoice, links, balance and audit unchanged |
| T-17 | Idempotency: replay returns the original invoice with no writes; changed request returns 409; concurrent same key; same key different clinic is independent |
| T-18 | Cancellation: unpaid never-refunded invoice releases and audits; partially paid keeps links; a refunded invoice keeps its links even after it is cancelled and writes one `items_held` row (D-29); multi-invoice plan releases only its own items; a cancelled-then-re-invoiced item links once |
| T-19 | Uniqueness and deletion: second link to one line rejected; direct deletion of a linked line fails at the statement; patient, clinic and plan cascade deletions succeed (the immediate-foreign-key cascade proof, section 6.2) |
| T-20 | Reconciliation: link to a manual line succeeds with audit; cancelled invoice, wrong patient, already-linked line, other clinic rejected; duplicate-visit warning and acknowledgement |
| T-21 | `appointment_id` rules: shared appointment set; mixed appointments null; already-invoiced or cancelled-invoiced appointment warned; forced unique violations roll back fully and return 409 (section 13.3) |
| T-22 | Migration forward; normal rollback refuses with a link present and with a key present, and succeeds on an empty feature; re-apply; schema comparison on a fresh database confirms no drift with the immediate foreign key and plain unique indexes |
| T-23 | Existing billing, ledger and tenant-isolation integration suites; manual-invoice behaviour unchanged |
| T-24 | Browser run on the disposable stack: complete item, invoice, mixed-rate batches, retry after dropped response, cancel and release, cross-role checks |
| T-25 | Plan cancellation with linked items returns 409 with invoice numbers and changes nothing, in both orders of the race with invoicing; allowed after the invoices are cancelled and items released; held items still block |
| T-26 | Cancellation with p = 0 and a reconciliation-flagged payment holds the items and audits `items_held`; without a flagged payment it releases |

### 16.3 Transaction and retry scenarios with expected outcomes

Every scenario below is run on a disposable PostgreSQL 18.6 database (port 55432 only) and asserts the final invoice, number, link, patient balance, payment and audit counts, not only the response.

| ID | Scenario | Expected, predictable result |
|---|---|---|
| X-01 | Two concurrent identical requests (same key, same items) | One invoice; the second waits then returns 200 replay of the same invoice; no duplicate number |
| X-02 | Same key sequentially, identical request | 200 replay, no writes, `Idempotent-Replayed: true` |
| X-03 | Same key, different items, tax or discount | 409 `idempotency_key_reuse`, no writes |
| X-04 | Same key, different clinic | Independent; each clinic treats it as new |
| X-05 | Different keys, same items, concurrently | One invoice; the other 409 listing the existing invoice |
| X-06 | Concurrent plan invoicing and manual invoice, same patient | Both succeed with distinct numbers, or the appointment rules apply; patient balance equals the sum of both totals |
| X-07 | Concurrent cancellation and plan invoicing of the same plan (released items) | Serialised without deadlock; either order ends consistent: items linked once, balance correct |
| X-08 | Payment racing with cancellation of the same invoice | Existing serialisation on the invoice lock; no negative balance; items released only if paid is zero |
| X-09 | Full refund then cancel, with and without concurrent webhook refund | Items stay linked (D-29); one `items_held` audit row; no release; explicit release afterwards succeeds once |
| X-10 | Partial refund on a paid invoice racing with a second refund | Existing refund-exceeds-paid rule; items stay linked |
| X-11 | Lock timeout (a held lock beyond the configured timeout) and an induced deadlock (`40P01`) | 409 `retry_later` with a retry hint; transaction fully rolled back; same key retried succeeds exactly once |
| X-12 | Failure injected after number allocation, after invoice insert, after linking, after balance update, after audit | Complete rollback in each case: no invoice, number, link, balance change or audit row; the key is not stored |
| X-13 | Client loses the response after commit, then retries with the same key | 200 replay of the original invoice |
| X-14 | Retry with a new key after a committed invoice | 409 naming the existing invoice; no second invoice |
| X-15 | Unique-violation injection for appointment and for key | 409 with full rollback (section 13.3) |

### 16.4 Version 1.7 tests [P]

| ID | Case |
|---|---|
| T-27 | **Permission matrix** for `plans:reconcile`: five roles; receptionist, assistant and super_admin 403; clinic_admin and dentist pass the guard; web matrix mirrors the API matrix; negative tests with `plans:invoice` only and `billing:write` only. The guard matrix is delivered in 5A (D-28); the route-level matrix is rerun with each new route (`invoice-release` in 5C, `link-invoice-line` in 5B) |
| T-28 | Characterisation of cancel, payment and refund balances before and after the change: byte-identical money behaviour for every row of section 11.2 |
| T-29 | Atomicity (reassessed D-15): failure injected after the invoice update and after the release or hold audit write in cancellation (retained, OC-8 Option A), and after the audit write in explicit release; nothing of the change survives and a repeated request then succeeds once |
| T-30 | Reconciliation writes nothing financial: transaction-client spy records only `treatment_plan_items` and `audit_logs` writes; before/after snapshot of invoices, invoice lines, payments, patients and counters is identical |
| T-31 | Invoice release writes nothing financial (same spy and snapshot); eligible items release; already-released items are a 200 no-op; repeated request writes nothing |
| T-32 | Duplicate visit (D-17): another non-cancelled invoice on the item's appointment gives 409 without acknowledgement; acknowledgement proceeds and is audited; a cancelled other invoice does not trigger; an item without an appointment skips the check |
| T-33 | Acknowledgement is not a bypass: wrong patient, cancelled target invoice, already-linked line and missing reason are still refused with acknowledgement set |
| T-34 | Flagged payments (D-18): any flagged row, resolved or not, keeps items linked and release returns 409 `flagged_payment_unresolved`; a refund-of-flagged-payment row also counts; paid greater than zero returns `payment_retained`; non-cancelled invoice returns `invoice_not_cancelled`; all-or-nothing with a mixed selection |
| T-35 | Ownership (D-09, D-19): dentist of another plan 403; clinic_admin any plan of the clinic; cross-clinic plan, item and invoice 404; nothing written on rejection |
| T-36 | Lock timeout (D-20, D-30): a held invoice lock beyond five seconds makes cancel return 409 with no change; Prisma timeout versus lock timeout ordering; deadlock (`40P01`) induced; manual payment unaffected; **negative control:** the global error classifier and unrelated routes map `55P03` exactly as before the change |
| T-37 | Concurrency: release racing cancellation, refund, payment and invoicing of the same items, repeated; no deadlock, hang or inconsistent balance |
| T-38 | Existing refund and webhook behaviour is unchanged (D-21): a refund on a cancelled invoice leaves plan-item links untouched whatever the paid amount; a duplicate refund id is ignored; a refund of a flagged payment is recorded and flagged; characterised balances match byte for byte |
| T-39 | Plan-side guard (D-27): verified in this review [V] that existing code already blocks the item paths: `updateItem` and `removeItem` reject a completed item (`treatments.service.ts:286`, `:314`) and a linked item is necessarily completed (D-02); `changeStatus` returns 409 `plan_has_invoiced_items` for a plan with linked items (`treatments.service.ts:233`, D-13). No new guard code is expected; the test pins this behaviour for linked items (edit, remove, plan cancel all refused, nothing changed) and the implementation step re-checks the lines before relying on them |
| T-40 | Existing billing, ledger, treatment-plan and tenant suites pass unchanged after the change |
| T-41 | Cancel transaction options (D-26): with the explicit options in place the Prisma timeout exceeds the lock timeout, so a lock wait of five seconds returns 409, not a transaction-timeout 503; transaction duration under load stays within the validated values; cancellation balances are byte-identical to the characterisation run; payment and refund transactions keep their previous options (verified unchanged). A failure, or a change in behaviour, is reported to the owner and no other value is substituted |
| T-42 | D-24: on an ownerless manual invoice with no appointment, a dentist is refused (404, no invoice data) on `link-invoice-line` and on `invoice-release` and the clinic administrator is allowed; nothing written on refusal |
| T-43 | D-25: sibling plan items of the same appointment linked to other non-cancelled invoices do **not** trigger the duplicate-visit warning; only another non-cancelled invoice whose `invoices.appointment_id` matches does |
| T-44 | F-11: a dentist selecting items linked to an out-of-scope invoice receives 404 with a body identical to an unknown item, no invoice number, id, status, amount or reason code, and nothing is written; an in-scope selection and the administrator receive invoice numbers |
| T-45 | Plan-status rule (D-33): all six plan statuses against `link-invoice-line`; accepted, in progress and completed link; draft, presented and cancelled return 409 `plan_not_reconcilable`; nothing written on refusal |
| T-46 | Refunded target (D-38): invoice status `refunded`, a refund record on an invoice whose status is not `refunded`, and a partial-refund record each return 409 `invoice_refunded`; a cancelled invoice returns 409; nothing written |
| T-47 | Repeated link (D-35): the same pair linked twice returns 409 `already_linked` the second time with zero further writes and zero further audit rows; a second item to an already linked line and a second line for an already linked item also return 409 `already_linked` |
| T-48 | Discrepancy array (D-32): each of the four fields alone, all four together and none (empty array); trimming and paise comparison; surfaces never compared; the array appears in both the response and the audit row |
| T-49 | Ownership split (D-34): another dentist's plan returns 403 `not_plan_owner`; a dentist's own plan with an out-of-scope or ownerless invoice returns 404 with a body identical to an unknown line and no invoice number, id, status or amount; the clinic administrator links both; nothing written on any refusal |
| T-50 | Link versus cancellation race (renumbered from the former "T-14" reference in section 12.2, which collides with the lock-ordering test T-14): the link and the cancellation of the same invoice started together, 200 iterations, both orderings observed; exactly one outcome per iteration (link committed then cancellation releases or holds under the normal rule, or cancellation first and the link returns 409); no deadlock, hang or inconsistent link or balance; also two concurrent links to one line (one success, one 409 `already_linked`). **Supporting evidence for Step 5B; not a G-1 acceptance gate** (section 21.2) |

## 17. Dependencies and Risks

| Item | Note |
|---|---|
| DBA approval | Additive migration inside the PR #4 chain; disposable only until production gates clear |
| Uncommitted work | Working tree holds P0 Razorpay changes and schema whitespace noise; implementation must not mix with them |
| Cancel path change | `cancelInvoice` gains a release step; money behaviour must remain byte-identical (T-11, T-18, T-23) |
| Historical items | Staff must reconcile hand-billed items before first use; undetectable items remain a residual duplicate-billing risk |
| Partially paid cancellation | Existing behaviour leaves money held on a cancelled invoice; this design holds the link but does not fix that behaviour |
| Mixed rates | One invoice per rate; a whole-plan discount must be repeated per batch |
| Dentist ownership | Invoices are owned by the plan's dentist (D-09) |
| Calculator drift | Separate plan and invoice calculators; guarded by T-03 |
| Lock order | Canonical order must be respected by all future code; documented in the code and tested by T-14; proof is by source inspection only until then |
| Invoice-level cancellation audit | `cancelInvoice` writes no audit row today; recorded as separate work item WI-BILL-AUD-01 (section 22), not part of R-01 |
| Flagged payments | No resolution marker found; items are held while any flagged payment row exists on the invoice (section 11.2) |
| Immediate foreign key | The cascade-order hazard was not reproduced in a single-connection, small-data spike (section 21.1); T-19 re-proves cascade deletion on the implementation and T-22 checks drift |
| Plan cancellation with linked items | 409 in v1 (D-13); a cancel-and-unlink workflow may be wanted later |
| Audit immutability | Database rules protect against application bugs, not against the table owner |
| Existing webhook acknowledgement behaviour (not changed, D-21) | The controller returns 200 before processing and logs a failure; this pre-existing limitation is neither worsened nor fixed by R-01, because no step is added to refund processing. Durable retry belongs to WebhookInbox (excluded, D-8 pending) |
| Lock timeout changes existing behaviour (v1.7, narrowed 1.8) | D-20 would make a cancellation fail after five seconds instead of waiting, under OC-8 Option A; the refund half is deferred (D-21). Interaction with Prisma transaction defaults is unvalidated (G-9, OC-6) |
| Receptionist loses reconciliation (v1.7) | Version 1.6 let receptionists reconcile; D-16 removes it. Hand-billed items on manual invoices without an owner can then be reconciled by clinic administrators only (D-24) |
| Release scope without D-14 (v1.7) | Invoices with any flagged payment cannot be released through the application until D-14 exists; the exceptional DBA runbook is the only exit |
| Module cycle (v1.7) | Release helpers must live in the billing module; placing them in treatments creates a cycle (section 14.2) |
| Refund-linked items (1.8, D-21) | Items on a refunded invoice stay linked until released explicitly (section 11.6); with a flagged-payment row they stay linked until D-14 |

## 18. Decision Register [W]

Status legend: **APPROVED** records an explicit owner approval; **PROVISIONAL** means a value subject to testing; **PENDING OWNER APPROVAL** means not yet approved. Statuses in this version reflect the consolidated owner decision of 13 December 2026, DE-R01-APR-001 v1.0 and the owner approval of version 1.8 of 13 December 2026. Recommendations are not owner approvals unless recorded as approved. Nothing here authorises implementation.

| ID | Decision (owner-stated position) | Status |
|---|---|---|
| D-01 | `plans:invoice` held by dentists, receptionists and clinic administrators, subject to the permission and ownership checks defined (sections 5, 14.1) | **APPROVED** (owner decision, 13 December 2026) |
| D-02 | Completed treatment-plan items only; no advance billing | **APPROVED** (owner decision, 13 December 2026) |
| D-03 | Price snapshot captured at invoicing | **APPROVED** (owner decision, 13 December 2026) |
| D-04 | Separate invoice batches for different explicit GST rates | **APPROVED** (owner decision, 13 December 2026) |
| D-05 | Treatment-plan items are not automatically released while any flagged-payment record exists (the earlier flagged-payment safeguard, unchanged). Release eligibility requires a zero paid amount and satisfaction of all other applicable conditions (section 11). Refund-related links remain protected until the specified cancellation and reconciliation conditions are satisfied. Manual unlinking is not permitted in R-01; any exceptional release requires a separately approved and audited process (D-14) | **APPROVED** (flagged-payment safeguard earlier; remaining conditions and clarified wording on 13 December 2026) |
| D-06 | Idempotency key required; stored with a request fingerprint on the invoice | **APPROVED** (owner decision, 13 December 2026) |
| D-07 | Historical manual invoices preserved; controlled, audited reconciliation; no automatic backfill | **APPROVED** (owner decision, 13 December 2026) |
| D-08 | Appointment associated only when unambiguous and the uniqueness constraint is respected (cancelled invoices count) | **APPROVED** (owner decision, 13 December 2026) |
| D-09 | Dentists initially invoice and reconcile only their own plans | **APPROVED** (owner decision, 13 December 2026) |
| D-10 | Five-second lock timeout, provisional, subject to testing | **PROVISIONAL**: five seconds accepted as the initial value (13 December 2026); final behaviour, including Prisma transaction timeouts and HTTP error mapping, validated at G-1 |
| D-11 | **Recommendation (1.5):** an immediate `ON DELETE NO ACTION ON UPDATE NO ACTION` foreign key from `treatment_plan_items.invoice_item_id` to `invoice_items(id)`, and plain unique indexes; no deferrable constraint and no partial unique index. Reason: the scratch spike did not reproduce the expected cascade-order hazard, while immediate constraints enforced the tested deletion restrictions (section 21.1). Limits: single connection, small data, no concurrency; G-3 and G-4 remain PARTIAL | **APPROVED** (DE-R01-APR-001 v1.0); not to be reopened |
| D-12 | One-to-one invoice-line reconciliation; mandatory reason of 10 to 500 characters | **APPROVED** (owner decision, 13 December 2026); the reconciliation endpoint remains within R-01 and is not removed or deferred |
| D-13 | Cancelling a plan that has linked invoice items returns 409 in v1; no automatic unlinking or deletion (section 14.4) | **APPROVED** (owner decision, 13 December 2026) |
| D-14 | Proposed in 1.4 and specified in 1.5: flagged-payment resolution by clinic administrators through an audited billing action with a mandatory reason and payment and invoice references, explicit re-evaluation of release eligibility, and one explicit, audited release action for held items once the invoice is cancelled with nothing retained and every flagged payment is resolved; no automatic release (section 11.4) | PENDING OWNER APPROVAL; separate work item; the core R-01 workflow may proceed without it provided every approved flagged-payment safeguard stays enforced |
| D-15 | Refund processing and treatment-item release stay in one database transaction (owner instruction D1). **Reassessed by D-21 (1.8): refund processing no longer releases items, so the refund component is withdrawn; atomicity remains for the cancellation release or hold step and for explicit release (section 11.5)** | **OWNER-STATED (13 December 2026); NARROWED by D-21; APPROVED with v1.8 (13 December 2026)** |
| D-16 | `plans:reconcile` for clinic administrators and the responsible dentist; receptionists, assistants and super administrators excluded (owner instruction D2, sections 5.3, 12) | **OWNER-STATED (13 December 2026); APPROVED with v1.8 (13 December 2026)** |
| D-17 | Reconciliation detects a completion appointment already associated with another non-cancelled invoice and requires explicit acknowledgement (owner instruction D3, section 12.4) | **OWNER-STATED (13 December 2026); APPROVED with v1.8 (13 December 2026)** |
| D-18 | Manual release never bypasses an unresolved flagged-payment record; items stay linked until the separately governed D-14 process is approved and implemented (owner instruction D4, section 11.6) | **OWNER-STATED (13 December 2026); APPROVED with v1.8 (13 December 2026)** |
| D-19 | Explicit invoice release for clinic administrators and the responsible dentist; receptionists, assistants and super administrators excluded (owner instruction D5, section 11.6) | **OWNER-STATED (13 December 2026); APPROVED with v1.8 (13 December 2026)** |
| D-20 | Five-second lock timeout approved for evaluation and implementation in invoice cancellation and refund processing; requires regression testing (owner instruction D6). **Reassessed by D-21: the refund half is deferred; the cancellation half depends on OC-8 (section 7.6)** | **OWNER-STATED (13 December 2026); refund half DEFERRED; G-9 required; APPROVED with v1.8 (13 December 2026)** |
| D-21 | Refund scope: existing refund, payment, invoice-cancellation and related functionality preserved exactly as implemented; additional refund automation (refund-triggered release, refund-event recovery mechanism, refund-specific tables, migrations, endpoints or workflows) is **DEFERRED / OUT OF SCOPE for R-01**; refund automation is neither mandatory nor a release requirement; future refund enhancements are optional and separately scoped; existing refund code is not silently removed, disabled or modified; D-05 and all existing financial safeguards preserved (section 11.5) | **OWNER-STATED (13 December 2026); APPROVED with v1.8 (13 December 2026)** |
| D-22 | `invoice-release` is gated by `plans:read` + `plans:reconcile` (owner approval of OC-1, section 11.8) | **OWNER-APPROVED RECOMMENDATION (13 December 2026); APPROVED with v1.8 (13 December 2026)** |
| D-23 | `invoice-release` is all-or-nothing (OC-2) | **OWNER-APPROVED RECOMMENDATION; APPROVED with v1.8 (13 December 2026)** |
| D-24 | Manual invoices with no owner and no appointment are reconciled by clinic administrators only (OC-3) | **OWNER-APPROVED RECOMMENDATION; APPROVED with v1.8 (13 December 2026)** |
| D-25 | Duplicate-visit check uses `invoices.appointment_id` only; sibling items not counted (OC-4) | **OWNER-APPROVED RECOMMENDATION; APPROVED with v1.8 (13 December 2026)** |
| D-26 | Explicit Prisma transaction options for the invoice cancellation transaction only (owner clarification of OC-6). Candidates: `maxWait` 5 s, `timeout` 20 s; not unconditional. G-9 validates the values; cancellation financial calculations and behaviour unchanged; failed validation or behaviour change reported for owner review; no silent substitution of values | **DECIDED — IMPLEMENTATION VALUES SUBJECT TO G-9 VALIDATION; APPROVED with v1.8 (13 December 2026)** |
| D-27 | Plan-side guard for linked items verified first and implemented in the cancellation increment only if missing (OC-7). Review result: existing guards verified [V] (T-39); no new guard code expected | **OWNER-APPROVED RECOMMENDATION; APPROVED with v1.8 (13 December 2026)** |
| D-28 | `plans:reconcile` is introduced in Step 5A so 5C can use it (final review F-1, section 11.9) | **OWNER-DECIDED (13 December 2026); APPROVED with v1.8 (13 December 2026)** |
| D-29 | Preserves D-21. An invoice is considered refunded if its status is `refunded` OR at least one refund record exists against the invoice. When such an invoice is subsequently cancelled, its treatment-plan items **must remain linked**: no automatic release is permitted, and release remains subject only to the separately authorised explicit release action (section 11.6) and its safeguards. (final review F-2) | **OWNER-DECIDED; interpretation APPROVED (13 December 2026)** |
| D-30 | `55P03` maps to 409 on the invoice cancellation path only; global classifier unchanged (final review F-3) | **OWNER-DECIDED (13 December 2026); APPROVED with v1.8 (13 December 2026)** |
| D-31 | G-1 to G-9 are increment acceptance gates, not prerequisites to begin implementation (final review F-5) | **OWNER-DECIDED (13 December 2026); APPROVED with v1.8 (13 December 2026)** |
| D-32 | Discrepancy response of the link endpoint: `discrepancies` array of `{ field, planItem, invoiceLine }`; fields description, toothNumber, quantity, unitPrice only; comparison rules in section 12.5; never blocks (owner decision P2) | **FORMALLY APPROVED by the Project Owner on 14 December 2026** (owner-approved in principle on 13 December 2026) |
| D-33 | Reconciliation is allowed only for plans that are accepted, in progress or completed; draft, presented and cancelled plans return 409 `plan_not_reconcilable` (P3) | **FORMALLY APPROVED by the Project Owner on 14 December 2026** (owner-approved in principle on 13 December 2026) |
| D-34 | A dentist receives 403 `not_plan_owner` for another dentist's plan and 404 with no invoice information for an invoice outside their permitted scope (P4) | **FORMALLY APPROVED by the Project Owner on 14 December 2026** (owner-approved in principle on 13 December 2026) |
| D-35 | A repeated link returns 409 `already_linked` with no further writes and no audit entry (P5) | **FORMALLY APPROVED by the Project Owner on 14 December 2026** (owner-approved in principle on 13 December 2026) |
| D-36 | Reconciliation frontend deferred; Step 5B is backend only (P6) | **FORMALLY APPROVED by the Project Owner on 14 December 2026** (owner-approved in principle on 13 December 2026) |
| D-37 | The section 12.3 plan-view reconciliation flag is deferred and preserved as explicit deferred scope (P7) | **FORMALLY APPROVED by the Project Owner on 14 December 2026** (owner-approved in principle on 13 December 2026) |
| D-38 | D-29 applied to link targets: invoice status `refunded` or any refund record returns 409 `invoice_refunded` (P8) | **FORMALLY APPROVED by the Project Owner on 14 December 2026** (owner-approved in principle on 13 December 2026) |

D-11 is approved (DE-R01-APR-001 v1.0) and is not reopened. The deferrable-key and `SET NULL` alternatives recorded in version 1.5 are retained only as history.

**Clarification register (version 1.8).** All clarifications are answered or withdrawn. The IDs are kept for traceability; the owner approved the stated recommendations on 13 December 2026.

| ID | Question | Result | Decision ID |
|---|---|---|---|
| OC-1 | Which permission gates `invoice-release` | APPROVED: `plans:read` + `plans:reconcile` | D-22 |
| OC-2 | All-or-nothing or partial release | APPROVED: all-or-nothing, 409 with per-item reasons | D-23 |
| OC-3 | Manual invoices with no owner | APPROVED: clinic administrators alone reconcile them | D-24 |
| OC-4 | Duplicate-visit sources | APPROVED: `invoices.appointment_id` only | D-25 |
| OC-5 | Refund-failure recovery | WITHDRAWN by D-21 | – |
| OC-6 | Explicit Prisma options for cancel | DECIDED — IMPLEMENTATION VALUES SUBJECT TO G-9 VALIDATION (D-26): options used on the cancel transaction only; 5 s / 20 s are candidates; G-9 validates values | D-26 |
| OC-7 | Plan-side guard for linked items | APPROVED: verify first, implement only if missing, in the cancellation increment | D-27 |
| OC-8 | Cancellation hook | DECIDED – Option A (13 December 2026): retained as an additive, atomic part of cancellation; existing cancellation calculations unchanged; eligible unpaid items released; partially paid or flagged-payment invoices keep their links; lock timeout subject to testing; no refund automation (section 11.7) | – |

## 19. Acceptance Criteria

1. An eligible completed item is invoiced once; the invoice equals the server calculation; the plan shows it.
2. Subsets and several batches at different rates work and reconcile; remaining items stay eligible.
3. Concurrent or repeated requests never create two invoices for one item or a duplicate number; a retry with the same key returns the original invoice.
4. A failure at any step leaves no invoice, number, link, balance or audit change.
5. Cancelling an unpaid, never-refunded invoice releases its items atomically and audits it; partially paid and refunded invoices keep their links, including a refunded invoice that is later cancelled (D-29), and are released only by the explicit action of section 11.6; nothing financial or audit is deleted.
6. Cross-clinic access returns 404 and writes nothing; the permission matrix and negative tests hold.
7. No tax default; zero-total and empty selections are rejected.
8. Existing manual invoices are untouched; reconciliation links them without money change; duplicate-visit warnings work.
9. Normal rollback refuses while links or keys exist and never archives or destroys them; exceptional recovery is a separate DBA runbook.
10. Existing billing, ledger, treatment-plan and tenant-isolation suites pass unchanged; database tests pass on a disposable database; the browser flow passes on the disposable stack.
11. PFSR rows H3 and F1 are updated only with the evidence obtained.
12. Cancelling a plan that has linked items returns 409 and changes nothing; no automatic unlinking or deletion.
13. Each of the nine validation gates G-1 to G-9 (section 21) passes with recorded evidence before its applicable increment is accepted, and all pass before the feature is declared complete (D-31).
14. Existing refund functionality is unchanged (D-21): refund processing, refund rows, balances and flagged-payment recording match the characterisation run byte for byte, and a refund never changes a plan-item link. Cancellation release or hold (retained, OC-8 Option A) and explicit release each commit or roll back with their audit row; a repeated request then succeeds once (reassessed D-15).
15. `plans:reconcile` is held only by clinic administrators and, for their own plans, dentists; receptionists, assistants and super administrators get 403 on both new endpoints (D-16, D-19).
16. Reconciliation warns on a duplicate visit and proceeds only with explicit acknowledgement, which is audited and never bypasses other controls (D-17).
17. Neither reconciliation nor invoice release writes any invoice, payment, balance, counter or total; no flagged-payment invoice is ever released (D-18).
18. Under OC-8 Option A, cancellation passes the G-9 timeout validation with recorded evidence before the five-second timeout is relied on (D-20); the refund half is deferred (D-21). Acceptance criterion 5 stands, as corrected by D-29.
19. `invoice-release` is gated by `plans:read` + `plans:reconcile` (D-22) and is all-or-nothing (D-23); a mixed selection writes nothing.
20. Manual invoices with no owner are reconcilable by clinic administrators only (D-24); the duplicate-visit check counts `invoices.appointment_id` only (D-25).
21. Only the cancel transaction receives explicit Prisma options (D-26), and their values are those validated at G-9 and, if different from the candidates, approved by the owner; the plan-side guard is verified before it is added (D-27).
22. Reconciliation accepts only accepted, in-progress and completed plans; draft, presented and cancelled plans return 409 `plan_not_reconcilable` (D-33; T-45).
23. A cancelled invoice, an invoice with status `refunded` and an invoice with any refund record are refused with 409 (`invoice_refunded` for the refund cases) and nothing is written (D-38; T-46).
24. A repeated link returns 409 `already_linked` with no write and no audit row (D-35; T-47).
25. The link response and audit row carry the structured `discrepancies` array of section 12.5, and discrepancies never block (D-32; T-48).
26. Another dentist's plan is 403 `not_plan_owner`; an out-of-scope invoice is 404 with no invoice information (D-34; T-49).
27. The link-versus-cancellation race (T-50) shows no deadlock, hang or inconsistent state in 200 iterations with both orderings observed; this is supporting evidence, not a gate.

## 20. Implementation Sequence (each step needs approval) [P]

1. Pre-implementation validation experiments G-2 to G-4 (section 21) were performed on 13 December 2026 as a scratch spike (section 21.1); design approval is recorded in DE-R01-APR-001 v1.0 and section 18. Separate explicit implementation authorisation is still required, and each step below needs its own approval.
2. Characterisation test of the manual invoice path; extract `createInvoiceInTx` with no behaviour change.
3. Permission and enforcement change with the matrix tests.
4. Migration, Prisma model and rollback guard on a disposable database, including rehearsal.
5. Invoicing service, endpoint, idempotency, reconciliation and release helper with unit tests (the D-14 resolution and explicit-release endpoints are excluded).
6. Database-backed tests T-12 to T-23, including the concurrency and lock-order suite.
7. Frontend dialog and tests; browser verification.
8. PFSR and documentation update.

### 20.1 Step 5 sequence (version 1.7) [P]

Each increment needs its own explicit authorisation; none is granted by this document.

1. **Baseline:** a clean, reproducible Git baseline for the Step 3 and Step 4 work (exact-blob staging of the schema file; WebhookInbox and unrelated entries excluded).
2. **5A, permission and cancellation release (OC-8 Option A):** introduce `plans:reconcile` (D-28: permission union, `CLINICAL_PERMISSIONS`, dentist and clinic-administrator grants, web mirror and parity test, guard matrix); the billing-side release helper; the additive `cancelInvoice` hook with the refunded-invoice hold (D-29); the `55P03` to 409 mapping on the cancellation path only (D-30); the cancel lock timeout and explicit transaction options with G-9-validated values (D-26); the plan-side guard check (D-27, existing guards expected). Tests: T-18, T-27 (guard matrix), T-28, T-29, T-34 (cancel hold cases), T-36, T-38 to T-41, X-09. **Refund processing is not touched (D-21).** Gates: G-6, G-9 and the applicable part of G-8 before 5A is accepted. Requires a separate implementation authorisation.
3. **5C, `invoice-release` endpoint:** on the 5A helper and permission; tests T-27 (route matrix), T-31, T-34, T-35, T-37, T-42 (release part), T-44. Decisions D-22, D-23, D-29 and the F-11 scope rule apply; gates G-1 (release races) and G-8 before 5C is accepted; requires a separate implementation authorisation.
4. **5B, reconciliation (after 5C, sequence unchanged and confirmed by the owner, P1):** the link endpoint using `plans:reconcile` from 5A, duplicate-visit acknowledgement; backend only (D-36); tests T-27 (route matrix), T-30, T-32, T-33, T-42 (link part), T-43, T-45 to T-49 and the T-50 race. Decisions D-24, D-25 and D-32 to D-35 and D-38 apply; D-37 (plan-view flag) is deferred; gate G-8 before 5B is accepted; T-50 is supporting evidence, not a gate; requires a separate implementation authorisation.
5. Full database suites, browser verification, PFSR and documentation update.

## 21. Mandatory Validation Gates

**Gate status and purpose (D-31).** The nine gates are acceptance gates for their increments. They are **not** prerequisites to beginning implementation: each must pass, with the evidence recorded, before its increment is accepted or the feature is declared complete. Gates G-2 to G-4 were exercised on 13 December 2026 in a scratch spike on a disposable PostgreSQL 18.6 cluster (section 21.1); **G-1 and G-5 to G-9 have not been run** and need the implementation. The spike used scratch tables, throwaway databases and a scratch copy of the schema outside the repository; it exercised no application code.

| Gate | Applicable increment | Must pass before |
|---|---|---|
| G-1 | Step 4 (plan invoicing), 5A, 5C | Acceptance of those increments; for Step 4, before the feature is declared complete |
| G-2 to G-4 | Step 3 (schema and migration) | Already exercised in part (21.1); remaining parts before the feature is declared complete |
| G-5, G-7 | Step 4 | Before the feature is declared complete (Step 4 is already accepted on its own evidence; this does not reopen it) |
| G-6 | 5A | Acceptance of 5A |
| G-8 | Step 4, 5A (guard), 5C, 5B | Acceptance of each increment |
| G-9 | 5A | Acceptance of 5A |

| Gate | Requirement | Tests | Pass criteria | Can run before implementation | Status |
|---|---|---|---|---|---|
| G-1 | Runtime transaction and lock-order concurrency | T-13, T-14, X-01, X-05 to X-11 | Repeated runs (proposed 200 iterations per race) with no deadlock, hang or inconsistent balance; lock timeout and `40P01` return 409 with full rollback; the D-10 five-second timeout is validated, including its interaction with Prisma transaction timeouts and the HTTP error mapping (owner decision of 13 December 2026) | No (needs the implementation) | NOT RUN |
| G-2 | PostgreSQL 18.6 patient, clinic and plan cascade deletion | T-19 | Patient, clinic and plan deletions succeed with links present; direct deletion of a linked invoice line is rejected | **Yes**, as a scratch-table experiment | **PASSED** (scratch spike, 21.1) |
| G-3 | Foreign-key enforcement and cascade-order control | T-19 | Violation raised for a direct delete of a linked line; a control run with an immediate key shows whether the cascade-order hazard in section 6.2 really exists; if it does not, D-11 is re-decided | **Yes**, same experiment | **PARTIAL** (21.1): enforcement confirmed for both key forms; the hazard was NOT reproduced in a single-connection, small-data spike, so D-11 is re-decided |
| G-4 | Prisma schema and migration drift | T-22 | `prisma validate` clean; migration chain plus the new migration compared to the schema reports no drift beyond the committed baseline; no unintended migration is generated | **Yes**, on a scratch copy of the schema outside the repository | **PARTIAL** (21.1): validate clean and no added drift for the immediate key and plain unique indexes; `prisma db pull` and `migrate dev` behaviour not tested |
| G-5 | Idempotency and lost-response retry | T-17, X-01 to X-04, X-13, X-14 | Identical replay returns the original invoice; changed request 409; no second invoice or number | No | NOT RUN |
| G-6 | Cancellation, partial-payment and refund integrity | T-18, T-26, X-07 to X-10 | Every row of section 11.2 matches the characterised ledger balances; release only under the D-05 rule | No | NOT RUN |
| G-7 | Appointment uniqueness under concurrent requests | T-21, X-06, X-15 | One invoice per appointment; violations roll back fully and return 409 | No | NOT RUN |
| G-8 | Permission, ownership and cross-clinic negatives | T-05, T-06, T-15, T-20, T-25 | Role matrix of section 14.1 holds for every role; dentist own-plan rule; other-clinic ids 404; nothing written on rejection | No | NOT RUN |
| G-9 | Cancellation lock-timeout validation (D-20, narrowed by D-21; D-26 options; applies under OC-8 Option A) | T-28, T-29, T-36, T-37, T-38, T-40, T-41 | Payment, refund and cancel balances unchanged against the characterisation run; a lock wait beyond five seconds fails cleanly with 409 on the cancel route, with the `55P03` mapping on the cancellation path only (D-30); Prisma transaction timeout does not fire first (or the explicit cancel options of D-26 are set and validated); no partial writes; existing refund behaviour unchanged; existing suites pass unchanged; the 5 s / 20 s candidates of D-26 are confirmed or replaced on the evidence, and any failure or behaviour change is reported to the owner before the values are relied on (no silent substitution) | Partly: the timeout experiments can run on a scratch database before implementation | NOT RUN |

### 21.1 G-2 to G-4 scratch spike: evidence (13 December 2026)

Scope: database and Prisma behaviour only. No application code ran, no repository file was changed, and nothing was applied to a persistent database. The scratch evidence is held outside the repository and is not durable (see "Evidence location").

**Environment.**

| Item | Value |
|---|---|
| Server | PostgreSQL 18.6 on x86_64-windows, compiled by msvc-19.44.35228, 64-bit |
| Endpoint | The repository's disposable cluster, 127.0.0.1 port 55432 only (the system service on 5432 was not touched) |
| Databases | Eight throwaway databases named `disposable_r01_spike_*`, all dropped; the cluster was stopped afterwards (port 55432 confirmed closed) |
| Schema source | A scratch copy of `database/` (schema and migration chain) outside the repository; the repository's 10 migrations were applied to a throwaway database with `prisma migrate deploy`, giving 42 tables and 10 finished migrations |
| Tooling | Prisma 5.22.0 (`validate`, `migrate deploy`, `migrate diff`); `psql` 18 |
| Variants tested | A: deferrable initially deferred key, plain unique index. B: immediate `NO ACTION` key (the control), plain unique index. C: deferrable key, partial unique index. D: baseline with no link column. E: `ON DELETE SET NULL` key |

**G-2 and G-3 results on the real schema** (every scenario in one explicit transaction; a failed scenario was followed by a row count proving nothing was removed):

| Scenario | A deferrable | B immediate (control) | C deferrable, partial index | D baseline | E SET NULL |
|---|---|---|---|---|---|
| R1 Delete a patient with linked items | OK | OK | OK | OK | OK |
| R2 Delete a clinic with linked items | OK | OK | OK | OK | OK |
| R3 Delete a plan with linked items | OK | OK | OK | OK | OK |
| R4 Delete an invoice whose line is linked | Rejected **at COMMIT** | Rejected **at the statement** | Rejected at COMMIT | n/a | Allowed; the link was silently set to NULL |
| R5 Delete a linked invoice line directly | Rejected at COMMIT | Rejected at the statement | Rejected at COMMIT | n/a | Allowed; link silently nulled |
| R6 Unlink first, then delete the invoice | OK | OK | OK | n/a | OK |
| R7 Delete two clinics in one statement | OK | OK | OK | OK | OK |

**G-2 (cascade deletion with links present): PASSED.** Patient, clinic and plan deletions succeeded in every variant, and direct deletion of a linked line was rejected in A, B and C.

**G-3 (commit-time enforcement and the control): PARTIAL.**

- Confirmed: with the deferrable key the violation is raised at COMMIT, not at the statement (variants A and C); the immediate key raises it at the statement (B).
- **The cascade-order hazard of section 6.2 was NOT demonstrated.** The immediate `NO ACTION` control (B) completed patient, clinic and plan cascades without error on the real schema. A separate mirror of the table relationships was run with eight foreign-key variants (four actions, each with the invoice branch and the plan branch declared in both orders) and three further layouts in which the link key was created first, in the middle and last. Every cascade scenario (patient, clinic, two clinics, patient then clinic in one transaction) succeeded. The firing order of the cascade triggers on `patients` differed between the two declaration orders (invoices first in one, plans first in the other), so both branch orders were exercised.
- Limits: one connection, sequential, small data; the reason the control did not fail was not investigated; no concurrent load.
- `ON DELETE SET NULL` (E) is not acceptable as a fallback: deleting an invoice or line silently releases the link with no audit.

**G-4 (Prisma drift): PARTIAL.**

| Check | Result |
|---|---|
| `prisma validate` on a scratch schema with the proposed fields, relation and idempotency unique | Valid |
| Repository migration chain applied to PostgreSQL 18.6 and compared to the repository schema | A pre-existing drift of about 1,000 lines. After normalising line endings and trailing whitespace it is identical to the committed `drift.evidence.sql` (40,001 against 40,003 bytes before normalising), so the committed evidence reproduces |
| Variant A (deferrable) or B (immediate) compared to the proposed schema | **No additional drift lines** against that baseline: Prisma neither sees nor reports deferrability |
| Variant C (partial unique index) compared to the proposed schema | One additional drift line (Prisma would recreate a plain unique index): a partial index is drift-visible; a plain unique index is not |
| Variant E (SET NULL) and a schema declaring `onDelete: Cascade` compared to the key as created | The mismatch is detected: Prisma sees the delete action but not deferrability |
| Chain plus the spike migration (variant A) compared to the proposed schema | Output identical to the baseline drift: the new migration adds no drift of its own |

Not tested: introspection (`prisma db pull`) and `migrate dev` behaviour, and how the Prisma Client reports a key violation. Under the version 1.5 recommendation there is no deferrability to lose, but the introspection check is still not evidenced, so G-4 is not described as passed.

**D-11 recommendation as recorded after the spike (since approved as D-11 in DE-R01-APR-001 v1.0; retained as evidence).** Use an immediate `ON DELETE NO ACTION ON UPDATE NO ACTION` foreign key and plain unique indexes, and remove the proposed deferrable constraint and the partial unique indexes. Reason: the scratch spike did not reproduce the expected cascade-order hazard, while immediate constraints successfully enforced the tested deletion restrictions (direct deletion of a linked line was rejected at the statement, and patient, clinic and plan cascades succeeded). The key is expressible in the Prisma schema (`onDelete: NoAction`), the violation surfaces at the statement rather than at COMMIT, and the spike showed no drift for this form. **Limits:** single connection, sequential scenarios, small data, no concurrent load; the reason the control did not fail was not investigated; PostgreSQL treating NULLs as distinct in a plain unique index is documented behaviour and was not separately exercised. G-3 and G-4 are PARTIAL and are not described as passed. If the owner prefers the deferrable key, it needs a documented drift exception and a test that fails if deferrability is lost. This version of the specification applies the recommendation in sections 6.1 and 6.2, pending the owner's approval of D-11.

**Evidence location.** Scripts, raw outputs and result tables are in the session scratch folder `C:\Users\ravin\AppData\Local\Temp\claude\5765a9eb4f12394a\bfb2b3a5-e293-4626-8ed3-9a7c8759e2b1\scratchpad\spike_r01` (files `mirror_ddl.sql`, `mirror_raw_output.txt`, `mirror_results.csv`, `real_raw_output.txt`, `real_results.csv`, `migration_variant_A.sql` to `migration_variant_E.sql`, `prisma_drift_output.txt`, `from_migrations_baseline.txt`, `from_migrations_variantA.txt`, `drift_delta.py`). That folder is temporary and outside the repository. Copying it into the repository is a separate decision for the owner.

Validation otherwise performed in this review is source inspection of the cancellation, refund, flagged-payment, plan-status and lock paths cited in sections 7.5, 11 and 14.4. None of that is runtime evidence.

### 21.2 Step 5B supporting evidence (not a gate)

T-50 (link versus cancellation race, 200 iterations) is run with Step 5B as supporting evidence for the lock-order claim of section 7.5. It is **not** a new acceptance gate and does not change D-31: G-1 remains an acceptance gate for Step 4, 5A and 5C only, and G-8 remains the gate for Step 5B. A failure of T-50 is reported to the owner as a defect to fix before Step 5B is accepted, in the same way as any failed test.

## 22. Separate Work Items (not part of R-01)

| ID | Item | Evidence | Note |
|---|---|---|---|
| WI-BILL-AUD-01 | `cancelInvoice` writes no invoice-level audit event. Add an append-only audit row for each invoice cancellation (actor, invoice, status before, paid and balance amounts) | `billing-ledger.service.ts:299-308` shows no audit write [V] | A billing change in its own work package, with its own tests and approval. R-01 writes plan-side audit rows only (section 11.3) and does not expand into this. Registered in `docs/PROJECT_FEATURE_STATUS.md` (section 4F, registered work items table) on 13 December 2026 with status **Identified – Not Authorised**; it is not a feature and is not counted in the feature totals |

### 22.1 Deferred scope within R-01

| Decision | Deferred item | Note |
|---|---|---|
| D-36 | Reconciliation frontend (plan card and invoice dialog controls for linking) | Step 5B is backend only; to be scoped and approved separately |
| D-37 | Plan-view reconciliation flag of section 12.3 (completed, unlinked items whose appointment has a non-cancelled invoice) | The duplicate-visit warning at the link endpoint (D-17) is not deferred |

## 23. Approval Status

| Item | Status |
|---|---|
| This specification | APPROVED DESIGN BASELINE (version 1.6; baseline approved in DE-R01-APR-001 v1.0 and by the owner decision of 13 December 2026). Not authority to implement |
| Version 1.8 | **APPROVED by the owner on 13 December 2026** together with DE-R01-APR-002 v0.2. Supersedes the unapproved draft 1.7 (file preserved). Version 1.6 is preserved unchanged. Approval covers the design documents only and is not authority to implement. Amendment record: DE-R01-APR-002 v0.2 APPROVED (v0.1 preserved) |
| Version 1.9 (this document) | **APPROVED by the Project Owner on 14 December 2026.** Amendment record DE-R01-APR-002 v0.3 is APPROVED. Version 1.8 and all earlier versions are preserved unchanged. Not authority to implement |
| Decisions D-32 to D-38 | Owner-approved in principle on 13 December 2026 (P2 to P8); **formally approved individually by the Project Owner on 14 December 2026** with v1.9 and APR-002 v0.3. P1 (5C before 5B) confirms section 20.1 and needs no new decision ID. Not approval to implement |
| Decisions D-15 to D-31 | Owner decisions of 13 December 2026, approved with this version; D-22 to D-27 approve OC-1, OC-2, OC-3, OC-4, OC-6, OC-7 (D-26 values subject to G-9); D-28 to D-31 decide the final design review items F-1, F-2, F-3, F-5; OC-8 decided (Option A); D-29 final interpretation approved. Not approval to implement |
| Clarifications OC-1 to OC-8 | All answered, decided or withdrawn (OC-5). None open |
| Decisions D-01 to D-14 | D-01 to D-09, D-11, D-12, D-13 APPROVED (D-05 with the clarified wording); D-10 PROVISIONAL; D-14 PENDING OWNER APPROVAL as a separate work item. Not approval to implement |
| Validation gates G-1 to G-9 | Acceptance gates per increment (D-31). G-2 passed, G-3 and G-4 partial (scratch spike, section 21.1); G-1 and G-5 to G-9 not run |
| Implementation authorisation | NOT GRANTED. Preparation of the R-01 implementation plan is authorised (13 December 2026); application code, Prisma schema, migration creation or execution, persistent database changes and production operations need a separate explicit authorisation |
| Schema and migration | Not created; DBA approval required |
| Production readiness | NO-GO |

End of Document.
