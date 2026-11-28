-- ORVETHEN M4: dynamic workforce. Roles are durable contracts; agent instances are created on demand.
CREATE TABLE workforce_candidates (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  kind TEXT NOT NULL CHECK (kind IN ('human','agent')),
  display_name TEXT NOT NULL,
  principal_id TEXT REFERENCES principals(id),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  max_load INTEGER NOT NULL DEFAULT 2 CHECK (max_load >= 1),
  created_at TEXT NOT NULL
);

CREATE TABLE candidate_competencies (
  candidate_id TEXT NOT NULL REFERENCES workforce_candidates(id),
  competency_id TEXT NOT NULL REFERENCES competencies(id),
  level INTEGER NOT NULL CHECK (level BETWEEN 1 AND 5),
  PRIMARY KEY (candidate_id, competency_id)
);

-- Task-scoped, venture-scoped, supervised, retire-able. Never a permanent always-on process.
CREATE TABLE agent_instances (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  venture_id TEXT NOT NULL,
  role_id TEXT NOT NULL REFERENCES role_definitions(id),
  candidate_id TEXT NOT NULL REFERENCES workforce_candidates(id),
  supervisor_principal_id TEXT NOT NULL REFERENCES principals(id),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','idle','retired')),
  authority_ceiling TEXT NOT NULL CHECK (authority_ceiling IN ('A0','A1','A2','A3')),
  cost_ceiling_units INTEGER NOT NULL,
  reuse_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  last_active_at TEXT NOT NULL,
  retired_at TEXT,
  retire_reason TEXT,
  FOREIGN KEY (venture_id, organization_id) REFERENCES ventures(id, organization_id)
);
CREATE INDEX idx_instances_lookup ON agent_instances(organization_id, venture_id, role_id, status);

CREATE TABLE assignments (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  venture_id TEXT NOT NULL,
  task_id TEXT NOT NULL REFERENCES tasks(id),
  instance_id TEXT NOT NULL REFERENCES agent_instances(id),
  assignment_role TEXT NOT NULL CHECK (assignment_role IN ('assignee','reviewer')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','released')),
  created_by TEXT NOT NULL REFERENCES principals(id),
  created_at TEXT NOT NULL,
  released_at TEXT,
  FOREIGN KEY (venture_id, organization_id) REFERENCES ventures(id, organization_id)
);
CREATE INDEX idx_assignments_instance ON assignments(instance_id, status);
CREATE INDEX idx_assignments_task ON assignments(task_id, assignment_role, status);
CREATE UNIQUE INDEX uq_assignments_active ON assignments(task_id, assignment_role) WHERE status = 'active';
