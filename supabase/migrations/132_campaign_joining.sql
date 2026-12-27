-- ============================================================
-- 132: CAMPAIGNS, NEW CONTACTS AND CLICKS
--
--   marketing_campaigns.auto_join       while it runs, contacts who come
--                                       to match the audience join it
--   marketing_campaign_steps.condition  can also ask whether an earlier
--                                       email was clicked
-- ============================================================

ALTER TABLE marketing_campaigns
  ADD COLUMN IF NOT EXISTS auto_join BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE marketing_campaign_steps DROP CONSTRAINT IF EXISTS marketing_campaign_steps_condition_check;
ALTER TABLE marketing_campaign_steps ADD CONSTRAINT marketing_campaign_steps_condition_check
  CHECK (condition IN ('always', 'read', 'not_read', 'clicked', 'not_clicked', 'replied', 'not_replied'));

NOTIFY pgrst, 'reload schema';
