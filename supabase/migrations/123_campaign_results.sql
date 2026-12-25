-- ============================================================
-- 123: CAMPAIGN RESULTS
--
-- What happened to each campaign email: delivered, opened, a link
-- clicked, or bounced. Filled in from Resend's events, matched by the
-- email's id. WhatsApp results are read from the messages themselves,
-- so they need nothing here.
-- ============================================================

ALTER TABLE marketing_campaign_sends
  ADD COLUMN IF NOT EXISTS email_id TEXT,
  ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS opened_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS clicked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS bounced_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS marketing_campaign_sends_email_idx
  ON marketing_campaign_sends (email_id) WHERE email_id IS NOT NULL;

NOTIFY pgrst, 'reload schema';
