-- Quotation terms (Settings > Invoices): printed on quotations in place of the
-- invoice terms. Empty means quotations keep using the invoice terms.

ALTER TABLE invoice_settings
  ADD COLUMN IF NOT EXISTS quote_terms TEXT NOT NULL DEFAULT '';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoice_settings_quote_terms_len') THEN
    ALTER TABLE invoice_settings
      ADD CONSTRAINT invoice_settings_quote_terms_len CHECK (char_length(quote_terms) <= 900);
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
