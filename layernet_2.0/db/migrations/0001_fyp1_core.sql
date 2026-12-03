-- LayerNet FYP-I (40%) migration 0001: users, sessions, transaction facts and
-- rules-based risk assessments.
--
-- Derived from the main project's db/migrations/0001_core_identity_facts_assessments.sql.
-- The FYP-I scope replaces multi-workspace tenancy (an FYP-II feature) with
-- per-user ownership: every record belongs to exactly one signed-in user.
--
-- Invariants kept from the main project, enforced in the database so one
-- application bug cannot silently rewrite history:
--   * transaction facts and risk assessments are never UPDATEd or DELETEd;
--   * an assessment always belongs to a transaction of the same owner;
--   * rules assessments are always labelled as uncalibrated heuristics;
--   * a transaction id is unique per owner (duplicates are refused, never merged).
--
-- Applied migrations are immutable: the runner refuses to start if this file's
-- SHA-256 differs from the one recorded when it was applied.

CREATE TABLE users (
  id             uuid PRIMARY KEY,
  email          text NOT NULL UNIQUE CHECK (email = lower(email) AND char_length(email) BETWEEN 3 AND 254),
  display_name   text NOT NULL CHECK (char_length(btrim(display_name)) BETWEEN 1 AND 80),
  -- scrypt$N$r$p$salt$hash — the plain password is never stored.
  password_hash  text NOT NULL CHECK (password_hash LIKE 'scrypt$%'),
  created_at     timestamptz NOT NULL DEFAULT now()
);

-- Opaque session tokens: the browser holds the random token in an HttpOnly
-- cookie; the database stores only its SHA-256, so a database read does not
-- reveal usable session tokens.
CREATE TABLE sessions (
  id            uuid PRIMARY KEY,
  user_id       uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_sha256  text NOT NULL UNIQUE CHECK (token_sha256 ~ '^[0-9a-f]{64}$'),
  created_at    timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  CHECK (expires_at > created_at)
);
CREATE INDEX sessions_user_idx ON sessions (user_id);

-- Failed sign-in counter, keyed by a hash of the normalised email.
CREATE TABLE sign_in_throttle (
  key_sha256        text PRIMARY KEY CHECK (key_sha256 ~ '^[0-9a-f]{64}$'),
  failures          integer NOT NULL CHECK (failures >= 0),
  window_started_at timestamptz NOT NULL,
  locked_until      timestamptz
);

CREATE TABLE transaction_facts (
  id                     uuid PRIMARY KEY,
  owner_id               uuid NOT NULL REFERENCES users (id),
  source_transaction_id  text NOT NULL CHECK (char_length(btrim(source_transaction_id)) BETWEEN 1 AND 128),
  event_time             timestamptz NOT NULL,
  amount                 numeric(20, 4) NOT NULL CHECK (amount >= 0),
  currency               char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  type                   text NOT NULL CHECK (char_length(btrim(type)) BETWEEN 1 AND 40),
  -- Keyed, non-reversible pseudonyms (hmac1:...). Raw account/device ids are never stored.
  account_ref            text CHECK (char_length(account_ref) BETWEEN 1 AND 128),
  channel                text CHECK (char_length(channel) BETWEEN 1 AND 40),
  location               text CHECK (char_length(location) BETWEEN 1 AND 200),
  device_ref             text CHECK (char_length(device_ref) BETWEEN 1 AND 128),
  provenance             jsonb NOT NULL CHECK (jsonb_typeof(provenance) = 'object' AND provenance ->> 'kind' = 'manual-entry'),
  ingested_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, source_transaction_id),
  -- Target of the composite FK from risk_assessments.
  UNIQUE (owner_id, id)
);
CREATE INDEX transaction_facts_recent_idx ON transaction_facts (owner_id, event_time DESC);
CREATE INDEX transaction_facts_account_idx ON transaction_facts (owner_id, account_ref, event_time);

CREATE TABLE risk_assessments (
  id                      uuid PRIMARY KEY,
  owner_id                uuid NOT NULL,
  transaction_id          uuid NOT NULL,
  assessor_kind           text NOT NULL CHECK (assessor_kind = 'rules'),
  assessor                jsonb NOT NULL CHECK (jsonb_typeof(assessor) = 'object' AND assessor ->> 'kind' = assessor_kind),
  feature_schema_version  text NOT NULL CHECK (char_length(btrim(feature_schema_version)) BETWEEN 1 AND 80),
  input_sha256            text NOT NULL CHECK (input_sha256 ~ '^[0-9a-f]{64}$'),
  score                   double precision NOT NULL,
  score_min               double precision NOT NULL,
  score_max               double precision NOT NULL,
  score_semantics         text NOT NULL CHECK (score_semantics = 'uncalibrated-heuristic'),
  decision                text NOT NULL CHECK (decision IN ('Clear', 'Review', 'Block')),
  factors                 jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(factors) = 'array'),
  limitations             jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(limitations) = 'array'),
  assessed_at             timestamptz NOT NULL,
  recorded_at             timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (owner_id, transaction_id) REFERENCES transaction_facts (owner_id, id),
  CHECK (score_min < score_max),
  CHECK (score >= score_min AND score <= score_max),
  CHECK (assessed_at <= recorded_at)
);
CREATE INDEX risk_assessments_transaction_idx ON risk_assessments (owner_id, transaction_id, recorded_at DESC);

-- ---------------------------------------------------------------------------
-- Append-only enforcement (same trigger design as the main project)
-- ---------------------------------------------------------------------------

CREATE FUNCTION layernet_reject_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'layernet: % rows are immutable; record a new row instead', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION layernet_reject_delete() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'layernet: % rows are append-only and cannot be deleted', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TRIGGER transaction_facts_no_update BEFORE UPDATE ON transaction_facts
  FOR EACH ROW EXECUTE FUNCTION layernet_reject_update();
CREATE TRIGGER transaction_facts_no_delete BEFORE DELETE ON transaction_facts
  FOR EACH ROW EXECUTE FUNCTION layernet_reject_delete();
CREATE TRIGGER transaction_facts_no_truncate BEFORE TRUNCATE ON transaction_facts
  FOR EACH STATEMENT EXECUTE FUNCTION layernet_reject_delete();

CREATE TRIGGER risk_assessments_no_update BEFORE UPDATE ON risk_assessments
  FOR EACH ROW EXECUTE FUNCTION layernet_reject_update();
CREATE TRIGGER risk_assessments_no_delete BEFORE DELETE ON risk_assessments
  FOR EACH ROW EXECUTE FUNCTION layernet_reject_delete();
CREATE TRIGGER risk_assessments_no_truncate BEFORE TRUNCATE ON risk_assessments
  FOR EACH STATEMENT EXECUTE FUNCTION layernet_reject_delete();

-- ---------------------------------------------------------------------------
-- Least-privilege runtime role (same pattern as the main project's 0004).
-- A hosted deployment connects with a login that is a member of this role and
-- owns nothing, so it cannot drop tables or disable the triggers above.
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'layernet_fyp1_app') THEN
    CREATE ROLE layernet_fyp1_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO layernet_fyp1_app;
GRANT SELECT, INSERT ON users TO layernet_fyp1_app;
GRANT SELECT, INSERT, DELETE ON sessions TO layernet_fyp1_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON sign_in_throttle TO layernet_fyp1_app;
GRANT SELECT, INSERT ON transaction_facts TO layernet_fyp1_app;
GRANT SELECT, INSERT ON risk_assessments TO layernet_fyp1_app;
GRANT SELECT ON schema_migrations TO layernet_fyp1_app;
