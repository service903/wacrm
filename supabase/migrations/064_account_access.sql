-- ============================================================
-- ACCOUNT ACCESS: pause and paid-until / trial dates
--
-- The operator (Platform page) can pause a customer account or give it
-- an end date. While paused or past the date, the customer's team sees
-- a "paused" screen and the API refuses their requests; incoming
-- WhatsApp messages are still stored, so nothing is lost.
--
--   suspended_at      — set = paused (by the operator)
--   suspended_reason  — optional note shown to the operator
--   access_until      — trial / paid-until; NULL = no end date
--
-- platform_settings.default_trial_days — when set, every NEW account
-- starts with access_until = now + that many days.
--
-- Customers can update their own `accounts` row (company name), so a
-- trigger stops a signed-in user from changing these three columns.
-- Only the service role (the operator API) and SQL editor can.
-- ============================================================

ALTER TABLE accounts ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMPTZ;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS suspended_reason TEXT;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS access_until TIMESTAMPTZ;

ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS default_trial_days INTEGER;
ALTER TABLE platform_settings DROP CONSTRAINT IF EXISTS platform_settings_default_trial_days_check;
ALTER TABLE platform_settings ADD CONSTRAINT platform_settings_default_trial_days_check
  CHECK (default_trial_days IS NULL OR default_trial_days BETWEEN 1 AND 365);

-- Signed-in customers can't change their own access.
CREATE OR REPLACE FUNCTION public.guard_account_access_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF COALESCE(auth.role(), '') IN ('authenticated', 'anon') AND (
       NEW.suspended_at IS DISTINCT FROM OLD.suspended_at
    OR NEW.suspended_reason IS DISTINCT FROM OLD.suspended_reason
    OR NEW.access_until IS DISTINCT FROM OLD.access_until
  ) THEN
    RAISE EXCEPTION 'Account access can only be changed by the platform operator'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_account_access_columns ON accounts;
CREATE TRIGGER guard_account_access_columns
  BEFORE UPDATE ON accounts
  FOR EACH ROW EXECUTE FUNCTION public.guard_account_access_columns();

-- New accounts: start the default trial, and never let a sign-up set
-- its own access fields.
CREATE OR REPLACE FUNCTION public.apply_account_access_defaults()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_days INTEGER;
BEGIN
  IF COALESCE(auth.role(), '') IN ('authenticated', 'anon') THEN
    NEW.suspended_at := NULL;
    NEW.suspended_reason := NULL;
    NEW.access_until := NULL;
  END IF;
  IF NEW.access_until IS NULL THEN
    SELECT default_trial_days INTO v_days FROM public.platform_settings WHERE id;
    IF v_days IS NOT NULL THEN
      NEW.access_until := NOW() + make_interval(days => v_days);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION public.apply_account_access_defaults() OWNER TO postgres;

DROP TRIGGER IF EXISTS apply_account_access_defaults ON accounts;
CREATE TRIGGER apply_account_access_defaults
  BEFORE INSERT ON accounts
  FOR EACH ROW EXECUTE FUNCTION public.apply_account_access_defaults();
