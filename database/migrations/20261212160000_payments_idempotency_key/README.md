# 20261212160000_payments_idempotency_key (WP-BILL-2D)

Additive: nullable `payments.idempotency_key` and a partial unique index `(clinic_id, idempotency_key) WHERE idempotency_key IS NOT NULL`.

**Status: PREPARED. Applied only to throwaway disposable PostgreSQL databases (port 55432). NOT applied to any persistent database.**

- Behaviour: `POST /billing/invoices/:id/payments` accepts an optional `Idempotency-Key` header (8-128 chars of A-Z a-z 0-9 . _ : -). Inside the invoice-locked transaction a replay of the same key on the same invoice with the same amount and method returns the original result (`duplicate: true`) and records nothing. The same key with a different invoice, amount or method is rejected with 409. Different keys always record separate payments, so two genuine equal cash payments are never merged.
- Requests without a key behave as before (a transaction reference still dedupes, WP-BILL-2C).
- Deploy order: apply BEFORE the release that writes the column (the new code selects/inserts it).
- Rollback: `rollback.sql` drops the index and the column (deploy the previous release first); stored keys are lost, payments are untouched.
