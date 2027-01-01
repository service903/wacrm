-- ============================================================
-- 136_companies.sql - companies, and the people who work there.
--
-- A company has its own email, phone, address and GSTIN. Contacts can
-- belong to one company (contacts.company_id) and have a job position.
-- contacts.company stays as the company's name, so chats, documents,
-- broadcasts and exports keep working as before.
-- Deleting a company keeps its people.
-- Safe to run more than once.
-- ============================================================

CREATE TABLE IF NOT EXISTS companies (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name          TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 200),
  email         TEXT CHECK (email IS NULL OR char_length(email) <= 254),
  phone         TEXT CHECK (phone IS NULL OR char_length(phone) <= 30),
  website       TEXT CHECK (website IS NULL OR char_length(website) <= 200),
  address_line  TEXT CHECK (address_line IS NULL OR char_length(address_line) <= 200),
  city          TEXT CHECK (city IS NULL OR char_length(city) <= 80),
  state_code    TEXT CHECK (state_code IS NULL OR state_code ~ '^[0-9]{2}$'),
  postal_code   TEXT CHECK (postal_code IS NULL OR char_length(postal_code) <= 12),
  country       TEXT CHECK (country IS NULL OR char_length(country) <= 60),
  gstin         TEXT CHECK (gstin IS NULL OR char_length(gstin) = 15),
  notes         TEXT CHECK (notes IS NULL OR char_length(notes) <= 1000),
  created_by    UUID DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- One record per company name in an account.
CREATE UNIQUE INDEX IF NOT EXISTS companies_account_name
  ON companies (account_id, lower(btrim(name)));

ALTER TABLE contacts ADD COLUMN IF NOT EXISTS company_id UUID REFERENCES companies(id) ON DELETE SET NULL;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS job_position TEXT
  CHECK (job_position IS NULL OR char_length(job_position) <= 100);
CREATE INDEX IF NOT EXISTS contacts_company_id ON contacts (company_id) WHERE company_id IS NOT NULL;

-- The same access as contacts.
ALTER TABLE companies ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS companies_select ON companies;
CREATE POLICY companies_select ON companies FOR SELECT USING (is_account_member(account_id));
DROP POLICY IF EXISTS companies_insert ON companies;
CREATE POLICY companies_insert ON companies FOR INSERT WITH CHECK (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS companies_update ON companies;
CREATE POLICY companies_update ON companies FOR UPDATE
  USING (is_account_member(account_id, 'agent')) WITH CHECK (is_account_member(account_id, 'agent'));
DROP POLICY IF EXISTS companies_delete ON companies;
CREATE POLICY companies_delete ON companies FOR DELETE USING (is_account_member(account_id, 'agent'));

-- Keeps a contact's company link and company name saying the same thing.
CREATE OR REPLACE FUNCTION public.sync_contact_company()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_linked BOOLEAN := NEW.company_id IS NOT NULL;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.company_id IS NOT DISTINCT FROM OLD.company_id
       AND NEW.company IS NOT DISTINCT FROM OLD.company
       AND NEW.account_id = OLD.account_id THEN
      RETURN NEW;
    END IF;
    -- Taken out of a company: the name stays as the caller left it.
    IF NEW.company_id IS NULL AND OLD.company_id IS NOT NULL THEN
      RETURN NEW;
    END IF;
    v_linked := NEW.company_id IS DISTINCT FROM OLD.company_id OR NEW.account_id <> OLD.account_id;
  END IF;

  IF v_linked AND NEW.company_id IS NOT NULL THEN
    SELECT c.name INTO NEW.company FROM companies c
    WHERE c.id = NEW.company_id AND c.account_id = NEW.account_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Company not found in this account' USING ERRCODE = '23503';
    END IF;
    RETURN NEW;
  END IF;

  -- A company name typed by hand, imported or sent by the API: joined to
  -- the company with that name, or to none.
  NEW.company_id := NULL;
  IF btrim(COALESCE(NEW.company, '')) <> '' THEN
    SELECT c.id INTO NEW.company_id FROM companies c
    WHERE c.account_id = NEW.account_id AND lower(btrim(c.name)) = lower(btrim(NEW.company));
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS contacts_sync_company ON contacts;
CREATE TRIGGER contacts_sync_company
  BEFORE INSERT OR UPDATE OF company, company_id, account_id ON contacts
  FOR EACH ROW EXECUTE FUNCTION public.sync_contact_company();

-- Renaming a company renames it on its people.
CREATE OR REPLACE FUNCTION public.sync_company_name()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  UPDATE contacts SET company = NEW.name WHERE company_id = NEW.id AND company IS DISTINCT FROM NEW.name;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS companies_sync_name ON companies;
CREATE TRIGGER companies_sync_name
  AFTER UPDATE OF name ON companies
  FOR EACH ROW WHEN (OLD.name IS DISTINCT FROM NEW.name)
  EXECUTE FUNCTION public.sync_company_name();

-- Companies are business data: joining another account by invitation
-- must not delete them.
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
    UNION ALL SELECT 1 FROM companies WHERE account_id = v_old_account_id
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
