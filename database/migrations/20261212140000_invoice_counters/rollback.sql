-- Rollback of 20261212140000_invoice_counters. Safe: the application then needs the previous release (COUNT+1 numbering). Issued invoice numbers are untouched.
DROP TABLE IF EXISTS invoice_counters;
