-- ============================================================
-- 115: Customers sign quotations
--
-- invoice_settings.quote_sign      on: sending a quotation asks the customer
--                                  to review and sign it (089) instead of
--                                  only tapping Accept. Off to begin with.
-- signature_requests.copy_sent_at  when the signed copy went to the chat.
--                                  Empty after signing means WhatsApp's 24
--                                  hour window was closed; the copy goes when
--                                  the customer next writes.
--
-- Safe to run more than once.
-- ============================================================

ALTER TABLE invoice_settings ADD COLUMN IF NOT EXISTS quote_sign BOOLEAN NOT NULL DEFAULT FALSE;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'signature_requests' AND column_name = 'copy_sent_at'
  ) THEN
    ALTER TABLE signature_requests ADD COLUMN copy_sent_at TIMESTAMPTZ;
    -- Documents signed before today already had their copy sent.
    UPDATE signature_requests SET copy_sent_at = COALESCE(signed_at, NOW()) WHERE status = 'signed';
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_signature_requests_copy_waiting
  ON signature_requests(conversation_id) WHERE status = 'signed' AND copy_sent_at IS NULL;

NOTIFY pgrst, 'reload schema';
