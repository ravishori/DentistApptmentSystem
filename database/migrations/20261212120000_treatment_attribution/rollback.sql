-- Rollback of 20261212120000_treatment_attribution. Drops the attribution columns (their values are lost; audit_logs keeps the history).
ALTER TABLE "treatment_plan_items" DROP CONSTRAINT IF EXISTS "treatment_plan_items_completed_by_id_fkey";
ALTER TABLE "treatment_plan_items" DROP COLUMN IF EXISTS "completed_by_id";
ALTER TABLE "treatment_plans" DROP CONSTRAINT IF EXISTS "treatment_plans_accepted_by_id_fkey";
ALTER TABLE "treatment_plans" DROP COLUMN IF EXISTS "accepted_by_id";
