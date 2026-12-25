-- ============================================================
-- 124: CAMPAIGN REPLIES AND BRANCHES
--
--   marketing_campaigns.stop_on_reply   a contact who replies gets no
--                                       more messages from the campaign
--   marketing_campaign_steps.condition  send this message only if an
--                                       earlier one (condition_position)
--                                       was or was not read or answered
--   sends 'filtered'                    the condition was not met
--   people 'replied'                    stopped because they replied
-- ============================================================

ALTER TABLE marketing_campaigns
  ADD COLUMN IF NOT EXISTS stop_on_reply BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE marketing_campaign_steps
  ADD COLUMN IF NOT EXISTS condition TEXT NOT NULL DEFAULT 'always',
  ADD COLUMN IF NOT EXISTS condition_position INTEGER;

ALTER TABLE marketing_campaign_steps DROP CONSTRAINT IF EXISTS marketing_campaign_steps_condition_check;
ALTER TABLE marketing_campaign_steps ADD CONSTRAINT marketing_campaign_steps_condition_check
  CHECK (condition IN ('always', 'read', 'not_read', 'replied', 'not_replied'));

ALTER TABLE marketing_campaign_sends DROP CONSTRAINT IF EXISTS marketing_campaign_sends_status_check;
ALTER TABLE marketing_campaign_sends ADD CONSTRAINT marketing_campaign_sends_status_check
  CHECK (status IN ('sending', 'sent', 'skipped', 'failed', 'filtered'));

ALTER TABLE marketing_campaign_people DROP CONSTRAINT IF EXISTS marketing_campaign_people_stop_reason_check;
ALTER TABLE marketing_campaign_people ADD CONSTRAINT marketing_campaign_people_stop_reason_check
  CHECK (stop_reason IS NULL OR stop_reason IN ('opted_out', 'removed', 'replied'));

NOTIFY pgrst, 'reload schema';
