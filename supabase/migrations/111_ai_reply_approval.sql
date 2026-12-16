-- 111: AI replies held for approval.
--
-- With approve_replies on, the AI writes its answer but does not send it.
-- The answer waits in ai_reply_drafts; the team gets an alert, checks it
-- in the chat, and sends (as is or edited) or discards it.

ALTER TABLE ai_configs
  ADD COLUMN IF NOT EXISTS approve_replies BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS ai_reply_drafts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  -- What the AI wrote.
  text TEXT NOT NULL,
  -- pending: waiting; sent; discarded; replaced: a newer answer took its place.
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sent', 'discarded', 'replaced')),
  -- What actually went out (after any edit).
  sent_text TEXT,
  decided_by UUID,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_reply_drafts_pending
  ON ai_reply_drafts (account_id, created_at DESC) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_ai_reply_drafts_conversation
  ON ai_reply_drafts (conversation_id, status);

-- Members can read; all writes go through the server.
ALTER TABLE ai_reply_drafts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ai_reply_drafts_select ON ai_reply_drafts;
CREATE POLICY ai_reply_drafts_select ON ai_reply_drafts FOR SELECT
  USING (is_account_member(account_id));
