# DentalEase Audit Documentation — Index and Rules

| | |
|---|---|
| Created | 2026-12-12 (Phase B of the owner's audit-documentation requirement) |
| Repository state | Branch `db/r01-r02-prep`, HEAD `2a037e2` (CH-1, local only). The working tree holds many uncommitted changes (see [`REMEDIATION_LOG.md`](REMEDIATION_LOG.md)). |
| Scope | Documentation discovery and cross-referencing only. **No product audit has been performed and none of these documents is production evidence.** |
| Production readiness | **Not claimed.** The gates in [PFSR §2](../PROJECT_FEATURE_STATUS.md) are open. |

## The one rule

[`docs/PROJECT_FEATURE_STATUS.md`](../PROJECT_FEATURE_STATUS.md) (PFSR) is the **only feature register** ([`PROJECT_DOCS_README.md`](../project/PROJECT_DOCS_README.md) line 29: "the only one — do not create another"). Nothing in `docs/audit/` re-lists features with their own statuses, counts or percentages. Every audit item points at a PFSR feature ID, and where a status is needed it is quoted from PFSR with its date.

- No completion percentage and no combined/averaged count is published here (`AGENTS.md` §1; Master Report §2 "NOT PUBLISHED").
- Evidence tags follow PFSR: **[R]** re-run on the stated date, **[H]** historical or reported by another session and not re-run.
- Governance: [`AGENTS.md`](../../AGENTS.md) overrides everything; precedence list in [`PROJECT_DOCS_README.md`](../project/PROJECT_DOCS_README.md) lines 54-60.

## Files

| File | Purpose |
|---|---|
| [`AUDIT_CLASSIFICATION_MAP.md`](AUDIT_CLASSIFICATION_MAP.md) | Maps the owner's terms (VERIFIED, IMPLEMENTED, PARTIAL, BLOCKED, MISSING, UNVERIFIED, DEFERRED) onto the existing PFSR vocabulary. No new status values. |
| [`DOCUMENT_REGISTER.md`](DOCUMENT_REGISTER.md) | Which documents are authoritative, outdated, overlapping or broken-linked, with evidence. |
| [`AUDIT_FINDINGS_REGISTER.md`](AUDIT_FINDINGS_REGISTER.md) | Documentation conflicts and open audit findings, each with an `AUD-` ID, a PFSR feature ID where one applies, and a source citation. |
| [`TRACEABILITY_MATRIX.md`](TRACEABILITY_MATRIX.md) | Requirement-document set to PFSR feature IDs. Links, not statuses. |
| [`ARCHITECTURE_AUDIT.md`](ARCHITECTURE_AUDIT.md) | `ARCHITECTURE.md` vs PFSR §1 and the code, as far as read in Phase A/B. |
| [`REMEDIATION_LOG.md`](REMEDIATION_LOG.md) | Cross-reference to remediation work and its state; not a copy of the roadmap. |
| [`snapshots/AUDIT_2026-12-12.md`](snapshots/AUDIT_2026-12-12.md) | Dated, immutable snapshot of the PFSR counts and repository state at creation. |

## Conventions for files in this folder

1. **Header table** with created date, repository state and a statement of what the document is not (not production evidence).
2. **IDs:** findings use `AUD-NNN` (`AUDIT_FINDINGS_REGISTER.md` only); feature references use existing PFSR IDs only. New product features get a new PFSR ID in PFSR, never here.
3. **Status words** are PFSR's (see the map). A row quoting a status must name its source and date.
4. **Updates:** append dated entries; never delete a finding or risk unless it is resolved, and say how (`AGENTS.md` §1). Snapshots are never edited; a new snapshot gets a new dated file.
5. **Citations:** file path plus line number, as of the stated repository state. Line numbers drift; re-verify before relying on them.
6. **No secrets, patient data or credentials.** Do not read or quote the root `.env`.
7. **Change control:** a change to a feature status still goes through PFSR (`AGENTS.md` §1, two-axis rule). `scripts/check-feature-status.mjs` does not treat `docs/audit/**` as feature-defining.
8. **Line endings:** keep each file's existing convention and never convert one. Most tracked documents in the repository are LF; `PROJECT_FEATURE_STATUS.md` and every file in `docs/audit/` are CRLF, so files in this folder stay CRLF. `PROJECT_DOCS_README.md` is LF.
