-- ORVETHEN M1: founder, organization, venture control plane. Additive migration.
CREATE TABLE organizations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE principals (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  type TEXT NOT NULL CHECK (type IN ('human','system','agent')),
  display_name TEXT NOT NULL,
  external_subject TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_principals_org ON principals(organization_id);

CREATE TABLE memberships (
  id TEXT PRIMARY KEY,
  principal_id TEXT NOT NULL REFERENCES principals(id),
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  role TEXT NOT NULL CHECK (role IN ('founder','executive','member','auditor')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')),
  created_at TEXT NOT NULL,
  UNIQUE (principal_id, organization_id)
);

CREATE TABLE ventures (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','archived')),
  data_classification TEXT NOT NULL DEFAULT 'confidential' CHECK (data_classification IN ('internal','confidential','restricted')),
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE (organization_id, slug),
  UNIQUE (id, organization_id)
);

-- Explicit, revocable, expiring per-venture grants. No grant => no access (founder excepted).
CREATE TABLE venture_grants (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  principal_id TEXT NOT NULL REFERENCES principals(id),
  venture_id TEXT NOT NULL,
  permissions TEXT NOT NULL,           -- JSON array of permission strings
  granted_by TEXT NOT NULL REFERENCES principals(id),
  expires_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (venture_id, organization_id) REFERENCES ventures(id, organization_id)
);
CREATE INDEX idx_vgrants_lookup ON venture_grants(principal_id, venture_id);

CREATE TABLE departments (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  parent_id TEXT REFERENCES departments(id),
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  domain_no INTEGER,
  created_at TEXT NOT NULL,
  UNIQUE (organization_id, code)
);

CREATE TABLE competencies (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  UNIQUE (organization_id, code)
);

CREATE TABLE role_definitions (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  department_id TEXT REFERENCES departments(id),
  code TEXT NOT NULL,
  title TEXT NOT NULL,
  tier TEXT NOT NULL CHECK (tier IN ('executive','management','professional')),
  mandate TEXT NOT NULL,
  authority_ceiling TEXT NOT NULL DEFAULT 'A1' CHECK (authority_ceiling IN ('A0','A1','A2','A3')),
  inputs TEXT NOT NULL DEFAULT '[]',
  outputs TEXT NOT NULL DEFAULT '[]',
  permitted_capabilities TEXT NOT NULL DEFAULT '[]',
  permitted_data_classes TEXT NOT NULL DEFAULT '["internal"]',
  prohibited_actions TEXT NOT NULL DEFAULT '[]',
  kpis TEXT NOT NULL DEFAULT '[]',
  reviewer_role_code TEXT,
  escalation_role_code TEXT,
  cost_ceiling_units INTEGER NOT NULL DEFAULT 0 CHECK (cost_ceiling_units >= 0),
  max_concurrent INTEGER NOT NULL DEFAULT 1 CHECK (max_concurrent >= 1),
  schema_version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','dormant','retired')),
  created_at TEXT NOT NULL,
  UNIQUE (organization_id, code)
);

CREATE TABLE role_competencies (
  role_id TEXT NOT NULL REFERENCES role_definitions(id),
  competency_id TEXT NOT NULL REFERENCES competencies(id),
  minimum_level INTEGER NOT NULL CHECK (minimum_level BETWEEN 1 AND 5),
  PRIMARY KEY (role_id, competency_id)
);

-- Explicit, revocable grant letting a corporate-level role serve one venture.
CREATE TABLE shared_service_grants (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  venture_id TEXT NOT NULL,
  role_id TEXT NOT NULL REFERENCES role_definitions(id),
  scope TEXT NOT NULL,
  granted_by TEXT NOT NULL REFERENCES principals(id),
  expires_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (venture_id, organization_id) REFERENCES ventures(id, organization_id)
);
CREATE INDEX idx_ssg_lookup ON shared_service_grants(venture_id, role_id);

-- Append-only, hash-chained audit ledger. Stores payload HASHES, never raw sensitive payloads.
CREATE TABLE audit_events (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  venture_id TEXT,
  seq INTEGER NOT NULL,
  actor_id TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('allow','deny','approval_required','n/a')),
  approval_id TEXT,
  payload_hash TEXT,
  evidence_ref TEXT,
  request_id TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  prev_hash TEXT NOT NULL,
  hash TEXT NOT NULL,
  UNIQUE (organization_id, seq)
);
CREATE INDEX idx_audit_venture ON audit_events(organization_id, venture_id, seq);
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_events BEGIN SELECT RAISE(ABORT, 'audit_events is append-only'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_events BEGIN SELECT RAISE(ABORT, 'audit_events is append-only'); END;
