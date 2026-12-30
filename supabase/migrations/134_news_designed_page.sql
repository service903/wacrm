-- ============================================================
-- 134: Designed pages for news and updates
--
-- An update can carry a ready made page (pasted HTML) instead of plain
-- text. The "Read update" button then opens that design, in a frame
-- where scripts and forms do not run.
--
--   body_html   the pasted HTML, or null for a plain text update
--   has_html    lets the list say "Designed page" without loading it
--
-- Safe to run more than once.
-- ============================================================

ALTER TABLE news_posts ADD COLUMN IF NOT EXISTS body_html TEXT;

ALTER TABLE news_posts DROP CONSTRAINT IF EXISTS news_posts_body_html_length;
ALTER TABLE news_posts ADD CONSTRAINT news_posts_body_html_length
  CHECK (body_html IS NULL OR char_length(body_html) <= 1000000);

ALTER TABLE news_posts ADD COLUMN IF NOT EXISTS has_html BOOLEAN
  GENERATED ALWAYS AS (body_html IS NOT NULL) STORED;

NOTIFY pgrst, 'reload schema';
