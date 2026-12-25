-- ============================================================
-- 129_review_reminder.sql - one reminder for a Google review request.
--
-- Off until the business switches it on in the review settings.
-- Safe to run more than once.
-- ============================================================

ALTER TABLE review_settings ADD COLUMN IF NOT EXISTS remind BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE review_requests ADD COLUMN IF NOT EXISTS reminded_at TIMESTAMPTZ;
