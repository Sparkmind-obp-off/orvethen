-- ORVETHEN M7: provider-neutral capability catalog and provider registry. EVERYTHING defaults to disabled.
CREATE TABLE capabilities (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  contract_version INTEGER NOT NULL DEFAULT 1,
  risk_class TEXT NOT NULL DEFAULT 'unknown' CHECK (risk_class IN ('low','medium','high','unknown')),
  access_mode TEXT NOT NULL CHECK (access_mode IN ('read','write')),
  data_classes TEXT NOT NULL DEFAULT '["internal"]',
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
  killed INTEGER NOT NULL DEFAULT 0 CHECK (killed IN (0,1)),
  created_at TEXT NOT NULL,
  UNIQUE (organization_id, code)
);

CREATE TABLE providers (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('mock','live')),
  status TEXT NOT NULL DEFAULT 'discovered' CHECK (status IN
    ('discovered','evaluated','approved','connected','enabled','monitored','rejected','suspended','expired','disconnected')),
  cost_class TEXT NOT NULL DEFAULT 'unknown' CHECK (cost_class IN ('free','paid','unknown')),
  free_tier_verified INTEGER NOT NULL DEFAULT 0 CHECK (free_tier_verified IN (0,1)),
  commercial_use_verified INTEGER NOT NULL DEFAULT 0 CHECK (commercial_use_verified IN (0,1)),
  terms_ref TEXT,
  region TEXT,
  quota_units INTEGER NOT NULL DEFAULT 0 CHECK (quota_units >= 0),
  used_units INTEGER NOT NULL DEFAULT 0 CHECK (used_units >= 0),
  killed INTEGER NOT NULL DEFAULT 0 CHECK (killed IN (0,1)),
  evaluation_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (organization_id, code)
);

CREATE TABLE provider_adapters (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  provider_id TEXT NOT NULL REFERENCES providers(id),
  capability_id TEXT NOT NULL REFERENCES capabilities(id),
  status TEXT NOT NULL DEFAULT 'disabled' CHECK (status IN ('disabled','enabled')),
  scopes TEXT NOT NULL DEFAULT '[]',
  data_classes TEXT NOT NULL DEFAULT '["internal"]',
  config_ref TEXT,                 -- NAME of a future secret binding only; secret VALUES are never stored here
  unit_cost INTEGER NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  created_at TEXT NOT NULL,
  UNIQUE (provider_id, capability_id)
);

CREATE TABLE provider_usage (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  venture_id TEXT NOT NULL,
  adapter_id TEXT NOT NULL REFERENCES provider_adapters(id),
  units INTEGER NOT NULL CHECK (units >= 0),
  request_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (venture_id, organization_id) REFERENCES ventures(id, organization_id)
);
CREATE INDEX idx_usage_adapter ON provider_usage(adapter_id, created_at);
