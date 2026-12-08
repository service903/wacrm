-- ============================================================
-- EMAIL: custom sender address (after 078)
--
-- A business can send from its own domain (e.g. service@lglright.com)
-- instead of <name>@<CRM mail domain>, once that domain is verified for
-- sending in Resend. Replies still come back through the CRM mailbox
-- (the per-thread Reply-To address), so nothing about receiving changes.
--
-- Set by the platform operator only (SQL), never from the app, so one
-- business can't send as another business's domain.
-- ============================================================

ALTER TABLE email_mailboxes ADD COLUMN IF NOT EXISTS from_address TEXT;

ALTER TABLE email_mailboxes DROP CONSTRAINT IF EXISTS email_mailboxes_from_address_check;
ALTER TABLE email_mailboxes ADD CONSTRAINT email_mailboxes_from_address_check
  CHECK (from_address IS NULL OR (length(from_address) <= 254 AND from_address ~ '^[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}$'));
