-- ============================================================
-- 098: News and updates
--
-- A business writes a short update (tax news, offers, notices), picks
-- the client tags and a time, and the CRM sends it by WhatsApp
-- template. The message carries a "Read update" button to a public
-- page with the full text, so the update can be as long as it needs.
--
--   news_posts     one row per update
--   news_sends     one row per client per update: the "already sent"
--                  check and the log
--   news_library   updates Legalright publishes for every business to
--                  copy and send to its own clients (no account_id)
--
-- Members can read their own rows; changes go through the server.
-- Safe to run more than once.
-- ============================================================

CREATE TABLE IF NOT EXISTS news_posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  body TEXT NOT NULL DEFAULT '' CHECK (char_length(body) <= 5000),
  -- The secret in the public "Read update" link.
  token TEXT NOT NULL UNIQUE CHECK (token ~ '^[A-Za-z0-9_-]{22}$'),
  tag_ids UUID[] NOT NULL DEFAULT '{}',
  template_name TEXT CHECK (template_name IS NULL OR char_length(template_name) <= 512),
  template_language TEXT CHECK (template_language IS NULL OR char_length(template_language) <= 20),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'scheduled', 'sending', 'sent', 'cancelled')),
  scheduled_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  sent_count INTEGER NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  library_id UUID,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_news_posts_account ON news_posts(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_news_posts_due ON news_posts(scheduled_at) WHERE status IN ('scheduled', 'sending');

CREATE TABLE IF NOT EXISTS news_sends (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  post_id UUID NOT NULL REFERENCES news_posts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'sent', 'failed')),
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (post_id, contact_id)
);

CREATE INDEX IF NOT EXISTS idx_news_sends_post ON news_sends(post_id);

CREATE TABLE IF NOT EXISTS news_library (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  body TEXT NOT NULL DEFAULT '' CHECK (char_length(body) <= 5000),
  -- Who it is for, e.g. 'tax'. Shown as a label.
  topic TEXT NOT NULL DEFAULT 'tax' CHECK (char_length(topic) <= 40),
  published BOOLEAN NOT NULL DEFAULT false,
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_news_library_published ON news_library(published_at DESC) WHERE published;

ALTER TABLE news_posts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS news_posts_select ON news_posts;
CREATE POLICY news_posts_select ON news_posts FOR SELECT
  USING (is_account_member(account_id));

ALTER TABLE news_sends ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS news_sends_select ON news_sends;
CREATE POLICY news_sends_select ON news_sends FOR SELECT
  USING (is_account_member(account_id));

-- Every signed in user may read published library updates; the
-- operator writes them through the server.
ALTER TABLE news_library ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS news_library_select ON news_library;
CREATE POLICY news_library_select ON news_library FOR SELECT
  TO authenticated
  USING (published);

NOTIFY pgrst, 'reload schema';
