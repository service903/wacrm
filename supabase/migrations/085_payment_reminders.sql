-- ============================================================
-- 085: Payment collection
--
-- Unpaid invoices get a due date. Until they are paid the CRM sends
-- the customer polite WhatsApp reminders (a template the business
-- chooses) on the due date and some days after it. Each reminder
-- carries a link to a public pay page (/pay/<token>) with a UPI QR
-- code, bank details and the PDF. The customer can tell the business
-- "I have paid" with a UPI reference; staff are alerted and check it.
--
--   invoices                    due_date, pay_token, reminder fields,
--                               paid_claim
--   payment_reminder_settings   one row per account: on/off, days,
--                               template, UPI ID
--   notifications               new type payment_claimed, invoice_id
--
-- Safe to run more than once.
-- ============================================================

ALTER TABLE invoices ADD COLUMN IF NOT EXISTS due_date DATE;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS pay_token TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS reminders_paused BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS reminders_sent INTEGER NOT NULL DEFAULT 0;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS last_reminder_at TIMESTAMPTZ;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS reminder_error TEXT;
-- What the customer typed on the pay page: { utr, paid_on, note, at }.
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS paid_claim JSONB;

CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_pay_token ON invoices(pay_token) WHERE pay_token IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_invoices_unpaid_due ON invoices(due_date) WHERE status = 'unpaid';

-- Invoices that are unpaid today: due 7 days after their date.
UPDATE invoices SET due_date = invoice_date + 7 WHERE due_date IS NULL AND status = 'unpaid';

CREATE TABLE IF NOT EXISTS payment_reminder_settings (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  -- New unpaid invoices are due this many days after their date.
  due_days INTEGER NOT NULL DEFAULT 7 CHECK (due_days BETWEEN 0 AND 365),
  -- Reminders go this many days after the due date (0 = on the day).
  schedule INTEGER[] NOT NULL DEFAULT '{0,3,7,15}'
    CHECK (cardinality(schedule) BETWEEN 1 AND 6 AND 0 <= ALL (schedule) AND 120 >= ALL (schedule)),
  template_name TEXT CHECK (template_name IS NULL OR char_length(template_name) <= 512),
  template_language TEXT CHECK (template_language IS NULL OR char_length(template_language) <= 20),
  upi_id TEXT CHECK (upi_id IS NULL OR upi_id ~ '^[A-Za-z0-9._-]{2,64}@[A-Za-z0-9.-]{2,64}$'),
  payee_name TEXT CHECK (payee_name IS NULL OR char_length(payee_name) <= 60),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE payment_reminder_settings ENABLE ROW LEVEL SECURITY;
-- Members can read; changes go through the server (admins only).
DROP POLICY IF EXISTS payment_reminder_settings_select ON payment_reminder_settings;
CREATE POLICY payment_reminder_settings_select ON payment_reminder_settings FOR SELECT
  USING (is_account_member(account_id));

ALTER TABLE notifications ADD COLUMN IF NOT EXISTS invoice_id UUID REFERENCES invoices(id) ON DELETE CASCADE;
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'task_due', 'task_assigned', 'appointment_soon', 'appointment_booked', 'payment_claimed'));
