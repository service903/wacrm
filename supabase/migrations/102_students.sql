-- ============================================================
-- 102: Students (school tools, part 1)
--
-- For schools, colleges and coaching centres. A student belongs to a
-- parent contact (and optionally a second parent), so brothers and
-- sisters sit under the same parent. Class, section, roll number,
-- admission number and bus route are proper fields, so results,
-- absence alerts, fee schedules and notices can pick "Class 4 B" or
-- "Route 7".
--
--   school_settings   on/off for the school tools (menu item "School")
--   students          one row per student
--
-- Off until the school switches it on. Safe to run more than once.
-- ============================================================

CREATE TABLE IF NOT EXISTS school_settings (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE school_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS school_settings_select ON school_settings;
CREATE POLICY school_settings_select ON school_settings FOR SELECT
  USING (is_account_member(account_id));

CREATE TABLE IF NOT EXISTS students (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  -- The parent who gets messages. A student can stay when a contact is deleted.
  contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  second_contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  class_name TEXT NOT NULL CHECK (char_length(class_name) BETWEEN 1 AND 40),
  section TEXT NOT NULL DEFAULT '' CHECK (char_length(section) <= 10),
  roll_no TEXT NOT NULL DEFAULT '' CHECK (char_length(roll_no) <= 20),
  admission_no TEXT CHECK (admission_no IS NULL OR char_length(admission_no) BETWEEN 1 AND 30),
  bus_route TEXT NOT NULL DEFAULT '' CHECK (char_length(bus_route) <= 40),
  date_of_birth DATE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'left', 'alumni')),
  notes TEXT NOT NULL DEFAULT '' CHECK (char_length(notes) <= 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_students_class ON students(account_id, class_name, section);
CREATE INDEX IF NOT EXISTS idx_students_contact ON students(contact_id);
CREATE INDEX IF NOT EXISTS idx_students_second_contact ON students(second_contact_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_students_admission_no
  ON students(account_id, lower(admission_no)) WHERE admission_no IS NOT NULL;

ALTER TABLE students ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS students_select ON students;
CREATE POLICY students_select ON students FOR SELECT
  USING (is_account_member(account_id));

NOTIFY pgrst, 'reload schema';
