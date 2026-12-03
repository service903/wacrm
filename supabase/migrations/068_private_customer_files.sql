-- ============================================================
-- PRIVATE STORAGE FOR FILES CUSTOMERS SEND
--
-- Photos, documents and form uploads that customers send on WhatsApp
-- (passports, ID cards, medical reports) used to be copied into the
-- PUBLIC `chat-media` bucket, so anyone holding a link could open them.
--
-- From now on they go into this PRIVATE bucket. Nobody can read it
-- directly: the CRM route /api/files/<path> checks that the person is
-- signed in to the same business, then hands out a link that expires
-- after a few minutes. Only the server (service role) writes here, so
-- no storage policies are needed for signed-in users or visitors.
--
-- Files the business SENDS (composer uploads, template headers) stay in
-- `chat-media`, because Meta has to fetch those from a public link.
--
-- Object paths: customer-files/account-<account_id>/inbound/<name>
-- ============================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('customer-files', 'customer-files', false, 16777216, NULL)
ON CONFLICT (id) DO UPDATE
  SET public = false,
      file_size_limit = EXCLUDED.file_size_limit;
