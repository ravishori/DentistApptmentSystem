-- =============================================================================
-- DentalEase — Seed Data
-- System notification templates, default procedures catalog
-- =============================================================================

-- NOTE: Clinic-specific seeds are inserted by the API onboarding flow.
-- This file only contains platform-level defaults.

-- Populate materialised views for the first time.
-- The stored functions refresh_monthly_revenue() / refresh_appointment_weekly()
-- use REFRESH MATERIALIZED VIEW CONCURRENTLY, which PostgreSQL rejects on an
-- unpopulated view. Both MVs are created WITH NO DATA (see
-- stored_procedures.sql section 5), so the FIRST refresh must be
-- non-concurrent. Every subsequent refresh (cron / on-demand) goes through
-- the concurrent functions.
REFRESH MATERIALIZED VIEW mv_clinic_monthly_revenue;
REFRESH MATERIALIZED VIEW mv_appointment_weekly;

\echo 'Seed: materialised views populated (first, non-concurrent refresh)'
