-- ============================================================
-- 122: CAMPAIGNS (timed WhatsApp and email steps to a group)
--
--   marketing_campaigns         the campaign: who it goes to, the hour
--                               messages go out, and its status
--                               (draft, running, stopped, completed)
--   marketing_campaign_steps    each message: the day it goes out, and a
--                               WhatsApp template or an email
--   marketing_campaign_people   one contact on a campaign: the next step
--                               and when it is due
--   marketing_campaign_sends    one step to one contact. Unique, so
--                               nobody gets the same step twice
--
-- Reads go through RLS for members; writes go through the API with the
-- service role, which checks the member's role.
-- ============================================================

CREATE TABLE IF NOT EXISTS marketing_campaigns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '' CHECK (length(name) <= 150),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'running', 'stopped', 'completed')),
  -- The rules picked for who receives it (all contacts, or by tag).
  audience JSONB NOT NULL DEFAULT '{"type":"tags","tagIds":[]}'::jsonb,
  send_hour SMALLINT NOT NULL DEFAULT 10 CHECK (send_hour BETWEEN 0 AND 23),
  time_zone TEXT NOT NULL DEFAULT 'Asia/Kolkata' CHECK (length(time_zone) BETWEEN 1 AND 64),
  started_at TIMESTAMPTZ,
  -- Short lease so two senders never work on the same campaign.
  processing_until TIMESTAMPTZ,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS marketing_campaigns_account_idx ON marketing_campaigns (account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS marketing_campaigns_running_idx ON marketing_campaigns (updated_at) WHERE status = 'running';

CREATE TABLE IF NOT EXISTS marketing_campaign_steps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  campaign_id UUID NOT NULL REFERENCES marketing_campaigns(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position >= 1),
  -- Days after the campaign starts. 0 goes out on starting.
  day_offset INTEGER NOT NULL DEFAULT 0 CHECK (day_offset BETWEEN 0 AND 365),
  channel TEXT NOT NULL CHECK (channel IN ('whatsapp', 'email')),
  template_name TEXT,
  template_language TEXT,
  template_params JSONB NOT NULL DEFAULT '[]'::jsonb,
  subject TEXT NOT NULL DEFAULT '' CHECK (length(subject) <= 250),
  body TEXT NOT NULL DEFAULT '' CHECK (length(body) <= 20000),
  UNIQUE (campaign_id, position)
);

CREATE TABLE IF NOT EXISTS marketing_campaign_people (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  campaign_id UUID NOT NULL REFERENCES marketing_campaigns(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'stopped')),
  stop_reason TEXT CHECK (stop_reason IS NULL OR stop_reason IN ('opted_out', 'removed')),
  next_position INTEGER NOT NULL DEFAULT 1 CHECK (next_position >= 1),
  next_send_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (campaign_id, contact_id)
);

CREATE INDEX IF NOT EXISTS marketing_campaign_people_due_idx
  ON marketing_campaign_people (campaign_id, next_send_at) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS marketing_campaign_sends (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  campaign_id UUID NOT NULL REFERENCES marketing_campaigns(id) ON DELETE CASCADE,
  step_id UUID NOT NULL REFERENCES marketing_campaign_steps(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('whatsapp', 'email')),
  status TEXT NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'sent', 'skipped', 'failed')),
  error TEXT,
  -- WhatsApp message id, for delivery and read results.
  message_id TEXT,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (step_id, contact_id)
);

CREATE INDEX IF NOT EXISTS marketing_campaign_sends_campaign_idx
  ON marketing_campaign_sends (campaign_id, step_id, status);
CREATE INDEX IF NOT EXISTS marketing_campaign_sends_message_idx
  ON marketing_campaign_sends (message_id) WHERE message_id IS NOT NULL;

ALTER TABLE marketing_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE marketing_campaign_steps ENABLE ROW LEVEL SECURITY;
ALTER TABLE marketing_campaign_people ENABLE ROW LEVEL SECURITY;
ALTER TABLE marketing_campaign_sends ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS marketing_campaigns_select ON marketing_campaigns;
CREATE POLICY marketing_campaigns_select ON marketing_campaigns FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS marketing_campaign_steps_select ON marketing_campaign_steps;
CREATE POLICY marketing_campaign_steps_select ON marketing_campaign_steps FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS marketing_campaign_people_select ON marketing_campaign_people;
CREATE POLICY marketing_campaign_people_select ON marketing_campaign_people FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS marketing_campaign_sends_select ON marketing_campaign_sends;
CREATE POLICY marketing_campaign_sends_select ON marketing_campaign_sends FOR SELECT USING (is_account_member(account_id));

-- The check before an account is removed when someone joins another one
-- now counts campaigns too.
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
    UNION ALL SELECT 1 FROM tasks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM booking_settings WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM appointments WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM email_lists WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM email_list_members WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM email_campaigns WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM email_campaign_recipients WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM email_unsubscribes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM email_campaign_clicks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM drive_folders WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM drive_files WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM saved_audiences WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM marketing_campaigns WHERE account_id = v_old_account_id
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

NOTIFY pgrst, 'reload schema';
