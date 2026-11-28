-- ORVETHEN M9: local, append-only mirror of checkpoints published to the EXTERNAL audit anchor. Additive only.
-- Convenience/scheduling record only. Integrity is verified against the external anchor, never against this table
-- (an attacker able to rewrite D1 can rewrite this table too).
CREATE TABLE audit_anchor_log (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  seq INTEGER NOT NULL,
  head_hash TEXT NOT NULL,
  provider TEXT NOT NULL,
  anchored_at TEXT NOT NULL,
  UNIQUE (organization_id, seq)
);
CREATE TRIGGER anchor_log_no_update BEFORE UPDATE ON audit_anchor_log BEGIN SELECT RAISE(ABORT, 'audit_anchor_log is append-only'); END;
CREATE TRIGGER anchor_log_no_delete BEFORE DELETE ON audit_anchor_log BEGIN SELECT RAISE(ABORT, 'audit_anchor_log is append-only'); END;
