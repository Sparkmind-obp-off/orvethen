-- ORVETHEN M9: cross-isolate fixed-window rate limiter state. Additive only.
-- Infrastructure table: holds NO tenant data. `bucket` is "<scope>:<truncated salted hash>", never a raw IP or id.
CREATE TABLE rate_limits (
  bucket TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,   -- epoch ms of the current fixed window
  hits INTEGER NOT NULL,
  expires_at INTEGER NOT NULL      -- epoch ms after which the row is garbage
);
CREATE INDEX idx_rate_limits_expires ON rate_limits(expires_at);
