# 20261212120000_treatment_attribution (WP-TP-1)

Adds `treatment_plans.accepted_by_id` and `treatment_plan_items.completed_by_id` (nullable UUID, FK to `users`, `ON DELETE SET NULL`).
`accepted_at` and `completed_at` already exist. No backfill, no data change, no index (read by primary key only).

- Compatibility: purely additive; code that does not write the columns keeps working.
- Rehearsal: replayed on a disposable PostgreSQL 18 cluster (127.0.0.1:55432) in WP-TP-1 verification; see PFSR H3.
- Rollback: `rollback.sql` (loses the column values; `audit_logs` retains history).
- NOT applied to any development, shared or production database. Owner approval required.
