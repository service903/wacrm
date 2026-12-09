-- ============================================================
-- EMAIL MARKETING: pasted HTML (after 082)
--
-- A campaign's body can now be either the editor's simple formatting
-- ('markup', as before) or a finished HTML email pasted in ('html'),
-- e.g. exported from Canva, Mailchimp or Stripo. HTML designs are
-- larger, so the body may now hold up to 200,000 characters.
-- ============================================================

ALTER TABLE email_campaigns ADD COLUMN IF NOT EXISTS body_format TEXT NOT NULL DEFAULT 'markup';

ALTER TABLE email_campaigns DROP CONSTRAINT IF EXISTS email_campaigns_body_format_check;
ALTER TABLE email_campaigns ADD CONSTRAINT email_campaigns_body_format_check
  CHECK (body_format IN ('markup', 'html'));

ALTER TABLE email_campaigns DROP CONSTRAINT IF EXISTS email_campaigns_body_check;
ALTER TABLE email_campaigns ADD CONSTRAINT email_campaigns_body_check
  CHECK (length(body) <= 200000);
