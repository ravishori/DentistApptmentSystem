# SEC-02 Phase 1 — Final Implementation and Verification Report

Date: 2026-12-05. Branch `db/r01-r02-prep` (HEAD `bd7e25e`). **All Phase 1 code is uncommitted** (working tree only). Not production evidence.
Related: [tracker C1/A4/H1](../PROJECT_FEATURE_STATUS.md), [master report](DENTALEASE_MASTER_PROGRESS_REPORT.md), [dev log](DENTALEASE_DEVELOPMENT_PROGRESS_LOG.md), [verification register](DENTALEASE_VERIFICATION_EVIDENCE.md).

## 1. Scope
Owner-approved model: assistant has no patient access; receptionist has demographics read/write and no clinical data; dentist has demographics plus clinical access; administrators have no automatic clinical access. No migration, no schema change, no Phase 2.

## 2. Implementation (source-inspected)
| Area | Change | File |
|---|---|---|
| Permission model | `CLINICAL_PERMISSIONS = [treatments:read, treatments:write]`; `ADMIN_CLINICAL_GRANTS` (`super_admin: []`, `clinic_admin: []`); `roleHasPermission` gives administrators every non-clinical permission but a clinical one only if listed; receptionist loses `treatments:read`; guard resolves all-of and any-of through `roleHasPermission` | `apps/api/src/common/guards/permissions.guard.ts` |
| Any-of decorator | `@RequireAnyPermission`, `ANY_PERMISSIONS_KEY` | `.../decorators/permissions.decorator.ts` |
| Patient routes (8) | list, stats, `:id`, family, timeline need `patients:read`; create and family-link need `patients:write`; PATCH `:id` needs `patients:write` or `treatments:write` | `apps/api/src/modules/patients/patients.controller.ts` |
| Clinical fields | Patient: `allergies`, `medicalConditions`, `currentMedications`, `dentalNotes`; nested appointment: `clinicalNotes`, `chiefComplaint`, `treatments`; DTO: `allergies`, `medicalHistory`. Stripped from responses without `treatments:read` (`clinicalRestricted` flag). A write touching clinical fields without `treatments:write`, or demographic fields without `patients:write`, returns **403** (not silently dropped) | `.../patients/patient-clinical.ts`, controller |
| EHR | the 3 reads moved from `patients:read` to `treatments:read`; writes already `treatments:write` | `apps/api/src/modules/ehr/ehr.controller.ts` |
| Prescriptions | unchanged code; now unavailable to receptionist and administrators because they hold no `treatments:*` | — |
| Frontend mirror | same receptionist change, constants and `hasPermission` rule | `apps/web/src/lib/permissions.ts` |

Resulting access: assistant — none on patients, EHR, prescriptions. Receptionist — patient demographics read/write; no clinical data, EHR or prescriptions. Dentist — demographics read plus clinical read/write. `clinic_admin` / `super_admin` — all non-clinical permissions; **no** clinical access (patient clinical fields, EHR, prescriptions) while grants are empty.

## 3. Test evidence
Re-run during this report (2026-12-05): `patients-rbac.http.spec.ts` 24 + `ehr-rbac.http.spec.ts` 15 + `permissions.guard.spec.ts` 34 = 73 passed (3 suites); `role-aware-ui.test.tsx` 19 passed.
Taken from earlier runs the same day, **not re-run in this task**: full API 49 suites passed, 11 skipped; 1,149 passed, 162 skipped. Full web 27 suites, 590 passed. API and web `tsc --noEmit` clean.
Updated to the new policy (expected behaviour changes, not regressions): `prescriptions-routes.http.spec.ts`, `patients-notifications-contract.http.spec.ts`; assistant/receptionist/admin denials replace former open behaviour, and the old "clinic_admin owner-dentist creates prescription → 201" test is now 403.

## 4. Limitations
- Evidence type: HTTP-level tests with real controllers and guards but **in-memory fakes / stub services and simulated authentication**.
- **Not run:** database-backed tests, browser (Playwright) checks, real-API checks, production. The 11 database-gated suites (162 skipped tests, incl. `patients.int.spec.ts`, `route-security.int.spec.ts`) have **not** been run since these changes.
- Does not verify tenant isolation, and is not evidence of production readiness.
- Not yet covered (later phases): appointment reads and `clinicalNotes`, WhatsApp conversations, inactive-patient list, documents upload policy, billing split.
- Server-side phone validation (C1) remains open.

## 5. Unresolved owner decisions (policy unchanged)
1. Should administrators receive explicit clinical grants? `ADMIN_CLINICAL_GRANTS` is empty; an owner-dentist `clinic_admin` is denied EHR and prescriptions.
2. Are `bloodGroup` and `dateOfBirth` demographic (current) or clinical?

## 6. Classification
C1 Patient management: implementation PARTIALLY IMPLEMENTED; verification PARTIALLY VERIFIED (unchanged; counts unchanged). Non-production, in-memory evidence only.

## 7. Closure
Phase 1 is **not formally closed**. Remaining: owner decisions in §5; owner review of the diff; commit (code is uncommitted); run the 162 database-gated tests on an approved new disposable database; optional browser check of role-aware UI.

---
## Addendum A — Owner policy update (2026-12-05, same day; uncommitted)

### A.1 Decisions recorded
1. **Administrator clinical access is dual-role only.** `clinic_admin` alone and `super_admin` alone: no clinical access. Administrator status must never independently grant clinical permissions.
2. **`bloodGroup` is clinical:** read needs `treatments:read`, write needs `treatments:write`; unauthorised writes return 403.
3. **`dateOfBirth` stays demographic** (`patients:read` / `patients:write`).

### A.2 Architecture finding — dual authorisation is NOT implemented
- `User.role` is a single `UserRole` enum (`super_admin | clinic_admin | dentist | receptionist | assistant`; `database/schema.prisma`). No second role, no per-user permission list, no dentist flag or profile table.
- `JwtStrategy.validate` returns one `role` per request, reloaded from the database; the JWT carries no permission set. The web mirror (`apps/web/src/lib/permissions.ts`) also keys on that single role.
- Dentist identity is `role = dentist`. Appointments and prescriptions reference a `User` as dentist; prescriptions currently accept a `dentist` or `clinic_admin` user as prescriber, but the controller permission now blocks `clinic_admin` before that code runs.
- **Conclusion:** a user cannot hold both administrator and dentist authorisation. Any "dual-role" implementation would need a workaround (for example an administrator-only flag in `ADMIN_CLINICAL_GRANTS` keyed by user id in code, or a role overload). That was not done.
- **Smallest safe proposal (needs owner approval; schema change):** add an explicit, audited per-user capability, e.g. a nullable `users.is_clinician` boolean (default false, set only by a super-admin action recorded in `audit_logs`), carried in the token or reloaded in `JwtStrategy.validate`, and have `roleHasPermission` grant `treatments:*` to an administrator only when `isClinician` is true. Alternative: a separate `user_roles` join table (larger redesign).
- **Current behaviour already satisfies decision 1:** administrators hold no clinical permission (grants empty). The *dual-role exception* is unavailable until the above is approved; an owner-dentist must use the `dentist` role.

### A.3 Code changes (this update)
| File | Change |
|---|---|
| `apps/api/src/modules/patients/patient-clinical.ts` | `bloodGroup` added to `CLINICAL_PATIENT_KEYS` and `CLINICAL_DTO_FIELDS`; new `redactClinicalList` |
| `apps/api/src/modules/patients/patients.controller.ts` | list response passes through `redactClinicalList` for roles without `treatments:read` (defence in depth: the real service already selects no clinical column); 403 message mentions blood group |
| `apps/web/src/app/(dashboard)/patients/page.tsx` | Add-patient form hides the blood-group field and does not send it unless the role has `treatments:write` |
| `apps/api/src/modules/patients/patients-rbac.http.spec.ts` | 7 new test definitions = 11 cases (3 roles × read-hidden, 3 roles × write-403, assistant, dentist read/write, dentist smuggling, dateOfBirth demographic, cross-clinic); `bloodGroup` added to the clinical key list |

No schema, migration, permission-map or `ADMIN_CLINICAL_GRANTS` change. No dual-role code.

### A.4 Results (re-run after the changes, 2026-12-05)
- Focused API (patients, ehr, guards, prescriptions folders): 8 suites passed, 168 tests passed (8 skipped = database-gated `patients.int.spec`).
- `patients-rbac.http.spec.ts`: 35 tests (24 before + 11 new cases from 7 new test definitions) all passed.
- **Full API: 49 suites passed, 11 skipped; 1,160 passed, 162 skipped.** (1,149 → 1,160: +11 new cases, all in `patients-rbac`.)
- **Full web: 27 suites, 590 passed** (no web test added; the form change is not unit-tested).
- API `tsc --noEmit` clean; web `tsc --noEmit` clean.
- Verified behaviours (in-memory HTTP): receptionist/`clinic_admin`/`super_admin` get no `bloodGroup` in list or detail and receive 403 on create/update containing it (alone or mixed with demographics); assistant 403; dentist reads and writes it; dentist cannot smuggle a demographic change; `dateOfBirth` updates remain 200 for receptionist and administrators; cross-clinic 404.
- Not tested: dual-role success (not implemented); administrator-plus-dentist; web form behaviour; `treatments.service` returns the full `patient` row (including `bloodGroup`) on treatment-plan routes — a path outside the patient routes, not changed here.

### A.5 Remaining closure requirements
Owner approval of the dual-authorisation design (needs a schema change); owner review of the diff; commit; run the 162 gated database tests on an approved new disposable database; review treatment-plan responses for `bloodGroup` (Phase 2 candidate); optional browser check of the add-patient form.

---
## Addendum B — Clinical-data exposure follow-up (2026-12-05; uncommitted)

### B.1 Treatment-plan exposure — NOT reachable today; latent risk documented
- `TreatmentsModule` is **not imported anywhere** (`app.module.ts` has no reference; no other file imports it). The tracker already records routes `/treatments*` as unmounted (B3, H3). The response path therefore does not exist at runtime: **no user, including those lacking `treatments:read`, can receive treatment-plan data, `bloodGroup` or any patient field through it.**
- Source inspection of what *would* happen if it were mounted as-is: `treatments.controller.ts` has `JwtAuthGuard` only (no `@RequirePermission`, no roles); `treatments.service.ts` uses `include: { patient: true, dentist: true }` in `findAll` and `findOne`, returning whole patient rows (`bloodGroup`, `allergies`, `medicalConditions`, …) **and whole user rows (including `passwordHash`)**; create takes `@Body() dto: any`; ids come from `@TenantId()`.
- **Decision: implementation left unchanged** (the exposure is unreachable; fixing a module that is deliberately unmounted would be new feature work needing price-visibility and permission decisions).
- Added a guard test, `apps/api/src/modules/treatments/treatments-unmounted.spec.ts` (2 tests, source-text): it fails if `TreatmentsModule` is mounted while the controller lacks `@RequirePermission` or the service still returns `patient: true` / `dentist: true`. It is a source-inspection test, not a runtime test.
- Requirement before mounting: permissions (clinical = `treatments:*`), explicit `select` on patient and dentist, DTO validation, tenant-scoped writes.

### B.2 Add-patient form
- `AddPatientModal` was moved out of `patients/page.tsx` into `apps/web/src/components/patients/add-patient-modal.tsx` (exported, takes a `role` prop) so it can be tested. `patientFormAccess(role)` added to `apps/web/src/lib/permissions.ts` (`canCreate` = `patients:write`, `canEnterBloodGroup` = `treatments:write`, `canEnterDateOfBirth` = `patients:write`).
- `buildPatientPayload(form, { allowClinical })` removes `bloodGroup` when `allowClinical === false`, whatever the client state holds; the modal passes `allowClinical` from the role, never a constant. Default call is unchanged (existing contract tests untouched).
- The "Add Patient" buttons and the modal on the patients page are now shown only to roles with `patients:write` (previously shown to everyone; the API already returned 403 to assistants).
- **Finding:** under the approved model no role holds both `patients:write` and `treatments:write`, so **no role can currently enter blood group through the create form**. The dentist-visible field exists at component level (tested with `role="dentist"`) but the page never opens the modal for a dentist. There is no edit-patient form in the UI. This is a consequence of the approved policy, not a defect; reported for the owner.
- Frontend hiding is a convenience. The backend 403 (Addendum A tests) remains the control.

### B.3 Tests (this follow-up)
- New `apps/web/src/__tests__/patient-form-rbac.test.tsx` (14 cases): receptionist/`clinic_admin`/`super_admin`/unknown/missing role render no "Blood Group" but render "Date of Birth"; dentist role renders it; `canCreate` false for assistant and dentist, true for receptionist and administrators; `allowClinical:false` strips a manipulated `bloodGroup` while keeping `dateOfBirth`; `allowClinical:true` and the default keep it; source contract that the modal derives `allowClinical` from the role. Server-rendered markup and pure functions — **no DOM, no browser**.
- `apps/api/src/web-error-handling.spec.ts`: two source-text assertions re-pointed from `patients/page.tsx` to the moved modal file (no assertion weakened).
- Results: focused API (treatments, patients, ehr, guards, prescriptions, web-error-handling) 10 suites passed + 1 skipped, 209 passed, 8 skipped. **Full API: 50 suites passed, 11 skipped; 1,162 passed, 162 skipped.** **Full web: 28 suites, 604 passed.** API and web `tsc --noEmit` clean.
- Evidence types: in-memory HTTP (API), server-rendered markup and source-text (web). **No browser, real-API, database-backed or production verification.** The 162 gated database tests remain unrun.

### B.4 Status
Phase 1 is **not closed**. C1 classification unchanged (PARTIALLY IMPLEMENTED / PARTIALLY VERIFIED). Remaining: dual-role decision (schema), owner diff review, commit, gated database run, browser check of the create form, and the treatment-plan module requirements in B.1 before it is ever mounted.

---
## Addendum C — Final patient-workflow review (2026-12-05; source inspection only, no code or test changes)
Method: source inspection of the patient controller/service/DTOs, redaction helpers, web form, nav, permission mirrors and tests; no new test run (results in Addenda A/B stand).

**Confirmed security defects: none.**
- Direct API submission of `bloodGroup`/`allergies`/`medicalHistory` by a role without `treatments:write` returns 403 on create and update before the service runs (`assertWritable`); `ValidationPipe` has `whitelist: true`, and the service writes an explicit field list (no body spread). `bloodGroup: null` also counts as a write (`!== undefined`). In-memory HTTP tests cover receptionist, both administrators and assistant.
- Read paths: patient list (service selects no clinical column + list redaction), detail, timeline, create/update responses are redacted. No other module reads or selects `bloodGroup`, `allergies`, `medicalConditions`, `currentMedications` or `dentalNotes` (grep of `apps/api/src`, excluding patients); other modules select only `id, fullName, phone, email, waOptIn`; prescriptions select `dateOfBirth, age, gender` but are clinical-only.

**Findings (not security defects; owner awareness):**
1. Patients nav entry is shown to assistants, whose every patient call returns 403 (`nav-items.ts` comment says non-billing pages stay listed because reads were unguarded; stale for `/patients`). Fix is one line (`requires: 'patients:read'`); not applied.
2. `treatments-unmounted.spec.ts` only reads `app.module.ts`. A grep found no other importer today, but mounting through another module would bypass it. Recommend widening it to scan `src/**` for the module; not changed (test-only, owner review).
3. The second test in that spec is a deliberate tripwire and will fail when the module is fixed; update it then.
4. Unrequested but present in detail responses: whole patient row (`age`, `altPhone`, `state`, `pincode`, `source`, `referredById`, `emailOptIn`, `isActive`, `outstandingBalance` — money is redacted separately) and appointment `cancelReason` free text. No clinical decision made; owner may want an explicit `select`.
5. A blood group cannot be cleared (DTO enum has no "unknown"); `ehr.service.ts` updates the patient by `id` alone (pre-existing, visit creation is clinic-scoped first).
6. No role can enter blood group in the create form (Addendum B); an authorised update route exists.

**Authorised clinical update route:** `PATCH /patients/:id` with only clinical fields (`allergies`, `medicalHistory`, `bloodGroup`) succeeds for dentists (`treatments:write`, 200 in tests) and 403s if any demographic field is mixed in. The web client `patientsApi.update` exists; there is no UI.

**Proposal (not implemented): dentist clinical-profile completion.** In the patient drawer, show a "Clinical profile" section only when `hasPermission(role,'treatments:read')`, read-only for others. Add an "Edit clinical profile" button when `treatments:write`; opens a small form (allergies, medical history, blood group select) that calls `PATCH /patients/:id` with only those keys via a `buildClinicalPayload` helper (never demographics). Handle 403/validation through `describeApiError`; refetch the patient on success. Tests: markup per role, payload contains only clinical keys, no demographic key. Optional later: add "unknown" to clear blood group, and consider `currentMedications`/`dentalNotes` (not in the DTO today). No schema change needed.

---
## Addendum D — Clinical profile UI, navigation and guard (2026-12-05; uncommitted)

### D.1 Implemented (web only; no API, schema or role-model change)
| File | Change |
|---|---|
| `apps/web/src/lib/clinical-profile.ts` (new) | `buildClinicalPayload` (explicitly picks `bloodGroup`, `allergies`, `medicalHistory`; blank/invalid blood group omitted, blank lists sent so they clear), `clinicalFormFrom`, `bloodGroupLabel` (enum key `A_POS` or display `A+`), `saveClinicalProfile` (PATCH, `describeApiError` on failure, `onSaved` refresh only on success) |
| `apps/web/src/components/patients/clinical-profile.tsx` (new) | "Clinical Profile" section: renders only with `treatments:read` (read-only view); "Edit" and the form only with `treatments:write`; uses the existing `PATCH /patients/:id` through `patientsApi.update`; invalidates `['patient', id]` after success |
| `apps/web/src/app/(dashboard)/patients/page.tsx` | drawer renders `<ClinicalProfile>` |
| `apps/web/src/components/layout/nav-items.ts` | Patients nav item `requires: 'patients:read'` |
| `apps/api/src/modules/treatments/treatments-unmounted.spec.ts` | scans every `.ts` file under `apps/api/src` (outside `modules/treatments` and specs) for `TreatmentsModule`, `treatments.module` or `modules/treatments` references; mount fails the guard unless the controller declares `@RequirePermission` and the service no longer returns `patient: true` / `dentist: true`; exported detector `findTreatmentsMounts` is tested on nested-module and `require` samples **[CORRECTION, see Addendum E: this guard did NOT detect a directly registered `TreatmentsController` / `TreatmentsService`, bare-folder relative imports or computed `require` paths, and its safety condition passed on a single `@RequirePermission` anywhere; both were fixed in Addendum E.]** |
| `apps/web/src/__tests__/role-aware-ui.test.tsx` | existing navigation test updated to the new rule (assistant also loses Patients) |
| `apps/web/src/__tests__/clinical-profile.test.tsx` (new) | 24 tests |

### D.2 Behaviour by role
dentist — read and edit; receptionist, assistant, `clinic_admin`, `super_admin`, unknown/missing role — nothing rendered (no values, no controls). Read-only needs `treatments:read` without `treatments:write`; no role has that today, so the read-only branch is tested through the real `ADMIN_CLINICAL_GRANTS` mechanism (grant added, then restored), not a bypass. Patients nav: assistant and unknown roles do not see it; receptionist, dentist and administrators do (matches `patients:read`). The API remains the control (403 on a clinical write without `treatments:write`).

### D.3 Results (2026-12-05)
- `clinical-profile.test.tsx` 24 passed; `treatments-unmounted.spec.ts` 5 passed.
- **Full web: 29 suites, 628 passed. Full API: 50 suites passed, 11 skipped; 1,165 passed, 162 skipped.** API and web `tsc --noEmit` clean.
- Evidence types: server-rendered markup, pure functions, mocked API calls, source-text scan. **No DOM interaction, no browser, no real API, no database, no production.** The form's edit mode (open, type, submit) is not rendered or clicked in any test; only the save function it calls is tested. The 162 gated tests remain unrun.

### D.4 Remaining Phase 1 closure requirements
Owner diff review and commit; browser check of the clinical profile edit flow; gated database run on an approved new disposable database; dual-role decision (schema) if wanted; treatment module prerequisites before it is mounted. C1 classification unchanged (PARTIALLY IMPLEMENTED / PARTIALLY VERIFIED). Phase 1 is not closed.

---
## Addendum E — Focused remediation of the Addendum D review findings (2026-12-05; uncommitted)

### E.1 Fixed
| # | Finding | Fix (file:line) |
|---|---|---|
| 1 | Guard missed direct controller/service registration, bare-folder imports and indirect references | `apps/api/src/modules/treatments/treatments-unmounted.spec.ts`: `findTreatmentsReferences` (line 56) matches `TreatmentsModule`/`Controller`/`Service` by name and any import, `require`, dynamic `import()` or `export … from` specifier that resolves into the treatments folder (relative, `@modules/*`, `src/*`); computed paths mentioning the folder fail closed (line 63); comments are stripped first (`stripComments`, line 30) so comments, similar names (`TreatmentsModuleHelper`) and `treatments-report` do not false-positive |
| 2 | Safety condition passed on any single `RequirePermission` | `assessTreatmentsSafety` (line 70): each route handler is isolated and must carry its own `@RequirePermission`/`@RequireAnyPermission` (or the class must); `@Public` and untyped `any` bodies fail; services fail on `<patient|dentist|user|bookedBy|createdBy>: true`, nested `include` without `select`, empty option objects, `prisma.patient|user.find*` without `select`, and `SELECT *`; comments/imports do not count; no recognisable route fails closed |
| 3 | "Not recorded" looked like clearing a blood group | `apps/web/src/components/patients/clinical-profile.tsx:70` disables the option when a value exists and shows "cannot be cleared here"; `clinical-profile.ts:33` `bloodGroupClearable`; submitting a blank over an existing value sends nothing (no request, no refetch) |
| 4 | Comma-list corruption | `clinical-profile.ts:52` `buildClinicalPayload(form, original)` sends only changed fields (trimmed compare); `clinical-profile.ts:40` `clinicalLocks` makes a list that holds a comma-bearing entry read-only (`clinical-profile.tsx:77,82`) and never sends it; no API or schema change. **Limitation:** an editable list that is changed is still sent as one comma-separated string, so a NEW entry containing a comma will be split by the API |
| 5 | Stuck form after a failed refetch | `clinical-profile.ts:82` a rejected `onSaved` returns `{ok:true, changed:true, refreshFailed:true}` (the PATCH succeeded; never reported as a failed save); `clinical-profile.tsx:45` `finally { setSaving(false) }`; a visible notice says the latest values could not be loaded; no success banner is shown |

### E.2 Tests
- `treatments-unmounted.spec.ts`: 27 (real-tree tripwire; mounts by module, controller, service, deep relative, bare folder, require, dynamic, export-from, forwardRef, aliases; no-false-positive cases; safe/unsafe controller and service samples, including one-route-protected, import/comment-only, `@Public`, `any` body, ten unsafe service spellings).
- `clinical-profile.test.tsx`: 39 (was 24): not-recorded behaviour (disabled vs selectable, no request), changed-fields-only (unchanged, single, multiple, whitespace), comma lock including manipulated state, locked list rendered disabled, refetch failure vs failed PATCH, source contract for the `finally` reset.
- Edit-mode markup is rendered through a new `initialEditing` test prop; **clicking, typing and submitting are still not exercised** (no DOM, no browser).

### E.3 Results (2026-12-05, run for this remediation)
Web full: 29 suites, **643 passed**. API full: 50 suites passed, 11 skipped; **1,187 passed, 162 skipped**. API and web `tsc --noEmit` clean. Evidence types: unit, in-memory HTTP, server-rendered markup, source-text. **No browser, real-API, database-backed or production verification; the 162 gated tests were not run.**

### E.4 Limitations (honest)
The guard is text-based static analysis: it can false-positive (deliberately strict) and cannot prove runtime security; exotic indirection (computed paths outside the pattern, code generation, files outside `src`) can still evade it. Mounting the module still needs route-level authorisation tests, review and owner approval. Phase 1 remains **not closed**; classifications unchanged.

## Addendum F — Addendum E follow-up remediation (2026-12-06)
- **Refetch failure:** `refreshPatient` uses `invalidateQueries(..., { throwOnError: true })`; a failed refresh after a successful PATCH shows "saved, latest values could not be refreshed"; saving state always resets. Tested with a real `QueryClient` + `QueryObserver` (plain invalidation swallows the failure; `refreshPatient` rejects).
- **`original` mandatory** in `buildClinicalPayload`; no resend-everything fallback; missing original sends nothing. Comma-entry lock kept; no API contract change.
- **UI state:** reducer clears errors/notices on Edit reopen; explicit no-changes message; 51 clinical-profile tests (open/close, submit, double-submit, failed PATCH, failed refetch, unchanged, reopen).
- **Guard:** `treatments-unmounted.spec.ts` now covers Head/Options/Sse, wrong-permission, any-client Prisma access, create/update returns, whole-row SQL, decorator ordering, regex/comment scanning; unrecognised patterns fail closed. Still a source-text check, not proof of runtime security.
- **Results:** web 29 suites / 655 passed; API 50 suites passed, 11 skipped / 1,243 passed, 162 skipped (DB-gated, NOT run); both `tsc --noEmit` clean. Phase 1 remains OPEN.

## Addendum G — Focused guard corrections and evidence reconciliation (2026-12-06)
Resolves the independent Addendum F review. Test-only and documentation changes; no runtime guard, API, schema, role-model or web change. Phase 1 remains **OPEN**.

**Fixed (in `apps/api/src/modules/treatments/treatments-unmounted.spec.ts`)**
- **Permission semantics:** the assessor merged class and method permissions, but `PermissionsGuard` uses `getAllAndOverride`, so a method-level decorator replaces the class-level one per key. The assessor now mirrors that. Counter-example tests show a wrong method-level permission cannot pass because the class-level one is correct (and the reverse for writes). Several same-kind decorators on one target are ambiguous and fail closed.
- **Prisma access:** the 400-character window is gone. A patient/user call passes only if its own first argument is an object literal with `select: {` at its top level; neighbouring, nested, variable, spread and call-built arguments do not count.
- **Dynamic include:** `include: someVar`, shorthand `include`, spread-built include blocks, shorthand relations and variable relation values now fail closed. Relations must be allow-listed, `false`, or an object with a literal select.
- **Cleanup:** the dead no-op conditional was removed; HTTP-verb, `@Public`, other-handler and untyped-input detection now use string/comment-blanked text, so text in strings cannot add or hide a verb; several verbs on one member fail closed.
- **Tests:** guard spec 83 -> 117.

**Documented limitations that remain** (listed in the spec header and the limitation tests): helpers or repositories that wrap Prisma; options built in other functions or files; computed keys; results mapped/spread after the query; guards applied outside the controller (`@UseGuards`, module-level APP_GUARD, custom metadata decorators); false positives for relation-key text in strings and for `<person-relation>: true` inside a `select`. A pass is not a safety proof and does not authorise mounting `TreatmentsModule`.

**Deferred functional issue — Clinical Profile stale baseline (NOT changed; no save-workflow change)**
- *Scenario A:* the patient query refetches while Edit is open (another user, a background refresh). `submit` compares the form against the NEW `patient` prop, not the snapshot the session started from. A field the user did not touch but that changed on the server differs from the form's stale value, so it is treated as an edit and sent, silently reverting the other change.
- *Scenario B:* after a successful PATCH whose refetch fails, the component keeps the stale `patient`. The next Edit session starts from stale values and the comparison baseline is stale: restoring a field to its pre-save value can look unchanged and not be sent.
- *Proposed focused fix (future, web only, no API or schema change):* snapshot the patient once in the `edit` action and keep it in reducer state as `baseline`; build the payload from that baseline and send only fields the user changed relative to it; optionally send nothing for fields whose current server value differs from the baseline and show a "changed elsewhere, reload" notice; after a refresh failure, mark the profile stale and disable Edit until a refetch succeeds. Needs reducer and component tests.

**Evidence:** executed in this task: guard spec 117 passed; API full 50 suites passed, 11 skipped / 1,277 passed, 162 skipped (DB-gated, NOT run); API `tsc` clean. Reported from Addendum F and not re-run: web 655 passed, clinical-profile 51, web `tsc` clean. The web suite was not re-run because no web code changed. See the verification register §0A and §0B (the 2026-12-05 baseline in §0 is unchanged).

## Addendum H — Final minor corrections (2026-12-06)
Documentation and test-comment changes after the Addendum G review; no runtime, API, schema or policy change. The guard header no longer claims that unknown handler decorators fail closed; it now lists: unrecognised or composed route decorators and `@RequestMapping` are skipped; a literal `select` is not a sensitive-field allow-list (`select: { passwordHash: true }` passes); aliased and computed Prisma models are not seen; `_count: true` is a possible false positive; an untyped `@Body()` is a possible false negative; regex-versus-division remains heuristic. Five limitation tests added. Executed now: guard spec 122 passed; API `tsc --noEmit` clean. The full API and web suites were not re-run (no code change beyond the spec; the Addendum G / F figures stand as recorded). Phase 1 remains **OPEN**.
