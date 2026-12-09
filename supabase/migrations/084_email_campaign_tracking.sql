-- ============================================================
-- EMAIL MARKETING (level 2: opens, clicks, bounces) after 083
--
-- Resend reports what happens to each email it sent through the same
-- webhook as received mail (/api/email/inbound): delivered, opened,
-- clicked, bounced, complained (marked as spam). Each event is matched
-- to a campaign recipient by Resend's email id (provider_id) and
-- recorded by email_campaign_track() in one statement, so two events
-- arriving together never count a person twice.
--
--   email_campaign_recipients  first time each thing happened + counts
--   email_campaigns            how many people were delivered / opened /
--                              clicked / bounced / complained
--   email_campaign_clicks      every click, with the link, for the
--                              "which links" table
--
-- A click also counts as an open (pictures are often blocked, so the
-- open pixel never loads for people who clearly read the email).
-- A permanent bounce or a spam complaint puts the address on the
-- account's do-not-email list (email_unsubscribes), so no later
-- campaign is sent to it.
-- ============================================================

ALTER TABLE email_campaign_recipients
  ADD COLUMN IF NOT EXISTS delivered_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS opened_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS open_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS clicked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS click_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS bounced_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS bounce_type TEXT,
  ADD COLUMN IF NOT EXISTS bounce_reason TEXT,
  ADD COLUMN IF NOT EXISTS complained_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS email_campaign_recipients_provider_idx
  ON email_campaign_recipients (provider_id) WHERE provider_id IS NOT NULL;

ALTER TABLE email_campaigns
  ADD COLUMN IF NOT EXISTS delivered_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS opened_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS clicked_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS bounced_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS complained_count INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS email_campaign_clicks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  campaign_id UUID NOT NULL REFERENCES email_campaigns(id) ON DELETE CASCADE,
  recipient_id UUID NOT NULL REFERENCES email_campaign_recipients(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  clicked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS email_campaign_clicks_campaign_idx ON email_campaign_clicks (campaign_id, url);

ALTER TABLE email_campaign_clicks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS email_campaign_clicks_select ON email_campaign_clicks;
CREATE POLICY email_campaign_clicks_select ON email_campaign_clicks FOR SELECT USING (is_account_member(account_id));

-- Bounces and spam complaints join the do-not-email list.
ALTER TABLE email_unsubscribes DROP CONSTRAINT IF EXISTS email_unsubscribes_source_check;
ALTER TABLE email_unsubscribes ADD CONSTRAINT email_unsubscribes_source_check
  CHECK (source IN ('link', 'one_click', 'manual', 'bounce', 'complaint'));

-- Records one Resend event. Returns the campaign id it belonged to, or
-- NULL when the email isn't a campaign email (e.g. an invoice email).
CREATE OR REPLACE FUNCTION public.email_campaign_track(
  p_provider_id TEXT,
  p_event TEXT,            -- delivered | opened | clicked | bounced | complained
  p_at TIMESTAMPTZ,
  p_url TEXT DEFAULT NULL,
  p_bounce_type TEXT DEFAULT NULL,
  p_bounce_reason TEXT DEFAULT NULL
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r email_campaign_recipients%ROWTYPE;
  v_at TIMESTAMPTZ := COALESCE(p_at, now());
  v_first_open BOOLEAN := false;
  v_first_click BOOLEAN := false;
  v_first_delivery BOOLEAN := false;
  v_first_bounce BOOLEAN := false;
  v_first_complaint BOOLEAN := false;
  v_hard BOOLEAN;
BEGIN
  IF p_provider_id IS NULL OR p_provider_id = '' THEN
    RETURN NULL;
  END IF;

  SELECT * INTO r FROM email_campaign_recipients WHERE provider_id = p_provider_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF p_event IN ('delivered', 'opened', 'clicked') AND r.delivered_at IS NULL THEN
    v_first_delivery := true;
  END IF;

  IF p_event IN ('opened', 'clicked') AND r.opened_at IS NULL THEN
    v_first_open := true;
  END IF;

  IF p_event = 'clicked' AND r.clicked_at IS NULL THEN
    v_first_click := true;
  END IF;

  IF p_event = 'bounced' AND r.bounced_at IS NULL THEN
    v_first_bounce := true;
  END IF;

  IF p_event = 'complained' AND r.complained_at IS NULL THEN
    v_first_complaint := true;
  END IF;

  UPDATE email_campaign_recipients SET
    delivered_at = CASE WHEN v_first_delivery THEN v_at ELSE delivered_at END,
    opened_at = CASE WHEN v_first_open THEN v_at ELSE opened_at END,
    open_count = open_count + CASE WHEN p_event = 'opened' THEN 1 ELSE 0 END,
    clicked_at = CASE WHEN v_first_click THEN v_at ELSE clicked_at END,
    click_count = click_count + CASE WHEN p_event = 'clicked' THEN 1 ELSE 0 END,
    bounced_at = CASE WHEN v_first_bounce THEN v_at ELSE bounced_at END,
    bounce_type = CASE WHEN v_first_bounce THEN left(p_bounce_type, 50) ELSE bounce_type END,
    bounce_reason = CASE WHEN v_first_bounce THEN left(p_bounce_reason, 500) ELSE bounce_reason END,
    complained_at = CASE WHEN v_first_complaint THEN v_at ELSE complained_at END
  WHERE id = r.id;

  IF p_event = 'clicked' AND p_url IS NOT NULL AND p_url <> '' THEN
    INSERT INTO email_campaign_clicks (account_id, campaign_id, recipient_id, url, clicked_at)
    VALUES (r.account_id, r.campaign_id, r.id, left(p_url, 2000), v_at);
  END IF;

  IF v_first_delivery OR v_first_open OR v_first_click OR v_first_bounce OR v_first_complaint THEN
    UPDATE email_campaigns SET
      delivered_count = delivered_count + CASE WHEN v_first_delivery THEN 1 ELSE 0 END,
      opened_count = opened_count + CASE WHEN v_first_open THEN 1 ELSE 0 END,
      clicked_count = clicked_count + CASE WHEN v_first_click THEN 1 ELSE 0 END,
      bounced_count = bounced_count + CASE WHEN v_first_bounce THEN 1 ELSE 0 END,
      complained_count = complained_count + CASE WHEN v_first_complaint THEN 1 ELSE 0 END
    WHERE id = r.campaign_id;
  END IF;

  -- Never email again: permanent bounces and spam complaints.
  v_hard := v_first_bounce AND COALESCE(lower(p_bounce_type), '') IN ('permanent', 'hard', 'hardbounce', 'hard_bounce');
  IF v_hard OR v_first_complaint THEN
    INSERT INTO email_unsubscribes (account_id, email, campaign_id, source)
    VALUES (r.account_id, lower(r.email), r.campaign_id, CASE WHEN v_first_complaint THEN 'complaint' ELSE 'bounce' END)
    ON CONFLICT (account_id, email) DO NOTHING;
  END IF;

  RETURN r.campaign_id;
END;
$$;

REVOKE ALL ON FUNCTION public.email_campaign_track(TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.email_campaign_track(TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT, TEXT) TO service_role;

-- Clicks per link for one campaign: total clicks and how many people.
CREATE OR REPLACE FUNCTION public.email_campaign_link_stats(p_campaign_id UUID)
RETURNS TABLE (url TEXT, clicks BIGINT, people BIGINT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT c.url, count(*) AS clicks, count(DISTINCT c.recipient_id) AS people
  FROM email_campaign_clicks c
  WHERE c.campaign_id = p_campaign_id
  GROUP BY c.url
  ORDER BY clicks DESC
  LIMIT 100;
$$;

REVOKE ALL ON FUNCTION public.email_campaign_link_stats(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.email_campaign_link_stats(UUID) TO service_role;

-- Clicks are account data too: joining another account by invitation
-- must not delete them (same guard as every other table).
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
