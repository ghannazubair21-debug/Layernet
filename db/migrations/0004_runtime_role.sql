-- LayerNet migration 0004: least-privilege runtime role.
--
-- Additive only. Creates the NOLOGIN group role `layernet_app` holding exactly
-- the table privileges the running application needs. The application's login
-- role (created separately by the owner, see docs/architecture/DATABASE.md
-- "Runtime role") is a member of it and owns nothing.
--
-- Because the runtime role owns no table it cannot ALTER TABLE ... DISABLE
-- TRIGGER, drop or alter tables, or TRUNCATE (not granted). The append-only
-- triggers therefore bind the application, not just well-behaved code.
-- Migrations keep running as the owner role (DATABASE_URL_UNPOOLED).
--
-- Every table created by a later migration must add its own GRANTs here-style;
-- lib/server/db/__tests__/runtimeRole.test.ts fails if a table has none.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'layernet_app') THEN
    CREATE ROLE layernet_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO layernet_app;

-- Tenancy and identity.
GRANT SELECT, INSERT ON workspaces TO layernet_app;
GRANT SELECT, INSERT ON users TO layernet_app;
GRANT UPDATE (display_name) ON users TO layernet_app;              -- profile refresh on sign-in
GRANT SELECT, INSERT ON memberships TO layernet_app;
GRANT UPDATE (role, granted_at, granted_by) ON memberships TO layernet_app; -- role change (audited)

-- Append-only records: read and add, nothing else.
GRANT SELECT, INSERT ON transaction_facts TO layernet_app;
GRANT SELECT, INSERT ON risk_assessments TO layernet_app;
GRANT SELECT, INSERT ON audit_events TO layernet_app;
GRANT SELECT, INSERT ON case_events TO layernet_app;

-- Case workflow: current state changes only in these columns.
GRANT SELECT, INSERT ON investigation_cases TO layernet_app;
GRANT UPDATE (status, assignee_user_id, closed_at, disposition) ON investigation_cases TO layernet_app;
GRANT SELECT, INSERT, DELETE ON case_transactions TO layernet_app;  -- unlink (history keeps the event)

-- Operational counters (migration 0002): mutable and pruned by design.
GRANT SELECT, INSERT, UPDATE, DELETE ON rate_limit_counters TO layernet_app;
GRANT SELECT, INSERT, DELETE ON resource_leases TO layernet_app;
