-- ============================================================
-- 100: File documents sent in the chat
--
-- When a customer sends a photo or PDF while a requested document
-- checklist on one of their deals is still missing items, the CRM
-- asks "Which document is this?" with the missing items as a list.
-- A tap files it under that item. On by default; switched off in
-- Settings > Deals > Document checklists.
--
-- Safe to run more than once.
-- ============================================================

ALTER TABLE checklist_settings
  ADD COLUMN IF NOT EXISTS ask_on_file BOOLEAN NOT NULL DEFAULT TRUE;

-- The contact page lists every document on the contact's deals.
CREATE INDEX IF NOT EXISTS idx_deals_contact ON deals(contact_id);
