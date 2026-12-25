-- Each person's own order of the apps on the app screen.
-- NULL means the standard order. A user can already update only their
-- own profile row (profiles_update), so no new policy is needed.
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS app_layout jsonb;
