-- ============================================================
-- 103: Exam results and progress cards (school tools, part 2)
--
-- The school uploads one marks sheet per exam. Each student gets a
-- private progress card page (/card/<token>), and the parent gets a
-- WhatsApp message with a "View progress card" button (and an email
-- when the parent has one). Sending runs in the background, a batch
-- every five minutes.
--
--   exams           one per exam (Term 1, Unit test 2 ...)
--   exam_results    one per student per exam, with the marks
--
-- Needs migration 102. Safe to run more than once.
-- ============================================================

CREATE TABLE IF NOT EXISTS exams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  exam_date DATE,
  -- Subjects in the order of the marks sheet: [{"name": "Maths", "max": 100}]
  subjects JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(subjects) = 'array'),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sending', 'sent')),
  template_name TEXT,
  template_language TEXT,
  send_email BOOLEAN NOT NULL DEFAULT TRUE,
  sent_count INTEGER NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_exams_account ON exams(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_exams_sending ON exams(status) WHERE status = 'sending';

ALTER TABLE exams ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS exams_select ON exams;
CREATE POLICY exams_select ON exams FOR SELECT
  USING (is_account_member(account_id));

CREATE TABLE IF NOT EXISTS exam_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  exam_id UUID NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  -- [{"name": "Maths", "marks": 78, "max": 100}]; marks null = absent
  marks JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(marks) = 'array'),
  total NUMERIC(8,2) NOT NULL DEFAULT 0,
  max_total NUMERIC(8,2) NOT NULL DEFAULT 0,
  percent NUMERIC(5,2) NOT NULL DEFAULT 0,
  grade TEXT NOT NULL DEFAULT '',
  remarks TEXT NOT NULL DEFAULT '' CHECK (char_length(remarks) <= 300),
  -- The private progress card link: /card/<token>. Random, 22 characters.
  token TEXT NOT NULL CHECK (token ~ '^[A-Za-z0-9_-]{22}$'),
  wa_status TEXT CHECK (wa_status IN ('sending', 'sent', 'failed', 'skipped')),
  wa_error TEXT,
  email_status TEXT CHECK (email_status IN ('sent', 'failed', 'skipped')),
  sent_at TIMESTAMPTZ,
  viewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (exam_id, student_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_exam_results_token ON exam_results(token);
CREATE INDEX IF NOT EXISTS idx_exam_results_student ON exam_results(student_id);

ALTER TABLE exam_results ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS exam_results_select ON exam_results;
CREATE POLICY exam_results_select ON exam_results FOR SELECT
  USING (is_account_member(account_id));

NOTIFY pgrst, 'reload schema';
