-- ============================================================
-- 088: Google review requests
--
-- A few hours after an invoice is marked paid, the customer is asked
-- on WhatsApp for a Google review. Every customer gets the same message
-- with two choices, "Write a review" and "Something wasn't right"
-- (Google forbids asking only happy customers). Each customer is asked
-- at most once every 90 days.
--
-- Invoices become paid in several places (issued as paid, marked paid,
-- UPI payment), so a trigger queues the request; the 5 minute job sends
-- it. The review link goes through /r/<token> so clicks are counted.
--
--   review_settings    one row per account
--   review_requests    every request: queued, sent, failed or skipped
--   notifications      new type 'review_feedback'
--
-- Safe to run more than once.
-- ============================================================

CREATE TABLE IF NOT EXISTS review_settings (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  -- The business's Google review link, e.g. https://g.page/r/.../review
  review_url TEXT CHECK (review_url IS NULL OR (review_url ~ '^https://' AND char_length(review_url) <= 500)),
  delay_hours INTEGER NOT NULL DEFAULT 3 CHECK (delay_hours BETWEEN 0 AND 168),
  template_name TEXT CHECK (template_name IS NULL OR char_length(template_name) <= 512),
  template_language TEXT CHECK (template_language IS NULL OR char_length(template_language) <= 20),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE review_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS review_settings_select ON review_settings;
CREATE POLICY review_settings_select ON review_settings FOR SELECT
  USING (is_account_member(account_id));

CREATE TABLE IF NOT EXISTS review_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  invoice_id UUID REFERENCES invoices(id) ON DELETE SET NULL,
  -- /r/<token> counts the click, then opens the Google page.
  token TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed', 'skipped')),
  due_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sent_at TIMESTAMPTZ,
  clicked_at TIMESTAMPTZ,
  -- The customer chose "Something wasn't right".
  issue_at TIMESTAMPTZ,
  error TEXT CHECK (error IS NULL OR char_length(error) <= 300),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_review_requests_token ON review_requests(token);
CREATE INDEX IF NOT EXISTS idx_review_requests_due ON review_requests(due_at) WHERE status = 'queued';
CREATE INDEX IF NOT EXISTS idx_review_requests_contact ON review_requests(contact_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_review_requests_account ON review_requests(account_id, created_at DESC);

ALTER TABLE review_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS review_requests_select ON review_requests;
CREATE POLICY review_requests_select ON review_requests FOR SELECT
  USING (is_account_member(account_id));

-- Queues a request when an invoice becomes paid, if the account has
-- reviews on and this customer was not asked in the last 90 days.
CREATE OR REPLACE FUNCTION public.queue_review_request()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  s review_settings%ROWTYPE;
BEGIN
  IF NEW.status <> 'paid' OR NEW.contact_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'paid' THEN
    RETURN NEW;
  END IF;
  SELECT * INTO s FROM review_settings WHERE account_id = NEW.account_id;
  IF NOT FOUND OR NOT s.enabled OR s.review_url IS NULL THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
    SELECT 1 FROM review_requests r
    WHERE r.contact_id = NEW.contact_id
      AND r.status IN ('queued', 'sent')
      AND r.created_at > NOW() - INTERVAL '90 days'
  ) THEN
    RETURN NEW;
  END IF;
  INSERT INTO review_requests (account_id, contact_id, invoice_id, token, due_at)
  VALUES (
    NEW.account_id, NEW.contact_id, NEW.id,
    -- 32 random hex characters (gen_random_uuid needs no extension)
    replace(gen_random_uuid()::text, '-', ''),
    NOW() + make_interval(hours => s.delay_hours)
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Never block saving an invoice because of a review request.
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.queue_review_request() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS invoices_queue_review ON invoices;
CREATE TRIGGER invoices_queue_review
  AFTER INSERT OR UPDATE OF status ON invoices
  FOR EACH ROW EXECUTE FUNCTION public.queue_review_request();

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('conversation_assigned', 'task_due', 'task_assigned', 'appointment_soon', 'appointment_booked', 'payment_claimed', 'documents_complete', 'review_feedback', 'document_signed'));
