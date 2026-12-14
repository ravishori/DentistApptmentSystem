# Document Register

| | |
|---|---|
| Created | 2026-12-12 |
| Basis | Phase A read-only discovery plus Phase B link checks, repository state as in [`README.md`](README.md). Line numbers are as of that state. |
| Note | This register classifies **documents**, not features. Feature status lives only in [PFSR](../PROJECT_FEATURE_STATUS.md). |

## 1. Authoritative

| Document | Rank / role | Evidence |
|---|---|---|
| [`AGENTS.md`](../../AGENTS.md) | 1. Governance and safety; overrides all | [`PROJECT_DOCS_README.md`](../project/PROJECT_DOCS_README.md) lines 54-55 |
| [`docs/PROJECT_FEATURE_STATUS.md`](../PROJECT_FEATURE_STATUS.md) | 2. The only feature register; authoritative for what works | README lines 29, 56; `AGENTS.md` §1; Master Report line 237 |
| `database/schema.prisma`, `apps/**` source | 3. Current implementation | README line 57 |
| [`ARCHITECTURE.md`](../../ARCHITECTURE.md) | 4. Architecture *intent* only (see [`ARCHITECTURE_AUDIT.md`](ARCHITECTURE_AUDIT.md)) | README line 58 |
| [BRD](../project/BRD_DentalEase_v1.0.md), [FRD](../project/FRD_DentalEase_v1.0.md), [RBAC](../project/RBAC_Permissions_Matrix_v1.0.md), [Clinical](../project/Clinical_Workflow_Specification_v1.0.md) and [Financial](../project/Financial_Workflow_Specification_v1.0.md) workflows, [NFR](../project/NFR_Security_Requirements_v1.0.md), [PAC](../project/Production_Acceptance_Criteria_v1.0.md) | 5. Approved requirements and acceptance criteria | README line 59 |
| [Master Progress Report](../project/DENTALEASE_MASTER_PROGRESS_REPORT.md), [Development Log](../project/DENTALEASE_DEVELOPMENT_PROGRESS_LOG.md), [Verification Evidence](../project/DENTALEASE_VERIFICATION_EVIDENCE.md) | Project-level reporting; summarises PFSR, never replaces it | README line 30; Master Report line 11 |
| [`docs/OBSERVABILITY.md`](../OBSERVABILITY.md) | Logging, alerting, retry rules | `AGENTS.md` §5 |
| [`docs/project/DEVELOPMENT_DOCUMENTATION_POLICY.md`](../project/DEVELOPMENT_DOCUMENTATION_POLICY.md) | Governs documentation-vs-implementation discipline only; its named "authoritative progress record" is overridden (see AUD-002) | README line 21 |

## 2. Outdated or imported from another project

| Document | Why | Evidence |
|---|---|---|
| [`MASTER_PROJECT_TRACKER.md`](../project/MASTER_PROJECT_TRACKER.md) | Imported from `ravishori/Ai-Dentist-System-Webapp` (Cognito OIDC, M0-M7/C3); not DentalEase | Tracker lines 1-4; README line 22; precedence rank 6 (README line 60) |
| [`DEVELOPMENT_DOCUMENTATION_POLICY.md`](../project/DEVELOPMENT_DOCUMENTATION_POLICY.md) status vocabulary and "Authoritative progress record" | Imported; superseded for DentalEase by PFSR and `AGENTS.md` | Policy lines 4, 28; README line 21 |
| [`SESSION_CHECKPOINT.md`](../project/SESSION_CHECKPOINT.md) | Point-in-time (2026-11-23, branch `security/remediation-sprint-01`) | Lines 3-5 |
| PFSR §11 "Latest verified Git commit" | Names `3e6defb` (2026-10-21) as application-code baseline | PFSR §11 |
| PFSR §1 lines about tests and migrations | "No frontend tests… no auth tests" and "no `prisma/migrations` history" are contradicted by PFSR §2 | See AUD-009 |
| `F04_APPX_FINAL_OWNER_DECISION_PACK*.md` (base, `_V1_1` … `_V1_10`) | 11 versions; only the latest can be current | `docs/database/` listing |
| `ARCHITECTURE.md` stack and RLS statements | Describe TypeORM, `tenants`/`tenant_id`, enforced RLS | See [`ARCHITECTURE_AUDIT.md`](ARCHITECTURE_AUDIT.md) |
| Root `BRD.txt`, `BRD enhnanced.txt`, `AI_Dentist_System_Feature_Report_2026-10-02.docx` | Pre-date the controlled BRD v1.0; untouched by this work | Repo root listing |

## 3. Overlapping (keep one source of truth)

| Topic | Documents | Where the truth lives |
|---|---|---|
| Feature status | PFSR; Master Report §4; imported tracker | PFSR only |
| Owner decisions | [`OWNER_DECISION_REGISTER.md`](../database/OWNER_DECISION_REGISTER.md), [`CH1A_DBA_DECISION_REGISTER.md`](../database/reviews/CH1A_DBA_DECISION_REGISTER.md), `F04_APPX_*`, `PAY01_*` briefs, Master Report §7, PFSR §8 | Each register for its own decisions; PFSR §3A "Owner decision" column points at them |
| Database completion | [`DATABASE_MODULE_COMPLETION_MATRIX.md`](../database/DATABASE_MODULE_COMPLETION_MATRIX.md), [`DATABASE_OBJECT_COMPLETION_MATRIX.md`](../database/DATABASE_OBJECT_COMPLETION_MATRIX.md), [`DATABASE_OBJECT_INVENTORY.md`](../database/DATABASE_OBJECT_INVENTORY.md) | Database objects only; feature rows N1-N5 in PFSR |
| Roadmap and gates | [Roadmap](../project/DENTALEASE_CONSOLIDATED_REMEDIATION_RELEASE_ROADMAP_V1.0.md), PFSR §2/§9, [PAC](../project/Production_Acceptance_Criteria_v1.0.md) | PFSR §2 for current state; PAC for launch criteria |
| Security review | [`docs/security/*`](../security/sensitive-data-authorisation-review.md), [`SEC02_PHASE1_FINAL_IMPLEMENTATION_REPORT.md`](../project/SEC02_PHASE1_FINAL_IMPLEMENTATION_REPORT.md) | SEC-02 report for phase 1 detail; PFSR rows A4, C1, H1 for status |

## 4. Broken or unverifiable references

| Reference | Where cited | Finding |
|---|---|---|
| `docs/database/DATABASE_GAP_ASSESSMENT.md` | README line 35 | File absent from the repository (not tracked, not in `docs/database/`). |
| `docs/database/DATABASE_REMEDIATION_PLAN.md` ("R-01 … R-19") | README line 37 | File absent. Other documents still refer to R-01/R-02 (branch name `db/r01-r02-prep`). |
| `AGENTS.md` §6 "`docs/database/` (gap assessment, remediation plan, diagnostics)" | `AGENTS.md` | Same two files absent; not edited here (`AGENTS.md` is out of scope for this change). |

The README now carries a note on the first two (added 2026-12-12). All relative links created in `docs/audit/` were resolved to existing files before publication (see [snapshot](snapshots/AUDIT_2026-12-12.md) §5).

## 5. Update rule

Append a dated row when a document's role changes; do not delete rows. Do not use this register to track feature status.
