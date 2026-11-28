-- ORVETHEN M9: bind an external identity subject to exactly one local principal. Additive only.
-- Partial unique index: many principals may have no external identity (synthetic/agent principals),
-- but a given external subject can map to at most one principal.
CREATE UNIQUE INDEX IF NOT EXISTS uq_principals_external_subject
  ON principals(external_subject) WHERE external_subject IS NOT NULL;
