-- ============================================================
-- 135_staff_meet_link.sql - each person's own video meeting link.
--
-- "+ Video meeting" on an appointment fills in this link. It is kept
-- per person, because two people using one link at the same time would
-- meet each other's customers.
-- Safe to run more than once.
-- ============================================================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS meet_link TEXT NOT NULL DEFAULT '';

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_meet_link_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_meet_link_check
  CHECK (meet_link = '' OR (length(meet_link) <= 500 AND meet_link ~* '^https://\S+$'));
