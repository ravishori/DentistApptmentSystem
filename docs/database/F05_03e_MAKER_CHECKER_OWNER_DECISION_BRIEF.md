# F-05-03e — Maker-Checker Policy for Refunds — Owner Decision Brief

**Status:** APPROVED — CONDITIONS APPLY (2026-11-29; owner decision only)
**Author:** Claude (independent technical recommendation)
**Project authority:** Ravindra Kumar Shori — Business Owner, Database Architect, DBA, Lead Programmer
**Date:** 2026-11-29
**Depends on:** F-05-03 Option B ✅ APPROVED
**Primary source:** [docs/database/F05_03_GATE2_REMEDIATION_ANALYSIS.md](docs/database/F05_03_GATE2_REMEDIATION_ANALYSIS.md) §6, §10.

Evidence labels: VERIFIED / PARTIALLY VERIFIED / NOT VERIFIED / CONTRADICTED / REQUIRES OWNER DECISION.

---

## 0. Executive summary

Must a manual refund be **approved by someone other than the initiator**?

| Option | Policy | Recommended? |
|---|---|---|
| A | Mandatory maker-checker separation on all manual refunds | — |
| B | Configurable clinic-level policy (default ON, ownable at clinic level) | **Recommended** |
| C | Role-based + amount-threshold approval | — |

**Recommendation: Option B.** Default-on maker-checker for all clinics, overridable by `clinic_admin` with an audit trail, with an optional per-clinic threshold under which same-user approval is permitted. Preserves safety-by-default while matching real dental-clinic staffing realities (small clinics with one owner-dentist).

Webhook-originated refunds are **out of scope** for maker-checker (they carry no in-app approver; F-05-03c already handles them with `source='gateway'` + nullable approver).

---

## 1. Business problem

Rev 1.1 B11 requires a dentist-approved refund trail. The refund ledger (F-05-03 Option B, approved) records an `approver_user_id`. The open question: can the approver be the **same user** as the initiator?

- **Pro-separation:** classical anti-fraud control (two-person rule for money movement).
- **Pro-same-user:** a solo-dentist clinic (common at clinic size 1–2) has no second approver available for routine small refunds. A strict rule blocks legitimate operations.

### Role model today (VERIFIED)

[database/schema.prisma:39–47](database/schema.prisma:39):
```
enum UserRole { super_admin | clinic_admin | dentist | receptionist | assistant }
```

- `super_admin` — platform admin, cross-clinic.
- `clinic_admin` — per-clinic admin (likely owner-dentist).
- `dentist` — treating staff.
- `receptionist`, `assistant` — operational staff.

No separate "finance" or "owner-dentist" role. The clinic-admin is typically the solo-dentist in small practices.

---

## 2. Current verified implementation

- No refund approval UI or API exists (NOT IMPLEMENTED).
- Refunds flow in exclusively via Razorpay webhook (`refund.processed`) today.
- No approver column, no approval flow (NOT IMPLEMENTED).

---

## 3. Alternatives

### 3.1 Option A — Mandatory maker-checker (strict)

Every manual refund **must** be approved by a user whose `user_id ≠ requester_user_id`. API refuses self-approval unconditionally.

Approver must be in roles `{dentist, clinic_admin, super_admin}`. Receptionist / assistant may **not** approve.

### 3.2 Option B — Configurable clinic-level policy (RECOMMENDED)

A new per-clinic setting (stored in `clinics.settings` JSON or a new column; design-only, no schema change authorised here):

```
refund_policy: {
  maker_checker_required: boolean,            // default true
  self_approval_threshold_inr: number | null, // null = never allow self-approval; number = below this amount, self-approval allowed
  approver_roles: [role, ...]                 // default ['dentist', 'clinic_admin', 'super_admin']
}
```

Default: `maker_checker_required = true`, `self_approval_threshold_inr = null`, `approver_roles = ['dentist','clinic_admin','super_admin']`.

Clinics may override via a `clinic_admin`-only API, with an `audit_logs` row per setting change.

### 3.3 Option C — Role-based + amount-threshold approval

Fixed matrix independent of clinic:
- Refund ≤ ₹500: any of `{receptionist, assistant}` + no approval needed (within their role authority).
- ₹500 < refund ≤ ₹5 000: `dentist` initiator, same-user approval permitted.
- > ₹5 000: strict maker-checker; approver must be `clinic_admin` or `super_admin`.

---

## 4. Advantages / disadvantages

| Dimension | A (strict) | **B (configurable)** | C (threshold) |
|---|---|---|---|
| Anti-fraud strength (default) | Highest | High (default-on) | Medium |
| Fits solo-dentist clinic | ❌ blocks routine small refunds | ✅ opt-in exception | ⚠️ via threshold only |
| Owner control | None (rule is rigid) | Full (per-clinic) | None (platform-wide) |
| Audit complexity | Low | Medium (policy changes audited) | Low |
| User-interface complexity | Low | Medium (settings UI) | Medium (threshold UI) |
| Policy evolution | Platform-wide change | Per-clinic | Platform-wide |
| Interaction with webhook refunds | Out of scope (gateway source) | Out of scope | Out of scope |
| Emergency handling | Needs separate break-glass | Policy override is already the knob | Threshold cannot be raised under duress |

---

## 5. Financial-integrity implications

- A: safest; may create operational pressure to bypass the system (e.g., cash refunds off-ledger) in solo clinics — **a real risk** given target market.
- B: safe by default; places the override under `clinic_admin` with per-change audit logging.
- C: predictable but inflexible; the threshold choice is **REQUIRES OWNER DECISION** per clinic economics.

---

## 6. Database / Prisma implications

Design only. No schema change authorised.

- A: no new fields beyond F-05-03c's approver columns.
- B: `clinics.settings` JSON key `refund_policy` OR a new `clinic_refund_policy` table. CHECK constraints enforce `approver_user_id ≠ requester_user_id` conditionally based on policy — too complex for DB-level CHECK; must be enforced at API layer **with audit trail of policy state at the time of refund** (`audit_logs.meta.policy_snapshot`).
- C: a `payment_amount_threshold` numeric constant; same API-layer enforcement.

---

## 7. NestJS service implications

- A: single API-layer check in `RefundsService.approve()`: `throw if approver.id === refund.requested_by_id`.
- B: fetch clinic policy; conditionally enforce; log the resolved policy snapshot into audit row.
- C: fetch refund amount; compare to threshold; apply rule; log.

---

## 8. Dentist approval requirements (Rev 1.1 B11)

All three options honour the B11 trail: `approver_user_id`, `approved_at` populated. The difference is whether that user may be the initiator.

B11 is **silent** on whether maker and checker must differ — this brief treats that as open for owner decision.

---

## 9. Clinic configuration requirements

- A: none.
- B: new setting surface + migration (design-only).
- C: platform-wide constant.

---

## 10. Audit implications (shared with F-04 contract)

Every refund approval must write:
- `audit_logs.action = 'approve'` (requires enum expansion — see remediation §6.5) or `audit_logs.action = 'update', meta.event = 'refund.approved'` (fallback without enum change).
- `meta.initiator_user_id`, `meta.approver_user_id`, `meta.policy_snapshot`, `meta.same_user_permitted_reason` (if applicable).

Every policy change must write:
- `audit_logs.action = 'update'`, `entityType = 'clinic'`, `meta.setting = 'refund_policy'`, `oldData`, `newData`.

---

## 11. Emergency / exception handling

- A: requires a separate "break-glass" procedure (manual DB intervention + audit). Operationally brittle.
- B: emergency = policy override; still auditable.
- C: emergency not supported without code change.

---

## 12. Security risks

| Risk | A | B | C |
|---|---|---|---|
| Insider self-approval | Prevented | Prevented when default; permitted if `clinic_admin` overrides | Permitted below threshold |
| Policy-lax clinics | N/A | Audit trail of overrides | N/A (fixed) |
| Attacker gaining `clinic_admin` | Can approve only if maker is distinct | Can relax policy, then self-approve | Can approve below threshold |
| Mitigation | Separate finance role (NOT PRESENT today) | Alert on policy change + rate-limit | Platform-wide, no clinic lever |

For Option B, recommended mitigation: policy-change alert + require re-authentication (reauth) on policy toggle; limit toggles to one per 24h; surface in admin dashboard.

---

## 13. Testing implications

Shared across options:
- Unit: approval allowed / rejected per policy.
- Integration: policy change → audit log row.
- Security: unauthorised role attempts approval → 403.

Option B adds:
- Unit: policy snapshot captured in audit row at approval time (so policy mutation after the fact does not falsify history).
- Integration: policy override + self-approval below threshold accepted; above threshold rejected.

---

## 14. Interaction with webhook-originated refunds

Webhook refunds have `source='gateway'` and nullable approver (F-05-03c). Maker-checker does **not** apply. Documentation must be explicit so operators do not expect approval records on gateway-initiated rows.

---

## 15. Dependencies

- F-05-03 (ledger) ✅
- F-05-03c (approver semantics) ✅
- F-04 audit contract — design produced, pending adoption.
- AuditAction enum expansion — recommended; not approved.

---

## 16. Recommendation

**Option B — Configurable clinic-level policy, default-on, overridable by `clinic_admin` with full audit.**

Rationale:
- Safe by default (satisfies anti-fraud intuition of Option A at install time).
- Operationally viable for solo-dentist clinics (which Option A blocks).
- Not platform-wide-rigid like Option C.
- Policy snapshots captured per-approval protect audit integrity against post-hoc tampering.

Mandatory conditions if Option B is approved:

1. Default policy: `maker_checker_required = true`, `self_approval_threshold_inr = null`, `approver_roles = ['dentist','clinic_admin','super_admin']`.
2. Only `clinic_admin` (not `dentist`, `receptionist`, `assistant`) may change clinic refund policy.
3. Every policy change writes an `audit_logs` row.
4. Every refund approval captures the **resolved policy snapshot** into `audit_logs.meta.policy_snapshot`.
5. Policy toggle rate-limited (one change per 24h per clinic; owner may lift via `super_admin`).
6. Receptionist and assistant roles may **never** approve refunds, regardless of policy.
7. Webhook-originated refunds (`source='gateway'`) are not subject to maker-checker.
8. UI must display current policy and recent policy changes to `clinic_admin`.

---

## 17. Owner decision record

- Selected option: **B — Configurable clinic-level policy, default ON**
- Decision status: **APPROVED — CONDITIONS APPLY**
- Approved by: **Ravindra Kumar Shori** (Business Owner, Database Architect, DBA, Lead Programmer)
- Decision date: **2026-11-29**
- Rationale: Safe by default (maker-checker required); operationally viable for solo-dentist clinics via `clinic_admin` override; per-approval policy snapshot protects audit integrity against post-hoc policy edits.
- Mandatory conditions (as approved):
  1. Default `maker_checker_required = true`.
  2. Default `self_approval_threshold_inr = null`.
  3. Default approver roles: `dentist`, `clinic_admin`, `super_admin`.
  4. Only `clinic_admin` may modify clinic-level refund policy.
  5. Policy changes must be audited.
  6. Every refund approval must capture the resolved policy snapshot.
  7. Receptionist and assistant roles must **never** approve refunds.
  8. Webhook-originated refunds are exempt from maker-checker.
  9. Preserve the documented policy-change controls, including audit trail and rate limiting.
  10. Record any policy override and its reason.
- Approval scope: **owner decision only**. Implementation status: **NOT IMPLEMENTED**. Production adoption: **NOT AUTHORISED**.
- Implementation dependencies: F-05-03 Option B ✅; F-04 audit contract ✅ (design); AuditAction enum expansion authorised in F-04 conditions (design only).

Original alternatives and technical analysis in §§ 1–16 are preserved for audit traceability.

---

## 18. Related documents

- [docs/database/F05_03_GATE2_REMEDIATION_ANALYSIS.md](docs/database/F05_03_GATE2_REMEDIATION_ANALYSIS.md)
- [docs/database/F05_03_GATE2_TECHNICAL_VERIFICATION.md](docs/database/F05_03_GATE2_TECHNICAL_VERIFICATION.md)
- [docs/database/F05_03_OWNER_DECISION_BRIEF.md](docs/database/F05_03_OWNER_DECISION_BRIEF.md)
- [docs/database/F05_03f_REFUND_RESERVATION_OWNER_DECISION_BRIEF.md](docs/database/F05_03f_REFUND_RESERVATION_OWNER_DECISION_BRIEF.md)
