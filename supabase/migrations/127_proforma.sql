-- ============================================================
-- 127_proforma.sql - proforma invoices.
--
-- A proforma is made from a quotation when the customer wants a paper
-- to pay against. It has its own number (PI/26-27/0001) and is not a
-- tax invoice. Safe to run more than once.
-- ============================================================

ALTER TABLE quotations ADD COLUMN IF NOT EXISTS proforma_number TEXT;
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS proforma_date DATE;
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS proforma_sent_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS idx_quotations_proforma
  ON quotations(account_id, proforma_number) WHERE proforma_number IS NOT NULL;

-- The next number per financial year. Written only by the server.
CREATE TABLE IF NOT EXISTS proforma_counters (
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  fy TEXT NOT NULL CHECK (fy ~ '^[0-9]{2}-[0-9]{2}$'),
  last_no INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, fy)
);
ALTER TABLE proforma_counters ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.next_proforma_seq(p_account_id UUID, p_fy TEXT)
RETURNS INTEGER
LANGUAGE sql
SET search_path = public
AS $$
  INSERT INTO proforma_counters (account_id, fy, last_no)
  VALUES (p_account_id, p_fy, 1)
  ON CONFLICT (account_id, fy) DO UPDATE SET last_no = proforma_counters.last_no + 1
  RETURNING last_no;
$$;
REVOKE ALL ON FUNCTION public.next_proforma_seq(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.next_proforma_seq(UUID, TEXT) TO service_role;
