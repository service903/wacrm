-- ============================================================
-- 099: Export invoices and quotations
--
-- A customer outside India gets place of supply "96" (Other
-- countries) and one of two GST treatments:
--   lut   zero rated under a Letter of Undertaking, no IGST charged
--   igst  zero rated with IGST paid (the business claims a refund)
-- The customer's country is printed on the PDF, and the LUT reference
-- from Settings > Invoices goes into the declaration line.
-- ============================================================

ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS export_type TEXT CHECK (export_type IS NULL OR export_type IN ('lut', 'igst')),
  ADD COLUMN IF NOT EXISTS customer_country TEXT CHECK (customer_country IS NULL OR char_length(customer_country) <= 60);

ALTER TABLE public.quotations
  ADD COLUMN IF NOT EXISTS export_type TEXT CHECK (export_type IS NULL OR export_type IN ('lut', 'igst')),
  ADD COLUMN IF NOT EXISTS customer_country TEXT CHECK (customer_country IS NULL OR char_length(customer_country) <= 60);

ALTER TABLE public.invoice_settings
  ADD COLUMN IF NOT EXISTS lut_arn TEXT CHECK (lut_arn IS NULL OR char_length(lut_arn) <= 30);
