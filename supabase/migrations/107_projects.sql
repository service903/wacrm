-- ============================================================
-- 107: Construction projects (construction tools, part 1)
--
-- For builders, contractors and interior firms. Each project (a house,
-- a flat, a renovation) belongs to the owner's contact and has a stage
-- payment plan: the stages of the work with the share of the contract
-- billed at each one (for example 10% on agreement, 15% on foundation).
-- When staff mark a stage done, the CRM raises the GST invoice for that
-- stage and sends it on WhatsApp with the pay link; the usual payment
-- reminders follow. Staff can also send the owner progress updates with
-- site photos.
--
--   project_settings   on/off (menu item "Projects") and the update template
--   projects           one row per house, flat or job
--   project_stages     the payment plan; one invoice per stage at most
--   project_updates    progress updates sent to the owner
--
-- Off until the business switches it on. Needs migration 070 (invoices).
-- Safe to run more than once.
-- ============================================================

CREATE TABLE IF NOT EXISTS project_settings (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  -- Used when the owner's chat has been quiet for more than 24 hours.
  template_name TEXT,
  template_language TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE project_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS project_settings_select ON project_settings;
CREATE POLICY project_settings_select ON project_settings FOR SELECT
  USING (is_account_member(account_id));

CREATE TABLE IF NOT EXISTS projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- The owner, who gets the bills and updates.
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  deal_id UUID REFERENCES deals(id) ON DELETE SET NULL,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  site TEXT NOT NULL DEFAULT '' CHECK (char_length(site) <= 120),
  kind TEXT NOT NULL DEFAULT 'house' CHECK (kind IN ('house', 'flat', 'renovation', 'commercial', 'other')),
  -- Paise, GST included. 0 = no stage bills.
  contract_value BIGINT NOT NULL DEFAULT 0 CHECK (contract_value >= 0 AND contract_value <= 100000000000),
  gst_rate NUMERIC(4,2) NOT NULL DEFAULT 18 CHECK (gst_rate IN (0, 1, 5, 12, 18, 28)),
  hsn TEXT NOT NULL DEFAULT '995411' CHECK (char_length(hsn) <= 8),
  -- Days the owner has to pay each stage bill.
  due_days INTEGER NOT NULL DEFAULT 7 CHECK (due_days BETWEEN 0 AND 90),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'on_hold', 'completed')),
  start_date DATE,
  notes TEXT NOT NULL DEFAULT '' CHECK (char_length(notes) <= 1000),
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_projects_account ON projects(account_id, status);
CREATE INDEX IF NOT EXISTS idx_projects_contact ON projects(contact_id);
CREATE INDEX IF NOT EXISTS idx_projects_deal ON projects(deal_id);

ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS projects_select ON projects;
CREATE POLICY projects_select ON projects FOR SELECT
  USING (is_account_member(account_id));

CREATE TABLE IF NOT EXISTS project_stages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  -- Share of the contract billed when the stage is done. 0 = no bill.
  percent NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (percent >= 0 AND percent <= 100),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'done')),
  started_at TIMESTAMPTZ,
  done_at TIMESTAMPTZ,
  -- The stage bill. Set once; a stage is never billed twice.
  invoice_id UUID REFERENCES invoices(id) ON DELETE SET NULL,
  billed_at TIMESTAMPTZ,
  bill_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_project_stages_project ON project_stages(project_id, position);
CREATE INDEX IF NOT EXISTS idx_project_stages_invoice ON project_stages(invoice_id);

ALTER TABLE project_stages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS project_stages_select ON project_stages;
CREATE POLICY project_stages_select ON project_stages FOR SELECT
  USING (is_account_member(account_id));

CREATE TABLE IF NOT EXISTS project_updates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  stage_id UUID REFERENCES project_stages(id) ON DELETE SET NULL,
  body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 1000),
  -- Public chat-media links of the site photos (at most 6).
  photos TEXT[] NOT NULL DEFAULT '{}' CHECK (cardinality(photos) <= 6),
  send_status TEXT NOT NULL DEFAULT 'not_sent' CHECK (send_status IN ('sent', 'partly_sent', 'failed', 'not_sent')),
  error TEXT,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_project_updates_project ON project_updates(project_id, created_at DESC);

ALTER TABLE project_updates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS project_updates_select ON project_updates;
CREATE POLICY project_updates_select ON project_updates FOR SELECT
  USING (is_account_member(account_id));

NOTIFY pgrst, 'reload schema';
