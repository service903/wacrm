-- ============================================================
-- CRM BILLING (manual UPI)
--
-- Customers pay the monthly CRM fee to the operator's UPI ID (QR code or
-- UPI app link on the Billing page), then tell the CRM the UPI reference
-- number. The operator checks it on the Platform page and approves it,
-- which moves the account's access_until (migration 064) forward by the
-- months paid. After access_until there are 7 days of grace, then the
-- account pauses until it is paid (the data is kept).
--
--   platform_settings.billing_price     - monthly price in paise; NULL = billing off
--   platform_settings.billing_upi_id    - where customers pay, e.g. name@okbank
--   platform_settings.billing_payee     - name shown in the UPI app
--   billing_payments                    - each "I have paid" with its review
-- ============================================================

ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS billing_price BIGINT
  CHECK (billing_price IS NULL OR billing_price BETWEEN 100 AND 100000000);
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS billing_upi_id TEXT
  CHECK (billing_upi_id IS NULL OR billing_upi_id ~ '^[A-Za-z0-9._-]{2,256}@[A-Za-z0-9.-]{2,64}$');
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS billing_payee TEXT
  CHECK (billing_payee IS NULL OR char_length(billing_payee) <= 60);

CREATE TABLE IF NOT EXISTS billing_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Kept when an account is deleted, so the operator's payment records
  -- stay complete; the company name is copied for that reason.
  account_id UUID REFERENCES accounts(id) ON DELETE SET NULL,
  account_name TEXT NOT NULL DEFAULT '',
  months INTEGER NOT NULL CHECK (months BETWEEN 1 AND 12),
  amount BIGINT NOT NULL CHECK (amount > 0),
  utr TEXT NOT NULL CHECK (utr ~ '^[A-Za-z0-9]{6,35}$'),
  paid_on DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  note TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 300),
  review_note TEXT NOT NULL DEFAULT '' CHECK (char_length(review_note) <= 300),
  -- The access period this payment paid for, set when approved.
  period_start TIMESTAMPTZ,
  period_end TIMESTAMPTZ,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- The same UPI reference can't be claimed twice.
  UNIQUE (utr)
);
CREATE INDEX IF NOT EXISTS idx_billing_payments_account ON billing_payments(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_billing_payments_pending ON billing_payments(created_at) WHERE status = 'pending';

ALTER TABLE billing_payments ENABLE ROW LEVEL SECURITY;

-- Members see their own account's payments; all writes go through the
-- server (service role).
DROP POLICY IF EXISTS billing_payments_select ON billing_payments;
CREATE POLICY billing_payments_select ON billing_payments FOR SELECT
  USING (is_account_member(account_id));
