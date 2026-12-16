-- AI agent: answer general questions from the model's own knowledge.
--
-- ai_configs.general_knowledge   when on, the assistant may answer general
--   questions in the business's field that the business context and the
--   knowledge base do not cover (for example how a common registration or
--   process works), instead of handing every such question to a person.
--   It still never invents the business's own prices, policies or
--   availability. Off by default, so existing accounts behave as before.

ALTER TABLE ai_configs
  ADD COLUMN IF NOT EXISTS general_knowledge BOOLEAN NOT NULL DEFAULT false;

-- Auto reply only outside office hours.
--
-- ai_configs.auto_reply_outside_hours   when on, auto reply stays silent on
--   office days between office_start and office_end (office_timezone), so
--   staff answer in person, and replies automatically the rest of the time.
-- office_days   ISO weekdays, 1 = Monday ... 7 = Sunday.
-- Safe to run again: every column is added only if missing.

ALTER TABLE ai_configs
  ADD COLUMN IF NOT EXISTS auto_reply_outside_hours BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS office_days SMALLINT[] NOT NULL DEFAULT ARRAY[1, 2, 3, 4, 5, 6]::SMALLINT[],
  ADD COLUMN IF NOT EXISTS office_start TIME NOT NULL DEFAULT '10:00',
  ADD COLUMN IF NOT EXISTS office_end TIME NOT NULL DEFAULT '17:30',
  ADD COLUMN IF NOT EXISTS office_timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata';
