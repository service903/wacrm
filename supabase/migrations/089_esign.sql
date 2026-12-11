-- ============================================================
-- 089: E-sign for quotations and agreements
--
-- The business sends a quotation or an agreement for signing. The
-- customer gets a private link on WhatsApp, reads the document, types
-- their name, draws a signature and signs. The CRM keeps a signed PDF
-- with a certificate page: name, signature, time, IP address, device
-- and the SHA-256 fingerprint of the document that was signed.
-- A signed quotation is accepted and goes on as before (payment
-- request, then invoice).
--
--   agreement_templates   agreement text with blanks like {customer_name}
--   signature_requests    one document sent for signing
--
-- Files are private (customer-files bucket, 068) under
-- account-<id>/signatures/. Safe to run more than once.
-- ============================================================

CREATE TABLE IF NOT EXISTS agreement_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 20000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_agreement_templates_account ON agreement_templates(account_id);
ALTER TABLE agreement_templates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS agreement_templates_select ON agreement_templates;
CREATE POLICY agreement_templates_select ON agreement_templates FOR SELECT
  USING (is_account_member(account_id));

CREATE TABLE IF NOT EXISTS signature_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('quotation', 'agreement')),
  quotation_id UUID REFERENCES quotations(id) ON DELETE CASCADE,
  deal_id UUID REFERENCES deals(id) ON DELETE SET NULL,
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 150),
  -- Agreements: the final text, as the customer reads it.
  body TEXT CHECK (body IS NULL OR char_length(body) <= 20000),
  -- The PDF being signed, and its SHA-256 (hex) when it was sent.
  source_path TEXT NOT NULL,
  doc_hash TEXT NOT NULL CHECK (doc_hash ~ '^[0-9a-f]{64}$'),
  -- /sign/<token>: 22 random URL-safe characters.
  token TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'signed', 'declined', 'cancelled')),
  sent_at TIMESTAMPTZ,
  send_error TEXT CHECK (send_error IS NULL OR char_length(send_error) <= 300),
  viewed_at TIMESTAMPTZ,
  signed_at TIMESTAMPTZ,
  signer_name TEXT CHECK (signer_name IS NULL OR char_length(signer_name) <= 100),
  signer_ip TEXT CHECK (signer_ip IS NULL OR char_length(signer_ip) <= 64),
  signer_agent TEXT CHECK (signer_agent IS NULL OR char_length(signer_agent) <= 300),
  signature_path TEXT,
  signed_path TEXT,
  decline_reason TEXT CHECK (decline_reason IS NULL OR char_length(decline_reason) <= 300),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((kind = 'quotation') = (quotation_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_signature_requests_token ON signature_requests(token);
CREATE INDEX IF NOT EXISTS idx_signature_requests_account ON signature_requests(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_signature_requests_deal ON signature_requests(deal_id) WHERE deal_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_signature_requests_quote ON signature_requests(quotation_id) WHERE quotation_id IS NOT NULL;

ALTER TABLE signature_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS signature_requests_select ON signature_requests;
CREATE POLICY signature_requests_select ON signature_requests FOR SELECT
  USING (is_account_member(account_id));

-- e-sign settings: the WhatsApp template for signing requests.
CREATE TABLE IF NOT EXISTS esign_settings (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  template_name TEXT CHECK (template_name IS NULL OR char_length(template_name) <= 512),
  template_language TEXT CHECK (template_language IS NULL OR char_length(template_language) <= 20),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE esign_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS esign_settings_select ON esign_settings;
CREATE POLICY esign_settings_select ON esign_settings FOR SELECT
  USING (is_account_member(account_id));

-- 'document_signed' was added to notifications by 088. Repeated here so
-- 089 also works if 088 is run later.
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS deal_id UUID REFERENCES deals(id) ON DELETE CASCADE;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS quotation_id UUID REFERENCES quotations(id) ON DELETE CASCADE;
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'task_due', 'task_assigned', 'appointment_soon', 'appointment_booked', 'payment_claimed', 'documents_complete', 'review_feedback', 'document_signed'));
