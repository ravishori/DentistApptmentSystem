-- O-8 D1: explicit dentist ownership of an invoice.
-- NULLABLE and deliberately NOT backfilled: historical invoices keep dentist_id NULL. Appointment-linked historical invoices are still
-- attributed to their appointment's dentist at read time (verifiable evidence); manual invoices have no provable owner and stay NULL.
ALTER TABLE "invoices" ADD COLUMN "dentist_id" UUID;
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_dentist_id_fkey" FOREIGN KEY ("dentist_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "invoices_clinic_id_dentist_id_idx" ON "invoices"("clinic_id", "dentist_id");
