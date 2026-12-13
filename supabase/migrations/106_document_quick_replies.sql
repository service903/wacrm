-- ============================================================
-- 106: Document library (school tools, part 5, for every business)
--
-- A quick reply can now be a saved file: the prospectus, fee structure,
-- admission form, bus routes, a price list. Staff send it in a chat in
-- one tap, or attach it to an email from the library.
--
--   quick_replies.kind 'document', with media_url (the public file in
--   the chat-media bucket, under the account's library folder),
--   media_path, filename; content_text is the optional caption.
--
-- NOT VALID, like 048: old rows are not re-checked. Safe to run more
-- than once.
-- ============================================================

ALTER TABLE quick_replies ADD COLUMN IF NOT EXISTS media_url TEXT;
ALTER TABLE quick_replies ADD COLUMN IF NOT EXISTS media_path TEXT;
ALTER TABLE quick_replies ADD COLUMN IF NOT EXISTS filename TEXT;

ALTER TABLE quick_replies DROP CONSTRAINT IF EXISTS quick_replies_kind_check;
ALTER TABLE quick_replies
  ADD CONSTRAINT quick_replies_kind_check CHECK (kind IN ('text', 'interactive', 'document'));

ALTER TABLE quick_replies DROP CONSTRAINT IF EXISTS quick_replies_content_matches_kind;
ALTER TABLE quick_replies
  ADD CONSTRAINT quick_replies_content_matches_kind CHECK (
    (kind = 'text' AND content_text IS NOT NULL AND btrim(content_text) <> '')
    OR (kind = 'interactive' AND interactive_payload IS NOT NULL)
    OR (kind = 'document' AND media_url IS NOT NULL AND filename IS NOT NULL
        AND char_length(filename) BETWEEN 1 AND 120)
  ) NOT VALID;

NOTIFY pgrst, 'reload schema';
