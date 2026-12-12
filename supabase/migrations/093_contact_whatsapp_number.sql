-- ============================================================
-- SEPARATE WHATSAPP NUMBER ON CONTACTS
--
-- Some customers call from one number and use WhatsApp on another.
-- whatsapp_phone is optional: when set, every WhatsApp message goes
-- there; when empty, the phone number is used as before. Incoming
-- messages from it are matched to the same contact.
-- ============================================================

ALTER TABLE contacts ADD COLUMN IF NOT EXISTS whatsapp_phone TEXT;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS whatsapp_normalized TEXT
  GENERATED ALWAYS AS (regexp_replace(coalesce(whatsapp_phone, ''), '\D', '', 'g')) STORED;
CREATE INDEX IF NOT EXISTS idx_contacts_whatsapp_normalized
  ON contacts (account_id, whatsapp_normalized) WHERE whatsapp_normalized <> '';
