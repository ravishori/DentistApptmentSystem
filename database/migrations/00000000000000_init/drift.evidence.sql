-- DropForeignKey
ALTER TABLE "appointment_slots" DROP CONSTRAINT "appointment_slots_chair_id_fkey";

-- DropForeignKey
ALTER TABLE "appointment_slots" DROP CONSTRAINT "appointment_slots_clinic_id_fkey";

-- DropForeignKey
ALTER TABLE "appointment_slots" DROP CONSTRAINT "appointment_slots_dentist_id_fkey";

-- DropForeignKey
ALTER TABLE "appointments" DROP CONSTRAINT "appointments_booked_by_user_id_fkey";

-- DropForeignKey
ALTER TABLE "appointments" DROP CONSTRAINT "appointments_cancelled_by_fkey";

-- DropForeignKey
ALTER TABLE "appointments" DROP CONSTRAINT "appointments_chair_id_fkey";

-- DropForeignKey
ALTER TABLE "appointments" DROP CONSTRAINT "appointments_clinic_id_fkey";

-- DropForeignKey
ALTER TABLE "appointments" DROP CONSTRAINT "appointments_dentist_id_fkey";

-- DropForeignKey
ALTER TABLE "appointments" DROP CONSTRAINT "appointments_patient_id_fkey";

-- DropForeignKey
ALTER TABLE "appointments" DROP CONSTRAINT "appointments_rescheduled_from_id_fkey";

-- DropForeignKey
ALTER TABLE "appointments" DROP CONSTRAINT "appointments_slot_id_fkey";

-- DropForeignKey
ALTER TABLE "chairs" DROP CONSTRAINT "chairs_clinic_id_fkey";

-- DropForeignKey
ALTER TABLE "clinic_subscriptions" DROP CONSTRAINT "clinic_subscriptions_clinic_id_fkey";

-- DropForeignKey
ALTER TABLE "dental_charts" DROP CONSTRAINT "dental_charts_clinic_id_fkey";

-- DropForeignKey
ALTER TABLE "dental_charts" DROP CONSTRAINT "dental_charts_patient_id_fkey";

-- DropForeignKey
ALTER TABLE "diagnoses" DROP CONSTRAINT "diagnoses_clinic_id_fkey";

-- DropForeignKey
ALTER TABLE "diagnoses" DROP CONSTRAINT "diagnoses_patient_id_fkey";

-- DropForeignKey
ALTER TABLE "diagnoses" DROP CONSTRAINT "diagnoses_tooth_id_fkey";

-- DropForeignKey
ALTER TABLE "diagnoses" DROP CONSTRAINT "diagnoses_visit_id_fkey";

-- DropForeignKey
ALTER TABLE "doctor_availabilities" DROP CONSTRAINT "doctor_availabilities_clinic_id_fkey";

-- DropForeignKey
ALTER TABLE "doctor_availabilities" DROP CONSTRAINT "doctor_availabilities_dentist_id_fkey";

-- DropForeignKey
ALTER TABLE "doctor_schedules" DROP CONSTRAINT "doctor_schedules_chair_id_fkey";

-- DropForeignKey
ALTER TABLE "doctor_schedules" DROP CONSTRAINT "doctor_schedules_clinic_id_fkey";

-- DropForeignKey
ALTER TABLE "doctor_schedules" DROP CONSTRAINT "doctor_schedules_dentist_id_fkey";

-- DropForeignKey
ALTER TABLE "documents" DROP CONSTRAINT "documents_clinic_id_fkey";

-- DropForeignKey
ALTER TABLE "documents" DROP CONSTRAINT "documents_patient_id_fkey";

-- DropForeignKey
ALTER TABLE "documents" DROP CONSTRAINT "documents_uploaded_by_id_fkey";

-- DropForeignKey
ALTER TABLE "documents" DROP CONSTRAINT "documents_visit_id_fkey";

-- DropForeignKey
ALTER TABLE "family_groups" DROP CONSTRAINT "family_groups_clinic_id_fkey";

-- DropForeignKey
ALTER TABLE "family_groups" DROP CONSTRAINT "family_groups_head_patient_id_fkey";

-- DropForeignKey
ALTER TABLE "insurance_claims" DROP CONSTRAINT "insurance_claims_clinic_id_fkey";

-- DropForeignKey
ALTER TABLE "insurance_claims" DROP CONSTRAINT "insurance_claims_invoice_id_fkey";

-- DropForeignKey
ALTER TABLE "insurance_claims" DROP CONSTRAINT "insurance_claims_patient_id_fkey";

-- DropForeignKey
ALTER TABLE "invoice_items" DROP CONSTRAINT "invoice_items_invoice_id_fkey";

-- DropForeignKey
ALTER TABLE "invoice_items" DROP CONSTRAINT "invoice_items_procedure_id_fkey";

-- DropForeignKey
ALTER TABLE "invoice_items" DROP CONSTRAINT "invoice_items_treatment_id_fkey";

-- DropForeignKey
ALTER TABLE "invoices" DROP CONSTRAINT "fk_invoices_insurance_claim";

-- DropForeignKey
ALTER TABLE "invoices" DROP CONSTRAINT "fk_invoices_package_enrollment";

-- DropForeignKey
ALTER TABLE "invoices" DROP CONSTRAINT "invoices_appointment_id_fkey";

-- DropForeignKey
ALTER TABLE "invoices" DROP CONSTRAINT "invoices_clinic_id_fkey";

-- DropForeignKey
ALTER TABLE "invoices" DROP CONSTRAINT "invoices_created_by_id_fkey";

-- DropForeignKey
ALTER TABLE "invoices" DROP CONSTRAINT "invoices_patient_id_fkey";

-- DropForeignKey
ALTER TABLE "notification_templates" DROP CONSTRAINT "notification_templates_clinic_id_fkey";

-- DropForeignKey
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_appointment_id_fkey";

-- DropForeignKey
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_clinic_id_fkey";

-- DropForeignKey
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_invoice_id_fkey";

-- DropForeignKey
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_patient_id_fkey";

-- DropForeignKey
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_template_id_fkey";

-- DropForeignKey
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_user_id_fkey";

-- DropForeignKey
ALTER TABLE "package_enrollments" DROP CONSTRAINT "package_enrollments_clinic_id_fkey";

-- DropForeignKey
ALTER TABLE "package_enrollments" DROP CONSTRAINT "package_enrollments_package_id_fkey";

-- DropForeignKey
ALTER TABLE "package_enrollments" DROP CONSTRAINT "package_enrollments_patient_id_fkey";

-- DropForeignKey
ALTER TABLE "patient_family_members" DROP CONSTRAINT "patient_family_members_group_id_fkey";

-- DropForeignKey
ALTER TABLE "patient_family_members" DROP CONSTRAINT "patient_family_members_patient_id_fkey";

-- DropForeignKey
ALTER TABLE "patients" DROP CONSTRAINT "patients_clinic_id_fkey";

-- DropForeignKey
ALTER TABLE "patients" DROP CONSTRAINT "patients_referred_by_fkey";

-- DropForeignKey
ALTER TABLE "payments" DROP CONSTRAINT "payments_clinic_id_fkey";

-- DropForeignKey
ALTER TABLE "payments" DROP CONSTRAINT "payments_invoice_id_fkey";

-- DropForeignKey
ALTER TABLE "payments" DROP CONSTRAINT "payments_patient_id_fkey";

-- DropForeignKey
ALTER TABLE "payments" DROP CONSTRAINT "payments_recorded_by_id_fkey";

-- DropForeignKey
ALTER TABLE "prescription_items" DROP CONSTRAINT "prescription_items_prescription_id_fkey";

-- DropForeignKey
ALTER TABLE "prescription_templates" DROP CONSTRAINT "prescription_templates_clinic_id_fkey";

-- DropForeignKey
ALTER TABLE "prescriptions" DROP CONSTRAINT "prescriptions_clinic_id_fkey";

-- DropForeignKey
ALTER TABLE "prescriptions" DROP CONSTRAINT "prescriptions_dentist_id_fkey";

-- DropForeignKey
ALTER TABLE "prescriptions" DROP CONSTRAINT "prescriptions_patient_id_fkey";

-- DropForeignKey
ALTER TABLE "prescriptions" DROP CONSTRAINT "prescriptions_template_id_fkey";

-- DropForeignKey
ALTER TABLE "prescriptions" DROP CONSTRAINT "prescriptions_visit_id_fkey";

-- DropForeignKey
ALTER TABLE "procedures" DROP CONSTRAINT "procedures_clinic_id_fkey";

-- DropForeignKey
ALTER TABLE "teeth" DROP CONSTRAINT "teeth_chart_id_fkey";

-- DropForeignKey
ALTER TABLE "teeth" DROP CONSTRAINT "teeth_clinic_id_fkey";

-- DropForeignKey
ALTER TABLE "treatment_package_items" DROP CONSTRAINT "treatment_package_items_package_id_fkey";

-- DropForeignKey
ALTER TABLE "treatment_packages" DROP CONSTRAINT "treatment_packages_clinic_id_fkey";

-- DropForeignKey
ALTER TABLE "treatment_plan_items" DROP CONSTRAINT "treatment_plan_items_completed_appt_id_fkey";

-- DropForeignKey
ALTER TABLE "treatment_plan_items" DROP CONSTRAINT "treatment_plan_items_procedure_id_fkey";

-- DropForeignKey
ALTER TABLE "treatment_plan_items" DROP CONSTRAINT "treatment_plan_items_treatment_plan_id_fkey";

-- DropForeignKey
ALTER TABLE "treatment_plans" DROP CONSTRAINT "treatment_plans_clinic_id_fkey";

-- DropForeignKey
ALTER TABLE "treatment_plans" DROP CONSTRAINT "treatment_plans_dentist_id_fkey";

-- DropForeignKey
ALTER TABLE "treatment_plans" DROP CONSTRAINT "treatment_plans_patient_id_fkey";

-- DropForeignKey
ALTER TABLE "treatments" DROP CONSTRAINT "treatments_appointment_id_fkey";

-- DropForeignKey
ALTER TABLE "treatments" DROP CONSTRAINT "treatments_clinic_id_fkey";

-- DropForeignKey
ALTER TABLE "treatments" DROP CONSTRAINT "treatments_dentist_id_fkey";

-- DropForeignKey
ALTER TABLE "treatments" DROP CONSTRAINT "treatments_patient_id_fkey";

-- DropForeignKey
ALTER TABLE "treatments" DROP CONSTRAINT "treatments_plan_item_id_fkey";

-- DropForeignKey
ALTER TABLE "treatments" DROP CONSTRAINT "treatments_procedure_id_fkey";

-- DropForeignKey
ALTER TABLE "user_sessions" DROP CONSTRAINT "user_sessions_user_id_fkey";

-- DropForeignKey
ALTER TABLE "users" DROP CONSTRAINT "users_clinic_id_fkey";

-- DropForeignKey
ALTER TABLE "visit_attachments" DROP CONSTRAINT "visit_attachments_clinic_id_fkey";

-- DropForeignKey
ALTER TABLE "visit_attachments" DROP CONSTRAINT "visit_attachments_visit_id_fkey";

-- DropForeignKey
ALTER TABLE "visits" DROP CONSTRAINT "visits_appointment_id_fkey";

-- DropForeignKey
ALTER TABLE "visits" DROP CONSTRAINT "visits_clinic_id_fkey";

-- DropForeignKey
ALTER TABLE "visits" DROP CONSTRAINT "visits_dentist_id_fkey";

-- DropForeignKey
ALTER TABLE "visits" DROP CONSTRAINT "visits_patient_id_fkey";

-- DropForeignKey
ALTER TABLE "whatsapp_conversations" DROP CONSTRAINT "whatsapp_conversations_assigned_to_user_id_fkey";

-- DropForeignKey
ALTER TABLE "whatsapp_conversations" DROP CONSTRAINT "whatsapp_conversations_clinic_id_fkey";

-- DropForeignKey
ALTER TABLE "whatsapp_conversations" DROP CONSTRAINT "whatsapp_conversations_patient_id_fkey";

-- DropForeignKey
ALTER TABLE "whatsapp_messages" DROP CONSTRAINT "whatsapp_messages_clinic_id_fkey";

-- DropForeignKey
ALTER TABLE "whatsapp_messages" DROP CONSTRAINT "whatsapp_messages_conversation_id_fkey";

-- DropForeignKey
ALTER TABLE "whatsapp_messages" DROP CONSTRAINT "whatsapp_messages_sent_by_user_id_fkey";

-- DropIndex
DROP INDEX "idx_appt_list";

-- DropIndex
DROP INDEX "idx_audit_clinic_action";

-- DropIndex
DROP INDEX "idx_docs_ai_tags";

-- DropIndex
DROP INDEX "idx_docs_filename_trgm";

-- DropIndex
DROP INDEX "idx_docs_patient";

-- DropIndex
DROP INDEX "idx_docs_tags";

-- DropIndex
DROP INDEX "idx_docs_type";

-- DropIndex
DROP INDEX "idx_ii_treatment";

-- DropIndex
DROP INDEX "idx_patients_name_trgm";

-- DropIndex
DROP INDEX "idx_patients_phone_trgm";

-- DropIndex
DROP INDEX "idx_teeth_chart";

-- DropIndex
DROP INDEX "idx_tpi_procedure";

-- AlterTable
ALTER TABLE "appointment_slots" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "appointments" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "audit_logs" ALTER COLUMN "ip_address" SET DATA TYPE TEXT;

-- AlterTable
ALTER TABLE "chairs" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "color" DROP NOT NULL,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "clinic_subscriptions" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "clinics" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "settings" SET DEFAULT '{}',
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "dental_charts" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "diagnoses" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "tooth_fdi" SET DATA TYPE INTEGER,
ALTER COLUMN "icd_code" SET DATA TYPE TEXT,
ALTER COLUMN "severity" SET DATA TYPE TEXT;

-- AlterTable
ALTER TABLE "doctor_availabilities" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "doctor_schedules" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "documents" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "mime_type" SET DATA TYPE TEXT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "family_groups" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "insurance_claims" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "invoice_items" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "quantity" SET DATA TYPE INTEGER;

-- AlterTable
ALTER TABLE "invoices" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "invoice_date" SET DEFAULT CURRENT_TIMESTAMP,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "notification_templates" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "notifications" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "retry_count" SET DATA TYPE INTEGER,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "package_enrollments" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "patient_family_members" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "patients" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "age" SET DATA TYPE INTEGER,
ALTER COLUMN "blood_group" SET NOT NULL,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "payments" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "prescription_items" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "prescription_templates" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "items" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "prescriptions" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "procedures" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "duration_mins" SET DATA TYPE INTEGER,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "teeth" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "fdi_number" SET DATA TYPE INTEGER,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "treatment_package_items" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "treatment_packages" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "treatment_plan_items" DROP COLUMN "line_total",
ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "quantity" SET DATA TYPE INTEGER,
ALTER COLUMN "unit_price" DROP DEFAULT;

-- AlterTable
ALTER TABLE "treatment_plans" DROP COLUMN "net_cost",
ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "treatments" DROP COLUMN "line_total",
ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "quantity" SET DATA TYPE INTEGER,
ALTER COLUMN "unit_price" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "user_sessions" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "ip_address" SET DATA TYPE TEXT;

-- AlterTable
ALTER TABLE "users" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "failed_login_count" SET DATA TYPE INTEGER,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "visit_attachments" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "mime_type" SET DATA TYPE TEXT;

-- AlterTable
ALTER TABLE "visits" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "visit_date" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "whatsapp_conversations" ALTER COLUMN "id" DROP DEFAULT,
ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "whatsapp_messages" ALTER COLUMN "id" DROP DEFAULT;

-- CreateIndex
CREATE INDEX "idx_err_clinic" ON "app_error_logs"("clinic_id", "occurred_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "appointments_slot_id_key" ON "appointments"("slot_id");

-- CreateIndex
CREATE INDEX "appointments_clinic_id_status_idx" ON "appointments"("clinic_id", "status");

-- CreateIndex
CREATE INDEX "documents_clinic_id_patient_id_is_active_idx" ON "documents"("clinic_id", "patient_id", "is_active");

-- CreateIndex
CREATE INDEX "documents_clinic_id_type_idx" ON "documents"("clinic_id", "type");

-- CreateIndex
CREATE INDEX "documents_visit_id_idx" ON "documents"("visit_id");

-- CreateIndex
CREATE INDEX "documents_clinic_id_created_at_idx" ON "documents"("clinic_id", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "invoices_appointment_id_key" ON "invoices"("appointment_id");

-- CreateIndex
CREATE INDEX "invoices_clinic_id_due_date_idx" ON "invoices"("clinic_id", "due_date");

-- CreateIndex
CREATE INDEX "notification_templates_clinic_id_idx" ON "notification_templates"("clinic_id");

-- CreateIndex
CREATE INDEX "notifications_clinic_id_status_idx" ON "notifications"("clinic_id", "status");

-- CreateIndex
CREATE INDEX "notifications_next_retry_at_idx" ON "notifications"("next_retry_at");

-- CreateIndex
CREATE INDEX "notifications_scheduled_at_idx" ON "notifications"("scheduled_at");

-- CreateIndex
CREATE INDEX "procedures_clinic_id_idx" ON "procedures"("clinic_id");

-- CreateIndex
CREATE INDEX "user_sessions_expires_at_idx" ON "user_sessions"("expires_at");

-- CreateIndex
CREATE INDEX "users_clinic_id_role_idx" ON "users"("clinic_id", "role");

-- CreateIndex
CREATE INDEX "whatsapp_messages_clinic_id_status_idx" ON "whatsapp_messages"("clinic_id", "status");

-- AddForeignKey
ALTER TABLE "clinic_subscriptions" ADD CONSTRAINT "clinic_subscriptions_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_sessions" ADD CONSTRAINT "user_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patients" ADD CONSTRAINT "patients_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patients" ADD CONSTRAINT "patients_referred_by_fkey" FOREIGN KEY ("referred_by") REFERENCES "patients"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "family_groups" ADD CONSTRAINT "family_groups_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_family_members" ADD CONSTRAINT "patient_family_members_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "family_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "patient_family_members" ADD CONSTRAINT "patient_family_members_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointment_slots" ADD CONSTRAINT "appointment_slots_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointment_slots" ADD CONSTRAINT "appointment_slots_dentist_id_fkey" FOREIGN KEY ("dentist_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointment_slots" ADD CONSTRAINT "appointment_slots_chair_id_fkey" FOREIGN KEY ("chair_id") REFERENCES "chairs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_dentist_id_fkey" FOREIGN KEY ("dentist_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_booked_by_user_id_fkey" FOREIGN KEY ("booked_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_cancelled_by_fkey" FOREIGN KEY ("cancelled_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_chair_id_fkey" FOREIGN KEY ("chair_id") REFERENCES "chairs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_slot_id_fkey" FOREIGN KEY ("slot_id") REFERENCES "appointment_slots"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_rescheduled_from_id_fkey" FOREIGN KEY ("rescheduled_from_id") REFERENCES "appointments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "procedures" ADD CONSTRAINT "procedures_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treatment_plans" ADD CONSTRAINT "treatment_plans_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treatment_plans" ADD CONSTRAINT "treatment_plans_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treatment_plans" ADD CONSTRAINT "treatment_plans_dentist_id_fkey" FOREIGN KEY ("dentist_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treatment_plan_items" ADD CONSTRAINT "treatment_plan_items_treatment_plan_id_fkey" FOREIGN KEY ("treatment_plan_id") REFERENCES "treatment_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treatment_plan_items" ADD CONSTRAINT "treatment_plan_items_procedure_id_fkey" FOREIGN KEY ("procedure_id") REFERENCES "procedures"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treatment_plan_items" ADD CONSTRAINT "treatment_plan_items_completed_appt_id_fkey" FOREIGN KEY ("completed_appt_id") REFERENCES "appointments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treatments" ADD CONSTRAINT "treatments_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treatments" ADD CONSTRAINT "treatments_appointment_id_fkey" FOREIGN KEY ("appointment_id") REFERENCES "appointments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treatments" ADD CONSTRAINT "treatments_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treatments" ADD CONSTRAINT "treatments_dentist_id_fkey" FOREIGN KEY ("dentist_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treatments" ADD CONSTRAINT "treatments_procedure_id_fkey" FOREIGN KEY ("procedure_id") REFERENCES "procedures"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_appointment_id_fkey" FOREIGN KEY ("appointment_id") REFERENCES "appointments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_package_enrollment_id_fkey" FOREIGN KEY ("package_enrollment_id") REFERENCES "package_enrollments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_insurance_claim_id_fkey" FOREIGN KEY ("insurance_claim_id") REFERENCES "insurance_claims"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_treatment_id_fkey" FOREIGN KEY ("treatment_id") REFERENCES "treatments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_procedure_id_fkey" FOREIGN KEY ("procedure_id") REFERENCES "procedures"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_conversations" ADD CONSTRAINT "whatsapp_conversations_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_conversations" ADD CONSTRAINT "whatsapp_conversations_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_conversations" ADD CONSTRAINT "whatsapp_conversations_assigned_to_user_id_fkey" FOREIGN KEY ("assigned_to_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_messages" ADD CONSTRAINT "whatsapp_messages_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_messages" ADD CONSTRAINT "whatsapp_messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "whatsapp_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_messages" ADD CONSTRAINT "whatsapp_messages_sent_by_user_id_fkey" FOREIGN KEY ("sent_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_templates" ADD CONSTRAINT "notification_templates_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "notification_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_appointment_id_fkey" FOREIGN KEY ("appointment_id") REFERENCES "appointments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dental_charts" ADD CONSTRAINT "dental_charts_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teeth" ADD CONSTRAINT "teeth_chart_id_fkey" FOREIGN KEY ("chart_id") REFERENCES "dental_charts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visits" ADD CONSTRAINT "visits_dentist_id_fkey" FOREIGN KEY ("dentist_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "diagnoses" ADD CONSTRAINT "diagnoses_visit_id_fkey" FOREIGN KEY ("visit_id") REFERENCES "visits"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "diagnoses" ADD CONSTRAINT "diagnoses_tooth_id_fkey" FOREIGN KEY ("tooth_id") REFERENCES "teeth"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "visit_attachments" ADD CONSTRAINT "visit_attachments_visit_id_fkey" FOREIGN KEY ("visit_id") REFERENCES "visits"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_dentist_id_fkey" FOREIGN KEY ("dentist_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_visit_id_fkey" FOREIGN KEY ("visit_id") REFERENCES "visits"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "prescription_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription_items" ADD CONSTRAINT "prescription_items_prescription_id_fkey" FOREIGN KEY ("prescription_id") REFERENCES "prescriptions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_visit_id_fkey" FOREIGN KEY ("visit_id") REFERENCES "visits"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chairs" ADD CONSTRAINT "chairs_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "doctor_availabilities" ADD CONSTRAINT "doctor_availabilities_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "doctor_availabilities" ADD CONSTRAINT "doctor_availabilities_dentist_id_fkey" FOREIGN KEY ("dentist_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "doctor_schedules" ADD CONSTRAINT "doctor_schedules_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "doctor_schedules" ADD CONSTRAINT "doctor_schedules_dentist_id_fkey" FOREIGN KEY ("dentist_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "doctor_schedules" ADD CONSTRAINT "doctor_schedules_chair_id_fkey" FOREIGN KEY ("chair_id") REFERENCES "chairs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treatment_packages" ADD CONSTRAINT "treatment_packages_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treatment_package_items" ADD CONSTRAINT "treatment_package_items_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "treatment_packages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "package_enrollments" ADD CONSTRAINT "package_enrollments_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "package_enrollments" ADD CONSTRAINT "package_enrollments_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "package_enrollments" ADD CONSTRAINT "package_enrollments_package_id_fkey" FOREIGN KEY ("package_id") REFERENCES "treatment_packages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "insurance_claims" ADD CONSTRAINT "insurance_claims_clinic_id_fkey" FOREIGN KEY ("clinic_id") REFERENCES "clinics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "insurance_claims" ADD CONSTRAINT "insurance_claims_patient_id_fkey" FOREIGN KEY ("patient_id") REFERENCES "patients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- RenameIndex
ALTER INDEX "idx_apt_slots_clinic_chair_date" RENAME TO "appointment_slots_clinic_id_chair_id_slot_date_idx";

-- RenameIndex
ALTER INDEX "idx_slots_dentist_date" RENAME TO "appointment_slots_clinic_id_dentist_id_slot_date_idx";

-- RenameIndex
ALTER INDEX "slots_no_overlap" RENAME TO "appointment_slots_clinic_id_dentist_id_slot_date_start_time_key";

-- RenameIndex
ALTER INDEX "idx_appointments_clinic_chair_date" RENAME TO "appointments_clinic_id_chair_id_appointment_date_idx";

-- RenameIndex
ALTER INDEX "idx_appt_clinic_date" RENAME TO "appointments_clinic_id_appointment_date_idx";

-- RenameIndex
ALTER INDEX "idx_appt_clinic_dentist" RENAME TO "appointments_clinic_id_dentist_id_appointment_date_idx";

-- RenameIndex
ALTER INDEX "idx_appt_clinic_patient" RENAME TO "appointments_clinic_id_patient_id_idx";

-- RenameIndex
ALTER INDEX "idx_audit_clinic" RENAME TO "audit_logs_clinic_id_occurred_at_idx";

-- RenameIndex
ALTER INDEX "idx_audit_entity" RENAME TO "audit_logs_entity_type_entity_id_idx";

-- RenameIndex
ALTER INDEX "idx_audit_user" RENAME TO "audit_logs_user_id_occurred_at_idx";

-- RenameIndex
ALTER INDEX "idx_chairs_clinic" RENAME TO "chairs_clinic_id_idx";

-- RenameIndex
ALTER INDEX "idx_clinic_subs_clinic" RENAME TO "clinic_subscriptions_clinic_id_idx";

-- RenameIndex
ALTER INDEX "clinics_email_unique" RENAME TO "clinics_email_key";

-- RenameIndex
ALTER INDEX "clinics_slug_unique" RENAME TO "clinics_slug_key";

-- RenameIndex
ALTER INDEX "idx_dental_charts_clinic" RENAME TO "dental_charts_clinic_id_idx";

-- RenameIndex
ALTER INDEX "idx_diagnoses_patient" RENAME TO "diagnoses_clinic_id_patient_id_idx";

-- RenameIndex
ALTER INDEX "idx_diagnoses_visit" RENAME TO "diagnoses_visit_id_idx";

-- RenameIndex
ALTER INDEX "idx_doctor_avail_clinic_dentist" RENAME TO "doctor_availabilities_clinic_id_dentist_id_idx";

-- RenameIndex
ALTER INDEX "idx_doctor_schedules_clinic_date" RENAME TO "doctor_schedules_clinic_id_date_idx";

-- RenameIndex
ALTER INDEX "idx_doctor_schedules_clinic_dentist" RENAME TO "doctor_schedules_clinic_id_dentist_id_idx";

-- RenameIndex
ALTER INDEX "idx_family_groups_clinic" RENAME TO "family_groups_clinic_id_idx";

-- RenameIndex
ALTER INDEX "idx_insurance_claims_clinic" RENAME TO "insurance_claims_clinic_id_idx";

-- RenameIndex
ALTER INDEX "idx_insurance_claims_patient" RENAME TO "insurance_claims_clinic_id_patient_id_idx";

-- RenameIndex
ALTER INDEX "idx_insurance_claims_status" RENAME TO "insurance_claims_clinic_id_status_idx";

-- RenameIndex
ALTER INDEX "idx_ii_invoice" RENAME TO "invoice_items_invoice_id_idx";

-- RenameIndex
ALTER INDEX "idx_inv_clinic" RENAME TO "invoices_clinic_id_idx";

-- RenameIndex
ALTER INDEX "idx_inv_patient" RENAME TO "invoices_clinic_id_patient_id_idx";

-- RenameIndex
ALTER INDEX "idx_inv_status" RENAME TO "invoices_clinic_id_status_idx";

-- RenameIndex
ALTER INDEX "inv_clinic_number_unique" RENAME TO "invoices_clinic_id_invoice_number_key";

-- RenameIndex
ALTER INDEX "idx_ntpl_type" RENAME TO "notification_templates_clinic_id_type_channel_idx";

-- RenameIndex
ALTER INDEX "ntpl_clinic_name_channel_unique" RENAME TO "notification_templates_clinic_id_name_channel_key";

-- RenameIndex
ALTER INDEX "idx_notif_appointment" RENAME TO "notifications_appointment_id_idx";

-- RenameIndex
ALTER INDEX "idx_notif_clinic" RENAME TO "notifications_clinic_id_idx";

-- RenameIndex
ALTER INDEX "idx_notif_patient" RENAME TO "notifications_patient_id_idx";

-- RenameIndex
ALTER INDEX "idx_package_enrollments_clinic" RENAME TO "package_enrollments_clinic_id_idx";

-- RenameIndex
ALTER INDEX "idx_package_enrollments_patient" RENAME TO "package_enrollments_clinic_id_patient_id_idx";

-- RenameIndex
ALTER INDEX "idx_package_enrollments_status" RENAME TO "package_enrollments_clinic_id_status_idx";

-- RenameIndex
ALTER INDEX "idx_pfm_clinic" RENAME TO "patient_family_members_clinic_id_idx";

-- RenameIndex
ALTER INDEX "idx_pfm_group" RENAME TO "patient_family_members_group_id_idx";

-- RenameIndex
ALTER INDEX "idx_pfm_patient" RENAME TO "patient_family_members_patient_id_idx";

-- RenameIndex
ALTER INDEX "pfm_group_patient_unique" RENAME TO "patient_family_members_group_id_patient_id_key";

-- RenameIndex
ALTER INDEX "idx_patients_clinic" RENAME TO "patients_clinic_id_idx";

-- RenameIndex
ALTER INDEX "idx_patients_last_visit" RENAME TO "patients_clinic_id_last_visit_date_idx";

-- RenameIndex
ALTER INDEX "idx_patients_phone" RENAME TO "patients_clinic_id_phone_idx";

-- RenameIndex
ALTER INDEX "patients_clinic_code_unique" RENAME TO "patients_clinic_id_patient_code_key";

-- RenameIndex
ALTER INDEX "idx_pay_clinic" RENAME TO "payments_clinic_id_idx";

-- RenameIndex
ALTER INDEX "idx_pay_invoice" RENAME TO "payments_invoice_id_idx";

-- RenameIndex
ALTER INDEX "idx_pay_status" RENAME TO "payments_clinic_id_status_idx";

-- RenameIndex
ALTER INDEX "idx_payments_clinic_patient" RENAME TO "payments_clinic_id_patient_id_idx";

-- RenameIndex
ALTER INDEX "idx_rx_items" RENAME TO "prescription_items_prescription_id_idx";

-- RenameIndex
ALTER INDEX "idx_rx_templates" RENAME TO "prescription_templates_clinic_id_idx";

-- RenameIndex
ALTER INDEX "idx_rx_issued" RENAME TO "prescriptions_clinic_id_issued_at_idx";

-- RenameIndex
ALTER INDEX "idx_rx_patient" RENAME TO "prescriptions_clinic_id_patient_id_idx";

-- RenameIndex
ALTER INDEX "idx_procedures_category" RENAME TO "procedures_clinic_id_category_idx";

-- RenameIndex
ALTER INDEX "idx_teeth_clinic" RENAME TO "teeth_clinic_id_idx";

-- RenameIndex
ALTER INDEX "idx_treatment_package_items_pkg" RENAME TO "treatment_package_items_package_id_idx";

-- RenameIndex
ALTER INDEX "idx_treatment_packages_clinic" RENAME TO "treatment_packages_clinic_id_idx";

-- RenameIndex
ALTER INDEX "idx_tpi_plan" RENAME TO "treatment_plan_items_treatment_plan_id_idx";

-- RenameIndex
ALTER INDEX "idx_tp_clinic" RENAME TO "treatment_plans_clinic_id_idx";

-- RenameIndex
ALTER INDEX "idx_tp_patient" RENAME TO "treatment_plans_clinic_id_patient_id_idx";

-- RenameIndex
ALTER INDEX "idx_tp_status" RENAME TO "treatment_plans_clinic_id_status_idx";

-- RenameIndex
ALTER INDEX "idx_treatments_appointment" RENAME TO "treatments_appointment_id_idx";

-- RenameIndex
ALTER INDEX "idx_treatments_clinic" RENAME TO "treatments_clinic_id_idx";

-- RenameIndex
ALTER INDEX "idx_treatments_patient" RENAME TO "treatments_clinic_id_patient_id_idx";

-- RenameIndex
ALTER INDEX "idx_sessions_user" RENAME TO "user_sessions_user_id_idx";

-- RenameIndex
ALTER INDEX "idx_users_clinic" RENAME TO "users_clinic_id_idx";

-- RenameIndex
ALTER INDEX "idx_users_email" RENAME TO "users_email_idx";

-- RenameIndex
ALTER INDEX "users_clinic_email_unique" RENAME TO "users_clinic_id_email_key";

-- RenameIndex
ALTER INDEX "idx_attachments_visit" RENAME TO "visit_attachments_visit_id_idx";

-- RenameIndex
ALTER INDEX "idx_visits_date" RENAME TO "visits_clinic_id_visit_date_idx";

-- RenameIndex
ALTER INDEX "idx_visits_patient" RENAME TO "visits_clinic_id_patient_id_idx";

-- RenameIndex
ALTER INDEX "conv_clinic_phone_unique" RENAME TO "whatsapp_conversations_clinic_id_patient_phone_key";

-- RenameIndex
ALTER INDEX "idx_conv_clinic" RENAME TO "whatsapp_conversations_clinic_id_idx";

-- RenameIndex
ALTER INDEX "idx_conv_last_msg" RENAME TO "whatsapp_conversations_clinic_id_last_message_at_idx";

-- RenameIndex
ALTER INDEX "idx_conv_patient" RENAME TO "whatsapp_conversations_patient_id_idx";

-- RenameIndex
ALTER INDEX "idx_wamsg_clinic_date" RENAME TO "whatsapp_messages_clinic_id_created_at_idx";

-- RenameIndex
ALTER INDEX "idx_wamsg_conversation" RENAME TO "whatsapp_messages_conversation_id_idx";

