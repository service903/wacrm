-- ============================================================
-- 096: Title on GST invoices
--
-- A GST registered business could only print "TAX INVOICE". Now it can
-- choose plain "INVOICE" instead. Only the printed title changes: the
-- invoice keeps its GST details and stays a tax invoice in exports.
-- Safe to run more than once.
-- ============================================================

ALTER TABLE invoice_settings ADD COLUMN IF NOT EXISTS gst_title TEXT NOT NULL DEFAULT 'tax_invoice';
ALTER TABLE invoice_settings DROP CONSTRAINT IF EXISTS invoice_settings_gst_title_check;
ALTER TABLE invoice_settings ADD CONSTRAINT invoice_settings_gst_title_check CHECK (gst_title IN ('tax_invoice', 'invoice'));

NOTIFY pgrst, 'reload schema';
