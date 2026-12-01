-- ============================================================
-- CAROUSEL TEMPLATES
--
-- A WhatsApp "media card carousel" template is one message with 2-10
-- swipeable cards (image or video, optional short text, 1-2 buttons).
-- The cards are stored as JSON on the template row:
--   [{ "media_type": "image", "media_url": "https://...",
--      "header_handle": "4::...", "body": "...",
--      "buttons": [{ "type": "QUICK_REPLY", "text": "Book now" }] }]
-- NULL for every ordinary template.
-- ============================================================
ALTER TABLE message_templates
  ADD COLUMN IF NOT EXISTS carousel_cards JSONB;
