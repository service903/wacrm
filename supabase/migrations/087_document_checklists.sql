-- ============================================================
-- 087: Document checklists
--
-- A business lists the documents each service needs ("GST
-- registration: PAN, Aadhaar, photo, rent agreement"), adds a list to
-- a deal, and the CRM collects them: a WhatsApp request with a private
-- upload link, files from the chat saved to an item, reminders listing
-- only what is still missing, and a notification when all are in.
--
--   document_checklists       the reusable lists (per account)
--   deal_checklists           a list on a deal, with its upload link
--                             and reminder state
--   deal_checklist_items      one document on a deal
--   checklist_settings        reminders: on/off, gap, maximum, template
--   notifications             new type 'documents_complete', deal_id
--
-- Files go to the private customer-files bucket (068) under
-- account-<id>/documents/. Safe to run more than once.
-- ============================================================

CREATE TABLE IF NOT EXISTS document_checklists (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  -- [{"label": "PAN card", "required": true}, ...]
  items JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(items) = 'array' AND jsonb_array_length(items) <= 30),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_document_checklists_account ON document_checklists(account_id);

ALTER TABLE document_checklists ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS document_checklists_select ON document_checklists;
CREATE POLICY document_checklists_select ON document_checklists FOR SELECT
  USING (is_account_member(account_id));

CREATE TABLE IF NOT EXISTS deal_checklists (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  deal_id UUID NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  -- The private upload page: /docs/<token>. 22 characters, random.
  upload_token TEXT NOT NULL,
  requested_at TIMESTAMPTZ,
  reminders_sent INTEGER NOT NULL DEFAULT 0 CHECK (reminders_sent >= 0),
  last_reminder_at TIMESTAMPTZ,
  reminders_paused BOOLEAN NOT NULL DEFAULT FALSE,
  reminder_error TEXT,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_deal_checklists_token ON deal_checklists(upload_token);
CREATE INDEX IF NOT EXISTS idx_deal_checklists_deal ON deal_checklists(deal_id);
CREATE INDEX IF NOT EXISTS idx_deal_checklists_open ON deal_checklists(account_id) WHERE completed_at IS NULL;

ALTER TABLE deal_checklists ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS deal_checklists_select ON deal_checklists;
CREATE POLICY deal_checklists_select ON deal_checklists FOR SELECT
  USING (is_account_member(account_id));

CREATE TABLE IF NOT EXISTS deal_checklist_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  checklist_id UUID NOT NULL REFERENCES deal_checklists(id) ON DELETE CASCADE,
  label TEXT NOT NULL CHECK (char_length(label) BETWEEN 1 AND 80),
  required BOOLEAN NOT NULL DEFAULT TRUE,
  position INTEGER NOT NULL DEFAULT 0,
  -- missing, received, or rejected (the business asked for it again)
  status TEXT NOT NULL DEFAULT 'missing' CHECK (status IN ('missing', 'received', 'rejected')),
  -- /api/files/... link to the private copy
  file_url TEXT CHECK (file_url IS NULL OR char_length(file_url) <= 1000),
  file_name TEXT CHECK (file_name IS NULL OR char_length(file_name) <= 200),
  -- upload (the customer's page), chat (saved from a message) or manual
  received_via TEXT CHECK (received_via IS NULL OR received_via IN ('upload', 'chat', 'manual')),
  received_at TIMESTAMPTZ,
  note TEXT CHECK (note IS NULL OR char_length(note) <= 200),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_deal_checklist_items_list ON deal_checklist_items(checklist_id, position);

ALTER TABLE deal_checklist_items ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS deal_checklist_items_select ON deal_checklist_items;
CREATE POLICY deal_checklist_items_select ON deal_checklist_items FOR SELECT
  USING (is_account_member(account_id));

CREATE TABLE IF NOT EXISTS checklist_settings (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  reminders_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  gap_days INTEGER NOT NULL DEFAULT 3 CHECK (gap_days BETWEEN 1 AND 30),
  max_reminders INTEGER NOT NULL DEFAULT 4 CHECK (max_reminders BETWEEN 1 AND 10),
  template_name TEXT CHECK (template_name IS NULL OR char_length(template_name) <= 512),
  template_language TEXT CHECK (template_language IS NULL OR char_length(template_language) <= 20),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE checklist_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS checklist_settings_select ON checklist_settings;
CREATE POLICY checklist_settings_select ON checklist_settings FOR SELECT
  USING (is_account_member(account_id));

-- "All documents received" for the team.
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS deal_id UUID REFERENCES deals(id) ON DELETE CASCADE;
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'task_due', 'task_assigned', 'appointment_soon', 'appointment_booked', 'payment_claimed', 'documents_complete'));
