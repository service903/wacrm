-- ============================================================
-- 097: Invoice branding
--
-- Each business can pick a brand colour for its invoices, quotations
-- and pay page. The logo itself is a file in the private customer
-- files bucket (account-<id>/invoices/logo), like the signature.
-- NULL keeps the standard dark blue. Safe to run more than once.
-- ============================================================

ALTER TABLE invoice_settings ADD COLUMN IF NOT EXISTS brand_color TEXT;
ALTER TABLE invoice_settings DROP CONSTRAINT IF EXISTS invoice_settings_brand_color_check;
ALTER TABLE invoice_settings ADD CONSTRAINT invoice_settings_brand_color_check
  CHECK (brand_color IS NULL OR brand_color ~ '^#[0-9A-Fa-f]{6}$');

NOTIFY pgrst, 'reload schema';
