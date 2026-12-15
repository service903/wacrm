-- Documents by email as well as WhatsApp (Settings > Invoices).
--
-- invoice_settings.email_docs   which documents also go by email:
--                               invoice (also stage and fee bills), quotation, reminder.
--                               Empty means no email copies.
-- invoices / quotations         the email result of the last send:
--   email_to, emailed_at, email_error
-- invoices.reminder_emailed_at / reminder_email_error   the last reminder email.
--
-- An email goes only to a customer whose contact has an email address.

ALTER TABLE invoice_settings
  ADD COLUMN IF NOT EXISTS email_docs TEXT[] NOT NULL DEFAULT ARRAY['invoice', 'quotation', 'reminder']::TEXT[];

ALTER TABLE invoices
  ADD COLUMN IF NOT EXISTS email_to TEXT,
  ADD COLUMN IF NOT EXISTS emailed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS email_error TEXT,
  ADD COLUMN IF NOT EXISTS reminder_emailed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reminder_email_error TEXT;

ALTER TABLE quotations
  ADD COLUMN IF NOT EXISTS email_to TEXT,
  ADD COLUMN IF NOT EXISTS emailed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS email_error TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoice_settings_email_docs_valid') THEN
    ALTER TABLE invoice_settings ADD CONSTRAINT invoice_settings_email_docs_valid
      CHECK (email_docs <@ ARRAY['invoice', 'quotation', 'reminder']::TEXT[]);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_email_fields_len') THEN
    ALTER TABLE invoices ADD CONSTRAINT invoices_email_fields_len
      CHECK (char_length(email_to) <= 254 AND char_length(email_error) <= 300 AND char_length(reminder_email_error) <= 300);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'quotations_email_fields_len') THEN
    ALTER TABLE quotations ADD CONSTRAINT quotations_email_fields_len
      CHECK (char_length(email_to) <= 254 AND char_length(email_error) <= 300);
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
