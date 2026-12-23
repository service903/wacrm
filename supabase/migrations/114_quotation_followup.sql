-- ============================================================
-- QUOTATION FOLLOW-UP REMINDERS (for the team, never the customer)
--
-- An open quotation the customer has not accepted gives the team a
-- reminder a few days after it was sent, and another the day before it
-- expires. quote_followup_days = 0 switches both off.
-- followup_checked_on: each quotation is looked at once a day.
-- ============================================================

ALTER TABLE invoice_settings ADD COLUMN IF NOT EXISTS quote_followup_days SMALLINT NOT NULL DEFAULT 3
  CHECK (quote_followup_days BETWEEN 0 AND 60);

ALTER TABLE quotations ADD COLUMN IF NOT EXISTS followup_checked_on DATE;
CREATE INDEX IF NOT EXISTS idx_quotations_followup
  ON quotations (valid_until) WHERE status = 'open';

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'task_due', 'task_assigned', 'appointment_soon', 'appointment_booked', 'payment_claimed', 'documents_complete', 'review_feedback', 'document_signed', 'quotation_followup'));

NOTIFY pgrst, 'reload schema';
