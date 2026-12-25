-- ============================================================
-- 125: HTML DESIGNS IN CAMPAIGN EMAILS
--
-- A campaign email can be a pasted HTML design, as in Email Marketing.
-- body_format says which it is, and a design may be much longer than a
-- typed message.
-- ============================================================

ALTER TABLE marketing_campaign_steps
  ADD COLUMN IF NOT EXISTS body_format TEXT NOT NULL DEFAULT 'markup';

ALTER TABLE marketing_campaign_steps DROP CONSTRAINT IF EXISTS marketing_campaign_steps_body_format_check;
ALTER TABLE marketing_campaign_steps ADD CONSTRAINT marketing_campaign_steps_body_format_check
  CHECK (body_format IN ('markup', 'html'));

ALTER TABLE marketing_campaign_steps DROP CONSTRAINT IF EXISTS marketing_campaign_steps_body_check;
ALTER TABLE marketing_campaign_steps ADD CONSTRAINT marketing_campaign_steps_body_check
  CHECK (length(body) <= 200000);

NOTIFY pgrst, 'reload schema';
