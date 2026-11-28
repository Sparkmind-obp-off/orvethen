-- ORVETHEN M3: tasks, dependencies and workflow state. Additive migration.
CREATE TABLE tasks (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  venture_id TEXT NOT NULL,
  title TEXT NOT NULL,
  goal TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN
    ('draft','ready','policy_check','awaiting_approval','queued','running','validating','in_review',
     'succeeded','failed','cancelled','reconciliation_required')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high','urgent')),
  action_type TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT 'null',
  payload_hash TEXT NOT NULL,
  risk_class TEXT NOT NULL DEFAULT 'unknown' CHECK (risk_class IN ('low','medium','high','unknown')),
  estimated_cost_units INTEGER,
  requires_review INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES principals(id),
  assignee_instance_id TEXT,
  approval_id TEXT,
  deadline_at TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 10),
  next_attempt_at TEXT,
  lease_owner TEXT,
  lease_expires_at TEXT,
  last_error TEXT,
  result_hash TEXT,
  result_by TEXT,
  reviewed_by TEXT,
  cancel_note TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (venture_id, organization_id) REFERENCES ventures(id, organization_id),
  UNIQUE (organization_id, venture_id, idempotency_key)
);
CREATE INDEX idx_tasks_board ON tasks(organization_id, venture_id, status, priority, created_at);

CREATE TABLE task_dependencies (
  task_id TEXT NOT NULL REFERENCES tasks(id),
  depends_on_task_id TEXT NOT NULL REFERENCES tasks(id),
  PRIMARY KEY (task_id, depends_on_task_id),
  CHECK (task_id <> depends_on_task_id)
);
