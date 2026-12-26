-- ============================================================
-- 130_app_feedback.sql - feedback about Chatzi from its own users.
--
-- The account owner is asked once, 30 days after the account is made.
-- Only the server reads or writes it (no policies on purpose).
-- Safe to run more than once.
-- ============================================================

CREATE TABLE IF NOT EXISTS app_feedback (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   UUID NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
  user_id      UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  rating       INTEGER CHECK (rating BETWEEN 1 AND 5),
  ease         TEXT,
  liked        TEXT,
  improve      TEXT,
  would_pay    TEXT,
  can_quote    BOOLEAN NOT NULL DEFAULT FALSE,
  later_count  INTEGER NOT NULL DEFAULT 0,
  ask_after    TIMESTAMPTZ,
  submitted_at TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE app_feedback ENABLE ROW LEVEL SECURITY;

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'task_due', 'task_assigned', 'appointment_soon', 'appointment_booked', 'payment_claimed', 'documents_complete', 'review_feedback', 'document_signed', 'quotation_followup', 'app_feedback'));
