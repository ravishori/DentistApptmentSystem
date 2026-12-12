# Audit Classification Map

| | |
|---|---|
| Created | 2026-12-12 |
| Purpose | Translate the owner's classification terms into the vocabulary already used by [PFSR](../PROJECT_FEATURE_STATUS.md) so that **no second vocabulary or register exists**. |
| Authority | `AGENTS.md` line 8 (combined statuses); PFSR §3A lines 74-77 (two-axis definitions). |

## Existing PFSR vocabulary (unchanged)

**Combined status (PFSR §3, §4):** COMPLETE — VERIFIED, IMPLEMENTED — PARTIALLY VERIFIED, PARTIALLY IMPLEMENTED, BLOCKED, NOT IMPLEMENTED, NOT VERIFIED, DEFERRED.

**Implementation axis (PFSR §3A):** FULLY IMPLEMENTED, PARTIALLY IMPLEMENTED, NOT IMPLEMENTED, NOT ASSESSED.

**Verification axis (PFSR §3A):** FULLY VERIFIED, PARTIALLY VERIFIED, NOT VERIFIED, BLOCKED / OWNER DECISION REQUIRED.

## Owner term to PFSR term

| Owner term | PFSR equivalent | Caution |
|---|---|---|
| VERIFIED | Verification axis: **FULLY VERIFIED** (combined: COMPLETE — VERIFIED) | "Verified" in PFSR always means non-production evidence (PFSR §3A line 72). Always name the evidence type: unit, mocked HTTP, database-backed (disposable), live API, browser. Production is a separate claim and is never implied (`AGENTS.md` §1). |
| IMPLEMENTED | Implementation axis: **FULLY IMPLEMENTED** | Not "code exists". Finishing the code is not completion while the row still lists a defect or missing scope (`AGENTS.md` §1). The imported policy's "IMPLEMENTED = code exists" ([`DEVELOPMENT_DOCUMENTATION_POLICY.md`](../project/DEVELOPMENT_DOCUMENTATION_POLICY.md) line 28) is **not** the PFSR meaning. |
| PARTIAL | **PARTIALLY IMPLEMENTED** (implementation axis) or **PARTIALLY VERIFIED** (verification axis) | The word alone is ambiguous: always say which axis. |
| BLOCKED | Verification axis: **BLOCKED / OWNER DECISION REQUIRED**; combined status: BLOCKED | Used when progress needs an owner decision, migration approval or external dependency. |
| MISSING | Implementation axis: **NOT IMPLEMENTED** | PFSR also files deferred and blocked-before-code rows here (§3A line 77). Use the row's Gaps cell to say "absent" vs "deferred". |
| UNVERIFIED | Verification axis: **NOT VERIFIED** | No usable evidence. Distinct from NOT ASSESSED, which means the implementation was never judged. |
| DEFERRED | **DEFERRED** (combined) | PFSR maps it to Not implemented / Blocked in §3A. Requires an approved decision to postpone. |
| (no owner term) | **NOT ASSESSED** | Kept; dropping it would hide features whose completeness was never judged. |

## Rules

- A document in `docs/audit/` never introduces MISSING, UNVERIFIED, PARTIAL or any other word as a **status value**; they are reading aids only.
- Passing tests do not raise the implementation class; a higher test count alone never upgrades verification; mock tests are not real-provider verification (`AGENTS.md` §1).
- Code on an unmerged or uncommitted tree is reported as branch-only / uncommitted, never as integrated ([`DEVELOPMENT_DOCUMENTATION_POLICY.md`](../project/DEVELOPMENT_DOCUMENTATION_POLICY.md) line 30).
- The finding severity words used in [`AUDIT_FINDINGS_REGISTER.md`](AUDIT_FINDINGS_REGISTER.md) (P0, P1, P2) follow PFSR §5.1 / §9 and the [roadmap](../project/DENTALEASE_CONSOLIDATED_REMEDIATION_RELEASE_ROADMAP_V1.0.md).
