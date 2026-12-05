-- ============================================================
-- CRM BILLING PLANS: Starter and Growth
--
-- Matches the brochure: Starter and Growth have their own monthly price,
-- and paying for 12 months costs 10 (2 months free). The operator picks
-- each customer's plan on the Platform page.
--
--   platform_settings.billing_price         - Starter monthly price (paise), from 072
--   platform_settings.billing_price_growth  - Growth monthly price (paise)
--   accounts.billing_plan                   - 'starter' or 'growth'
--   billing_payments.plan                   - the plan a payment was for
-- ============================================================

ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS billing_price_growth BIGINT
  CHECK (billing_price_growth IS NULL OR billing_price_growth BETWEEN 100 AND 100000000);

ALTER TABLE accounts ADD COLUMN IF NOT EXISTS billing_plan TEXT NOT NULL DEFAULT 'starter'
  CHECK (billing_plan IN ('starter', 'growth'));

ALTER TABLE billing_payments ADD COLUMN IF NOT EXISTS plan TEXT NOT NULL DEFAULT 'starter'
  CHECK (plan IN ('starter', 'growth'));

-- Same guard as migration 064, now also covering the plan: signed-in
-- customers can't change their own plan or access.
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
    OR NEW.billing_plan IS DISTINCT FROM OLD.billing_plan
  ) THEN
    RAISE EXCEPTION 'Account access can only be changed by the platform operator'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

-- New accounts always start on Starter, whatever a sign-up sends.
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
    NEW.billing_plan := 'starter';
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
