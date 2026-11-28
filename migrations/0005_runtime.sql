-- ORVETHEN M5: bounded model/tool/agent runtime records. Providers are mock/disabled by default.
CREATE TABLE prompt_versions (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  name TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1),
  system_text TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','retired')),
  created_by TEXT NOT NULL REFERENCES principals(id),
  created_at TEXT NOT NULL,
  UNIQUE (organization_id, name, version)
);
-- Prompt text is immutable once recorded; only status may change.
CREATE TRIGGER prompt_immutable BEFORE UPDATE OF system_text, content_hash, name, version ON prompt_versions
BEGIN SELECT RAISE(ABORT, 'prompt_versions content is immutable'); END;

CREATE TABLE agent_runs (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  venture_id TEXT NOT NULL,
  task_id TEXT NOT NULL REFERENCES tasks(id),
  instance_id TEXT NOT NULL REFERENCES agent_instances(id),
  prompt_version_id TEXT NOT NULL REFERENCES prompt_versions(id),
  prompt_hash TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  model_ref TEXT NOT NULL,
  output_schema_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN
    ('queued','running','awaiting_approval','succeeded','failed','cancelled','budget_exceeded','timed_out','loop_detected','needs_reconciliation')),
  input_json TEXT NOT NULL,
  input_hash TEXT NOT NULL,
  max_steps INTEGER NOT NULL CHECK (max_steps BETWEEN 1 AND 50),
  step_count INTEGER NOT NULL DEFAULT 0,
  deadline_at TEXT NOT NULL,
  token_budget INTEGER NOT NULL CHECK (token_budget >= 0),
  tokens_used INTEGER NOT NULL DEFAULT 0,
  cost_budget_units INTEGER NOT NULL CHECK (cost_budget_units >= 0),
  cost_used_units INTEGER NOT NULL DEFAULT 0,
  malformed_count INTEGER NOT NULL DEFAULT 0,
  pending_json TEXT,
  result_json TEXT,
  result_hash TEXT,
  error_code TEXT,
  created_by TEXT NOT NULL REFERENCES principals(id),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (venture_id, organization_id) REFERENCES ventures(id, organization_id)
);
CREATE INDEX idx_runs_task ON agent_runs(organization_id, venture_id, task_id, status);

CREATE TABLE agent_steps (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES agent_runs(id),
  idx INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('model','tool')),
  status TEXT NOT NULL CHECK (status IN ('started','completed','failed','denied','awaiting_approval')),
  tool_name TEXT,
  input_hash TEXT,
  output_hash TEXT,
  content_json TEXT,           -- redacted, size-capped; replayed to the model on resume
  tokens INTEGER NOT NULL DEFAULT 0,
  cost_units INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  started_at TEXT NOT NULL,
  completed_at TEXT,
  UNIQUE (run_id, idx)
);
