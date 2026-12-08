-- ============================================================
-- Let a contact be deleted when one of their deals is linked to
-- their chat.
--
-- 004 fixed deals.contact_id but left deals.conversation_id as
-- REFERENCES conversations(id) with no ON DELETE action. Deleting a
-- contact cascades to their conversations, and that cascade then
-- hits the deal still pointing at the conversation, so the whole
-- delete fails with:
--
--   ERROR 23503: update or delete on table "conversations" violates
--   foreign key constraint "deals_conversation_id_fkey" on table "deals"
--
-- SET NULL keeps the deal (and its value in the pipeline) and only
-- clears the chat link, matching what 004 does for the contact link.
--
-- Idempotent: safe to run more than once.
-- ============================================================

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'deals_conversation_id_fkey'
      AND conrelid = 'deals'::regclass
  ) THEN
    ALTER TABLE deals
      DROP CONSTRAINT deals_conversation_id_fkey;
  END IF;
END $$;

ALTER TABLE deals
  ADD CONSTRAINT deals_conversation_id_fkey
    FOREIGN KEY (conversation_id) REFERENCES conversations(id)
    ON DELETE SET NULL;
