-- ============================================================
-- ONLINE STORE ORDER MESSAGES (SHOPIFY AND WOOCOMMERCE)
--
--   store_connections - one row per connected shop. The shop sends
--                       order webhooks to /api/stores/webhook/<token>.
--                       The signing secret is encrypted by the app
--                       (ENCRYPTION_KEY) and never sent to the browser.
--                       `rules` holds, per event, the WhatsApp template
--                       to send and which order detail fills each
--                       template variable.
--   store_events      - one row per order event received: what was
--                       sent, skipped or failed. Also holds abandoned
--                       carts waiting for their reminder (run_at).
--
-- Both are written by the server with the service role. Members can
-- read the event log; connections have no browser policies because of
-- the secret column.
-- ============================================================

CREATE TABLE IF NOT EXISTS store_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  platform TEXT NOT NULL CHECK (platform IN ('shopify', 'woocommerce')),
  name TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  secret TEXT,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  country_code TEXT NOT NULL DEFAULT '91',
  tag_name TEXT,
  rules JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by UUID,
  last_event_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_store_connections_account ON store_connections(account_id);

ALTER TABLE store_connections ENABLE ROW LEVEL SECURITY;
-- No browser policies: the secret column must stay server-side.

CREATE TABLE IF NOT EXISTS store_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  connection_id UUID NOT NULL REFERENCES store_connections(id) ON DELETE CASCADE,
  external_id TEXT NOT NULL,
  event TEXT NOT NULL
    CHECK (event IN ('order_placed', 'order_shipped', 'order_cancelled', 'abandoned_cart')),
  order_number TEXT,
  customer_name TEXT,
  phone TEXT,
  total TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sent', 'skipped', 'failed')),
  detail TEXT,
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  conversation_id UUID REFERENCES conversations(id) ON DELETE SET NULL,
  -- The order details used to fill the template (no card or address data).
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- Abandoned carts: when the reminder is due.
  run_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (connection_id, external_id, event)
);
CREATE INDEX IF NOT EXISTS idx_store_events_account ON store_events(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_store_events_due ON store_events(run_at)
  WHERE status = 'pending' AND run_at IS NOT NULL;

ALTER TABLE store_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS store_events_select ON store_events;
CREATE POLICY store_events_select ON store_events FOR SELECT
  USING (is_account_member(account_id));
