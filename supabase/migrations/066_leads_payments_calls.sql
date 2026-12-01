-- ============================================================
-- FACEBOOK LEAD ADS, WHATSAPP PAYMENTS (UPI) AND VOICE CALLS
--
--   facebook_pages   - Facebook Pages connected for Lead Ads. The page
--                      token is encrypted by the app (ENCRYPTION_KEY)
--                      and never sent to the browser.
--   facebook_leads   - one row per instant-form lead.
--   payment_settings - which WhatsApp payment configuration to use.
--   payments         - payment requests sent from the inbox.
--   calls            - WhatsApp voice calls (in and out). Realtime, so
--                      an open CRM tab rings when a customer calls.
--
-- Rows in facebook_leads, payments and calls are written by the server
-- (webhook / API with the service role). Members read them.
-- ============================================================

-- ---------- Facebook Lead Ads ----------
CREATE TABLE IF NOT EXISTS facebook_pages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  page_id TEXT NOT NULL UNIQUE,
  page_name TEXT,
  access_token TEXT NOT NULL,
  connected_by UUID,
  subscribed BOOLEAN NOT NULL DEFAULT FALSE,
  last_error TEXT,
  last_lead_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_facebook_pages_account ON facebook_pages(account_id);

ALTER TABLE facebook_pages ENABLE ROW LEVEL SECURITY;
-- No browser policies: the token column must stay server-side. The API
-- reads this table with the service role after checking the caller.

CREATE TABLE IF NOT EXISTS facebook_leads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  leadgen_id TEXT NOT NULL UNIQUE,
  page_id TEXT,
  page_name TEXT,
  form_id TEXT,
  form_name TEXT,
  ad_id TEXT,
  full_name TEXT,
  phone TEXT,
  email TEXT,
  fields JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_facebook_leads_account ON facebook_leads(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_facebook_leads_contact ON facebook_leads(contact_id);

ALTER TABLE facebook_leads ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS facebook_leads_select ON facebook_leads;
DROP POLICY IF EXISTS facebook_leads_delete ON facebook_leads;
CREATE POLICY facebook_leads_select ON facebook_leads FOR SELECT
  USING (is_account_member(account_id));
CREATE POLICY facebook_leads_delete ON facebook_leads FOR DELETE
  USING (is_account_member(account_id, 'admin'));

-- ---------- WhatsApp Payments ----------
CREATE TABLE IF NOT EXISTS payment_settings (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  gateway TEXT NOT NULL DEFAULT 'razorpay'
    CHECK (gateway IN ('razorpay', 'payu', 'billdesk', 'zaakpay', 'upi')),
  configuration_name TEXT NOT NULL,
  goods_type TEXT NOT NULL DEFAULT 'digital-goods'
    CHECK (goods_type IN ('digital-goods', 'physical-goods')),
  auto_confirm BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE payment_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS payment_settings_select ON payment_settings;
DROP POLICY IF EXISTS payment_settings_write ON payment_settings;
CREATE POLICY payment_settings_select ON payment_settings FOR SELECT
  USING (is_account_member(account_id));
CREATE POLICY payment_settings_write ON payment_settings FOR ALL
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  message_id UUID REFERENCES messages(id) ON DELETE SET NULL,
  reference_id TEXT NOT NULL,
  gateway TEXT NOT NULL,
  configuration_name TEXT NOT NULL,
  description TEXT,
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- Amount in paise (Rs 1 = 100).
  amount BIGINT NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'paid', 'failed', 'canceled')),
  transaction_id TEXT,
  method TEXT,
  last_error TEXT,
  paid_at TIMESTAMPTZ,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, reference_id)
);
CREATE INDEX IF NOT EXISTS idx_payments_account ON payments(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_conversation ON payments(conversation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_reference ON payments(reference_id);

ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS payments_select ON payments;
CREATE POLICY payments_select ON payments FOR SELECT
  USING (is_account_member(account_id));

-- ---------- Voice calls ----------
CREATE TABLE IF NOT EXISTS calls (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  wa_call_id TEXT NOT NULL UNIQUE,
  direction TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  status TEXT NOT NULL DEFAULT 'ringing'
    CHECK (status IN ('ringing', 'answering', 'in_progress', 'completed', 'missed', 'rejected', 'failed')),
  contact_label TEXT,
  sdp_offer TEXT,
  sdp_answer TEXT,
  answered_by UUID,
  started_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  duration_seconds INTEGER,
  error TEXT,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_calls_account ON calls(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_calls_conversation ON calls(conversation_id, created_at DESC);

ALTER TABLE calls ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS calls_select ON calls;
CREATE POLICY calls_select ON calls FOR SELECT
  USING (is_account_member(account_id));

-- Ring every open CRM tab.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'calls'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE calls;
  END IF;
END $$;
