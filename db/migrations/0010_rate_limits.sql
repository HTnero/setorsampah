-- Phase 7: request rate limits (PRD 9, DESIGN 8.3). One row per key and fixed window;
-- rows older than a day are removed by the cleanup job.
CREATE TABLE IF NOT EXISTS rate_limits (
  key text NOT NULL,
  window_start timestamptz NOT NULL,
  hits integer NOT NULL DEFAULT 0,
  PRIMARY KEY (key, window_start)
);
CREATE INDEX IF NOT EXISTS rate_limits_window_idx ON rate_limits (window_start);
