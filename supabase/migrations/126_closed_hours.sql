-- ============================================================
-- 126: CLOSED HOURS REPLY
--
-- A fixed WhatsApp reply to customers who message or call while the
-- office is closed: outside working hours, on days off and on holidays.
--   closed_hours_settings   one row per business, off until switched on
--   closed_hours_replies    one reply per contact per closed period
-- Both are written by the server only; members may read.
-- ============================================================

CREATE TABLE IF NOT EXISTS closed_hours_settings (
  account_id      UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  enabled         BOOLEAN NOT NULL DEFAULT false,
  days            INTEGER[] NOT NULL DEFAULT '{1,2,3,4,5,6}',
  start_time      TEXT NOT NULL DEFAULT '10:00',
  end_time        TEXT NOT NULL DEFAULT '17:30',
  time_zone       TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  message         TEXT NOT NULL DEFAULT '' CHECK (length(message) <= 1000),
  reply_to_calls  BOOLEAN NOT NULL DEFAULT true,
  holidays        JSONB NOT NULL DEFAULT '[]',
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS closed_hours_replies (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id  UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id  UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  -- The date the office next opens, which names the closed period.
  period      TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (contact_id, period)
);

ALTER TABLE closed_hours_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE closed_hours_replies ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS closed_hours_settings_select ON closed_hours_settings;
CREATE POLICY closed_hours_settings_select ON closed_hours_settings FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS closed_hours_replies_select ON closed_hours_replies;
CREATE POLICY closed_hours_replies_select ON closed_hours_replies FOR SELECT USING (is_account_member(account_id));

NOTIFY pgrst, 'reload schema';
