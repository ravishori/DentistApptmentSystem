# 20261212140000_invoice_counters (WP-BILL-2B)

Additive: creates `invoice_counters(clinic_id, year, last_number)`, primary key `(clinic_id, year)`, and seeds it from the highest `INV-YYYY-NNNNN` already present per clinic and year.

**Status: PREPARED. Applied only to throwaway disposable PostgreSQL databases (port 55432) by the test harness. NOT applied to any persistent database.**

- Allocation (BillingService): `INSERT ... ON CONFLICT (clinic_id, year) DO UPDATE SET last_number = last_number + 1 RETURNING last_number`, inside the invoice-creation transaction. The conflict row lock serialises same-clinic creates; a rollback undoes the increment. Different clinics never contend.
- Deploy order: apply this migration BEFORE the application release that allocates from it (the new code fails closed if the table is missing).
- Rollback: `rollback.sql` drops the table; deploy the previous release first. Existing invoice numbers are not changed. Nothing here rewrites `invoices`.
- Seeding ignores invoice numbers not of the form `INV-YYYY-digits`. The unique constraint `inv_clinic_number_unique (clinic_id, invoice_number)` remains the backstop.
