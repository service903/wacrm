-- ============================================================
-- 112: EMAIL SERIES (automatic email sequences) in Email Marketing
--
-- A series is a set of emails sent one after another to everyone who
-- joins a mailing list, each person on their own clock from the day
-- they joined: step 1 on joining (at the next send window), then each
-- later step a number of days after the one before.
--
--   email_series              the series: its mailing list, send window
--                             (weekdays + one hour, in a time zone) and
--                             status (draft, active, paused)
--   email_campaigns           each step is a campaign row with status
--                             'series' (series_id, series_position,
--                             series_delay_days), so the campaign editor,
--                             test sends, open and click tracking and
--                             unsubscribe links all work as they do for
--                             campaigns
--   email_series_enrollments  one person on a series: when they joined,
--                             how many steps they have had, when the next
--                             one is due, and why it stopped
--
-- Each step goes to an address at most once: the step's row in
-- email_campaign_recipients (unique per campaign and email) is the
-- record of it. Leaving the list, unsubscribing, a hard bounce or a spam
-- complaint stops a person's series. Someone added back to the list
-- carries on with the steps they haven't had; nothing is sent twice.
--
-- Reads go through RLS for members; writes go through the API with the
-- service role, which checks the member's role.
-- ============================================================

CREATE TABLE IF NOT EXISTS email_series (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '' CHECK (length(name) <= 150),
  list_id UUID REFERENCES email_lists(id) ON DELETE SET NULL,
  -- draft: being set up; active: sending; paused: nothing sent until resumed
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'paused')),
  -- Send window: these weekdays (0 = Sunday) from send_hour for one hour, in time_zone.
  send_days SMALLINT[] NOT NULL DEFAULT '{1,2,3,4,5,6}'
    CHECK (cardinality(send_days) BETWEEN 1 AND 7 AND send_days <@ '{0,1,2,3,4,5,6}'::SMALLINT[]),
  send_hour SMALLINT NOT NULL DEFAULT 10 CHECK (send_hour BETWEEN 0 AND 23),
  time_zone TEXT NOT NULL DEFAULT 'Asia/Kolkata' CHECK (length(time_zone) BETWEEN 1 AND 64),
  -- Also start the people already on the list when the series was switched on.
  include_existing BOOLEAN NOT NULL DEFAULT false,
  -- First switched on. List members added before this are "already on the list".
  started_at TIMESTAMPTZ,
  -- List members added up to here have been looked at; NULL means look at everyone again.
  synced_at TIMESTAMPTZ,
  -- Short lease so two senders never send the same batch.
  processing_until TIMESTAMPTZ,
  error TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS email_series_account_idx ON email_series (account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS email_series_active_idx ON email_series (status) WHERE status = 'active';

-- Steps are campaigns with status 'series'.
ALTER TABLE email_campaigns
  ADD COLUMN IF NOT EXISTS series_id UUID REFERENCES email_series(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS series_position INTEGER,
  ADD COLUMN IF NOT EXISTS series_delay_days INTEGER;

ALTER TABLE email_campaigns DROP CONSTRAINT IF EXISTS email_campaigns_status_check;
ALTER TABLE email_campaigns ADD CONSTRAINT email_campaigns_status_check
  CHECK (status IN ('draft', 'scheduled', 'sending', 'sent', 'cancelled', 'failed', 'series'));

ALTER TABLE email_campaigns DROP CONSTRAINT IF EXISTS email_campaigns_series_step_check;
ALTER TABLE email_campaigns ADD CONSTRAINT email_campaigns_series_step_check
  CHECK (
    (status = 'series' AND series_id IS NOT NULL AND series_position IS NOT NULL
      AND series_delay_days BETWEEN 0 AND 365)
    OR (status <> 'series' AND series_id IS NULL)
  );

CREATE INDEX IF NOT EXISTS email_campaigns_series_idx
  ON email_campaigns (series_id, series_position) WHERE series_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS email_series_enrollments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  series_id UUID NOT NULL REFERENCES email_series(id) ON DELETE CASCADE,
  email TEXT NOT NULL CHECK (email = lower(email) AND length(email) <= 254),
  name TEXT NOT NULL DEFAULT '' CHECK (length(name) <= 200),
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  -- active: waiting for the next step; completed: had every step;
  -- stopped: left the list, unsubscribed, bounced, or stopped by hand
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'stopped')),
  joined_at TIMESTAMPTZ NOT NULL,
  steps_sent INTEGER NOT NULL DEFAULT 0 CHECK (steps_sent >= 0),
  last_sent_at TIMESTAMPTZ,
  next_send_at TIMESTAMPTZ,
  -- removed | unsubscribed | failed | manual
  stop_reason TEXT CHECK (stop_reason IS NULL OR stop_reason IN ('removed', 'unsubscribed', 'failed', 'manual')),
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (series_id, email)
);

CREATE INDEX IF NOT EXISTS email_series_enrollments_due_idx
  ON email_series_enrollments (series_id, next_send_at) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS email_series_enrollments_list_idx
  ON email_series_enrollments (series_id, status, created_at);

ALTER TABLE email_series ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_series_enrollments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS email_series_select ON email_series;
CREATE POLICY email_series_select ON email_series FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS email_series_enrollments_select ON email_series_enrollments;
CREATE POLICY email_series_enrollments_select ON email_series_enrollments FOR SELECT USING (is_account_member(account_id));
