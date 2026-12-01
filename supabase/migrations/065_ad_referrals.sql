-- ============================================================
-- AD REFERRALS (Click-to-WhatsApp ads)
--
-- When someone taps a Facebook / Instagram ad (or a boosted post) that
-- opens WhatsApp, the first message they send carries a `referral`
-- object naming the ad. The webhook stores one row per such message so
-- the CRM can show where a lead came from and count leads per ad.
--
--   source_type — "ad" or "post"
--   source_id   — Meta's ad / post id
--   ctwa_clid   — click id, for Meta's Conversions API later
-- ============================================================
CREATE TABLE IF NOT EXISTS ad_referrals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  message_id UUID REFERENCES messages(id) ON DELETE SET NULL,
  source_type TEXT,
  source_id TEXT,
  source_url TEXT,
  headline TEXT,
  body TEXT,
  media_type TEXT,
  media_url TEXT,
  ctwa_clid TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ad_referrals_account ON ad_referrals(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ad_referrals_contact ON ad_referrals(contact_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ad_referrals_source ON ad_referrals(account_id, source_id);

ALTER TABLE ad_referrals ENABLE ROW LEVEL SECURITY;

-- Members read; rows come only from the webhook. Admins may delete.
DROP POLICY IF EXISTS ad_referrals_select ON ad_referrals;
DROP POLICY IF EXISTS ad_referrals_delete ON ad_referrals;
CREATE POLICY ad_referrals_select ON ad_referrals FOR SELECT
  USING (is_account_member(account_id));
CREATE POLICY ad_referrals_delete ON ad_referrals FOR DELETE
  USING (is_account_member(account_id, 'admin'));
