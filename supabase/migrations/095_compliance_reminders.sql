-- ============================================================
-- 095: Compliance reminders
--
-- Tax consultants remind their clients before each due date: TDS
-- payment, GSTR-1 data, GSTR-3B, advance tax, TDS returns, ITR and
-- so on. Each reminder has a schedule (a day every month, or fixed
-- dates in the year), the tags of the clients who get it and the
-- WhatsApp template it is sent with. The 5 minute job sends it a few
-- days before each due date, once per client per due date.
--
--   compliance_reminders        one row per reminder
--   compliance_reminder_sends   one row per client per due date: the
--                               "already sent" check and the log
--
-- Members can read; changes go through the server (admins only).
-- Safe to run more than once.
-- ============================================================

CREATE TABLE IF NOT EXISTS compliance_reminders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- The built in reminder it started from (tds_payment, gstr1_data...),
  -- or NULL for one the business made itself.
  preset TEXT CHECK (preset IS NULL OR char_length(preset) <= 40),
  -- What the client is told is due, e.g. "TDS payment for {month}".
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  frequency TEXT NOT NULL CHECK (frequency IN ('monthly', 'dates')),
  -- monthly: the day of the month (31 means the last day).
  day_of_month SMALLINT CHECK (day_of_month IS NULL OR day_of_month BETWEEN 1 AND 31),
  -- dates: days in the year as 'MM-DD'.
  dates TEXT[] NOT NULL DEFAULT '{}',
  days_before SMALLINT NOT NULL DEFAULT 3 CHECK (days_before BETWEEN 0 AND 30),
  tag_ids UUID[] NOT NULL DEFAULT '{}',
  template_name TEXT CHECK (template_name IS NULL OR char_length(template_name) <= 512),
  template_language TEXT CHECK (template_language IS NULL OR char_length(template_language) <= 20),
  enabled BOOLEAN NOT NULL DEFAULT false,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (frequency <> 'monthly' OR day_of_month IS NOT NULL),
  CHECK (frequency <> 'dates' OR cardinality(dates) BETWEEN 1 AND 12)
);

CREATE INDEX IF NOT EXISTS idx_compliance_reminders_account ON compliance_reminders(account_id);
CREATE INDEX IF NOT EXISTS idx_compliance_reminders_enabled ON compliance_reminders(enabled) WHERE enabled;

CREATE TABLE IF NOT EXISTS compliance_reminder_sends (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  reminder_id UUID NOT NULL REFERENCES compliance_reminders(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  due_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'sent', 'failed')),
  error TEXT,
  attempts SMALLINT NOT NULL DEFAULT 1,
  -- India date of the last try: a failed send is tried again the next day.
  tried_on DATE NOT NULL DEFAULT CURRENT_DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (reminder_id, contact_id, due_date)
);

CREATE INDEX IF NOT EXISTS idx_compliance_sends_account ON compliance_reminder_sends(account_id, created_at DESC);

ALTER TABLE compliance_reminders ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS compliance_reminders_select ON compliance_reminders;
CREATE POLICY compliance_reminders_select ON compliance_reminders FOR SELECT
  USING (is_account_member(account_id));

ALTER TABLE compliance_reminder_sends ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS compliance_reminder_sends_select ON compliance_reminder_sends;
CREATE POLICY compliance_reminder_sends_select ON compliance_reminder_sends FOR SELECT
  USING (is_account_member(account_id));

NOTIFY pgrst, 'reload schema';
