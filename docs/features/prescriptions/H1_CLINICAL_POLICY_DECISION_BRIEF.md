# H1 Prescriptions — Clinical Policy Decision Brief

**Status:** DECISION BRIEF — nothing here is approved or implemented. H1 stays **PARTIALLY IMPLEMENTED** (see `docs/PROJECT_FEATURE_STATUS.md`).
**Date:** 2026-12-05 (revised after final review: prescriber eligibility, information provenance, audit atomicity)
**Who decides:** items marked **CLINICAL OWNER** need a qualified clinician's approval. I have not invented any clinical rule: where a rule would be clinical (what counts as a dangerous drug for a given allergy), this brief says so and offers only choices, not content.
**Related open items:** RBAC matrix DEC-03 (clinical record and prescription access), BR-OPEN-003 / RP-OPEN-001 (who may edit allergies), `docs/security/sensitive-data-authorisation-review.md` P5/P6.

---

## 0. Facts from the code (what exists today)

| Fact | Evidence |
|---|---|
| Patients carry `allergies`, `medicalConditions`, `currentMedications` as **lists of free-text strings** | `database/schema.prisma` Patient (L461–463) |
| They are entered as one comma-separated string; the API splits on commas | `patients.service.ts` `toList` (L19–22) |
| The **receptionist** holds `patients:write`; the **dentist holds `patients:read` only** (matrix not yet enforced on `/patients` routes — P5), so today allergies are typically entered by front-desk staff | `permissions.guard.ts`; security review P5 |
| Prescription items are **free text** (`medicineName`, `dosage`, `frequency`, `duration`, `instructions`, `quantity`); there is no drug code, formulary or drug-class data anywhere in the system | `PrescriptionItem` model |
| **Nothing shows allergies or current medications to the prescriber** — not in the builder, not in the prescriptions page | `PrescriptionBuilder.tsx`, `prescriptions/page.tsx` (no reference) |
| Create requires `treatments:write` (dentist, clinic_admin, super_admin); receptionist and assistant get 403 | `prescriptions.controller.ts`; tests `prescriptions-routes.http.spec.ts` |
| A `dentist` can only prescribe in their own name; the prescriber must be an active user of the clinic with role `dentist` or `clinic_admin`. **That eligibility list is a code-level assumption copied from the dentist-listing query — it is not an approved clinical decision**; it is identity/role based, nothing records that a person is clinically approved to prescribe | `prescriptions.service.ts` `create`; `clinic.service.ts` `getDentists` |
| A **clinic_admin / super_admin can still name any dentist** as prescriber | same; open item |
| Read (list/single/PDF) requires `treatments:read` → dentist **and receptionist** can read prescriptions; assistant cannot | `permissions.guard.ts`, route tests |
| No edit, cancel or void of an issued prescription exists | controller has create/list/get/pdf only |
| Audit today: only the **generic HTTP interceptor** (method, path, status, sanitised body) written after the request, outside any transaction; no prescription-specific event; reads (including PDF downloads) are **not** audited | `audit.interceptor.ts` (only POST/PUT/PATCH/DELETE) |
| **No verification or provenance data exists for safety information:** the patient has only record-level `createdAt`/`updatedAt` (they change on any edit, e.g. a phone number) — there is no allergy-specific "verified by / verified on" field, no record of who entered an allergy, and no "no known allergies" flag distinct from an empty list | `database/schema.prisma` Patient (L461–463, timestamps) |
| A user has optional profile text fields `specialization`, `registrationNumber`, `qualification`; none is enforced and none expresses "approved to prescribe" | `database/schema.prisma` User (L381–383) |
| Project boundary: no autonomous AI prescribing; clinician-supervised only | BRD BR-OOS-002 |

---

## 1. Allergy and current-medication visibility before submission

**Current:** not implemented; the prescriber sees nothing.
**Risk:** a clinician can prescribe without seeing a recorded allergy. Because the data is free text entered by front-desk staff, it may also be incomplete or misspelled — a screen that shows nothing is **not** proof of "no allergy".

**Options**
- **1A — Show only, with a provenance qualifier (recommended minimum, conservative).** Before the medicine rows, the builder shows a prominent panel with allergies, current medications and medical conditions exactly as recorded, headed by a fixed qualifier such as "Recorded information — not clinically verified". An empty list is **never** shown as "None" or "No allergies": it reads "Not recorded — absence has not been confirmed". No decision logic. The existing data supports nothing more: the patient `updatedAt` is a whole-record timestamp and **must not** be displayed as "last verified", and no verifier or verification time may be invented.
- **1B — Show + require confirmation** that the prescriber reviewed it (ties to Decision 4).
- **1D — Show a real verification status.** Requires new data (who verified allergy/medication information, when, and the meaning of "confirmed none") — **a schema change and a clinical workflow that does not exist today**; only worth doing if the clinical owner wants verification to be part of the record.
- **1C — Do nothing yet.** Not recommended: the requirement "alerts must be surfaced before prescribing" stays unmet.

**Principle (applies to every option):** the screen distinguishes *recorded* from *clinically verified*. An empty or absent entry is never read as confirmation that the patient has no allergy or takes no medication; the system must not say or imply "checked", "clear" or "safe".
**Recommendation:** 1A now (no clinical content needed, safe to ship); 1B depends on Decision 4; 1D only if verification should be recorded.
**Needs CLINICAL OWNER:** confirm the exact qualifier and empty-list wording and which fields must be shown (allergies and current medications are in the requirement; medical conditions are an addition).
**Dependency:** whether dentists may *correct* allergies (RP-OPEN-001). If the dentist cannot edit them, the builder should at least say who to ask.

---

## 2. Warning versus blocking

**Current:** no checks of any kind.
**Risk of blocking:** false positives from sloppy free text stop legitimate care; clinicians learn to work around the system. **Risk of warning only:** a warning can be dismissed, and a missed match reaches the patient.

**Options**
- **2A — Warn only, never block (recommended unless the clinical owner decides otherwise).** Matches show a visible alert that must be seen before submit; the clinician decides.
- **2B — Block on a match until the prescriber confirms** (an override with confirmation, not an absolute stop). Equivalent to 2A + Decision 4.
- **2C — Hard block** on any match. Not recommended: unusable with free-text data.

**Recommendation:** 2A, upgrading to 2B if the clinical owner wants an enforced confirmation. A hard block (2C) should not be built on free-text data.
**Needs CLINICAL OWNER:** yes — warn/override/block is a clinical-safety policy. I will implement whichever is chosen.

---

## 3. Drug-name matching and cross-allergy handling

**Current:** none. There is no formulary, brand/generic mapping or drug-class table in the system.
**Risk:** two failure modes. (a) **False reassurance:** a naive text match finds "amoxicillin" ≠ "penicillin allergy", so a cross-reactive drug sails through while the screen looks "checked". (b) **Noise:** matching substrings of common words.

**Options**
- **3A — Literal name match only** (case-insensitive, whole-word) between each medicine name and each recorded allergy/current-medication entry. Always labelled "name match only — not a clinical interaction check". Catches only the exact case where the same word was typed in both places.
- **3B — Clinic-maintained alias/class list** (e.g. "Penicillin → Amoxicillin, Ampicillin…") managed by the clinical owner. **Needs new data and a data model — not possible without a schema change and clinical content.**
- **3C — External drug-interaction/allergy database or service.** Procurement, licensing and regulatory decision; out of scope here.
- **3D — No matching; display only (1A).**

**Recommendation:** 1A (display) is the safe base. If matching is wanted, 3A is the only option implementable now, **and the UI must say it is not a cross-allergy check**. I would not claim "allergy check passed" for any option here.
**Needs CLINICAL OWNER:** yes — what the system is allowed to claim, and whether 3B/3C should be pursued. I will not write drug-class or interaction rules; they must come from the clinical owner or a licensed source.
**Also decide (product):** should the free-text entry be improved (one entry per field instead of comma-splitting) so matching has cleaner input? That is a patient-form change, separate from H1.

---

## 4. Recording prescriber acknowledgement

**Current:** nothing recorded; the prescription row has no alert/acknowledgement fields (`Prescription`: dentist, patient, visit, template, notes, pdfUrl, timestamps).
**Risk:** if an alert was shown and the prescriber proceeded, there is no record of what they saw — weak for later review or dispute.

**Options**
- **4A — No acknowledgement record** (alerts are advisory).
- **4B — Record in the audit log** only: which alerts were shown and that the prescriber submitted (an audit event; **no schema change**, uses `audit_logs.meta`).
- **4C — Store it on the prescription** (alerts shown, acknowledged by, at) — **requires a schema change** and owner approval for migration rules.

**Recommendation:** 4B if any acknowledgement is wanted: it needs no schema change and gives a reviewable trail. The acknowledgement is carried by the same prescription-specific audit event as Decision 7b, so it is atomic with the prescription (see Decision 7). 4C only if the clinical owner wants it as part of the legal record.
**Needs CLINICAL OWNER:** yes — whether acknowledgement is a clinical/legal requirement. Technical approval (DBA/owner) is needed only for 4C.

---

## 5. Prescriber eligibility, identity and delegation

Two different questions are easy to confuse:
- **Identity:** who is logged in (a user account with a role such as `clinic_admin`).
- **Clinical prescribing eligibility:** whether that person is clinically approved to issue prescriptions.

Today the code answers the second question from the first: any active `dentist` or `clinic_admin` of the clinic is accepted as prescriber. That is a convenience assumption, **not** an approved rule — a `clinic_admin` is an administrative role and does not by itself carry prescribing authority. The decision below must name which clinical role(s) are explicitly approved.

### 5a. Who is clinically eligible to prescribe (**CLINICAL OWNER**)

**Current:** `dentist` and `clinic_admin` accepted (see Section 0). `registrationNumber` is an optional text field on the user; nothing requires it before a prescription is issued and nothing marks a user as an approved prescriber.
**Risk:** a clinic administrator who is not a clinician could issue, or be named as the author of, a prescription; a user could prescribe with no registration number on the document.

**Options**
- **5a-1 — Eligibility = role `dentist` only.** Explicit and needs no new data. Single-dentist clinic: the owner-dentist's account must hold the `dentist` role to prescribe. That account would then lack the administrative permissions of `clinic_admin`, so such a clinic would need a second account for administration or a permission decision — an operational impact to confirm before choosing this.
- **5a-2 — Eligibility = an explicit "approved prescriber" attribute** set deliberately (and possibly requiring a registration number) for the individual, independent of role. Fits single-dentist clinics (the owner-dentist is flagged while keeping `clinic_admin`) and clinics with non-clinical administrators. **Needs a new field — schema change and migration approval — and a rule for who may set it.**
- **5a-3 — Keep `dentist` + `clinic_admin` as eligible (status quo).** Only if the clinical owner explicitly approves that `clinic_admin` carries prescribing authority; this brief does not assume it.

**Related question (CLINICAL OWNER / regulatory, not decided here):** whether a registration number must be present on the prescriber before a prescription can be issued. This brief does not state the legal requirement.
**Recommendation (conservative):** 5a-1 if the single-dentist operational impact is acceptable; otherwise 5a-2. Do not default to 5a-3 without an explicit approval.

### 5b. Delegation: may an administrator enter a prescription for a named dentist?

**Current:** a `dentist` can only prescribe as themselves; a clinic_admin/super_admin may choose **any** dentist of the clinic as prescriber. Requirement: "prescriptions must be created by a dentist".
**Risk:** an administrator can issue a prescription carrying another dentist's name and registration number, with no trace that the dentist did not create it.

**Options**
- **5A — Own name only for everyone (strict).** Prescriber = caller, and the caller must be eligible under 5a. An administrator who is not eligible cannot prescribe at all. Matches "created by a dentist". Breaks a clinic whose administrator enters prescriptions for dentists.
- **5B — Delegation allowed but recorded:** an administrator may enter on behalf of a named eligible dentist, the record stores both ("entered by X for Dr. Y"), and the prescription is treated as a draft until that dentist confirms. Needs design and a data change.
- **5C — Keep as is (admin may name any dentist).** Not recommended.

**Recommendation (conservative):** 5A, with the explicit note that it removes the admin-for-dentist workflow. Choose 5B only if delegation is genuinely needed — it needs a design and likely a schema change.
**Needs CLINICAL OWNER:** yes — including the legal position on who may issue a prescription.

---

## 6. Receptionist read-only access

**Current:** receptionists can **read** prescriptions (list, single, PDF) and read templates, via `treatments:read`; they cannot create or edit. (Assistants cannot read.)
**Risk:** prescriptions are clinical records; front-desk staff gain medication history of every patient (a privacy exposure under the same concern as P5/P6). Counter-argument: reception often needs to hand over or resend a printed prescription.

**Options**
- **6A — No read access** (clinical roles only).
- **6B — Narrow access:** may download/resend the PDF for a patient but not browse the clinical list.
- **6C — Keep read access (status quo).**

**Recommendation (conservative):** 6A or 6B; choose 6B if reception hands prescriptions to patients. 6C only with an explicit decision that reception may see medication history. Whatever is chosen, receptionist **write** access stays denied (already enforced).
**Needs CLINICAL OWNER** for the privacy/clinical-record stance; tied to RBAC decision DEC-03.

---

## 7. Prescription audit trail

**Current:** only the generic HTTP interceptor row after a successful or failed write request (method, path, status, sanitised body). No create/read event is specific to a prescription, PDF downloads and views are not recorded, the audit write is outside the transaction, and `AuditAction` has no value for prescribing. `PrescriptionsService.create` does not run in a database transaction today (it looks up references, creates the prescription with its items, then reads the clinic).

**Risk:** the clinic cannot answer "who issued this, on whose behalf, with what alerts shown, and who has viewed or downloaded it?"

**Options (cumulative; none changes the schema except where noted)**
- **7A — Rely on the generic interceptor (status quo).**
- **7B — Add a prescription-specific audit event, atomic with creation (required if any prescription audit is wanted).** The prescription (with its items) and its audit event are written in **one database transaction**: either both exist or neither does. If the audit write fails, the prescription is not created (fail closed) — a prescription must never exist without its audit record. The event records who created it, patient, prescription id, the prescriber, item count, and — if Decision 4B is chosen — the safety information shown and the acknowledgement. It uses the existing `audit_logs` columns (`action: 'create'`, `entityType: 'prescription'`) — no schema change, but it requires wrapping `create` in a transaction (a code change, not a data change). The generic interceptor row stays as a supplementary, **non-atomic** record and is not a substitute. *Compliance to confirm* that failing closed is the intended behaviour.
- **7C — Also audit reads/PDF downloads (separate decision, 7b below).**
- **7D — Void/edit history** — only relevant if edit/void is added; **not implemented and not proposed here.**

### Decision 7b — access logging for views and PDF downloads (separate from creation audit)

Creation audit (7B) and access logging (7C) are **independent decisions**; approving one does not approve the other.
**Current:** viewing a prescription, listing prescriptions and downloading the PDF write no audit record (the interceptor only handles POST/PUT/PATCH/DELETE).
**Risk without it:** the clinic cannot show who has seen or exported a patient's medication history (privacy and disclosure questions). **Costs of adding it:** an audit write on read paths (volume), a choice of failure behaviour (a failed log write could block a clinician from reading a prescription — fail-closed — or let the read proceed unlogged — fail-open), and what to store (recommended: who, which prescription and patient, which channel (view/list/PDF), when — **not** prescription content).
**Options:** 7b-1 none (status quo); 7b-2 log PDF downloads only (the export path); 7b-3 log all reads, lists and PDFs.
**Recommendation:** 7b-2 as the minimum if privacy review wants any access trail; 7b-3 if full access logging is required. The read-path failure mode (fail-open or fail-closed) must be chosen explicitly.
**Needs COMPLIANCE (not a clinical decision):** whether access logging of clinical records is required, the failure mode on read paths, and the retention period (not defined anywhere).

**Recommendation (creation audit):** 7B at minimum, atomic as described. The event names/`AuditAction` expansion is already an approved design item (F-04) with its enum migration **not authorised**, so use existing values with `meta.event_name` until that is decided.
**Needs COMPLIANCE:** that failing closed on a failed creation-audit write is acceptable. **CLINICAL OWNER:** what the event must record about alerts/acknowledgement (ties to Decision 4).

---

## 8. Decision sheet (all blank — no approvals recorded)

| # | Decision | Conservative option | Needs clinical owner? | Schema change? |
|---|---|---|---|---|
| 1 | Show allergies/medications before prescribing, as *recorded, not verified* | 1A show only with the "recorded — not clinically verified" qualifier; empty = "Not recorded — absence not confirmed" (1D verification status only if wanted) | Wording/fields | No (1D yes) |
| 2 | Warn / override / block | 2A warn only (2B if enforced confirmation wanted) | **Yes** | No |
| 3 | Name matching / cross-allergy | 1A display; 3A literal match only if wanted, labelled "not a clinical check" | **Yes** | No (3B needs one) |
| 4 | Record acknowledgement | 4B audit-log only | **Yes** | No (4C yes) |
| 5a | Who is clinically eligible to prescribe | 5a-1 role `dentist` only (check single-dentist impact) or 5a-2 explicit approved-prescriber attribute; not 5a-3 by default | **Yes** | No (5a-2 yes) |
| 5b | Delegation by administrators | 5A own name only | **Yes** | No (5B likely yes) |
| 6 | Receptionist read access | 6A none, or 6B PDF only | **Yes** | No |
| 7 | Creation audit | 7B prescription-specific event **atomic with creation** (fail closed) | Compliance (+ clinical owner for event content) | No |
| 7b | Access logging (views / PDF downloads) — separate decision | 7b-2 PDF downloads at minimum if any access trail is wanted; failure mode to be chosen | **Compliance** | No |

Per decision (1, 2, 3, 4, 5a, 5b, 6, 7, 7b): Selected option ______  Approved by ______  Date ______  (clinical-owner and compliance approvals are recorded separately)

## 9. What I can implement without further approval

Once decisions 1, 2 (and 4 if chosen) are made: the builder panel (1A, with the provenance qualifier), literal name-match alerts (3A, only if chosen), the atomic creation audit (7B, which wraps `create` in a transaction), access logging (7b, if chosen), and the access changes (5a-1/5A, 6A/6B) — all without a schema change. 1D, 5a-2, 5B and 4C each need a schema change and migration approval first. Nothing clinical (drug classes, interaction rules) will be written by me.

## 10. Boundaries

Documentation only: no application, schema, migration or test changes. H1 is **not** complete and H2 is not started. Stage 2, PR #4 and Gate 4 are unaffected. No commit or push.
