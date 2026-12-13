-- ============================================================
-- 101: Clinic tokens (a fair queue for walk-in consultations)
--
-- Patients send "Book" on WhatsApp and get a token number for the
-- session with an estimated time; reception adds walk-ins. Reception
-- calls the next token; WhatsApp tells the patient when they are a few
-- away and when it is their turn. A waiting room TV can show the token
-- being seen through a private link.
--
--   clinic_queue_settings   on/off, sessions, closed days, limits
--   clinic_tokens           one token per patient per session
--   take_clinic_token()     hands out the next number safely
--
-- Off until the clinic switches it on. Safe to run more than once.
-- ============================================================

CREATE TABLE IF NOT EXISTS clinic_queue_settings (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  -- [{"key": "evening", "name": "Evening", "start": "17:00", "end": "20:00"}]
  sessions JSONB NOT NULL DEFAULT '[{"key":"evening","name":"Evening","start":"17:00","end":"20:00"}]'::jsonb
    CHECK (jsonb_typeof(sessions) = 'array' AND jsonb_array_length(sessions) BETWEEN 1 AND 3),
  -- 0 = Sunday ... 6 = Saturday
  closed_days INTEGER[] NOT NULL DEFAULT '{0}',
  max_tokens INTEGER NOT NULL DEFAULT 30 CHECK (max_tokens BETWEEN 1 AND 300),
  minutes_per_patient INTEGER NOT NULL DEFAULT 10 CHECK (minutes_per_patient BETWEEN 1 AND 120),
  alert_ahead INTEGER NOT NULL DEFAULT 3 CHECK (alert_ahead BETWEEN 0 AND 20),
  -- Booking for a session opens this many hours before it starts.
  opens_hours_before INTEGER NOT NULL DEFAULT 12 CHECK (opens_hours_before BETWEEN 1 AND 20),
  keywords TEXT[] NOT NULL DEFAULT '{book,token}',
  -- The waiting room TV page: /tv/<display_token>. Random, 22 characters.
  display_token TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_clinic_queue_display ON clinic_queue_settings(display_token) WHERE display_token IS NOT NULL;

ALTER TABLE clinic_queue_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS clinic_queue_settings_select ON clinic_queue_settings;
CREATE POLICY clinic_queue_settings_select ON clinic_queue_settings FOR SELECT
  USING (is_account_member(account_id));

CREATE TABLE IF NOT EXISTS clinic_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  session_date DATE NOT NULL,
  session_key TEXT NOT NULL CHECK (char_length(session_key) BETWEEN 1 AND 20),
  token_no INTEGER NOT NULL CHECK (token_no >= 1),
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  name TEXT CHECK (name IS NULL OR char_length(name) <= 80),
  phone TEXT CHECK (phone IS NULL OR char_length(phone) <= 30),
  -- booked, arrived (at the clinic), called (with the doctor), done,
  -- skipped (not there when called), cancelled
  status TEXT NOT NULL DEFAULT 'booked'
    CHECK (status IN ('booked', 'arrived', 'called', 'done', 'skipped', 'cancelled')),
  -- whatsapp (the patient booked) or reception (a walk-in)
  source TEXT NOT NULL DEFAULT 'whatsapp' CHECK (source IN ('whatsapp', 'reception')),
  soon_alerted_at TIMESTAMPTZ,
  called_at TIMESTAMPTZ,
  done_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_clinic_tokens_number ON clinic_tokens(account_id, session_date, session_key, token_no);
CREATE INDEX IF NOT EXISTS idx_clinic_tokens_contact ON clinic_tokens(account_id, contact_id, session_date);

ALTER TABLE clinic_tokens ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS clinic_tokens_select ON clinic_tokens;
CREATE POLICY clinic_tokens_select ON clinic_tokens FOR SELECT
  USING (is_account_member(account_id));

-- The next number for a session. One at a time per session, so two
-- patients booking together never get the same number. Returns the
-- patient's existing token when they already have one for the session,
-- and nothing when the session is full.
CREATE OR REPLACE FUNCTION take_clinic_token(
  p_account UUID,
  p_date DATE,
  p_session TEXT,
  p_max INTEGER,
  p_contact UUID,
  p_conversation UUID,
  p_name TEXT,
  p_phone TEXT,
  p_source TEXT
)
RETURNS TABLE (id UUID, token_no INTEGER, already BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing clinic_tokens%ROWTYPE;
  v_next INTEGER;
  v_count INTEGER;
  v_id UUID;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(p_account::text || '|' || p_date::text || '|' || p_session));

  IF p_contact IS NOT NULL THEN
    SELECT * INTO v_existing FROM clinic_tokens t
    WHERE t.account_id = p_account AND t.session_date = p_date AND t.session_key = p_session
      AND t.contact_id = p_contact AND t.status NOT IN ('cancelled', 'done')
    ORDER BY t.token_no LIMIT 1;
    IF FOUND THEN
      RETURN QUERY SELECT v_existing.id, v_existing.token_no, TRUE;
      RETURN;
    END IF;
  END IF;

  SELECT count(*) INTO v_count FROM clinic_tokens t
  WHERE t.account_id = p_account AND t.session_date = p_date AND t.session_key = p_session
    AND t.status <> 'cancelled';
  IF v_count >= p_max THEN
    RETURN;
  END IF;

  SELECT coalesce(max(t.token_no), 0) + 1 INTO v_next FROM clinic_tokens t
  WHERE t.account_id = p_account AND t.session_date = p_date AND t.session_key = p_session;

  INSERT INTO clinic_tokens (account_id, session_date, session_key, token_no, contact_id, conversation_id, name, phone, source)
  VALUES (p_account, p_date, p_session, v_next, p_contact, p_conversation, left(p_name, 80), left(p_phone, 30), p_source)
  RETURNING clinic_tokens.id INTO v_id;

  RETURN QUERY SELECT v_id, v_next, FALSE;
END;
$$;

REVOKE ALL ON FUNCTION take_clinic_token(UUID, DATE, TEXT, INTEGER, UUID, UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION take_clinic_token(UUID, DATE, TEXT, INTEGER, UUID, UUID, TEXT, TEXT, TEXT) TO service_role;

NOTIFY pgrst, 'reload schema';
