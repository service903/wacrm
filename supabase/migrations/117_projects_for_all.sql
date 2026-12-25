-- ============================================================
-- 117: PROJECTS FOR EVERY BUSINESS
--
-- Projects (migration 107) were for builders. This adds:
--   * more kinds of project (general, service job, production job,
--     event, treatment)
--   * a person and a due date on each stage. The CRM keeps a task for
--     such a stage, so the usual task reminders cover it
--   * tasks inside a project (To do, Doing, Done)
--   * project_files, the Files tab of a project
--
-- Needs migrations 080 (tasks) and 107. Safe to run more than once.
-- ============================================================

ALTER TABLE projects DROP CONSTRAINT IF EXISTS projects_kind_check;
ALTER TABLE projects ADD CONSTRAINT projects_kind_check CHECK (kind IN (
  'general', 'service', 'manufacturing', 'event', 'treatment',
  'house', 'flat', 'renovation', 'commercial', 'other'
));

ALTER TABLE project_stages
  ADD COLUMN IF NOT EXISTS assigned_to UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS due_date DATE;

ALTER TABLE tasks
  ADD COLUMN IF NOT EXISTS project_id UUID REFERENCES projects(id) ON DELETE SET NULL,
  -- Set only on the task the CRM keeps for a stage.
  ADD COLUMN IF NOT EXISTS stage_id UUID REFERENCES project_stages(id) ON DELETE CASCADE,
  -- An open task with a start time shows under Doing.
  ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS tasks_project_idx ON tasks (project_id) WHERE project_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS tasks_stage_idx ON tasks (stage_id) WHERE stage_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS project_files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 200),
  -- Object path in the private customer-files bucket (migration 068).
  path TEXT NOT NULL UNIQUE,
  size_bytes BIGINT NOT NULL DEFAULT 0,
  uploaded_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_project_files_project ON project_files(project_id, created_at DESC);

ALTER TABLE project_files ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS project_files_select ON project_files;
CREATE POLICY project_files_select ON project_files FOR SELECT
  USING (is_account_member(account_id));

NOTIFY pgrst, 'reload schema';
