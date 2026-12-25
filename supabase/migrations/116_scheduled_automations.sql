-- ============================================================
-- 116: TIME BASED AUTOMATIONS
--
-- The "Time-Based" trigger could be set up and switched on, but nothing
-- ever started it. The five minute job now does. This column records the
-- day (India time) an automation last ran on its schedule, so it runs at
-- most once a day.
--
-- Safe to run more than once.
-- ============================================================

ALTER TABLE automations ADD COLUMN IF NOT EXISTS last_scheduled_on DATE;

NOTIFY pgrst, 'reload schema';
