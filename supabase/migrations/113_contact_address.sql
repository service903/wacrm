-- ============================================================
-- ADDRESS AND GST DETAILS ON CONTACTS
--
-- All optional. When filled in, new quotations and invoices for the
-- contact start with them. state_code is the two digit GST state code,
-- or '96' for a customer outside India (then country is used).
-- Documents already made keep the details they were made with.
-- ============================================================

ALTER TABLE contacts ADD COLUMN IF NOT EXISTS address_line TEXT
  CHECK (address_line IS NULL OR char_length(address_line) <= 200);
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS city TEXT
  CHECK (city IS NULL OR char_length(city) <= 80);
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS state_code TEXT
  CHECK (state_code IS NULL OR state_code ~ '^[0-9]{2}$');
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS postal_code TEXT
  CHECK (postal_code IS NULL OR char_length(postal_code) <= 12);
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS country TEXT
  CHECK (country IS NULL OR char_length(country) <= 60);
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS gstin TEXT
  CHECK (gstin IS NULL OR char_length(gstin) = 15);

NOTIFY pgrst, 'reload schema';
