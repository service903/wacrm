-- ============================================================
-- 086: "What's my status?" for customers
--
-- 1. A customer sends a keyword such as "status" on WhatsApp and gets
--    their open deals back: the customer friendly name of each stage,
--    the business's note for them and the expected date.
-- 2. When a deal moves to a stage marked "tell the customer", the
--    customer gets a WhatsApp update. Deals are moved straight from
--    the browser, so a trigger records each move in a queue; the
--    5 minute job sends the latest move per deal.
--
--   pipeline_stages        customer_label, notify_customer
--   deals                  customer_note
--   status_settings        one row per account
--   deal_status_updates    the queue
--
-- Safe to run more than once.
-- ============================================================

ALTER TABLE pipeline_stages ADD COLUMN IF NOT EXISTS customer_label TEXT
  CHECK (customer_label IS NULL OR char_length(customer_label) <= 80);
ALTER TABLE pipeline_stages ADD COLUMN IF NOT EXISTS notify_customer BOOLEAN NOT NULL DEFAULT FALSE;

-- What the customer is told about this deal, e.g. "Filing on Friday".
ALTER TABLE deals ADD COLUMN IF NOT EXISTS customer_note TEXT
  CHECK (customer_note IS NULL OR char_length(customer_note) <= 300);

CREATE TABLE IF NOT EXISTS status_settings (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  -- Reply to the keyword.
  bot_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  keywords TEXT[] NOT NULL DEFAULT ARRAY['status']::TEXT[]
    CHECK (cardinality(keywords) BETWEEN 1 AND 10),
  -- Message the customer when a deal reaches a marked stage.
  updates_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  template_name TEXT CHECK (template_name IS NULL OR char_length(template_name) <= 512),
  template_language TEXT CHECK (template_language IS NULL OR char_length(template_language) <= 20),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE status_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS status_settings_select ON status_settings;
CREATE POLICY status_settings_select ON status_settings FOR SELECT
  USING (is_account_member(account_id));

CREATE TABLE IF NOT EXISTS deal_status_updates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  deal_id UUID NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  stage_id UUID REFERENCES pipeline_stages(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- sent, skipped (a later move replaced it, or nothing to send) or failed
  outcome TEXT CHECK (outcome IS NULL OR outcome IN ('sent', 'skipped', 'failed')),
  error TEXT,
  done_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_deal_status_updates_pending ON deal_status_updates(created_at) WHERE done_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_deal_status_updates_deal ON deal_status_updates(deal_id, created_at DESC);

ALTER TABLE deal_status_updates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS deal_status_updates_select ON deal_status_updates;
CREATE POLICY deal_status_updates_select ON deal_status_updates FOR SELECT
  USING (is_account_member(account_id));

-- Records a move to a stage marked "tell the customer", when the
-- account has updates switched on. Runs as the table owner so the
-- browser (which moves deals) never writes to the queue itself.
CREATE OR REPLACE FUNCTION public.queue_deal_status_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.stage_id IS DISTINCT FROM OLD.stage_id
     AND NEW.account_id IS NOT NULL
     AND NEW.contact_id IS NOT NULL
     AND EXISTS (SELECT 1 FROM pipeline_stages s WHERE s.id = NEW.stage_id AND s.notify_customer)
     AND EXISTS (SELECT 1 FROM status_settings ss WHERE ss.account_id = NEW.account_id AND ss.updates_enabled)
  THEN
    INSERT INTO deal_status_updates (account_id, deal_id, stage_id) VALUES (NEW.account_id, NEW.id, NEW.stage_id);
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.queue_deal_status_update() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS deals_queue_status_update ON deals;
CREATE TRIGGER deals_queue_status_update
  AFTER UPDATE OF stage_id ON deals
  FOR EACH ROW EXECUTE FUNCTION public.queue_deal_status_update();
