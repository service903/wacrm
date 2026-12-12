-- ============================================================
-- FEATURE SWITCHES PER PLAN AND PER CUSTOMER
--
-- platform_settings.plan_features   which features each plan has
--   { "starter": { "flows": false, ... }, "growth": { ... } }
--   A feature missing from the list counts as ON. Everything starts ON,
--   so no existing customer loses anything; the operator switches off
--   what a plan should not have in Platform > Plans and features.
-- platform_settings.plan_max_users  { "starter": 3, "growth": 10 }
-- accounts.feature_overrides        per customer: { "pipelines": true }
--   true or false beats the plan; missing = follow the plan.
--
-- my_disabled_features() tells the signed in user's app which
-- features are off for their account (used to hide menus and
-- block pages). It reveals nothing else.
-- ============================================================

ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS plan_features JSONB NOT NULL DEFAULT
  '{"starter": {}, "growth": {}}'::jsonb;
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS plan_max_users JSONB NOT NULL DEFAULT
  '{"starter": 3, "growth": 10}'::jsonb;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS feature_overrides JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE OR REPLACE FUNCTION account_disabled_features(p_account UUID)
RETURNS TEXT[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH a AS (
    SELECT coalesce(billing_plan, 'starter') AS plan, coalesce(feature_overrides, '{}'::jsonb) AS o
    FROM accounts WHERE id = p_account
  ), merged AS (
    SELECT coalesce((SELECT plan_features -> a.plan FROM platform_settings LIMIT 1), '{}'::jsonb) || a.o AS m
    FROM a
  )
  SELECT coalesce(array_agg(key ORDER BY key), '{}')
  FROM merged, jsonb_each(merged.m)
  WHERE value = 'false'::jsonb;
$$;

CREATE OR REPLACE FUNCTION my_disabled_features()
RETURNS TEXT[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT coalesce(account_disabled_features(p.account_id), '{}')
  FROM profiles p WHERE p.user_id = auth.uid();
$$;

REVOKE ALL ON FUNCTION account_disabled_features(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION account_disabled_features(UUID) TO service_role;
REVOKE ALL ON FUNCTION my_disabled_features() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION my_disabled_features() TO authenticated;

NOTIFY pgrst, 'reload schema';
