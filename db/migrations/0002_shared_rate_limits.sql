-- LayerNet migration 0002: shared rate limits and resource leases.
--
-- Additive only. These tables protect expensive operations (Gemini chat, ML
-- benchmark replay, future inference) across every application instance,
-- replacing reliance on process-local counters, which reset per instance.
--
-- They hold operational counters, not domain records, so they are mutable and
-- are pruned automatically; they are deliberately outside the append-only
-- rules that protect facts, assessments and audit events.

-- Fixed-window request counters. The limiter combines the current and the
-- previous window (sliding-window approximation).
CREATE TABLE rate_limit_counters (
  bucket        text NOT NULL CHECK (char_length(bucket) BETWEEN 1 AND 200),
  window_start  timestamptz NOT NULL,
  hits          integer NOT NULL CHECK (hits >= 0),
  expires_at    timestamptz NOT NULL,
  PRIMARY KEY (bucket, window_start)
);
CREATE INDEX rate_limit_counters_expiry_idx ON rate_limit_counters (expires_at);

-- Concurrency leases. A lease that is never released (process crash, lost
-- connection) stops counting once expires_at passes, so a slot can never stay
-- locked permanently.
CREATE TABLE resource_leases (
  id           uuid PRIMARY KEY,
  resource     text NOT NULL CHECK (char_length(resource) BETWEEN 1 AND 200),
  holder       text NOT NULL CHECK (char_length(holder) BETWEEN 1 AND 200),
  acquired_at  timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  CHECK (expires_at > acquired_at)
);
CREATE INDEX resource_leases_active_idx ON resource_leases (resource, expires_at);
