-- WP-TP-1 attribution: who accepted a treatment plan and who completed a plan item.
-- NULLABLE and deliberately NOT backfilled: existing rows keep NULL (their history, if any, is in audit_logs). accepted_at, completed_at already exist.
ALTER TABLE "treatment_plans" ADD COLUMN "accepted_by_id" UUID;
ALTER TABLE "treatment_plans" ADD CONSTRAINT "treatment_plans_accepted_by_id_fkey" FOREIGN KEY ("accepted_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "treatment_plan_items" ADD COLUMN "completed_by_id" UUID;
ALTER TABLE "treatment_plan_items" ADD CONSTRAINT "treatment_plan_items_completed_by_id_fkey" FOREIGN KEY ("completed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
