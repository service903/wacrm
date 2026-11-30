-- ============================================================
-- FORM RESPONSES (WhatsApp Flows)
--
-- One row per form a customer submitted inside WhatsApp. Written by the
-- webhook (service role) when an `interactive.nfm_reply` arrives; read
-- by account members on the contact page.
--
--   answers — [{ key, label, value }]
--   files   — [{ key, label, file_name, mime_type, url }]
-- ============================================================
CREATE TABLE IF NOT EXISTS form_responses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID REFERENCES contacts(id) ON DELETE CASCADE,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  message_id UUID REFERENCES messages(id) ON DELETE SET NULL,
  flow_id TEXT,
  form_name TEXT,
  answers JSONB NOT NULL DEFAULT '[]'::jsonb,
  files JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_form_responses_contact
  ON form_responses(contact_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_form_responses_account
  ON form_responses(account_id, created_at DESC);

ALTER TABLE form_responses ENABLE ROW LEVEL SECURITY;

-- Members read their account's responses. No client INSERT / UPDATE:
-- rows come only from the webhook. Admins may delete (e.g. a data
-- deletion request).
DROP POLICY IF EXISTS form_responses_select ON form_responses;
DROP POLICY IF EXISTS form_responses_delete ON form_responses;

CREATE POLICY form_responses_select ON form_responses FOR SELECT
  USING (is_account_member(account_id));

CREATE POLICY form_responses_delete ON form_responses FOR DELETE
  USING (is_account_member(account_id, 'admin'));
