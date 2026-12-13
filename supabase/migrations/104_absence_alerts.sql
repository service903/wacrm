-- ============================================================
-- 104: Absence alerts (school tools, part 3)
--
-- The school marks who is absent today (ticks in the CRM, or a list
-- from its own software), and the parent of each absent student gets
-- a WhatsApp message within minutes. Sent by the 5 minute job.
--
--   absence_alerts   one per student per day
--
-- Needs migration 102. Safe to run more than once.
-- ============================================================

CREATE TABLE IF NOT EXISTS absence_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  absent_on DATE NOT NULL,
  template_name TEXT NOT NULL,
  template_language TEXT,
  status TEXT CHECK (status IN ('sending', 'sent', 'failed', 'skipped')),
  error TEXT,
  sent_at TIMESTAMPTZ,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (student_id, absent_on)
);
CREATE INDEX IF NOT EXISTS idx_absence_alerts_day ON absence_alerts(account_id, absent_on);
CREATE INDEX IF NOT EXISTS idx_absence_alerts_waiting ON absence_alerts(created_at) WHERE status IS NULL;

ALTER TABLE absence_alerts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS absence_alerts_select ON absence_alerts;
CREATE POLICY absence_alerts_select ON absence_alerts FOR SELECT
  USING (is_account_member(account_id));

NOTIFY pgrst, 'reload schema';
