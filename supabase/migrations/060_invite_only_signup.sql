-- ============================================================
-- 060: Invite-only sign-up
--
-- Selling Legalright CRM as a service means a stranger who finds
-- /signup must not get a free account. Hiding the form is not enough —
-- anyone can call Supabase Auth's signUp endpoint directly with the
-- public anon key — so the rule lives in the database, on auth.users.
--
-- A new user is allowed when ANY of these holds:
--   1. platform_settings.invite_only_signup is FALSE (sign-up reopened);
--   2. their email is on public.signup_allowlist (a new customer the
--      operator approved — add the row before they sign up);
--   3. they carry a valid, unexpired, unused team invite token in their
--      sign-up metadata (`invite_token`), i.e. an existing customer
--      invited them from Settings → Members.
-- Everyone else is rejected before the row is written, so no account,
-- profile or confirmation email is ever created for them.
--
-- Operator notes (Supabase dashboard → Table Editor):
--   * Approve a new customer: insert their email (lower-case) into
--     signup_allowlist, then send them the /signup link.
--   * Users created from the dashboard ("Add user" / "Invite user") go
--     through the same check — allow-list the email first.
--   * Reopen public sign-up:
--       UPDATE platform_settings SET invite_only_signup = FALSE;
--
-- Idempotent — safe to run more than once.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.platform_settings (
  id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  invite_only_signup BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.platform_settings (id) VALUES (TRUE)
ON CONFLICT (id) DO NOTHING;

-- No policies: only the service role and the dashboard can read or
-- change platform-wide settings.
ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.signup_allowlist (
  email TEXT PRIMARY KEY CHECK (email = lower(btrim(email)) AND email <> ''),
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  used_at TIMESTAMPTZ
);

-- No policies: the allow-list is operator-only.
ALTER TABLE public.signup_allowlist ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.enforce_signup_policy()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_invite_only BOOLEAN;
  v_token TEXT;
BEGIN
  v_token := NULLIF(btrim(COALESCE(NEW.raw_user_meta_data->>'invite_token', '')), '');

  -- The token only gates this insert; never keep it on the user record.
  IF NEW.raw_user_meta_data ? 'invite_token' THEN
    NEW.raw_user_meta_data := NEW.raw_user_meta_data - 'invite_token';
  END IF;

  SELECT invite_only_signup INTO v_invite_only
  FROM public.platform_settings
  WHERE id;

  -- No settings row means invite-only: fail closed.
  IF NOT COALESCE(v_invite_only, TRUE) THEN
    RETURN NEW;
  END IF;

  IF NEW.email IS NOT NULL THEN
    UPDATE public.signup_allowlist
    SET used_at = COALESCE(used_at, NOW())
    WHERE email = lower(btrim(NEW.email));
    IF FOUND THEN
      RETURN NEW;
    END IF;
  END IF;

  -- Same SHA-256 hex digest the app stores in token_hash
  -- (src/lib/auth/invitations.ts → hashInviteToken).
  IF v_token IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.account_invitations
    WHERE token_hash = encode(sha256(convert_to(v_token, 'UTF8')), 'hex')
      AND accepted_at IS NULL
      AND expires_at > NOW()
  ) THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Sign-up is by invitation only'
    USING ERRCODE = 'P0001', HINT = 'signup_invite_required';
END;
$$;

ALTER FUNCTION public.enforce_signup_policy() OWNER TO postgres;

DROP TRIGGER IF EXISTS enforce_signup_policy ON auth.users;

CREATE TRIGGER enforce_signup_policy
  BEFORE INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.enforce_signup_policy();
