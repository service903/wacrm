-- ============================================================
-- CRM gaps: why a deal was lost, and where the lead came from.
--
--   deals.lost_reason  one of a short list, asked when a deal is
--                      marked lost
--   deals.lost_note    optional words from the salesperson
--   deals.source       where the lead came from
--
-- A new deal with no source gets 'ad' when the customer came from a
-- WhatsApp ad, else 'form' when they filled a form. A deal that is
-- no longer lost forgets its reason.
--
-- Idempotent: safe to run multiple times.
-- ============================================================

ALTER TABLE deals
  ADD COLUMN IF NOT EXISTS lost_reason TEXT,
  ADD COLUMN IF NOT EXISTS lost_note TEXT,
  ADD COLUMN IF NOT EXISTS source TEXT;

ALTER TABLE deals DROP CONSTRAINT IF EXISTS deals_lost_reason_check;
ALTER TABLE deals ADD CONSTRAINT deals_lost_reason_check
  CHECK (lost_reason IN ('price', 'competitor', 'no_reply', 'not_needed', 'not_available', 'other'));

ALTER TABLE deals DROP CONSTRAINT IF EXISTS deals_lost_note_check;
ALTER TABLE deals ADD CONSTRAINT deals_lost_note_check
  CHECK (char_length(lost_note) <= 300);

ALTER TABLE deals DROP CONSTRAINT IF EXISTS deals_source_check;
ALTER TABLE deals ADD CONSTRAINT deals_source_check
  CHECK (source IN ('ad', 'form', 'whatsapp', 'website', 'referral', 'walk_in', 'phone', 'other'));

CREATE OR REPLACE FUNCTION public.fill_deal_crm_fields()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM 'lost' THEN
    NEW.lost_reason := NULL;
    NEW.lost_note := NULL;
  END IF;
  IF TG_OP = 'INSERT' AND NEW.source IS NULL AND NEW.contact_id IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM ad_referrals a WHERE a.account_id = NEW.account_id AND a.contact_id = NEW.contact_id) THEN
      NEW.source := 'ad';
    ELSIF EXISTS (SELECT 1 FROM form_responses f WHERE f.account_id = NEW.account_id AND f.contact_id = NEW.contact_id) THEN
      NEW.source := 'form';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS deals_fill_crm_fields ON deals;
CREATE TRIGGER deals_fill_crm_fields
  BEFORE INSERT OR UPDATE ON deals
  FOR EACH ROW EXECUTE FUNCTION public.fill_deal_crm_fields();

-- Fill the source of older deals without making them look recently
-- worked on.
ALTER TABLE deals DISABLE TRIGGER set_updated_at;

UPDATE deals d SET source = 'ad'
WHERE d.source IS NULL
  AND EXISTS (SELECT 1 FROM ad_referrals a WHERE a.account_id = d.account_id AND a.contact_id = d.contact_id);

UPDATE deals d SET source = 'form'
WHERE d.source IS NULL
  AND EXISTS (SELECT 1 FROM form_responses f WHERE f.account_id = d.account_id AND f.contact_id = d.contact_id);

ALTER TABLE deals ENABLE TRIGGER set_updated_at;

NOTIFY pgrst, 'reload schema';
