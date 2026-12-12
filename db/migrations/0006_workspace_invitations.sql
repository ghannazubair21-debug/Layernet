-- LayerNet migration 0006: workspace invitations and member management
-- (Milestone B, DR-01; docs/MILESTONE_B_PLAN_v1.md §3; planned there as
-- "migration 0005" before that number was used by the model assessments).
--
-- Additive only; no existing row is changed.
--
--   * workspace_invitations: single-use invitation links. Only the SHA-256 of
--     the token is stored; the token itself is shown once and never stored,
--     logged or audited. A row ends when it is used, revoked or expired, and
--     is pruned 30 days after it ended (lib/server/db/members.ts).
--   * Once an invitation has been used or revoked, its row can no longer
--     change (trigger below), so the record of who used or revoked it is kept
--     until the row is pruned.
--   * The runtime role may delete memberships (member removal and leaving;
--     each removal writes a member.revoked audit event).
--   * Two new audit actions: member.invited, member.invitation-revoked.

CREATE TABLE workspace_invitations (
  id            uuid PRIMARY KEY,
  workspace_id  uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  role          text NOT NULL CHECK (role IN ('viewer', 'analyst', 'lead', 'admin')),
  token_sha256  char(64) NOT NULL UNIQUE CHECK (token_sha256 ~ '^[0-9a-f]{64}$'),
  created_by    uuid NOT NULL REFERENCES users (id),
  created_at    timestamptz NOT NULL,
  expires_at    timestamptz NOT NULL,
  used_by       uuid REFERENCES users (id),
  used_at       timestamptz,
  revoked_by    uuid REFERENCES users (id),
  revoked_at    timestamptz,
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '14 days'),
  CHECK ((used_by IS NULL) = (used_at IS NULL)),
  CHECK ((revoked_by IS NULL) = (revoked_at IS NULL)),
  CHECK (used_at IS NULL OR revoked_at IS NULL),
  CHECK (used_at IS NULL OR used_at >= created_at),
  CHECK (revoked_at IS NULL OR revoked_at >= created_at)
);
CREATE INDEX workspace_invitations_workspace_idx ON workspace_invitations (workspace_id, created_at DESC);

-- An ended invitation (used or revoked) is final.
CREATE FUNCTION layernet_invitation_final() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.used_at IS NOT NULL OR OLD.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'layernet: an invitation that was used or revoked cannot change'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER workspace_invitations_final BEFORE UPDATE ON workspace_invitations
  FOR EACH ROW EXECUTE FUNCTION layernet_invitation_final();

-- Audit actions: add member.invited and member.invitation-revoked.
ALTER TABLE audit_events DROP CONSTRAINT audit_events_action_check;
ALTER TABLE audit_events ADD CONSTRAINT audit_events_action_check CHECK (action IN (
  'data.imported', 'data.exported', 'data.deleted',
  'member.granted', 'member.revoked', 'member.invited', 'member.invitation-revoked',
  'session.started', 'session.ended'));

-- Runtime role (see 0004).
GRANT SELECT, INSERT, DELETE ON workspace_invitations TO layernet_app;  -- DELETE: pruning ended rows
GRANT UPDATE (used_by, used_at, revoked_by, revoked_at) ON workspace_invitations TO layernet_app;
GRANT DELETE ON memberships TO layernet_app;                            -- removal and leaving (audited)
