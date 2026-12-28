-- ============================================================
-- 133_web_forms.sql - forms that open in a web browser.
--
-- A form gets a long random web_token when its web link is turned on
-- (NULL = off). Answers sent from the web are stored beside the
-- WhatsApp ones, marked source = 'web'. Only the server writes them.
-- Safe to run more than once.
-- ============================================================
ALTER TABLE crm_forms ADD COLUMN IF NOT EXISTS web_token TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS crm_forms_web_token ON crm_forms (web_token) WHERE web_token IS NOT NULL;

ALTER TABLE form_responses ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'whatsapp';

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'task_due', 'task_assigned', 'appointment_soon', 'appointment_booked', 'payment_claimed', 'documents_complete', 'review_feedback', 'document_signed', 'quotation_followup', 'app_feedback', 'expense_claim', 'form_submitted'));

NOTIFY pgrst, 'reload schema';
