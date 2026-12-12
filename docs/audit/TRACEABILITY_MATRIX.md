# Traceability Matrix

| | |
|---|---|
| Created | 2026-12-12 |
| Purpose | Show where requirements, designs, decisions and work packages attach to **PFSR feature IDs**. It stores no status: look the ID up in [PFSR §4](../PROJECT_FEATURE_STATUS.md). |
| Limits | Built from documents' own headings and the FRD's existing traceability columns. The FRD's per-row "PFSR feature" column uses legacy or section-letter references (for example `A, B`, `G-`, `F-`, `P4`) that do not always resolve to a current PFSR ID; a requirement-by-requirement reconciliation has **not** been done (AUD-013 below). |

## 1. Requirement set to PFSR sections

| Source | ID scheme | PFSR sections it maps to |
|---|---|---|
| [BRD](../project/BRD_DentalEase_v1.0.md) | `BR-VIS`, `BR-GOAL`, `BR-USR`, `BR-SCP`, `BR-CST`, `BR-OPEN`, `BR-OOS`, `BR-DEP` | A-P (via FRD) |
| [FRD](../project/FRD_DentalEase_v1.0.md) | `FR-AUTH-*`, `FR-TEN-*`, `FR-CFG-*`, `FR-SCHED-*`, `FR-APT-*`, `FR-PAT-*`, `FR-CLIN-*` and later groups; each row lists BR ids and a PFSR reference | A (auth), B (tenancy), K/D7 (config), D (scheduling, appointments), C (patients), H (clinical), F/G (billing, analytics), I/J (notifications, WhatsApp) |
| [RBAC matrix](../project/RBAC_Permissions_Matrix_v1.0.md) | roles and routes | A4, C1, H1, L3 |
| [Clinical workflow](../project/Clinical_Workflow_Specification_v1.0.md) | workflow steps | C, D, H, I |
| [Financial workflow](../project/Financial_Workflow_Specification_v1.0.md) | workflow steps | F, G |
| [NFR security](../project/NFR_Security_Requirements_v1.0.md) | `NFR-*` | A, B, M, N |
| [PAC](../project/Production_Acceptance_Criteria_v1.0.md) | launch / security / operational gates | PFSR §2 gates; M, N, O |

## 2. Work packages, designs and decisions to PFSR IDs

| Item | Type | PFSR IDs | Document |
|---|---|---|---|
| CH-1 primary and mixed dentition | feature (committed locally, `2a037e2`) | **H4** (new 2026-12-12), H2 | [`CHARTING_DESIGN.md`](../features/charting/CHARTING_DESIGN.md) |
| CH-1A tooth-FDI CHECK migration and PG16 CI job | migration + CI (uncommitted here) | **N5** (new), N2, O3 | [`CH1A_DBA_DECISION_REGISTER.md`](../database/reviews/CH1A_DBA_DECISION_REGISTER.md); `database/migrations/20261208120000_teeth_fdi_supported_set/` |
| WP-BILL-1 / 1A / 1B (money calculation and ledger amount) | work packages (uncommitted) | **F7** (new), F1, F2, F3, F5 | PFSR F7 row; PFSR §10 |
| WP-BILL-2 (DB-backed verification of the above) | not started | F7 | recorded as next action in PFSR F7 |
| SEC-01 Twilio signature | remediation | J4, J11 | [Roadmap](../project/DENTALEASE_CONSOLIDATED_REMEDIATION_RELEASE_ROADMAP_V1.0.md) §5 |
| SEC-02 sensitive-data authorisation | remediation | A4, C1, H1, H2, L3 | [`SEC02_PHASE1_FINAL_IMPLEMENTATION_REPORT.md`](../project/SEC02_PHASE1_FINAL_IMPLEMENTATION_REPORT.md) |
| SEC-05A-1 Swagger gate | remediation (uncommitted) | M7 | PFSR M7 row |
| DB-01 to DB-03 (PR #4 review, access/recovery, migration adoption) | remediation | N1, N2, N3, N4 | Roadmap §5; [`DBA_REVIEW_PACK_PR4.md`](../database/DBA_REVIEW_PACK_PR4.md) |
| OWN-01 to OWN-05 | owner decisions | N1, N2 | [`OWNER_DECISION_REGISTER.md`](../database/OWNER_DECISION_REGISTER.md) |
| PAY01 / F04_APPX / F05_03 | database owner-decision series | F1, F2, F5, D2 | `docs/database/` briefs |
| OD-DC-01 to 09 | charting owner decisions | H2, H4 | `CHARTING_DESIGN.md`; README line 50 |

## 3. Gaps in traceability

| ID | Gap |
|---|---|
| AUD-013 | The FRD's PFSR reference column is not reconciled with current IDs (see Limits). |
| AUD-014 | PAC criteria and NFR items are not individually mapped to PFSR rows. |
| AUD-015 | Billing work packages had no PFSR row before 2026-12-12 (now F7). Other uncommitted work (for example error-management phases, SEC-03) appears in PFSR §10 text but was not checked here for row coverage. |

(AUD-013 to AUD-015 are registered in [`AUDIT_FINDINGS_REGISTER.md`](AUDIT_FINDINGS_REGISTER.md) section A.)
