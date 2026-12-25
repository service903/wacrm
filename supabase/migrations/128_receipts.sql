-- ============================================================
-- 128_receipts.sql - payment receipts.
--
-- A paid invoice can have one receipt, with its own number
-- (RC/26-27/0001). Sending it by itself is off until the business
-- switches it on in Settings > Invoices. Safe to run more than once.
-- ============================================================

ALTER TABLE invoices ADD COLUMN IF NOT EXISTS receipt_number TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS receipt_date DATE;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS receipt_sent_at TIMESTAMPTZ;
ALTER TABLE invoice_settings ADD COLUMN IF NOT EXISTS receipt_auto BOOLEAN NOT NULL DEFAULT FALSE;

CREATE UNIQUE INDEX IF NOT EXISTS idx_invoices_receipt
  ON invoices(account_id, receipt_number) WHERE receipt_number IS NOT NULL;

-- The next number per financial year. Written only by the server.
CREATE TABLE IF NOT EXISTS receipt_counters (
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  fy TEXT NOT NULL CHECK (fy ~ '^[0-9]{2}-[0-9]{2}$'),
  last_no INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, fy)
);
ALTER TABLE receipt_counters ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.next_receipt_seq(p_account_id UUID, p_fy TEXT)
RETURNS INTEGER
LANGUAGE sql
SET search_path = public
AS $$
  INSERT INTO receipt_counters (account_id, fy, last_no)
  VALUES (p_account_id, p_fy, 1)
  ON CONFLICT (account_id, fy) DO UPDATE SET last_no = receipt_counters.last_no + 1
  RETURNING last_no;
$$;
REVOKE ALL ON FUNCTION public.next_receipt_seq(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.next_receipt_seq(UUID, TEXT) TO service_role;
