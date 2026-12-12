-- ============================================================
-- PLAIN "INVOICE" TITLE
--
-- A business that is not GST registered can title its documents
-- "Invoice" (new, the default) or "Bill of Supply". A GST registered
-- business always issues a "Tax Invoice".
-- ============================================================

ALTER TABLE invoice_settings ADD COLUMN IF NOT EXISTS untaxed_title TEXT NOT NULL DEFAULT 'invoice';
ALTER TABLE invoice_settings DROP CONSTRAINT IF EXISTS invoice_settings_untaxed_title_check;
ALTER TABLE invoice_settings ADD CONSTRAINT invoice_settings_untaxed_title_check
  CHECK (untaxed_title IN ('invoice', 'bill_of_supply'));

ALTER TABLE invoices DROP CONSTRAINT IF EXISTS invoices_doc_type_check;
ALTER TABLE invoices ADD CONSTRAINT invoices_doc_type_check
  CHECK (doc_type IN ('tax_invoice', 'bill_of_supply', 'invoice'));

-- Invoices are edited while unpaid; remember when.
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ;
