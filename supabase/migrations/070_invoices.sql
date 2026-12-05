-- ============================================================
-- GST INVOICES
--
-- The CRM makes its own GST invoices (Tax Invoice, or Bill of Supply
-- for a business that is not GST registered) and sends the PDF in the
-- chat. An invoice is made automatically when a WhatsApp payment is
-- marked paid (can be switched off), or by hand from the Invoices page.
--
--   invoice_settings  - the seller's details printed on every invoice.
--   invoice_counters  - the next number per financial year (1 April).
--   invoices          - every invoice. Money is whole paise (Rs 1 = 100).
--                       Seller and customer details are copied in, so an
--                       old invoice never changes when settings change.
--
-- PDFs are private files in the `customer-files` bucket (migration 068)
-- under account-<account_id>/invoices/. Invoices are written only by the
-- server (service role); members can read them.
-- ============================================================
CREATE TABLE IF NOT EXISTS invoice_settings (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  legal_name TEXT NOT NULL CHECK (char_length(legal_name) BETWEEN 1 AND 120),
  trade_name TEXT CHECK (trade_name IS NULL OR char_length(trade_name) <= 120),
  gst_registered BOOLEAN NOT NULL DEFAULT TRUE,
  gstin TEXT CHECK (gstin IS NULL OR gstin ~ '^[0-9]{2}[A-Z0-9]{13}$'),
  address TEXT NOT NULL DEFAULT '' CHECK (char_length(address) <= 400),
  -- Two digit GST state code, e.g. 32 = Kerala.
  state_code TEXT NOT NULL CHECK (state_code ~ '^[0-9]{2}$'),
  phone TEXT CHECK (phone IS NULL OR char_length(phone) <= 30),
  email TEXT CHECK (email IS NULL OR char_length(email) <= 120),
  -- Invoice numbers look like PREFIX/26-27/0001 (GST allows 16 characters).
  prefix TEXT NOT NULL DEFAULT 'INV' CHECK (prefix ~ '^[A-Z0-9]{1,4}$'),
  bank_details TEXT NOT NULL DEFAULT '' CHECK (char_length(bank_details) <= 400),
  terms TEXT NOT NULL DEFAULT '' CHECK (char_length(terms) <= 600),
  -- For payment lines that did not come from the catalog.
  default_gst_rate NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (default_gst_rate >= 0 AND default_gst_rate <= 40),
  default_hsn_sac TEXT CHECK (default_hsn_sac IS NULL OR default_hsn_sac ~ '^[0-9]{4,8}$'),
  auto_send BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS invoice_counters (
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  fy TEXT NOT NULL CHECK (fy ~ '^[0-9]{2}-[0-9]{2}$'),
  last_no INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, fy)
);

CREATE TABLE IF NOT EXISTS invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  number TEXT NOT NULL,
  fy TEXT NOT NULL,
  seq INTEGER NOT NULL,
  invoice_date DATE NOT NULL,
  doc_type TEXT NOT NULL DEFAULT 'tax_invoice' CHECK (doc_type IN ('tax_invoice', 'bill_of_supply')),
  status TEXT NOT NULL DEFAULT 'paid' CHECK (status IN ('unpaid', 'paid', 'cancelled')),
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  payment_id UUID REFERENCES payments(id) ON DELETE SET NULL,
  seller JSONB NOT NULL,
  customer_name TEXT NOT NULL DEFAULT '',
  customer_phone TEXT,
  customer_gstin TEXT,
  customer_address TEXT NOT NULL DEFAULT '',
  place_of_supply TEXT NOT NULL CHECK (place_of_supply ~ '^[0-9]{2}$'),
  items JSONB NOT NULL CHECK (jsonb_typeof(items) = 'array'),
  taxable BIGINT NOT NULL,
  cgst BIGINT NOT NULL DEFAULT 0,
  sgst BIGINT NOT NULL DEFAULT 0,
  igst BIGINT NOT NULL DEFAULT 0,
  total BIGINT NOT NULL CHECK (total > 0),
  payment_method TEXT,
  transaction_id TEXT,
  paid_at TIMESTAMPTZ,
  notes TEXT NOT NULL DEFAULT '',
  pdf_path TEXT,
  sent_at TIMESTAMPTZ,
  send_error TEXT,
  cancelled_at TIMESTAMPTZ,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, number)
);
CREATE INDEX IF NOT EXISTS idx_invoices_account ON invoices(account_id, invoice_date DESC, seq DESC);
CREATE INDEX IF NOT EXISTS idx_invoices_conversation ON invoices(conversation_id);
-- One invoice per payment.
CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_payment ON invoices(payment_id) WHERE payment_id IS NOT NULL;

-- Stock for catalog items is taken off once per paid payment.
ALTER TABLE payments ADD COLUMN IF NOT EXISTS stock_applied BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE invoice_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoice_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS invoice_settings_select ON invoice_settings;
DROP POLICY IF EXISTS invoice_settings_write ON invoice_settings;
CREATE POLICY invoice_settings_select ON invoice_settings FOR SELECT
  USING (is_account_member(account_id));
CREATE POLICY invoice_settings_write ON invoice_settings FOR ALL
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));

-- Counters and invoices: read by members, written only by the server.
DROP POLICY IF EXISTS invoices_select ON invoices;
CREATE POLICY invoices_select ON invoices FOR SELECT
  USING (is_account_member(account_id));

-- The next invoice number for a financial year, safe when two payments
-- arrive at the same moment.
CREATE OR REPLACE FUNCTION public.next_invoice_seq(p_account_id UUID, p_fy TEXT)
RETURNS INTEGER
LANGUAGE sql
SET search_path = public
AS $$
  INSERT INTO invoice_counters (account_id, fy, last_no)
  VALUES (p_account_id, p_fy, 1)
  ON CONFLICT (account_id, fy) DO UPDATE SET last_no = invoice_counters.last_no + 1
  RETURNING last_no;
$$;
REVOKE ALL ON FUNCTION public.next_invoice_seq(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.next_invoice_seq(UUID, TEXT) TO service_role;

-- Takes stock off a catalog item (never below zero). Items whose stock
-- is not tracked (NULL) are left alone.
CREATE OR REPLACE FUNCTION public.take_catalog_stock(p_account_id UUID, p_item_id UUID, p_qty INTEGER)
RETURNS VOID
LANGUAGE sql
SET search_path = public
AS $$
  UPDATE catalog_items
  SET stock = GREATEST(stock - GREATEST(p_qty, 0), 0), updated_at = NOW()
  WHERE id = p_item_id AND account_id = p_account_id AND stock IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION public.take_catalog_stock(UUID, UUID, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.take_catalog_stock(UUID, UUID, INTEGER) TO service_role;

-- ------------------------------------------------------------
-- redeem_invitation: same as migration 069, plus invoices in the
-- "does the old account hold any data?" check.
-- ------------------------------------------------------------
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
