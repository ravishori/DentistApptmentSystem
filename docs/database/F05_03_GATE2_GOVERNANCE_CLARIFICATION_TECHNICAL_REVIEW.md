# F-05-03 — Independent Technical Review of Governance Clarification Proposal

**Status:** REVIEW — NOT AN APPROVAL
**Reviewer:** Claude (independent technical review)
**Project authority:** Ravindra Kumar Shori — Business Owner, Database Architect, DBA, Lead Programmer
**Date:** 2026-11-29
**Branch:** `db/r01-r02-prep` at HEAD `eaa948a0f834c1d147f24af17d86b6825599802e`
**Subject:** [docs/database/F05_03_GATE2_GOVERNANCE_CLARIFICATION_PROPOSAL.md](docs/database/F05_03_GATE2_GOVERNANCE_CLARIFICATION_PROPOSAL.md)

This review is independent of the proposal's authorship. Prior production of the proposal does not confer correctness on it.

---

## 1. Executive assessment

- **GOV-01** — **PASS WITH CORRECTIONS.** Technically sound and governance-consistent in substance; three wording issues must be corrected before owner review (§4.6).
- **GOV-02** — **PASS WITH CORRECTIONS.** Faithful synthesis of the approved F-02, F-04, F-05-03c, F-05-03e, and F-05-03f conditions; two wording tightenings recommended (§5.7).

Both proposals, after the corrections, are suitable for presentation to the Business Owner. Neither is approved by this review.

---

## 2. Repository and source-document verification

- Repository root: `D:\ravishori\DentistAptSystem` (ravishori/DentistApptmentSystem).
- Branch: `db/r01-r02-prep`. HEAD `eaa948a0f834c1d147f24af17d86b6825599802e`.
- `git status --short` — only pre-existing untracked paths (`database/# PPMS Clinical Business Requiremen.txt`, `database/proposals/reconciliation/`, `docs/database/`). No tracked file modifications.
- Proposal file `docs/database/F05_03_GATE2_GOVERNANCE_CLARIFICATION_PROPOSAL.md` exists (17 907 bytes); complete contents inspected.
- All 10 authoritative documents listed in §3 of the task brief exist and were inspected for this review. None modified by this review.

---

## 3. GOV-01 — Detailed technical and governance review

### 3.1 Governance problem being addressed

Original Gate 2 report §14 item 2 (as written on 2026-11-29): "F-01 and F-03 corrections are recorded in the three prior documents" is listed among the PASS prerequisites.

Addendum B §B.6 (same file, same date) declares Gate 2 **PASS** while §B.3 keeps F-01 and F-03 **PENDING**.

GOV-01 proposes to formalise the reclassification: §14 item 2's F-01/F-03 sub-clause is superseded; the other four items of §14 remain in force.

### 3.2 Technical assessment

| # | Claim under review | Verdict |
|---|---|---|
| 1 | F-01 is a false-premise discovery, not a design defect | VERIFIED — `payment_method` enum at [database/schema.sql:104](database/schema.sql:104) and [database/schema.prisma:144](database/schema.prisma:144) contains `razorpay` |
| 2 | F-03 is a prior-wording correction, not a design defect | VERIFIED — branch exists at [razorpay-webhook.service.ts:76–78](apps/api/src/modules/billing/razorpay/razorpay-webhook.service.ts:76); F-05-03d intent is preserved |
| 3 | Neither item touches the refund architecture, F-02, F-04, F-05-03e, or F-05-03f | VERIFIED — F-01 concerns an enum that is already correct; F-03 concerns webhook branch wording |
| 4 | Reclassification does not relax any financial-integrity, audit, or security control | VERIFIED — no control is loosened; the F-02 atomic claim, F-04 audit rows, F-05-03e policy gate, and F-05-03f reservation invariant are untouched |
| 5 | §14 items 1, 3, 4, 5 remain in force | Technically true but wording should be made explicit (see §4.6 correction 1) |

### 3.3 Governance assessment

- The proposal correctly separates:
  - **Historical approval** — preserved unchanged.
  - **Technical finding** — F-01 confirmed CONTRADICTED; F-03 confirmed as log-only branch.
  - **Proposed governance change** — reclassification of F-01/F-03 as non-gating documentation debt.
  - **Owner approval still required** — explicitly PENDING.
- The rejection branch ("Gate 2 PASS must be rolled back to CONDITIONAL PASS") is present and correctly worded. This protects the owner from an implicit PASS that survives rejection.
- The proposal, as written at review time, does **not itself** modify F-05-03b's historical approval record on disk, but its **follow-on edit (3) describes a status-label change** from APPROVED — CONDITIONS APPLY to MODIFIED — NO ACTION REQUIRED that would be applied on owner approval of GOV-01. This status-label change is a mutation of a historical owner decision and is addressed under finding R-4 (§3.4 and §4.4); the proposal has since been revised to hold the status-label change as a separate pending decision F-05-03-GOV-01b (see revised proposal §2.5).

### 3.4 Follow-on edit list — audit

GOV-01 §2.4 lists four follow-on edits that become authorised if approved. Each is reviewed below.

| Edit | Authorisation scope | Correctness |
|---|---|---|
| (1) Amend §14 of Gate 2 verification report: items 2's F-01/F-03 sub-clauses superseded | Documentation only | OK. See §4.6 correction 2 for suggested exact wording. |
| (2) Correct "No `refund.failed` handler" wording in two prior documents | Documentation only | OK in substance. But: the original §14 item 2 referred to **three** prior documents. GOV-01's edit list only cites two. See §4.6 correction 3. |
| (3) Correct "INSUFFICIENT EVIDENCE" wording and mark F-05-03b as MODIFIED — NO ACTION REQUIRED | Changes F-05-03b's **approval status** from APPROVED to MODIFIED | **Ambiguous.** Changing F-05-03b's status label is a material change to a historical approval record. GOV-01 should either (a) scope to wording correction only, keeping the APPROVED status intact; or (b) explicitly bundle the status change as a separate owner-approval item. See §4.6 correction 4. |
| (4) Append change-log rows | Documentation only | OK. |

### 3.5 Risks of approval

- Owner approves GOV-01 ⇒ §14 item 2's F-01/F-03 sub-clause is formally superseded. The other four items stand. Gate 2 PASS is retroactively reconciled with the record. **Low risk.**
- If correction 4 (§4.6) is not applied, GOV-01 may be read as authorising a change to F-05-03b's **status label** without owner having considered that separately. **Medium risk** unless corrected.

### 3.6 Risks of rejection

- §14 item 2 stands in force. Addendum B §B.6's PASS declaration must be rolled back to CONDITIONAL PASS. Downstream documents (REGISTER, remediation analysis, master plan, migration strategy) that cite Gate 2 as PASS must be annotated as premature. **Material rework** but no architectural change.

### 3.7 Does the proposal inadvertently change any other §14 criterion?

- §14 item 1 (F-02 design addendum) — not touched.
- §14 item 3 (F-04 contract) — not touched.
- §14 item 4 (F-05-03e, F-05-03f approvals) — not touched.
- §14 item 5 (transition matrix + test matrix adopted) — not touched.

**Verdict: no inadvertent scope creep.**

### 3.8 Recommended exact owner decision wording for GOV-01

See §4.6 for the recommended corrections. The recommended **final owner decision text** to be inserted into `OWNER_DECISION_REGISTER.md` on owner approval is:

> **F-05-03-GOV-01 — Reclassification of F-01 and F-03 as non-gating documentation debt**
>
> - Selected: APPROVE
> - Decision status: APPROVED — CONDITIONS APPLY
> - Approved by: Ravindra Kumar Shori
> - Decision date: `<date to be filled by owner>`
> - Resolution: The F-01 and F-03 sub-clauses of `F05_03_GATE2_TECHNICAL_VERIFICATION.md` §14 item 2 are superseded. §14 items 1, 3, 4, 5 remain in force and are already satisfied by the 2026-11-29 approvals of F-02, F-04, F-05-03e, F-05-03f and the adoption of the transition and test matrices. Gate 2 design PASS stands.
> - Mandatory conditions:
>   1. F-01 and F-03 remain **factual documentation corrections** owed to the audit record; they are **not** architectural or financial-integrity defects.
>   2. The corrections must be applied verbatim per `F05_03_GATE2_GOVERNANCE_CLARIFICATION_PROPOSAL.md §2.4` edits (1), (2), (4). Edit (3)'s **status-label change** to F-05-03b is **excluded** from this approval and requires separate owner approval (F-05-03-GOV-01b). The **wording** correction for F-05-03b (that the enum discrepancy is CONTRADICTED) may proceed under this approval.
>   3. F-05-03d's approved intent to implement proper `refund.failed` handling in the Stage 2 PR is preserved.
>   4. No change to any other approved decision is authorised by this approval.
> - Governance scope granted: documentation correction only. Implementation status: NOT CHANGED. Production adoption: NO-GO.

The split of GOV-01 edit (3) into a **wording** correction (included) and a **status-label** change (excluded, held as F-05-03-GOV-01b) is the single most important correction this review surfaces for GOV-01.

---

## 4. GOV-01 — Required corrections

### 4.1 Correction 1 — Explicit "other items unchanged" clause

**Observed:** GOV-01 §2.4 says "§14 item 2 of `F05_03_GATE2_TECHNICAL_VERIFICATION.md` is **superseded for F-01 and F-03 only**".

**Required:** Add a sentence stating: *"§14 items 1, 3, 4, and 5 remain in force in their original wording."*

**Rationale:** Prevents accidental scope creep into the rest of §14.

### 4.2 Correction 2 — Exact §14 amendment wording

**Observed:** GOV-01 §2.4 (1) proposes "an amendment note to §14" without supplying its exact wording.

**Required:** Supply the exact amendment text to be inserted after §14 item 2 upon approval:
> *"Amendment 2026-xx-xx (per F-05-03-GOV-01): the F-01 and F-03 clauses of item 2 above are superseded and reclassified as non-gating documentation debt. The remaining items 1, 3, 4, 5 are unchanged and remain in force."*

### 4.3 Correction 3 — "Three prior documents" count mismatch

**Observed:** The original §14 item 2 refers to **three** prior documents. GOV-01 §2.4 edits only name **two** (Partial Refund Review and F-05-03 Owner Brief). The third is likely [docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md](docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md), which also carries an F-05-03 slot ([line 356](docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md), [line 695](docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md)).

**Required:** Either (a) extend GOV-01 edit (2) to include OWN04_OWN05 wording where F-01/F-03 appears, or (b) state explicitly which "three prior documents" the original §14 named and confirm that OWN04_OWN05 carries no F-01/F-03 wording in need of correction.

### 4.4 Correction 4 — Separate the F-05-03b status-label change from the wording correction

**Observed:** GOV-01 §2.4 edit (3) does two things in one bullet: a **wording** correction ("CONTRADICTED") and a **status-label** change ("MODIFIED — NO ACTION REQUIRED"). The latter is a mutation of a historical approval record.

**Required:** Split edit (3) into:
- **3a — Wording correction only.** Replace "INSUFFICIENT EVIDENCE" with "VERIFIED — `razorpay` is present in both canonical SQL and Prisma enums; the migration anticipated by F-05-03b has no work to do."
- **3b — Status-label change.** Held as a separate proposed owner decision (F-05-03-GOV-01b), not inside GOV-01.

### 4.5 Correction 5 — Preserve historical change-log attribution

**Observed:** GOV-01 §2.4 edit (4) authorises change-log rows but does not specify attribution format.

**Required:** Specify the change-log row template: *"| `<date>` | F-05-03-GOV-01 applied: F-01/F-03 reclassified as non-gating documentation debt; wording corrections applied per §4 of this register. | Owner approval |"*

### 4.6 Consolidated GOV-01 correction list

1. Add "items 1, 3, 4, 5 remain in force" clause.
2. Supply exact §14 amendment text.
3. Resolve the three-vs-two document count.
4. Split F-05-03b edit into wording (in scope) and status-label (out of scope → F-05-03-GOV-01b).
5. Supply change-log row template.

---

## 5. GOV-02 — Detailed financial-integrity review

### 5.1 Approved surfaces re-verified

- **F-02 Option B** — [OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md) Appendix §F-02: atomic conditional claim; invariant `refunded_amount + reserved_refund_amount <= payment.amount`; affected-row verification; `ReadCommitted`; lock order `payments → invoices → patients`.
- **F-05-03c Option 2** — nullable approver; `source='gateway'` permitted.
- **F-05-03e Option B** — maker-checker default ON; **webhook-originated refunds exempt**.
- **F-05-03f Option A** — reserve on approval; condition 9 permits gateway-originated refunds to transition directly to `processed`; condition 11 forbids auto-release on timeout.
- **F-04** — audit INSERT inside the same `$transaction`; 12-event matrix; sensitive gateway data redacted.

### 5.2 Six-axis integrity check

| Axis | Proposal statement | Verdict |
|---|---|---|
| A. Maker-checker exemption not equal to integrity exemption | "Bypass maker-checker; must execute atomic conditional claim" | PASS |
| B. Cumulative invariant | "WHERE clause must include `refunded + reserved + :x ≤ amount`" | PASS |
| C. Reservation semantics (direct path) | "Atomically increment `refunded_amount` (NOT `reserved_refund_amount`)"; "must NOT create a reservation" | PASS |
| D. Concurrency / transaction | `ReadCommitted`; `payments → invoices → patients`; affected-rows == 1; retry only genuinely retryable errors | PASS |
| E. Webhook integrity | Signature validation; `webhook_events (provider, event_id) UNIQUE`; monotonic `last_event_at`; "unique refund id alone not sufficient" | PASS |
| F. Financial completion | "Gateway signature validation and event receipt do not themselves constitute refund completion" | PASS — see §5.4 for one tightening |

### 5.3 Does GOV-02 preserve F-05-03f condition 11?

Condition 11 forbids auto-release of reservation on timeout. Since GOV-02 concerns the direct-to-`processed` path where **no reservation exists**, condition 11 does not apply to the direct path. GOV-02 does not alter its treatment on any other path. **Verdict: no conflict.**

### 5.4 Correction 6 — tighten "financial completion" wording

**Observed:** GOV-02 §3.2's MUST clause says "Not be confused with cash movement until the `$transaction` commits."

**Risk:** An implementer could read this as "transaction commit == cash movement." In reality:
- Gateway-side **cash movement** occurs when Razorpay settles with the customer's issuer; the webhook confirms that it has.
- Our `$transaction` commit records the **ledger recognition** of cash movement the gateway has already performed.

**Required:** Replace with: *"Our `$transaction` commit records the ledger recognition of cash movement that Razorpay has already performed; absence of a webhook, a failed signature, or a quarantined event means the ledger must not recognise cash movement regardless of any upstream gateway state."*

### 5.5 Correction 7 — explicit F-04 audit event name

**Observed:** GOV-02 §3.2 refers to "an audit row inside the same `$transaction`" but does not name the audit event.

**Required:** Name the event explicitly per the F-04 12-event matrix: *"The audit row uses event `refund.processed` with `meta.source='gateway'`, `meta.event_id`, `meta.gateway_refund_id`, and `meta.policy_snapshot=null` (maker-checker not applicable)."*

### 5.6 Does GOV-02 inadvertently expand the approved architecture?

- No new tables.
- No new enums (beyond the F-04-authorised AuditAction expansion).
- No new columns.
- No new owner decisions beyond the clarification itself (labelled F-05-03-GOV-02, status PENDING).

**Verdict: no scope creep.**

### 5.7 Consolidated GOV-02 correction list

6. Tighten "cash movement" wording (§5.4).
7. Name the audit event explicitly (§5.5).

### 5.8 Recommended exact owner decision wording for GOV-02

> **F-05-03-GOV-02 — Gateway-originated refund financial-integrity clarification (documentation correction)**
>
> - Selected: APPROVE
> - Decision status: APPROVED — CONDITIONS APPLY
> - Approved by: Ravindra Kumar Shori
> - Decision date: `<date to be filled by owner>`
> - Resolution: Adopt the clarification in `F05_03_GATE2_GOVERNANCE_CLARIFICATION_PROPOSAL.md §3.2` as a non-bypassable documentation statement, with corrections 6 and 7 of this review applied. The clarification introduces no new design and alters no existing approval; it consolidates the approved F-02, F-04, F-05-03c, F-05-03e, and F-05-03f conditions into a single statement governing gateway-originated refunds.
> - Mandatory conditions:
>   1. Gateway-originated refunds may bypass the F-05-03e maker-checker gate and the `pending → approved` reservation step, but **must** execute the F-02 atomic conditional claim on `payments.refunded_amount` inside the refund `$transaction`, atomically increment `refunded_amount` subject to the invariant `refunded_amount + reserved_refund_amount ≤ amount`, verify `affected_rows == 1`, follow the `payments → invoices → patients` lock order under `ReadCommitted`, write an F-04 `refund.processed` audit row (with `meta.source='gateway'`), and satisfy event-level idempotency via `webhook_events (provider, event_id) UNIQUE` and the monotonic `refund.last_event_at` guard.
>   2. The direct path must **not** create a reservation; `reserved_refund_amount` is untouched.
>   3. Unresolved gateway outcomes follow the documented quarantine and owner-review policy; no reservation is auto-released on timeout.
>   4. Gateway signature validation and event receipt do **not** themselves constitute refund completion. The `$transaction` commit records the ledger recognition of cash movement the gateway has already performed.
> - Governance scope granted: documentation correction only. Implementation status: NOT CHANGED. Production adoption: NO-GO.

---

## 6. Cross-document consistency matrix

| Review item | Existing approved position | Proposal wording | Finding | Required correction |
|---|---|---|---|---|
| Gate 2 design PASS | PASS per Addendum B §B.6 (2026-11-29) | Preserved unchanged | PASS | — |
| §14 item 2 F-01/F-03 sub-clause | Still in force on paper | GOV-01 proposes supersession | PASS WITH CORRECTIONS | §4.6 corrections 1, 2 |
| §14 items 1, 3, 4, 5 | In force | Unchanged by GOV-01 | PASS | Make explicit (§4.6 correction 1) |
| F-05-03 Option B | APPROVED | Not changed | PASS | — |
| F-05-03a Option 3 | APPROVED | Not changed | PASS | — |
| F-05-03b | APPROVED — CONDITIONS APPLY | GOV-01 edit (3) proposes status to "MODIFIED — NO ACTION REQUIRED" | **OWNER DECISION REQUIRED** | Split as F-05-03-GOV-01b (§4.6 correction 4) |
| F-05-03c Option 2 | APPROVED | Referenced in GOV-02 as basis for gateway `source` | PASS | — |
| F-05-03d Option 1 | APPROVED | GOV-01 edit (2) corrects wording only; implementation intent preserved | PASS | §4.6 correction 3 (document-count) |
| F-02 Option B | APPROVED — design | GOV-02 cites atomic claim unchanged | PASS | — |
| F-04 audit contract | APPROVED — design | GOV-02 cites audit row unchanged; event name not explicit | PASS WITH CORRECTIONS | §5.7 correction 7 |
| F-05-03e Option B | APPROVED | GOV-02 cites maker-checker exemption for gateway path | PASS | — |
| F-05-03f Option A | APPROVED | GOV-02 cites reservation untouched on direct path | PASS | — |
| Stage 2 implementation | NOT AUTHORISED | Preserved | PASS | — |
| PR #4 merge | NOT AUTHORISED | Preserved | PASS | — |
| Production adoption | NO-GO | Preserved | PASS | — |

---

## 7. Findings classified by severity and disposition

| ID | Severity | Disposition | Subject |
|---|---|---|---|
| R-1 | MEDIUM | PASS WITH CORRECTION | GOV-01 §2.4 — make "items 1, 3, 4, 5 unchanged" explicit |
| R-2 | MEDIUM | PASS WITH CORRECTION | GOV-01 §2.4 (1) — supply exact §14 amendment text |
| R-3 | MEDIUM | PASS WITH CORRECTION | GOV-01 §2.4 (2) — resolve three-vs-two document count (check OWN04_OWN05) |
| R-4 | **HIGH** | OWNER DECISION REQUIRED | GOV-01 §2.4 (3) — split F-05-03b status-label change out as separate F-05-03-GOV-01b |
| R-5 | LOW | PASS WITH CORRECTION | GOV-01 §2.4 (4) — supply change-log row template |
| R-6 | MEDIUM | PASS WITH CORRECTION | GOV-02 §3.2 — tighten "cash movement" wording to distinguish gateway settlement vs ledger recognition |
| R-7 | LOW | PASS WITH CORRECTION | GOV-02 §3.2 — name F-04 audit event (`refund.processed`) explicitly |

None of the findings require architectural rework. R-4 is the only finding that reaches the level of a **separate owner decision**.

---

## 8. Outstanding questions and dependencies

1. **Which three documents** did Gate 2 §14 item 2 originally refer to for F-01/F-03 corrections? (R-3). Candidates: `F05_03_PARTIAL_REFUND_ARCHITECTURE_REVIEW.md`, `F05_03_OWNER_DECISION_BRIEF.md`, and plausibly `OWN04_OWN05_OWNER_DECISION_BRIEF.md` (which carries an F-05-03 slot).
2. **Owner preference on F-05-03b status label:** keep APPROVED — CONDITIONS APPLY with a wording-only correction, or move to MODIFIED — NO ACTION REQUIRED? (R-4)
3. **Owner preference on splitting GOV-01 into GOV-01 and GOV-01b** vs leaving them bundled?
4. All pre-existing dependencies unchanged: F-05-04, F-04-APPX, F-05-APPX, OWN-01, OWN-02, OWN-03, F-05-06, F-05-07.
5. Gate 3 (implementation + tests) and Gate 4 (production adoption) remain outside the scope of this review.

---

## 9. Final recommendation

**Suitable for owner decision after corrections** (both proposals).

- **GOV-01:** apply corrections R-1, R-2, R-3, R-5 as in-scope wording fixes; split R-4 (F-05-03b status label) into a separate pending decision (F-05-03-GOV-01b). The corrected proposal is then ready for owner approve/reject.
- **GOV-02:** apply corrections R-6 and R-7. The corrected proposal is then ready for owner approve/reject.

Both proposals, uncorrected, are technically close enough that a conservative owner could approve them and absorb the ambiguity. The corrections are the safer path.

---

## 10. Governance

- No source code, Prisma schema, canonical SQL, enum, column, migration, Razorpay configuration, Prisma client, or database state modified by this review.
- No commit, push, merge, reset, stash, clean, or branch switch.
- Original proposal file [F05_03_GATE2_GOVERNANCE_CLARIFICATION_PROPOSAL.md](docs/database/F05_03_GATE2_GOVERNANCE_CLARIFICATION_PROPOSAL.md) **unchanged** by this review.
- No historical approval record modified. No fictional approval signatures, dates, or decisions.
- Both proposed owner decisions (GOV-01 and GOV-02) remain **PENDING OWNER APPROVAL**.
- Stage 2 implementation and PR #4 merge remain **NOT AUTHORISED**. Production adoption remains **NO-GO**.

---

## 11. Related documents

- [docs/database/F05_03_GATE2_GOVERNANCE_CLARIFICATION_PROPOSAL.md](docs/database/F05_03_GATE2_GOVERNANCE_CLARIFICATION_PROPOSAL.md)
- [docs/database/F05_03_GATE2_TECHNICAL_VERIFICATION.md](docs/database/F05_03_GATE2_TECHNICAL_VERIFICATION.md)
- [docs/database/F05_03_GATE2_REMEDIATION_ANALYSIS.md](docs/database/F05_03_GATE2_REMEDIATION_ANALYSIS.md)
- [docs/database/F05_03_PARTIAL_REFUND_ARCHITECTURE_REVIEW.md](docs/database/F05_03_PARTIAL_REFUND_ARCHITECTURE_REVIEW.md)
- [docs/database/F05_03_OWNER_DECISION_BRIEF.md](docs/database/F05_03_OWNER_DECISION_BRIEF.md)
- [docs/database/F05_03e_MAKER_CHECKER_OWNER_DECISION_BRIEF.md](docs/database/F05_03e_MAKER_CHECKER_OWNER_DECISION_BRIEF.md)
- [docs/database/F05_03f_REFUND_RESERVATION_OWNER_DECISION_BRIEF.md](docs/database/F05_03f_REFUND_RESERVATION_OWNER_DECISION_BRIEF.md)
- [docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md](docs/database/OWN04_OWN05_OWNER_DECISION_BRIEF.md)
- [docs/database/OWNER_DECISION_REGISTER.md](docs/database/OWNER_DECISION_REGISTER.md)
- [docs/database/DATABASE_ARCHITECTURE_MASTER_PLAN.md](docs/database/DATABASE_ARCHITECTURE_MASTER_PLAN.md)
- [docs/database/DATABASE_MIGRATION_STRATEGY.md](docs/database/DATABASE_MIGRATION_STRATEGY.md)
