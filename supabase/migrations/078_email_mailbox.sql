-- ============================================================
-- EMAIL MAILBOX (level 2: the CRM mailbox)
--
-- Each business gets its own address at the CRM's mail domain, e.g.
-- sbassociates@mail.lglright.com. Email is sent From that address and
-- Reply-To a per-thread address (sbassociates+t<thread>@...), so the
-- customer's reply comes back into the right conversation. Resend
-- receives mail for the whole domain and calls /api/email/inbound.
--
--   email_mailboxes    - one per account: address, display name, signature
--   email_threads      - a conversation (folder, starred, unread, contact)
--   email_messages     - each email in a thread, in or out
--   email_attachments  - files of a message, stored privately under
--                        customer-files/account-<id>/email/...
--
-- The level 1 `emails` log (migration 077) is copied into threads here
-- and no longer written.
-- ============================================================

CREATE TABLE IF NOT EXISTS email_mailboxes (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  local_part TEXT NOT NULL UNIQUE CHECK (local_part ~ '^[a-z0-9]([a-z0-9.-]{0,38}[a-z0-9])?$'),
  display_name TEXT NOT NULL DEFAULT '',
  signature TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS email_threads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  subject TEXT NOT NULL DEFAULT '',
  folder TEXT NOT NULL DEFAULT 'inbox' CHECK (folder IN ('inbox', 'archive', 'trash')),
  has_inbound BOOLEAN NOT NULL DEFAULT false,
  has_outbound BOOLEAN NOT NULL DEFAULT false,
  starred BOOLEAN NOT NULL DEFAULT false,
  unread BOOLEAN NOT NULL DEFAULT false,
  participants TEXT[] NOT NULL DEFAULT '{}',
  snippet TEXT NOT NULL DEFAULT '',
  message_count INTEGER NOT NULL DEFAULT 0,
  last_message_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS email_threads_list_idx ON email_threads (account_id, folder, last_message_at DESC);
CREATE INDEX IF NOT EXISTS email_threads_contact_idx ON email_threads (account_id, contact_id, last_message_at DESC);

CREATE TABLE IF NOT EXISTS email_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  thread_id UUID NOT NULL REFERENCES email_threads(id) ON DELETE CASCADE,
  direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  from_email TEXT NOT NULL,
  from_name TEXT NOT NULL DEFAULT '',
  to_emails TEXT[] NOT NULL DEFAULT '{}',
  cc_emails TEXT[] NOT NULL DEFAULT '{}',
  bcc_emails TEXT[] NOT NULL DEFAULT '{}',
  subject TEXT NOT NULL DEFAULT '',
  body_text TEXT NOT NULL DEFAULT '',
  body_html TEXT,
  message_id TEXT,
  in_reply_to TEXT,
  provider_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('received', 'sent', 'failed')),
  error TEXT,
  sent_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  invoice_id UUID REFERENCES invoices(id) ON DELETE SET NULL,
  quotation_id UUID REFERENCES quotations(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS email_messages_thread_idx ON email_messages (thread_id, created_at);
CREATE INDEX IF NOT EXISTS email_messages_msgid_idx ON email_messages (account_id, message_id);
-- Resend retries a webhook until it gets a 200: the same received email
-- must not be stored twice.
CREATE UNIQUE INDEX IF NOT EXISTS email_messages_inbound_once
  ON email_messages (account_id, provider_id) WHERE direction = 'in' AND provider_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS email_attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  message_id UUID NOT NULL REFERENCES email_messages(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  size_bytes INTEGER NOT NULL DEFAULT 0,
  storage_path TEXT NOT NULL,
  -- Inline images: the HTML refers to them as cid:<content_id>.
  content_id TEXT,
  inline BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS email_attachments_message_idx ON email_attachments (message_id);

ALTER TABLE email_mailboxes ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_attachments ENABLE ROW LEVEL SECURITY;

-- Read by members, written only by the server.
DROP POLICY IF EXISTS email_mailboxes_select ON email_mailboxes;
CREATE POLICY email_mailboxes_select ON email_mailboxes FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS email_threads_select ON email_threads;
CREATE POLICY email_threads_select ON email_threads FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS email_messages_select ON email_messages;
CREATE POLICY email_messages_select ON email_messages FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS email_attachments_select ON email_attachments;
CREATE POLICY email_attachments_select ON email_attachments FOR SELECT USING (is_account_member(account_id));

-- Copy the level 1 log into threads, once (skipped if already copied).
DO $copy$
DECLARE
  r RECORD;
  v_thread UUID;
BEGIN
  FOR r IN SELECT * FROM emails e
           WHERE NOT EXISTS (SELECT 1 FROM email_messages m WHERE m.provider_id = 'legacy:' || e.id::text)
           ORDER BY e.created_at
  LOOP
    INSERT INTO email_threads (account_id, contact_id, subject, folder, has_outbound, participants, snippet,
                               message_count, last_message_at, created_at)
    VALUES (r.account_id, r.contact_id, r.subject, 'inbox', true, ARRAY[r.to_email], left(r.body, 140),
            1, r.created_at, r.created_at)
    RETURNING id INTO v_thread;
    INSERT INTO email_messages (account_id, thread_id, direction, from_email, to_emails, subject, body_text,
                                provider_id, status, error, sent_by, invoice_id, quotation_id, created_at)
    VALUES (r.account_id, v_thread, 'out', '', ARRAY[r.to_email], r.subject, r.body,
            'legacy:' || r.id::text, r.status, r.error, r.sent_by, r.invoice_id, r.quotation_id, r.created_at);
  END LOOP;
END
$copy$;

-- Mailbox data is account data: joining another account by invitation
-- must not delete it (same guard as every other table).
CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_other_members BOOLEAN;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id
  FOR UPDATE OF p, a;

  IF v_old_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE account_id = v_old_account_id
      AND user_id <> v_caller_id
  ) INTO v_has_other_members;

  IF v_has_other_members THEN
    RAISE EXCEPTION 'Your account has other members; remove them or transfer ownership before joining another account'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_logs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_pending_executions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flow_runs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM deals WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM api_keys WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM webhook_endpoints WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM quick_replies WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM notifications WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_documents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_chunks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_usage_log WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM form_responses WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM crm_forms WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM catalog_items WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM catalog_categories WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM catalog_settings WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM invoices WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM invoice_settings WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM invoice_counters WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM quotations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM quotation_counters WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM emails WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM email_mailboxes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM email_threads WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM email_messages WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM email_attachments WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

ALTER FUNCTION public.redeem_invitation(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_invitation(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(TEXT) TO authenticated;
