-- ============================================================
-- 131_expenses.sql - money the business spends.
--
-- One row per expense. Paid by the business, or by a person on the team
-- who then claims it back (submitted, approved or rejected, repaid).
-- An expense can belong to a customer and a project, and be added to
-- that customer's invoice. Only the server reads or writes it (no
-- policies on purpose), so a team member never sees another's claims.
-- Safe to run more than once.
-- ============================================================

CREATE TABLE IF NOT EXISTS expenses (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id     UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_by     UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  expense_date   DATE NOT NULL,
  description    TEXT NOT NULL CHECK (char_length(description) BETWEEN 1 AND 200),
  category       TEXT NOT NULL DEFAULT 'Other' CHECK (char_length(category) BETWEEN 1 AND 40),
  -- Paise. amount is what was paid, GST included.
  amount         BIGINT NOT NULL CHECK (amount > 0 AND amount <= 100000000000),
  gst_amount     BIGINT NOT NULL DEFAULT 0 CHECK (gst_amount >= 0),
  vendor         TEXT NOT NULL DEFAULT '' CHECK (char_length(vendor) <= 120),
  paid_by        TEXT NOT NULL DEFAULT 'business' CHECK (paid_by IN ('business', 'staff')),
  method         TEXT NOT NULL DEFAULT 'upi' CHECK (method IN ('cash', 'upi', 'bank', 'card', 'other')),
  notes          TEXT NOT NULL DEFAULT '' CHECK (char_length(notes) <= 600),
  contact_id     UUID REFERENCES contacts(id) ON DELETE SET NULL,
  project_id     UUID REFERENCES projects(id) ON DELETE SET NULL,
  billable       BOOLEAN NOT NULL DEFAULT FALSE,
  invoice_id     UUID REFERENCES invoices(id) ON DELETE SET NULL,
  -- Only for money a team member paid.
  claim_status   TEXT CHECK (claim_status IN ('submitted', 'approved', 'rejected', 'repaid')),
  decided_by     UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  decided_at     TIMESTAMPTZ,
  repaid_at      TIMESTAMPTZ,
  receipt_path   TEXT,
  receipt_name   TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS expenses_account_date ON expenses (account_id, expense_date DESC);

ALTER TABLE expenses ENABLE ROW LEVEL SECURITY;

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'task_due', 'task_assigned', 'appointment_soon', 'appointment_booked', 'payment_claimed', 'documents_complete', 'review_feedback', 'document_signed', 'quotation_followup', 'app_feedback', 'expense_claim'));

-- Expenses are business data: joining another account by invitation must
-- not delete them.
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
    UNION ALL SELECT 1 FROM expenses WHERE account_id = v_old_account_id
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
