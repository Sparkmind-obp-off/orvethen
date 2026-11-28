-- ORVETHEN M9: transactional precondition guard for D1 batch(). Additive only.
-- D1 batch() is atomic but cannot branch on an earlier statement's result. A statement of the form
--   INSERT INTO tx_guard (precondition_ok) SELECT 0 WHERE NOT (<precondition>)
-- inserts NOTHING when the precondition holds, and violates the CHECK (aborting and rolling back the WHOLE batch)
-- when it does not. The table never holds rows; it carries no tenant data.
CREATE TABLE tx_guard (
  precondition_ok INTEGER NOT NULL CHECK (precondition_ok = 1)
);
