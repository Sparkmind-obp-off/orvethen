-- ORVETHEN M2: kill switches, delegations, approvals bound to exact action payload hash.
CREATE TABLE system_controls (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  scope TEXT NOT NULL CHECK (scope IN ('global','venture')),
  scope_key TEXT NOT NULL,               -- 'global' or venture id
  active INTEGER NOT NULL DEFAULT 0 CHECK (active IN (0,1)),   -- 1 = HALTED
  reason TEXT NOT NULL DEFAULT '',
  changed_by TEXT NOT NULL REFERENCES principals(id),
  changed_at TEXT NOT NULL,
  UNIQUE (organization_id, scope_key)
);

CREATE TABLE delegations (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  venture_id TEXT NOT NULL,
  grantee_principal_id TEXT NOT NULL REFERENCES principals(id),
  action_type TEXT NOT NULL,
  max_cost_units INTEGER NOT NULL CHECK (max_cost_units >= 0),
  max_uses INTEGER NOT NULL CHECK (max_uses >= 1),
  uses INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_by TEXT NOT NULL REFERENCES principals(id),
  created_at TEXT NOT NULL,
  FOREIGN KEY (venture_id, organization_id) REFERENCES ventures(id, organization_id)
);
CREATE INDEX idx_delegations_lookup ON delegations(grantee_principal_id, venture_id, action_type);

CREATE TABLE approvals (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  venture_id TEXT NOT NULL,
  action_type TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  payload_json TEXT NOT NULL,            -- retained so the founder can review the exact payload
  rationale TEXT NOT NULL,
  risk_class TEXT NOT NULL CHECK (risk_class IN ('low','medium','high','unknown')),
  autonomy_level TEXT NOT NULL CHECK (autonomy_level IN ('A0','A1','A2','A3','A4')),
  estimated_cost_units INTEGER,
  recovery_plan TEXT NOT NULL,
  nonce TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','approved','rejected','expired','invalidated','consumed')),
  requested_by TEXT NOT NULL REFERENCES principals(id),
  decided_by TEXT REFERENCES principals(id),
  decision_reason TEXT,
  decided_at TEXT,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  consumed_idempotency_key TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (venture_id, organization_id) REFERENCES ventures(id, organization_id)
);
CREATE INDEX idx_approvals_status ON approvals(organization_id, status, created_at);
