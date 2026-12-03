-- CreateEnum
CREATE TYPE "plan_tier" AS ENUM ('starter', 'growth', 'enterprise');

-- CreateEnum
CREATE TYPE "subscription_status" AS ENUM ('trial', 'active', 'past_due', 'suspended', 'cancelled');

-- CreateEnum
CREATE TYPE "user_role" AS ENUM ('super_admin', 'clinic_admin', 'dentist', 'receptionist', 'assistant');

-- CreateEnum
CREATE TYPE "gender" AS ENUM ('male', 'female', 'other', 'prefer_not_to_say');

-- CreateEnum
CREATE TYPE "blood_group" AS ENUM ('A+', 'A-', 'B+', 'B-', 'O+', 'O-', 'AB+', 'AB-', 'unknown');

-- CreateEnum
CREATE TYPE "appointment_type" AS ENUM ('consultation', 'cleaning', 'filling', 'extraction', 'root_canal', 'crown', 'braces', 'whitening', 'xray', 'followup', 'emergency', 'other');

-- CreateEnum
CREATE TYPE "appointment_status" AS ENUM ('scheduled', 'confirmed', 'in_progress', 'completed', 'cancelled', 'no_show', 'rescheduled');

-- CreateEnum
CREATE TYPE "reminder_status" AS ENUM ('pending', 'sent_24h', 'sent_2h', 'sent_followup', 'suppressed');

-- CreateEnum
CREATE TYPE "treatment_plan_status" AS ENUM ('draft', 'presented', 'accepted', 'in_progress', 'completed', 'cancelled');

-- CreateEnum
CREATE TYPE "treatment_status" AS ENUM ('planned', 'in_progress', 'completed', 'cancelled');

-- CreateEnum
CREATE TYPE "invoice_status" AS ENUM ('draft', 'sent', 'partially_paid', 'paid', 'overdue', 'cancelled', 'refunded');

-- CreateEnum
CREATE TYPE "payment_method" AS ENUM ('razorpay', 'cash', 'upi', 'card', 'netbanking', 'insurance', 'other');

-- CreateEnum
CREATE TYPE "payment_status" AS ENUM ('pending', 'success', 'failed', 'refunded');

-- CreateEnum
CREATE TYPE "message_direction" AS ENUM ('inbound', 'outbound');

-- CreateEnum
CREATE TYPE "message_type" AS ENUM ('text', 'template', 'interactive', 'image', 'document', 'audio', 'video', 'location', 'sticker');

-- CreateEnum
CREATE TYPE "message_status" AS ENUM ('queued', 'sent', 'delivered', 'read', 'failed');

-- CreateEnum
CREATE TYPE "conversation_state" AS ENUM ('idle', 'booking_flow', 'reschedule_flow', 'cancellation_flow', 'faq_flow', 'payment_flow', 'human_takeover');

-- CreateEnum
CREATE TYPE "notification_channel" AS ENUM ('whatsapp', 'email', 'sms', 'push');

-- CreateEnum
CREATE TYPE "notification_type" AS ENUM ('appointment_confirmation', 'appointment_reminder_24h', 'appointment_reminder_2h', 'appointment_cancelled', 'appointment_rescheduled', 'invoice_sent', 'payment_received', 'payment_failed', 'treatment_plan_shared', 'followup', 'birthday_wish', 'recall', 'custom');

-- CreateEnum
CREATE TYPE "notification_status" AS ENUM ('pending', 'sent', 'delivered', 'read', 'failed', 'cancelled');

-- CreateEnum
CREATE TYPE "audit_action" AS ENUM ('create', 'update', 'delete', 'login', 'logout', 'payment', 'export');

-- CreateEnum
CREATE TYPE "package_status" AS ENUM ('active', 'completed', 'cancelled', 'suspended');

-- CreateEnum
CREATE TYPE "insurance_claim_status" AS ENUM ('draft', 'submitted', 'under_review', 'approved', 'partially_approved', 'rejected', 'settled');

-- CreateEnum
CREATE TYPE "tooth_condition" AS ENUM ('healthy', 'decayed', 'filled', 'missing', 'crown', 'implant', 'root_canal', 'bridge', 'fractured', 'extracted', 'unerupted', 'impacted', 'watch', 'veneer');

-- CreateEnum
CREATE TYPE "tooth_surface" AS ENUM ('mesial', 'distal', 'buccal', 'lingual', 'occlusal', 'incisal');

-- CreateEnum
CREATE TYPE "document_type" AS ENUM ('xray', 'report', 'prescription', 'lab_result', 'consent_form', 'photo', 'other');

-- CreateEnum
CREATE TYPE "day_of_week" AS ENUM ('sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday');

-- CreateEnum
CREATE TYPE "schedule_override_type" AS ENUM ('working', 'leave', 'holiday', 'emergency');

-- CreateTable
CREATE TABLE "clinics" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "owner_name" TEXT,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "address" TEXT,
    "city" TEXT,
    "state" TEXT,
    "pincode" CHAR(6),
    "country" CHAR(2) NOT NULL DEFAULT 'IN',
    "logo_url" TEXT,
    "gst_number" TEXT,
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    "currency" CHAR(3) NOT NULL DEFAULT 'INR',
    "plan" "plan_tier" NOT NULL DEFAULT 'starter',
    "sub_status" "subscription_status" NOT NULL DEFAULT 'trial',
    "trial_ends_at" TIMESTAMPTZ(6),
    "current_period_start" TIMESTAMPTZ(6),
    "current_period_end" TIMESTAMPTZ(6),
    "razorpay_customer_id" TEXT,
    "razorpay_sub_id" TEXT,
    "wa_number" TEXT,
    "wa_api_key" TEXT,
    "wa_verify_token" TEXT,
    "wa_phone_number_id" TEXT,
    "settings" JSONB NOT NULL DEFAULT '{}',
    "patient_count" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "clinics_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clinic_subscriptions" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "plan" "plan_tier" NOT NULL,
    "status" "subscription_status" NOT NULL,
    "amount_paise" INTEGER NOT NULL DEFAULT 0,
    "razorpay_sub_id" TEXT,
    "razorpay_inv_id" TEXT,
    "period_start" TIMESTAMPTZ(6) NOT NULL,
    "period_end" TIMESTAMPTZ(6) NOT NULL,
    "cancelled_at" TIMESTAMPTZ(6),
    "cancel_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "clinic_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "full_name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "password_hash" TEXT NOT NULL,
    "role" "user_role" NOT NULL DEFAULT 'receptionist',
    "specialization" TEXT,
    "registration_number" TEXT,
    "qualification" TEXT,
    "bio" TEXT,
    "avatar_url" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "email_verified" BOOLEAN NOT NULL DEFAULT false,
    "last_login_at" TIMESTAMPTZ(6),
    "failed_login_count" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ(6),
    "refresh_token_hash" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_sessions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "refresh_token" TEXT NOT NULL,
    "user_agent" TEXT,
    "ip_address" TEXT,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "patients" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "patient_code" TEXT NOT NULL,
    "full_name" TEXT NOT NULL,
    "phone" TEXT,
    "alt_phone" TEXT,
    "email" TEXT,
    "date_of_birth" DATE,
    "age" INTEGER,
    "gender" "gender",
    "blood_group" "blood_group" NOT NULL DEFAULT 'unknown',
    "address" TEXT,
    "city" TEXT,
    "state" TEXT,
    "pincode" CHAR(6),
    "allergies" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "medical_conditions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "current_medications" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "dental_notes" TEXT,
    "wa_opt_in" BOOLEAN NOT NULL DEFAULT false,
    "email_opt_in" BOOLEAN NOT NULL DEFAULT false,
    "referred_by" UUID,
    "source" TEXT,
    "last_visit_date" DATE,
    "total_visits" INTEGER NOT NULL DEFAULT 0,
    "outstanding_balance" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "patients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "family_groups" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "group_name" TEXT,
    "head_patient_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "family_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "patient_family_members" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "group_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "relationship" TEXT NOT NULL,
    "joined_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "patient_family_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "appointment_slots" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "dentist_id" UUID NOT NULL,
    "chair_id" UUID,
    "slot_date" DATE NOT NULL,
    "start_time" TEXT NOT NULL,
    "end_time" TEXT NOT NULL,
    "is_booked" BOOLEAN NOT NULL DEFAULT false,
    "is_blocked" BOOLEAN NOT NULL DEFAULT false,
    "block_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "appointment_slots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "appointments" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "dentist_id" UUID NOT NULL,
    "chair_id" UUID,
    "slot_id" UUID,
    "appointment_date" DATE NOT NULL,
    "start_time" TEXT NOT NULL,
    "end_time" TEXT NOT NULL,
    "type" "appointment_type" NOT NULL DEFAULT 'consultation',
    "status" "appointment_status" NOT NULL DEFAULT 'scheduled',
    "chief_complaint" TEXT,
    "clinical_notes" TEXT,
    "estimated_cost" DECIMAL(10,2),
    "booked_via" TEXT NOT NULL DEFAULT 'web',
    "booked_by_user_id" UUID,
    "reminder_status" "reminder_status" NOT NULL DEFAULT 'pending',
    "reminder_24h_at" TIMESTAMPTZ(6),
    "reminder_2h_at" TIMESTAMPTZ(6),
    "followup_sent_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "cancel_reason" TEXT,
    "cancelled_by" UUID,
    "rescheduled_from_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "appointments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "procedures" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "code" TEXT,
    "name" TEXT NOT NULL,
    "category" TEXT,
    "description" TEXT,
    "default_price" DECIMAL(10,2) NOT NULL DEFAULT 0.00,
    "duration_mins" INTEGER NOT NULL DEFAULT 30,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "procedures_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "treatment_plans" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "dentist_id" UUID NOT NULL,
    "plan_title" TEXT NOT NULL,
    "diagnosis" TEXT,
    "notes" TEXT,
    "status" "treatment_plan_status" NOT NULL DEFAULT 'draft',
    "total_cost" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "total_discount" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "presented_at" TIMESTAMPTZ(6),
    "accepted_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "treatment_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "treatment_plan_items" (
    "id" UUID NOT NULL,
    "treatment_plan_id" UUID NOT NULL,
    "procedure_id" UUID,
    "description" TEXT NOT NULL,
    "tooth_number" TEXT,
    "surfaces" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "unit_price" DECIMAL(10,2) NOT NULL,
    "discount_pct" DECIMAL(5,2) NOT NULL DEFAULT 0.00,
    "status" "treatment_status" NOT NULL DEFAULT 'planned',
    "completed_at" TIMESTAMPTZ(6),
    "completed_appt_id" UUID,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "treatment_plan_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "treatments" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "appointment_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "dentist_id" UUID NOT NULL,
    "procedure_id" UUID,
    "plan_item_id" UUID,
    "description" TEXT NOT NULL,
    "tooth_number" TEXT,
    "surfaces" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "unit_price" DECIMAL(10,2) NOT NULL,
    "discount_pct" DECIMAL(5,2) NOT NULL DEFAULT 0.00,
    "clinical_notes" TEXT,
    "status" "treatment_status" NOT NULL DEFAULT 'completed',
    "performed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "treatments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoices" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "appointment_id" UUID,
    "created_by_id" UUID,
    "invoice_number" TEXT NOT NULL,
    "invoice_date" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "due_date" DATE,
    "status" "invoice_status" NOT NULL DEFAULT 'draft',
    "subtotal" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "discount_pct" DECIMAL(5,2) NOT NULL DEFAULT 0.00,
    "discount_amt" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "tax_pct" DECIMAL(5,2) NOT NULL DEFAULT 18.00,
    "tax_amt" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "cgst" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "sgst" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "igst" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "total_amount" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "paid_amount" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "balance_amount" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "package_enrollment_id" UUID,
    "insurance_claim_id" UUID,
    "notes" TEXT,
    "terms" TEXT,
    "razorpay_order_id" TEXT,
    "payment_link" TEXT,
    "pdf_url" TEXT,
    "sent_at" TIMESTAMPTZ(6),
    "paid_at" TIMESTAMPTZ(6),
    "overdue_at" TIMESTAMPTZ(6),
    "cancelled_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_items" (
    "id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "treatment_id" UUID,
    "procedure_id" UUID,
    "description" TEXT NOT NULL,
    "tooth_number" TEXT,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "unit_price" DECIMAL(10,2) NOT NULL,
    "discount_pct" DECIMAL(5,2) NOT NULL DEFAULT 0.00,
    "tax_pct" DECIMAL(5,2) NOT NULL DEFAULT 0.00,
    "line_total" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "hsn" CHAR(8),
    "gst_rate" DECIMAL(5,2) NOT NULL DEFAULT 0.00,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "invoice_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "patient_id" UUID,
    "recorded_by_id" UUID,
    "amount" DECIMAL(12,2) NOT NULL,
    "method" "payment_method" NOT NULL,
    "status" "payment_status" NOT NULL DEFAULT 'pending',
    "razorpay_order_id" TEXT,
    "razorpay_payment_id" TEXT,
    "razorpay_signature" TEXT,
    "transaction_ref" TEXT,
    "gateway_response" JSONB,
    "notes" TEXT,
    "paid_at" TIMESTAMPTZ(6),
    "refunded_at" TIMESTAMPTZ(6),
    "refund_reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_conversations" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "patient_id" UUID,
    "patient_phone" TEXT NOT NULL,
    "state" "conversation_state" NOT NULL DEFAULT 'idle',
    "context" JSONB,
    "last_message_at" TIMESTAMPTZ(6),
    "is_human_takeover" BOOLEAN NOT NULL DEFAULT false,
    "assigned_to_user_id" UUID,
    "snoozed_until" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "whatsapp_conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_messages" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "direction" "message_direction" NOT NULL,
    "type" "message_type" NOT NULL DEFAULT 'text',
    "content" TEXT NOT NULL,
    "template_name" TEXT,
    "template_params" JSONB,
    "template_language" CHAR(5) DEFAULT 'en',
    "media_url" TEXT,
    "media_mime_type" TEXT,
    "media_size_bytes" INTEGER,
    "external_id" TEXT,
    "status" "message_status" NOT NULL DEFAULT 'queued',
    "failure_reason" TEXT,
    "delivered_at" TIMESTAMPTZ(6),
    "read_at" TIMESTAMPTZ(6),
    "sent_by_user_id" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "whatsapp_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_templates" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "type" "notification_type" NOT NULL,
    "channel" "notification_channel" NOT NULL,
    "subject" TEXT,
    "body" TEXT NOT NULL,
    "param_keys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "language" CHAR(5) NOT NULL DEFAULT 'en',
    "wa_template_name" TEXT,
    "wa_approved" BOOLEAN NOT NULL DEFAULT false,
    "wa_category" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "notification_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "template_id" UUID,
    "patient_id" UUID,
    "user_id" UUID,
    "recipient_phone" TEXT,
    "recipient_email" TEXT,
    "channel" "notification_channel" NOT NULL,
    "type" "notification_type" NOT NULL,
    "subject" TEXT,
    "body" TEXT NOT NULL,
    "params" JSONB,
    "appointment_id" UUID,
    "invoice_id" UUID,
    "status" "notification_status" NOT NULL DEFAULT 'pending',
    "external_id" TEXT,
    "failure_reason" TEXT,
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "next_retry_at" TIMESTAMPTZ(6),
    "scheduled_at" TIMESTAMPTZ(6),
    "sent_at" TIMESTAMPTZ(6),
    "delivered_at" TIMESTAMPTZ(6),
    "read_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dental_charts" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "dental_charts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "teeth" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "chart_id" UUID NOT NULL,
    "fdi_number" INTEGER NOT NULL,
    "condition" "tooth_condition" NOT NULL DEFAULT 'healthy',
    "affected_surfaces" "tooth_surface"[] DEFAULT ARRAY[]::"tooth_surface"[],
    "notes" TEXT,
    "history" JSONB[] DEFAULT ARRAY[]::JSONB[],
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "teeth_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "visits" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "dentist_id" UUID NOT NULL,
    "appointment_id" UUID,
    "visit_date" DATE NOT NULL,
    "chief_complaint" TEXT,
    "clinical_notes" TEXT,
    "vital_signs" JSONB,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "visits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "diagnoses" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "visit_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "tooth_id" UUID,
    "tooth_fdi" INTEGER,
    "icd_code" TEXT,
    "description" TEXT NOT NULL,
    "severity" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "diagnoses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "visit_attachments" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "visit_id" UUID NOT NULL,
    "file_name" TEXT NOT NULL,
    "file_url" TEXT NOT NULL,
    "mime_type" TEXT,
    "size_bytes" INTEGER,
    "description" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "visit_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prescriptions" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "visit_id" UUID,
    "dentist_id" UUID NOT NULL,
    "template_id" UUID,
    "notes" TEXT,
    "pdf_url" TEXT,
    "issued_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "prescriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prescription_items" (
    "id" UUID NOT NULL,
    "prescription_id" UUID NOT NULL,
    "medicine_name" TEXT NOT NULL,
    "dosage" TEXT NOT NULL,
    "frequency" TEXT NOT NULL,
    "duration" TEXT NOT NULL,
    "instructions" TEXT,
    "quantity" INTEGER,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "prescription_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prescription_templates" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "items" JSONB NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "prescription_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "documents" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "visit_id" UUID,
    "uploaded_by_id" UUID,
    "type" "document_type" NOT NULL DEFAULT 'other',
    "file_name" TEXT NOT NULL,
    "s3_key" TEXT NOT NULL,
    "mime_type" TEXT,
    "size_bytes" INTEGER,
    "description" TEXT,
    "tags" JSONB NOT NULL DEFAULT '[]',
    "ai_tags" JSONB NOT NULL DEFAULT '{"auto":[],"suggested":[],"confidence":0}',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" BIGSERIAL NOT NULL,
    "clinic_id" UUID,
    "user_id" UUID,
    "action" "audit_action" NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" UUID,
    "old_data" JSONB,
    "new_data" JSONB,
    "ip_address" TEXT,
    "user_agent" TEXT,
    "meta" JSONB,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chairs" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "chair_number" INTEGER NOT NULL,
    "description" TEXT,
    "color" TEXT DEFAULT '#3B82F6',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "chairs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "doctor_availabilities" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "dentist_id" UUID NOT NULL,
    "day_of_week" "day_of_week" NOT NULL,
    "start_time" TEXT NOT NULL,
    "end_time" TEXT NOT NULL,
    "slot_mins" INTEGER NOT NULL DEFAULT 30,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "valid_from" DATE,
    "valid_until" DATE,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "doctor_availabilities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "doctor_schedules" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "dentist_id" UUID NOT NULL,
    "chair_id" UUID,
    "date" DATE NOT NULL,
    "type" "schedule_override_type" NOT NULL DEFAULT 'working',
    "start_time" TEXT,
    "end_time" TEXT,
    "reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "doctor_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "treatment_packages" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "total_visits" INTEGER NOT NULL DEFAULT 1,
    "total_price" DECIMAL(12,2) NOT NULL,
    "tax_percent" DECIMAL(5,2) NOT NULL DEFAULT 18.00,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "treatment_packages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "treatment_package_items" (
    "id" UUID NOT NULL,
    "package_id" UUID NOT NULL,
    "description" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "unit_price" DECIMAL(10,2) NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "treatment_package_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "package_enrollments" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "package_id" UUID NOT NULL,
    "status" "package_status" NOT NULL DEFAULT 'active',
    "visits_total" INTEGER NOT NULL,
    "visits_completed" INTEGER NOT NULL DEFAULT 0,
    "total_amount" DECIMAL(12,2) NOT NULL,
    "paid_amount" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "installments" JSONB NOT NULL DEFAULT '[]',
    "start_date" DATE,
    "end_date" DATE,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "package_enrollments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "insurance_claims" (
    "id" UUID NOT NULL,
    "clinic_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "patient_id" UUID NOT NULL,
    "status" "insurance_claim_status" NOT NULL DEFAULT 'draft',
    "insurer_name" TEXT NOT NULL,
    "policy_number" TEXT,
    "membership_id" TEXT,
    "claim_number" TEXT,
    "claim_amount" DECIMAL(12,2) NOT NULL,
    "approved_amount" DECIMAL(12,2),
    "reimbursed_amount" DECIMAL(12,2),
    "submitted_at" TIMESTAMPTZ(6),
    "settled_at" TIMESTAMPTZ(6),
    "notes" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "insurance_claims_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app_error_logs" (
    "id" BIGSERIAL NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'db',
    "level" TEXT NOT NULL DEFAULT 'error',
    "context" TEXT,
    "message" TEXT NOT NULL,
    "detail" TEXT,
    "hint" TEXT,
    "sql_state" TEXT,
    "clinic_id" UUID,
    "user_id" UUID,
    "request_path" TEXT,
    "stack_trace" TEXT,
    "extra" JSONB,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "app_error_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "clinics_slug_key" ON "clinics"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "clinics_email_key" ON "clinics"("email");

-- CreateIndex
CREATE INDEX "clinic_subscriptions_clinic_id_idx" ON "clinic_subscriptions"("clinic_id");

-- CreateIndex
CREATE INDEX "users_clinic_id_idx" ON "users"("clinic_id");

-- CreateIndex
CREATE INDEX "users_clinic_id_role_idx" ON "users"("clinic_id", "role");

-- CreateIndex
CREATE INDEX "users_email_idx" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "users_clinic_id_email_key" ON "users"("clinic_id", "email");

-- CreateIndex
CREATE UNIQUE INDEX "user_sessions_refresh_token_key" ON "user_sessions"("refresh_token");

-- CreateIndex
CREATE INDEX "user_sessions_user_id_idx" ON "user_sessions"("user_id");

-- CreateIndex
CREATE INDEX "user_sessions_expires_at_idx" ON "user_sessions"("expires_at");

-- CreateIndex
CREATE INDEX "patients_clinic_id_idx" ON "patients"("clinic_id");

-- CreateIndex
CREATE INDEX "patients_clinic_id_phone_idx" ON "patients"("clinic_id", "phone");

-- CreateIndex
CREATE INDEX "patients_clinic_id_last_visit_date_idx" ON "patients"("clinic_id", "last_visit_date" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "patients_clinic_id_patient_code_key" ON "patients"("clinic_id", "patient_code");

-- CreateIndex
CREATE INDEX "family_groups_clinic_id_idx" ON "family_groups"("clinic_id");

-- CreateIndex
CREATE INDEX "patient_family_members_clinic_id_idx" ON "patient_family_members"("clinic_id");

-- CreateIndex
CREATE INDEX "patient_family_members_patient_id_idx" ON "patient_family_members"("patient_id");

-- CreateIndex
CREATE INDEX "patient_family_members_group_id_idx" ON "patient_family_members"("group_id");

-- CreateIndex
CREATE UNIQUE INDEX "patient_family_members_group_id_patient_id_key" ON "patient_family_members"("group_id", "patient_id");

-- CreateIndex
CREATE INDEX "appointment_slots_clinic_id_dentist_id_slot_date_idx" ON "appointment_slots"("clinic_id", "dentist_id", "slot_date");

-- CreateIndex
CREATE INDEX "appointment_slots_clinic_id_chair_id_slot_date_idx" ON "appointment_slots"("clinic_id", "chair_id", "slot_date");

-- CreateIndex
CREATE UNIQUE INDEX "appointment_slots_clinic_id_dentist_id_slot_date_start_time_key" ON "appointment_slots"("clinic_id", "dentist_id", "slot_date", "start_time");

-- CreateIndex
CREATE UNIQUE INDEX "appointments_slot_id_key" ON "appointments"("slot_id");

-- CreateIndex
CREATE INDEX "appointments_clinic_id_appointment_date_idx" ON "appointments"("clinic_id", "appointment_date");

-- CreateIndex
CREATE INDEX "appointments_clinic_id_patient_id_idx" ON "appointments"("clinic_id", "patient_id");

-- CreateIndex
CREATE INDEX "appointments_clinic_id_dentist_id_appointment_date_idx" ON "appointments"("clinic_id", "dentist_id", "appointment_date");

-- CreateIndex
CREATE INDEX "appointments_clinic_id_chair_id_appointment_date_idx" ON "appointments"("clinic_id", "chair_id", "appointment_date");

-- CreateIndex
CREATE INDEX "appointments_clinic_id_status_idx" ON "appointments"("clinic_id", "status");

-- CreateIndex
CREATE INDEX "procedures_clinic_id_idx" ON "procedures"("clinic_id");

-- CreateIndex
CREATE INDEX "procedures_clinic_id_category_idx" ON "procedures"("clinic_id", "category");

-- CreateIndex
CREATE INDEX "treatment_plans_clinic_id_idx" ON "treatment_plans"("clinic_id");

-- CreateIndex
CREATE INDEX "treatment_plans_clinic_id_patient_id_idx" ON "treatment_plans"("clinic_id", "patient_id");

-- CreateIndex
CREATE INDEX "treatment_plans_clinic_id_status_idx" ON "treatment_plans"("clinic_id", "status");

-- CreateIndex
CREATE INDEX "treatment_plan_items_treatment_plan_id_idx" ON "treatment_plan_items"("treatment_plan_id");

-- CreateIndex
CREATE INDEX "treatments_clinic_id_idx" ON "treatments"("clinic_id");

-- CreateIndex
CREATE INDEX "treatments_clinic_id_patient_id_idx" ON "treatments"("clinic_id", "patient_id");

-- CreateIndex
CREATE INDEX "treatments_appointment_id_idx" ON "treatments"("appointment_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_appointment_id_key" ON "invoices"("appointment_id");

-- CreateIndex
CREATE INDEX "invoices_clinic_id_idx" ON "invoices"("clinic_id");

-- CreateIndex
CREATE INDEX "invoices_clinic_id_patient_id_idx" ON "invoices"("clinic_id", "patient_id");

-- CreateIndex
CREATE INDEX "invoices_clinic_id_status_idx" ON "invoices"("clinic_id", "status");

-- CreateIndex
CREATE INDEX "invoices_clinic_id_due_date_idx" ON "invoices"("clinic_id", "due_date");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_clinic_id_invoice_number_key" ON "invoices"("clinic_id", "invoice_number");

-- CreateIndex
CREATE INDEX "invoice_items_invoice_id_idx" ON "invoice_items"("invoice_id");

-- CreateIndex
CREATE UNIQUE INDEX "payments_razorpay_payment_id_key" ON "payments"("razorpay_payment_id");

-- CreateIndex
CREATE INDEX "payments_clinic_id_idx" ON "payments"("clinic_id");

-- CreateIndex
CREATE INDEX "payments_invoice_id_idx" ON "payments"("invoice_id");

-- CreateIndex
CREATE INDEX "payments_clinic_id_patient_id_idx" ON "payments"("clinic_id", "patient_id");

-- CreateIndex
CREATE INDEX "payments_clinic_id_status_idx" ON "payments"("clinic_id", "status");

-- CreateIndex
CREATE INDEX "whatsapp_conversations_clinic_id_idx" ON "whatsapp_conversations"("clinic_id");

-- CreateIndex
CREATE INDEX "whatsapp_conversations_patient_id_idx" ON "whatsapp_conversations"("patient_id");

-- CreateIndex
CREATE INDEX "whatsapp_conversations_clinic_id_last_message_at_idx" ON "whatsapp_conversations"("clinic_id", "last_message_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_conversations_clinic_id_patient_phone_key" ON "whatsapp_conversations"("clinic_id", "patient_phone");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_messages_external_id_key" ON "whatsapp_messages"("external_id");

-- CreateIndex
CREATE INDEX "whatsapp_messages_conversation_id_idx" ON "whatsapp_messages"("conversation_id");

-- CreateIndex
CREATE INDEX "whatsapp_messages_clinic_id_created_at_idx" ON "whatsapp_messages"("clinic_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "whatsapp_messages_clinic_id_status_idx" ON "whatsapp_messages"("clinic_id", "status");

-- CreateIndex
CREATE INDEX "notification_templates_clinic_id_idx" ON "notification_templates"("clinic_id");

-- CreateIndex
CREATE INDEX "notification_templates_clinic_id_type_channel_idx" ON "notification_templates"("clinic_id", "type", "channel");

-- CreateIndex
CREATE UNIQUE INDEX "notification_templates_clinic_id_name_channel_key" ON "notification_templates"("clinic_id", "name", "channel");

-- CreateIndex
CREATE INDEX "notifications_clinic_id_idx" ON "notifications"("clinic_id");

-- CreateIndex
CREATE INDEX "notifications_patient_id_idx" ON "notifications"("patient_id");

-- CreateIndex
CREATE INDEX "notifications_appointment_id_idx" ON "notifications"("appointment_id");

-- CreateIndex
CREATE INDEX "notifications_clinic_id_status_idx" ON "notifications"("clinic_id", "status");

-- CreateIndex
CREATE INDEX "notifications_next_retry_at_idx" ON "notifications"("next_retry_at");

-- CreateIndex
CREATE INDEX "notifications_scheduled_at_idx" ON "notifications"("scheduled_at");

-- CreateIndex
CREATE UNIQUE INDEX "dental_charts_patient_id_key" ON "dental_charts"("patient_id");

-- CreateIndex
CREATE INDEX "dental_charts_clinic_id_idx" ON "dental_charts"("clinic_id");

-- CreateIndex
CREATE INDEX "teeth_clinic_id_idx" ON "teeth"("clinic_id");

-- CreateIndex
CREATE UNIQUE INDEX "teeth_chart_id_fdi_number_key" ON "teeth"("chart_id", "fdi_number");

-- CreateIndex
CREATE UNIQUE INDEX "visits_appointment_id_key" ON "visits"("appointment_id");

-- CreateIndex
CREATE INDEX "visits_clinic_id_patient_id_idx" ON "visits"("clinic_id", "patient_id");

-- CreateIndex
CREATE INDEX "visits_clinic_id_visit_date_idx" ON "visits"("clinic_id", "visit_date" DESC);

-- CreateIndex
CREATE INDEX "diagnoses_clinic_id_patient_id_idx" ON "diagnoses"("clinic_id", "patient_id");

-- CreateIndex
CREATE INDEX "diagnoses_visit_id_idx" ON "diagnoses"("visit_id");

-- CreateIndex
CREATE INDEX "visit_attachments_visit_id_idx" ON "visit_attachments"("visit_id");

-- CreateIndex
CREATE INDEX "prescriptions_clinic_id_patient_id_idx" ON "prescriptions"("clinic_id", "patient_id");

-- CreateIndex
CREATE INDEX "prescriptions_clinic_id_issued_at_idx" ON "prescriptions"("clinic_id", "issued_at" DESC);

-- CreateIndex
CREATE INDEX "prescription_items_prescription_id_idx" ON "prescription_items"("prescription_id");

-- CreateIndex
CREATE INDEX "prescription_templates_clinic_id_idx" ON "prescription_templates"("clinic_id");

-- CreateIndex
CREATE UNIQUE INDEX "prescription_templates_clinic_id_name_key" ON "prescription_templates"("clinic_id", "name");

-- CreateIndex
CREATE INDEX "documents_clinic_id_patient_id_is_active_idx" ON "documents"("clinic_id", "patient_id", "is_active");

-- CreateIndex
CREATE INDEX "documents_clinic_id_type_idx" ON "documents"("clinic_id", "type");

-- CreateIndex
CREATE INDEX "documents_visit_id_idx" ON "documents"("visit_id");

-- CreateIndex
CREATE INDEX "documents_clinic_id_created_at_idx" ON "documents"("clinic_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "audit_logs_clinic_id_occurred_at_idx" ON "audit_logs"("clinic_id", "occurred_at" DESC);

-- CreateIndex
CREATE INDEX "audit_logs_entity_type_entity_id_idx" ON "audit_logs"("entity_type", "entity_id");

-- CreateIndex
CREATE INDEX "audit_logs_user_id_occurred_at_idx" ON "audit_logs"("user_id", "occurred_at" DESC);

-- CreateIndex
CREATE INDEX "chairs_clinic_id_idx" ON "chairs"("clinic_id");

-- CreateIndex
CREATE UNIQUE INDEX "chairs_clinic_id_chair_number_key" ON "chairs"("clinic_id", "chair_number");

-- CreateIndex
CREATE INDEX "doctor_availabilities_clinic_id_dentist_id_idx" ON "doctor_availabilities"("clinic_id", "dentist_id");

-- CreateIndex
CREATE UNIQUE INDEX "doctor_availabilities_clinic_id_dentist_id_day_of_week_star_key" ON "doctor_availabilities"("clinic_id", "dentist_id", "day_of_week", "start_time");

-- CreateIndex
CREATE INDEX "doctor_schedules_clinic_id_dentist_id_idx" ON "doctor_schedules"("clinic_id", "dentist_id");

-- CreateIndex
CREATE INDEX "doctor_schedules_clinic_id_date_idx" ON "doctor_schedules"("clinic_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "doctor_schedules_clinic_id_dentist_id_date_key" ON "doctor_schedules"("clinic_id", "dentist_id", "date");

-- CreateIndex
CREATE INDEX "treatment_packages_clinic_id_idx" ON "treatment_packages"("clinic_id");

-- CreateIndex
CREATE UNIQUE INDEX "treatment_packages_clinic_id_name_key" ON "treatment_packages"("clinic_id", "name");

-- CreateIndex
CREATE INDEX "treatment_package_items_package_id_idx" ON "treatment_package_items"("package_id");

-- CreateIndex
CREATE INDEX "package_enrollments_clinic_id_idx" ON "package_enrollments"("clinic_id");

-- CreateIndex
CREATE INDEX "package_enrollments_clinic_id_patient_id_idx" ON "package_enrollments"("clinic_id", "patient_id");

-- CreateIndex
CREATE INDEX "package_enrollments_clinic_id_status_idx" ON "package_enrollments"("clinic_id", "status");

-- CreateIndex
CREATE INDEX "insurance_claims_clinic_id_idx" ON "insurance_claims"("clinic_id");

-- CreateIndex
CREATE INDEX "insurance_claims_clinic_id_patient_id_idx" ON "insurance_claims"("clinic_id", "patient_id");

-- CreateIndex
CREATE INDEX "insurance_claims_clinic_id_status_idx" ON "insurance_claims"("clinic_id", "status");

-- CreateIndex
CREATE INDEX "idx_err_occurred" ON "app_error_logs"("occurred_at" DESC);

-- CreateIndex
CREATE INDEX "idx_err_source" ON "app_error_logs"("source", "level");

-- CreateIndex
CREATE INDEX "idx_err_clinic" ON "app_error_logs"("clinic_id", "occurred_at" DESC);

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

