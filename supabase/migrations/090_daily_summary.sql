-- ============================================================
-- 090: Daily owner summary
--
-- Every morning the CRM WhatsApps the numbers listed here with
-- yesterday's figures (leads, deals, payments) and what needs
-- attention today. Sent by the 5 minute job (/api/automations/cron)
-- once per India date, at or after send_hour.
-- Safe to run more than once.
-- ============================================================

CREATE TABLE IF NOT EXISTS daily_summary_settings (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  -- Up to 5 numbers in +<country><number> form.
  phones TEXT[] NOT NULL DEFAULT '{}' CHECK (cardinality(phones) <= 5),
  -- Hour of the day, India time.
  send_hour INTEGER NOT NULL DEFAULT 9 CHECK (send_hour BETWEEN 5 AND 21),
  template_name TEXT CHECK (template_name IS NULL OR char_length(template_name) <= 512),
  template_language TEXT CHECK (template_language IS NULL OR char_length(template_language) <= 20),
  -- India date of the last summary, so each day is sent once.
  last_sent_on DATE,
  last_error TEXT CHECK (last_error IS NULL OR char_length(last_error) <= 300),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE daily_summary_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS daily_summary_settings_select ON daily_summary_settings;
CREATE POLICY daily_summary_settings_select ON daily_summary_settings FOR SELECT
  USING (is_account_member(account_id));

CREATE INDEX IF NOT EXISTS idx_daily_summary_enabled ON daily_summary_settings(last_sent_on) WHERE enabled;
