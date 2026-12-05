-- ============================================================
-- Fix the UPI ID check from migration 072.
--
-- 072 limited the part before "@" to 256 characters, but PostgreSQL
-- regular expressions allow at most 255 repetitions, so every save of a
-- UPI ID failed with "invalid repetition count". UPI handles are short;
-- 64 is plenty.
-- ============================================================

ALTER TABLE platform_settings DROP CONSTRAINT IF EXISTS platform_settings_billing_upi_id_check;
ALTER TABLE platform_settings ADD CONSTRAINT platform_settings_billing_upi_id_check
  CHECK (billing_upi_id IS NULL OR billing_upi_id ~ '^[A-Za-z0-9._-]{2,64}@[A-Za-z0-9.-]{2,64}$');
