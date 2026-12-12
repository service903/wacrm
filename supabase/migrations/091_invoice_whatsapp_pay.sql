-- ============================================================
-- INVOICES PAID INSIDE WHATSAPP
--
-- An unpaid invoice can be sent as a WhatsApp "Review and pay"
-- request. payments.invoice_id records which invoice a request is
-- for, so when it is paid (or marked paid) that invoice is marked
-- paid instead of a new invoice being made.
-- ============================================================

ALTER TABLE payments ADD COLUMN IF NOT EXISTS invoice_id UUID REFERENCES invoices(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_payments_invoice ON payments(invoice_id) WHERE invoice_id IS NOT NULL;
