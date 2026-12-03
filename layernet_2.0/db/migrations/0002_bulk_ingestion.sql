-- LayerNet FYP-I migration 0002: bulk transaction ingestion.
--
--   * ingestion_batches / ingestion_rows: database-backed batch and per-row job
--     records (CSV/JSON uploads and external API submissions). Processing is
--     chunked, resumable and leased, so no separate worker service is needed.
--   * api_keys: credentials for external systems. Only a SHA-256 of each key is
--     stored; the key itself is shown once, when it is created.
--   * audit_events: append-only record of ingestion and credential operations.
--   * rate_limit_windows: fixed-window request counters shared by all server
--     instances.
--
-- Transaction facts and risk assessments remain append-only (migration 0001).
-- The only change to them is that a fact's provenance may now also name a bulk
-- source. Migration 0001 is never edited: applied migrations are checksummed.

-- ---------------------------------------------------------------------------
-- Provenance: allow bulk sources alongside manual entry.
-- ---------------------------------------------------------------------------
ALTER TABLE transaction_facts DROP CONSTRAINT transaction_facts_provenance_check;
ALTER TABLE transaction_facts ADD CONSTRAINT transaction_facts_provenance_check
  CHECK (jsonb_typeof(provenance) = 'object'
         AND provenance ->> 'kind' IN ('manual-entry', 'csv-upload', 'json-upload', 'api'));

-- ---------------------------------------------------------------------------
-- API credentials
-- ---------------------------------------------------------------------------
CREATE TABLE api_keys (
  id             uuid PRIMARY KEY,
  owner_id       uuid NOT NULL REFERENCES users (id),
  name           text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  -- Public, non-secret lookup prefix shown in the UI (lnk_ + 12 characters).
  key_prefix     text NOT NULL UNIQUE CHECK (key_prefix ~ '^lnk_[a-z0-9]{12}$'),
  -- SHA-256 of the whole key. The key has 256 bits of randomness, so a fast hash is sufficient.
  secret_sha256  text NOT NULL CHECK (secret_sha256 ~ '^[0-9a-f]{64}$'),
  scopes         text[] NOT NULL CHECK (cardinality(scopes) >= 1 AND scopes <@ ARRAY['ingest:write', 'ingest:read']::text[]),
  created_at     timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL,
  revoked_at     timestamptz,
  last_used_at   timestamptz,
  CHECK (expires_at > created_at),
  UNIQUE (owner_id, id)
);
CREATE INDEX api_keys_owner_idx ON api_keys (owner_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Batches and rows
-- ---------------------------------------------------------------------------
CREATE TABLE ingestion_batches (
  id                uuid PRIMARY KEY,
  owner_id          uuid NOT NULL REFERENCES users (id),
  source            text NOT NULL CHECK (source IN ('csv-upload', 'json-upload', 'api')),
  api_key_id        uuid,
  file_name         text CHECK (char_length(file_name) BETWEEN 1 AND 200),
  content_sha256    text NOT NULL CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  -- Client-chosen key for safe API retries; unique per owner.
  idempotency_key   text CHECK (char_length(idempotency_key) BETWEEN 1 AND 200),
  status            text NOT NULL CHECK (status IN (
                      'awaiting_confirmation', 'queued', 'processing',
                      'completed', 'partially_failed', 'failed', 'cancelled')),
  total_rows        integer NOT NULL CHECK (total_rows BETWEEN 0 AND 10000),
  notices           jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(notices) = 'array'),
  failure_reason    text CHECK (char_length(failure_reason) <= 500),
  created_at        timestamptz NOT NULL DEFAULT now(),
  confirmed_at      timestamptz,
  started_at        timestamptz,
  completed_at      timestamptz,
  -- Processing lease: only the holder of an unexpired lease processes rows.
  lease_token       uuid,
  lease_expires_at  timestamptz,
  UNIQUE (owner_id, id),
  UNIQUE (owner_id, idempotency_key),
  FOREIGN KEY (owner_id, api_key_id) REFERENCES api_keys (owner_id, id),
  CHECK ((source = 'api') = (api_key_id IS NOT NULL))
);
CREATE INDEX ingestion_batches_owner_idx ON ingestion_batches (owner_id, created_at DESC);
CREATE INDEX ingestion_batches_active_idx ON ingestion_batches (status) WHERE status IN ('queued', 'processing');

CREATE TABLE ingestion_rows (
  batch_id               uuid NOT NULL,
  owner_id               uuid NOT NULL,
  row_number             integer NOT NULL CHECK (row_number >= 1),
  -- Present when the row's ID was well-formed (also for most rejected rows).
  source_transaction_id  text CHECK (char_length(source_transaction_id) BETWEEN 1 AND 128),
  -- UTC event time of a valid row; processing order is (event_time, row_number).
  event_time             timestamptz,
  status                 text NOT NULL CHECK (status IN ('invalid', 'duplicate', 'pending', 'processed', 'failed')),
  -- Validated input with account/device IDs already pseudonymised. NULL for rejected rows,
  -- so raw values from malformed rows are never stored.
  input                  jsonb CHECK (input IS NULL OR jsonb_typeof(input) = 'object'),
  -- Reasons: [{ path, message }]. Field names and rules only, never submitted values.
  issues                 jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(issues) = 'array'),
  -- The saved fact (processed), or the already-saved fact a duplicate refers to.
  transaction_id         uuid,
  attempts               integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error             text CHECK (char_length(last_error) <= 200),
  processed_at           timestamptz,
  PRIMARY KEY (batch_id, row_number),
  FOREIGN KEY (owner_id, batch_id) REFERENCES ingestion_batches (owner_id, id),
  FOREIGN KEY (owner_id, transaction_id) REFERENCES transaction_facts (owner_id, id),
  CHECK (status <> 'processed' OR transaction_id IS NOT NULL),
  CHECK (status NOT IN ('pending', 'processed', 'failed') OR (input IS NOT NULL AND event_time IS NOT NULL))
);
CREATE INDEX ingestion_rows_queue_idx ON ingestion_rows (batch_id, status, event_time, row_number);
CREATE INDEX ingestion_rows_transaction_idx ON ingestion_rows (owner_id, transaction_id);
CREATE INDEX ingestion_rows_owner_status_idx ON ingestion_rows (owner_id, status, event_time DESC);

-- ---------------------------------------------------------------------------
-- Audit events (append-only)
-- ---------------------------------------------------------------------------
CREATE TABLE audit_events (
  id           uuid PRIMARY KEY,
  owner_id     uuid NOT NULL REFERENCES users (id),
  actor_kind   text NOT NULL CHECK (actor_kind IN ('user', 'api-key', 'system')),
  actor_id     uuid,
  action       text NOT NULL CHECK (action ~ '^[a-z_]+(\.[a-z_]+)+$'),
  target_kind  text CHECK (target_kind IN ('batch', 'api-key')),
  target_id    uuid,
  -- Counts, statuses and identifiers only: never transaction values or raw account IDs.
  details      jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(details) = 'object'),
  occurred_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_events_owner_idx ON audit_events (owner_id, occurred_at DESC);

CREATE TRIGGER audit_events_no_update BEFORE UPDATE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION layernet_reject_update();
CREATE TRIGGER audit_events_no_delete BEFORE DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION layernet_reject_delete();
CREATE TRIGGER audit_events_no_truncate BEFORE TRUNCATE ON audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION layernet_reject_delete();

-- ---------------------------------------------------------------------------
-- Shared fixed-window rate limits
-- ---------------------------------------------------------------------------
CREATE TABLE rate_limit_windows (
  key_sha256         text PRIMARY KEY CHECK (key_sha256 ~ '^[0-9a-f]{64}$'),
  window_started_at  timestamptz NOT NULL,
  count              integer NOT NULL CHECK (count >= 0)
);

-- ---------------------------------------------------------------------------
-- Runtime role grants (least privilege, as in 0001)
-- ---------------------------------------------------------------------------
GRANT SELECT, INSERT, UPDATE ON api_keys TO layernet_fyp1_app;
GRANT SELECT, INSERT, UPDATE ON ingestion_batches TO layernet_fyp1_app;
GRANT SELECT, INSERT, UPDATE ON ingestion_rows TO layernet_fyp1_app;
GRANT SELECT, INSERT ON audit_events TO layernet_fyp1_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON rate_limit_windows TO layernet_fyp1_app;
