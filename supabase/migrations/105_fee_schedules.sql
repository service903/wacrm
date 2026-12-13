-- ============================================================
-- 105: Fee schedules (school tools, part 4)
--
-- The school sets its fees once: the fee heads (tuition, transport ...),
-- which classes pay them, and the terms (for example June, October,
-- January) with the share and due date of each. On each term's date the
-- CRM raises an invoice for every student, addressed to the parent, and
-- sends the parent a WhatsApp fee notice with a "View and pay" button.
-- The usual payment reminders then follow up after the due date.
--
--   fee_plans      the fees and who pays them
--   fee_terms      when each part is billed
--   fee_invoices   one per student per term (never billed twice)
--
-- Needs migrations 070 (invoices) and 102. Safe to run more than once.
-- ============================================================

CREATE TABLE IF NOT EXISTS fee_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  -- Empty = every class.
  class_names TEXT[] NOT NULL DEFAULT '{}',
  -- Only students with a bus route (transport fees).
  bus_only BOOLEAN NOT NULL DEFAULT FALSE,
  -- [{"name": "Tuition fee", "amount": 4800000, "gst_rate": 0, "hsn": "999210"}], paise, GST included
  items JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(items) = 'array'),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  notice_template_name TEXT,
  notice_template_language TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_fee_plans_account ON fee_plans(account_id);

ALTER TABLE fee_plans ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS fee_plans_select ON fee_plans;
CREATE POLICY fee_plans_select ON fee_plans FOR SELECT
  USING (is_account_member(account_id));

CREATE TABLE IF NOT EXISTS fee_terms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  plan_id UUID NOT NULL REFERENCES fee_plans(id) ON DELETE CASCADE,
  position INTEGER NOT NULL DEFAULT 0,
  label TEXT NOT NULL CHECK (char_length(label) BETWEEN 1 AND 40),
  percent NUMERIC(5,2) NOT NULL CHECK (percent > 0 AND percent <= 100),
  issue_on DATE NOT NULL,
  due_on DATE NOT NULL,
  -- Set when every student has been billed for this term.
  done_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (due_on >= issue_on)
);
CREATE INDEX IF NOT EXISTS idx_fee_terms_plan ON fee_terms(plan_id, position);
CREATE INDEX IF NOT EXISTS idx_fee_terms_due ON fee_terms(issue_on) WHERE done_at IS NULL;

ALTER TABLE fee_terms ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS fee_terms_select ON fee_terms;
CREATE POLICY fee_terms_select ON fee_terms FOR SELECT
  USING (is_account_member(account_id));

CREATE TABLE IF NOT EXISTS fee_invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  term_id UUID NOT NULL REFERENCES fee_terms(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  invoice_id UUID REFERENCES invoices(id) ON DELETE SET NULL,
  notice_status TEXT CHECK (notice_status IN ('sent', 'failed', 'skipped')),
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (term_id, student_id)
);
CREATE INDEX IF NOT EXISTS idx_fee_invoices_student ON fee_invoices(student_id);
CREATE INDEX IF NOT EXISTS idx_fee_invoices_invoice ON fee_invoices(invoice_id);

ALTER TABLE fee_invoices ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS fee_invoices_select ON fee_invoices;
CREATE POLICY fee_invoices_select ON fee_invoices FOR SELECT
  USING (is_account_member(account_id));

NOTIFY pgrst, 'reload schema';
