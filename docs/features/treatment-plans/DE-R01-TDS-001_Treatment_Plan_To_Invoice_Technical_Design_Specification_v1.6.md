# DENTALEase
# Treatment Plan to Invoice Integration – Technical Design Specification

**Document ID:** DE-R01-TDS-001
**Version:** 1.6 – Approved design baseline (status and wording synchronised with the owner decisions of 13 December 2026; D-14 pending)
**Date:** 13 December 2026
**Status:** APPROVED DESIGN BASELINE (DE-R01-APR-001 v1.0 and owner decision of 13 December 2026); D-14 PENDING; IMPLEMENTATION NOT AUTHORISED
**Classification:** Internal – Project Governance Document
**Roadmap item:** R-01 (DE-PRODUCT-ROADMAP-001), implements TD-01 of DE-P1-TDS-001 v1.2
**Implementation authorisation:** NOT GRANTED (preparation of the implementation plan is authorised; code, schema, migration, persistent database and production operations need a separate explicit authorisation)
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

Nothing here is approved. No code, schema or migration has been changed.

## 2. Governance

| Tag | Meaning |
|---|---|
| **[V]** | Verified in source on 13 December 2026, reference given |
| **[P]** | Proposed in this document, not approved |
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
| Plan operations (create item, change status, complete, remove) | plan only; item updates in the same transaction | `treatments.service.ts:86-95` and callers |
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
| Refund on a cancelled invoice, **new release step** | invoice, plan, items (no patient) | yes | proposed |
| Cancel invoice, **new release step** | invoice, patient, plan, items | yes | `billing-ledger.service.ts:299-308` plus proposal |
| Plan invoicing (new) | patient, plan, items, counter | yes | proposed |
| Reconciliation link (new) | invoice, plan, item | yes | proposed |
| Plan item create, update, remove, complete, cancel (new link check reads the column only) | plan, item | yes | `treatments.service.ts:86-95, 252-342` [V] |
| Plan status change | plan, item | yes | `treatments.service.ts:220-250` [V] |
| Appointment booking and EHR visit | single-statement patient update, no other lock | yes | `appointments.service.ts:196`; `ehr.service.ts:154` [V] |
| Razorpay webhook processing | calls payment and refund paths above | yes | `billing-ledger.service.ts` [V] |
| Future P1 inbox settlement (not implemented) | invoice, patient (payment path) | yes, if it keeps that path | P1 design v3 |

Each new path touches an earlier lock only before later ones; no path takes plan before patient, or items before plan, or any lock before an invoice. The proof is by inspection of source and is **NOT VERIFIED at runtime** until T-14 passes against a disposable database. Adding any later transaction path that locks out of order breaks this guarantee; the order must be documented at each lock site.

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
| 3 | Fully paid cancel (status paid) | **rejected, 400 (existing)** | unchanged | none | unchanged. Path to release: full refund (row 5), then cancel the refunded invoice (row 6) |
| 4 | Partial refund of a paid invoice (0 < r < p) | paid to partially paid | increases by r | negative payment row | Stay linked |
| 5 | Full refund (r brings p to 0) | to refunded, B = T | increases by the refund | negative payment row | Stay linked |
| 6 | Cancel a refunded invoice (p = 0, **no flagged-payment row of any kind** on the invoice) | refunded to cancelled | decreases by B (= T) | no new payment rows; `items_released` audit | **Released** |
| 7 | Refund arrives on a cancelled invoice holding items (row 2) and p reaches 0 with **no flagged-payment row of any kind** | stays cancelled | unchanged | negative payment row; `items_released` audit, reason `refund_completed_on_cancelled_invoice` | **Released** in the refund transaction. If any flagged-payment row exists the items stay linked (rows 2a, 2b) |
| 8 | Refund on a cancelled invoice leaving p > 0 | stays cancelled | unchanged | negative payment row | Stay linked |
| 9 | Re-invoicing of released items | new invoice (new number) | increases by the new total | `items_invoiced` audit referencing the new invoice | Linked to the new lines; the old cancelled invoice and its lines are untouched |

Release rule in one sentence: **items are released automatically only when the invoice is cancelled, or a refund on a cancelled invoice is applied, and the paid amount is zero and no flagged-payment row of any kind exists on the invoice (D-05); in every other case they stay linked, and a flagged payment never causes an automatic release, whether it is unresolved or resolved.** A flagged payment is one whose gateway response carries `reconciliation.required = true` (`billing-ledger.service.ts:48-49`); money was received but not applied to the invoice, so an obligation to the payer exists. **NOT VERIFIED:** no resolution marker or workflow for a flagged payment was found in the billing code inspected; section 11.4 therefore proposes one, and until it exists such items stay linked. Rows 4 and 5 deliberately keep the link: a refund returns money, it does not say the treatment was not delivered. Re-billing after a refund is a deliberate act: cancel the refunded invoice (row 6).

### 11.3 Consistency guarantees

- **Outstanding balances.** The release step reads and writes no money. Cancel, payment and refund keep their existing balance arithmetic byte for byte; test T-18 asserts the patient balance after every row above equals the existing behaviour captured by a characterisation run before the change.
- **Payment history.** No payment row is created, edited or removed by release. Rows 4, 5, 7 and 8 create refund rows through the existing ledger code only.
- **Audit.** Every release and every hold writes an append-only row on the plan (event, invoice id and number, item ids, reason, actor or "system refund"). `audit_logs` is append-only by database rules (`audit_no_update`, `audit_no_delete`, init migration lines 1165-1166); a table owner could drop those rules, so this is protection against application bugs, not against a privileged operator. The plan `history` endpoint already reads these rows, so an item's sequence of invoices stays visible after release and re-invoicing.
- **Known gap, not changed here:** `cancelInvoice` writes no audit row of its own (verified at `billing-ledger.service.ts:299-308`). The plan-side rows above cover item effects only. An invoice-level cancellation audit is a separate billing change (listed under risks).
- **Webhook-originated refunds** go through the same refund transaction, so release (row 7) happens under the same invoice lock whether triggered by staff or by Razorpay.
- Plan side: a linked item cannot be cancelled or removed (409 naming the invoice); a completed item cannot be removed (existing). Cancelling a plan that has linked items returns 409 (section 14.4, D-13).
- **No manual unlink exists in v1.** A wrong link is corrected by cancelling the invoice it points to.

### 11.4 Flagged-payment resolution and explicit release [P, D-05, D-14]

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

## 12. Existing Manual Invoices and Reconciliation [P, D-07]

**Preservation.** Nothing in the migration or the endpoints reads, rewrites or reassigns an existing invoice. All manual and appointment-linked invoices keep their current shape. Existing completed plan items therefore start unlinked and look billable, even when staff have already billed them by hand.

**No automatic backfill.** A manual invoice line carries only free text; matching it to a plan item by description, tooth and price is unreliable and could link wrongly, so none is attempted.

### 12.1 Reconciliation operation

`POST /v1/treatments/:id/items/:itemId/link-invoice-line`, body `{ invoiceItemId, reason }`. It records that a completed item was already billed on an existing invoice line. It writes the link and one audit row and **changes no money**.

### 12.2 Verified controls

| Control | Rule | Enforced by | Test |
|---|---|---|---|
| Authentication | Valid JWT; the tenant guard compares the token's clinic with the request's clinic | existing guards | T-06 |
| Role | `plans:read` and `plans:invoice` (dentist, receptionist, clinic admin); assistant and super admin 403 | permission guard | T-06 |
| Ownership | A dentist may reconcile only lines of invoices they own (existing owner scope) and only plans permitted by D-09; otherwise 404 | service, existing `invoiceOwnerScope` | T-20 |
| Clinic consistency | Plan, item, invoice line and invoice must all belong to the path clinic; any other clinic's id returns 404, never 403 | clinic-scoped queries | T-15 |
| Patient consistency | The invoice's patient must equal the plan's patient; another patient in the same clinic returns 400 `invoice_patient_mismatch` | service | T-20 |
| Line and item consistency | Item must be `completed` and unlinked; the line must be unlinked; the invoice status must be draft, sent, partially paid, paid or overdue (not cancelled, not refunded). Differences in description, tooth number, quantity or price are **reported** in the response and the audit row as `discrepancies` but do not block, because manual lines are free text | service | T-20 |
| One-to-one limit | One line links to one item. A manual line covering several items cannot be linked to all of them; staff link it to one and record the rest in the reason, or invoice the rest. Multi-item linking is out of scope (D-12) | unique index | T-19, T-20 |
| Duplicate-link prevention | Unique index on `invoice_item_id` plus a conditional update (`WHERE invoice_item_id IS NULL`); two concurrent links to one line yield one success and one 409 | database | T-19, T-20 |
| Mandatory reason | `reason` required, 10 to 500 characters after trimming; otherwise 400 | DTO | T-04, T-20 |
| Race with cancellation | The invoice row is locked first; if cancellation commits first the link request sees "cancelled" and returns 409; if the link commits first the later cancellation releases it under the normal rule | lock order invoice, plan, item | T-14, T-20 |
| Audit | Row `item_linked_to_existing_invoice`: actor, invoice id and number, line id, item id, reason, discrepancies, timestamp. Append-only by database rules (section 11.3) | service | T-20 |
| Money | No write to invoices, payments, counters or the patient row | design | T-20 |

### 12.3 Further duplicate-billing protection

- Duplicate-visit check at invoicing (section 13): if the selected items' completion appointment already has an invoice, the request is refused with 409 `possible_duplicate_billing` until repeated with `acknowledgeExistingInvoice: true`; the acknowledgement is recorded in the audit row.
- The plan view flags completed, unlinked items whose completion appointment has a non-cancelled invoice.
- Residual risk: items never tied to an appointment, or billed by hand without an appointment link, cannot be detected automatically. Before enabling the feature for a clinic with billing history, staff reconcile completed items; this is an operational step recorded under risks.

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
| Permission | `plans:read` and `plans:invoice` | `plans:read` | `plans:read` and `plans:invoice` |
| Clinic scope | Plan, patient, items, lines, counter all clinic-scoped; other clinic's ids 404 | Plan clinic-scoped; 404 otherwise | Plan, item, invoice, line all clinic-scoped; 404 otherwise |
| Ownership | Invoice owned by the plan's dentist; a dentist may invoice only plans where `plan.dentist_id` equals their own user id, otherwise 403 `not_plan_owner` (D-09) | Dentists see invoice amounts only for invoices they own; invoice number and status are visible to all plan readers | A dentist may reconcile only items of their own plans and lines of invoices they own (D-09); receptionists and clinic admins are not restricted by plan owner |
| Validation | `itemIds` 1 to 50 UUIDs, unique; `taxPercent` required, 0 to 28, at most two decimals; optional `discountPercent` 0 to 100, `dueDate`, `notes`, `acknowledgeExistingInvoice`; header `Idempotency-Key` required, 8 to 128 characters; unknown fields rejected | `:id` UUID | `invoiceItemId` UUID; `reason` required, 10 to 500 characters trimmed; unknown fields rejected |
| Audit | `items_invoiced` per plan (invoice, item-to-line pairs, totals, key, acknowledgement, actor) | none (read-only) | `item_linked_to_existing_invoice` (actor, invoice, line, item, reason, discrepancies) |
| Success | 201 new invoice summary; 200 replay of the same key and request | 200 | 200 |
| Errors | 400 validation, zero total; 403; 404; 409 for plan not billable, item not completed or already invoiced, duplicate-billing warning, key reuse or conflict, appointment conflict, lock timeout or deadlock | 403, 404 | 400 patient mismatch or reason; 403; 404; 409 line or item already linked, invoice cancelled or refunded, item not completed |

The existing `GET /v1/treatments/:id` item payloads gain `invoiceId`, `invoiceNumber` and `invoiceStatus`.

**Role matrix (all three endpoints are tested for every role):**

| Role | POST invoice | GET invoices | POST link |
|---|---|---|---|
| dentist | 201 for own plans, 403 `not_plan_owner` otherwise (D-09) | 200 (amounts for own invoices) | 200 for own plans and own invoices; 403 otherwise (D-09) |
| receptionist | 201 | 200 | 200 |
| clinic_admin | 201 | 200 | 200 |
| super_admin | 403 | 403 | 403 |
| assistant | 403 | 403 | 403 |
| any role from another clinic | 404 | 404 | 404 |
| unauthenticated | 401 | 401 | 401 |

### 14.2 Service structure

- Extract the post-validation body of `BillingService.create` into `createInvoiceInTx(tx, clinicId, input)`, shared by the manual and plan paths. The public `create` keeps its signature and behaviour.
- New `TreatmentInvoicingService` in the treatments module owns eligibility, snapshot lines, linking, reconciliation and release helpers. `BillingLedgerService.cancelInvoice` calls a small release helper after its existing patient update.

### 14.3 Frontend

- Plan card: completed unlinked items are selectable; linked items show the invoice number as a link and status; "payment held" and "invoice cancelled" states are shown; planned and cancelled items are not selectable. The action appears only for users holding the permission.
- Invoice dialog: selected items with snapshot prices, **GST selection starting blank** (no 18 percent default, 0 percent valid), optional discount with the per-batch note, due date, notes. Estimate is labelled as an estimate; the server total is authoritative after creation.
- Submission: confirm disables while pending; one idempotency key per dialog open; a replay shows the original invoice; 409 shows item reasons or the duplicate-billing warning with an explicit acknowledgement control; 400 shows the message; the plan refetches after success or conflict.
- After a batch, the dialog offers "invoice remaining items", and the plan shows total completed versus total invoiced.

### 14.4 Plan cancellation with linked items [P, D-13]

`PATCH /v1/treatments/:id/status` to `cancelled` (existing endpoint, `plans:write`, existing reason rule for accepted plans) gains one check inside its existing transaction, after the plan lock: if any item of the plan has a non-null `invoice_item_id`, the request returns **HTTP 409** `plan_has_invoiced_items`, lists the invoice numbers, and **changes nothing**. There is no automatic unlinking, no deletion and no cascade to invoices. The plan can be cancelled only after those invoices have been cancelled and their items released under section 11; items held for payment keep the plan uncancellable until the money is resolved.

Concurrency: plan invoicing holds the plan lock until commit, and the status change takes the same plan lock, so either the cancellation commits first (invoicing then returns 409 because the plan is cancelled) or invoicing commits first (cancellation then sees the links and returns 409). Lock order is unchanged (plan, then items). Test T-25 covers both orders.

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
| T-18 | Cancellation: unpaid releases and audits; partially paid keeps links; refunded keeps links; multi-invoice plan releases only its own items; a cancelled-then-re-invoiced item links once |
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
| X-09 | Full refund then cancel, with and without concurrent webhook refund | Release happens once; audit rows once |
| X-10 | Partial refund on a paid invoice racing with a second refund | Existing refund-exceeds-paid rule; items stay linked |
| X-11 | Lock timeout (a held lock beyond the configured timeout) and an induced deadlock (`40P01`) | 409 `retry_later` with a retry hint; transaction fully rolled back; same key retried succeeds exactly once |
| X-12 | Failure injected after number allocation, after invoice insert, after linking, after balance update, after audit | Complete rollback in each case: no invoice, number, link, balance change or audit row; the key is not stored |
| X-13 | Client loses the response after commit, then retries with the same key | 200 replay of the original invoice |
| X-14 | Retry with a new key after a committed invoice | 409 naming the existing invoice; no second invoice |
| X-15 | Unique-violation injection for appointment and for key | 409 with full rollback (section 13.3) |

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

## 18. Decision Register [W]

Status legend: **APPROVED** records an explicit owner approval; **PROVISIONAL** means a value subject to testing; **PENDING OWNER APPROVAL** means not yet approved. Statuses in this version reflect the consolidated owner decision of 13 December 2026 and DE-R01-APR-001 v1.0. Recommendations are not owner approvals. Nothing here authorises implementation.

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

D-11 is approved (DE-R01-APR-001 v1.0) and is not reopened. The deferrable-key and `SET NULL` alternatives recorded in version 1.5 are retained only as history.

## 19. Acceptance Criteria

1. An eligible completed item is invoiced once; the invoice equals the server calculation; the plan shows it.
2. Subsets and several batches at different rates work and reconcile; remaining items stay eligible.
3. Concurrent or repeated requests never create two invoices for one item or a duplicate number; a retry with the same key returns the original invoice.
4. A failure at any step leaves no invoice, number, link, balance or audit change.
5. Cancelling an unpaid invoice releases its items atomically and audits it; partially paid and refunded invoices keep links; nothing financial or audit is deleted.
6. Cross-clinic access returns 404 and writes nothing; the permission matrix and negative tests hold.
7. No tax default; zero-total and empty selections are rejected.
8. Existing manual invoices are untouched; reconciliation links them without money change; duplicate-visit warnings work.
9. Normal rollback refuses while links or keys exist and never archives or destroys them; exceptional recovery is a separate DBA runbook.
10. Existing billing, ledger, treatment-plan and tenant-isolation suites pass unchanged; database tests pass on a disposable database; the browser flow passes on the disposable stack.
11. PFSR rows H3 and F1 are updated only with the evidence obtained.
12. Cancelling a plan that has linked items returns 409 and changes nothing; no automatic unlinking or deletion.
13. All eight validation gates (section 21) pass with recorded evidence.

## 20. Implementation Sequence (each step needs approval) [P]

1. Pre-implementation validation experiments G-2 to G-4 (section 21) were performed on 13 December 2026 as a scratch spike (section 21.1); design approval is recorded in DE-R01-APR-001 v1.0 and section 18. Separate explicit implementation authorisation is still required, and each step below needs its own approval.
2. Characterisation test of the manual invoice path; extract `createInvoiceInTx` with no behaviour change.
3. Permission and enforcement change with the matrix tests.
4. Migration, Prisma model and rollback guard on a disposable database, including rehearsal.
5. Invoicing service, endpoint, idempotency, reconciliation and release helper with unit tests (the D-14 resolution and explicit-release endpoints are excluded).
6. Database-backed tests T-12 to T-23, including the concurrency and lock-order suite.
7. Frontend dialog and tests; browser verification.
8. PFSR and documentation update.

## 21. Mandatory Validation Gates

Each gate must pass, with the evidence recorded, before this specification is formally approved or implementation is authorised. Gates G-2 to G-4 were exercised on 13 December 2026 in a scratch spike on a disposable PostgreSQL 18.6 cluster (section 21.1); **G-1 and G-5 to G-8 have not been run** and need the implementation. The spike used scratch tables, throwaway databases and a scratch copy of the schema outside the repository; it exercised no application code.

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

## 22. Separate Work Items (not part of R-01)

| ID | Item | Evidence | Note |
|---|---|---|---|
| WI-BILL-AUD-01 | `cancelInvoice` writes no invoice-level audit event. Add an append-only audit row for each invoice cancellation (actor, invoice, status before, paid and balance amounts) | `billing-ledger.service.ts:299-308` shows no audit write [V] | A billing change in its own work package, with its own tests and approval. R-01 writes plan-side audit rows only (section 11.3) and does not expand into this. Registered in `docs/PROJECT_FEATURE_STATUS.md` (section 4F, registered work items table) on 13 December 2026 with status **Identified – Not Authorised**; it is not a feature and is not counted in the feature totals |

## 23. Approval Status

| Item | Status |
|---|---|
| This specification | APPROVED DESIGN BASELINE (version 1.6; baseline approved in DE-R01-APR-001 v1.0 and by the owner decision of 13 December 2026). Not authority to implement |
| Decisions D-01 to D-14 | D-01 to D-09, D-11, D-12, D-13 APPROVED (D-05 with the clarified wording); D-10 PROVISIONAL; D-14 PENDING OWNER APPROVAL as a separate work item. Not approval to implement |
| Validation gates G-1 to G-8 | G-2 passed, G-3 and G-4 partial (scratch spike, section 21.1); G-1 and G-5 to G-8 not run |
| Implementation authorisation | NOT GRANTED. Preparation of the R-01 implementation plan is authorised (13 December 2026); application code, Prisma schema, migration creation or execution, persistent database changes and production operations need a separate explicit authorisation |
| Schema and migration | Not created; DBA approval required |
| Production readiness | NO-GO |

End of Document.
