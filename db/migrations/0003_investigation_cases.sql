-- LayerNet migration 0003: investigation cases and their append-only history.
--
-- Additive only. Mirrors InvestigationCaseSchema and CaseEventSchema in
-- lib/domain/contracts.ts.
--
-- investigation_cases holds the *current* state of a case (status, assignee,
-- disposition). It changes, but only together with a case_events row written
-- in the same transaction, so the history explains every state. case_events
-- is append-only (no update, no delete, no truncate). Links between a case and
-- its transactions are workspace-scoped through composite foreign keys, so a
-- case can never reference another workspace's transaction.
--
-- A case's disposition is the analyst's human judgement; it is the closest
-- thing LayerNet has to a fraud label. No score writes it.

CREATE TABLE investigation_cases (
  id                uuid PRIMARY KEY,
  workspace_id      uuid NOT NULL REFERENCES workspaces (id),
  title             text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  status            text NOT NULL CHECK (status IN ('open', 'in_review', 'escalated', 'closed')),
  assignee_user_id  uuid REFERENCES users (id),
  opened_by         uuid NOT NULL REFERENCES users (id),
  opened_at         timestamptz NOT NULL DEFAULT now(),
  closed_at         timestamptz,
  disposition       text CHECK (disposition IN ('confirmed_fraud', 'not_fraud', 'inconclusive')),
  UNIQUE (workspace_id, id),
  -- closedAt and disposition are present exactly when the case is closed.
  CHECK ((status = 'closed') = (closed_at IS NOT NULL)),
  CHECK ((status = 'closed') = (disposition IS NOT NULL)),
  CHECK (closed_at IS NULL OR closed_at >= opened_at)
);
CREATE INDEX investigation_cases_workspace_idx ON investigation_cases (workspace_id, opened_at DESC);

-- Current links. Unlinking deletes the link row; the history keeps a
-- transaction_unlinked event with a reason.
CREATE TABLE case_transactions (
  workspace_id    uuid NOT NULL,
  case_id         uuid NOT NULL,
  transaction_id  uuid NOT NULL,
  linked_at       timestamptz NOT NULL DEFAULT now(),
  link_seq        bigint GENERATED ALWAYS AS IDENTITY UNIQUE, -- keeps the order links were made
  PRIMARY KEY (case_id, transaction_id),
  FOREIGN KEY (workspace_id, case_id) REFERENCES investigation_cases (workspace_id, id),
  FOREIGN KEY (workspace_id, transaction_id) REFERENCES transaction_facts (workspace_id, id)
);
CREATE INDEX case_transactions_transaction_idx ON case_transactions (workspace_id, transaction_id);

CREATE TABLE case_events (
  id             uuid PRIMARY KEY,
  -- Total order of a case's history (several events can share one timestamp).
  seq            bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  workspace_id   uuid NOT NULL,
  case_id        uuid NOT NULL,
  actor_user_id  uuid NOT NULL REFERENCES users (id),
  type           text NOT NULL CHECK (type IN (
                   'case_opened', 'comment_added', 'assignee_changed', 'status_changed',
                   'transaction_linked', 'transaction_unlinked', 'case_closed', 'ai_assist_used')),
  occurred_at    timestamptz NOT NULL DEFAULT now(),
  -- The type-specific fields of CaseEventSchema (validated in the application).
  payload        jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  FOREIGN KEY (workspace_id, case_id) REFERENCES investigation_cases (workspace_id, id)
);
CREATE INDEX case_events_case_idx ON case_events (workspace_id, case_id, seq);

CREATE TRIGGER case_events_no_update BEFORE UPDATE ON case_events
  FOR EACH ROW EXECUTE FUNCTION layernet_reject_update();
CREATE TRIGGER case_events_audited_delete BEFORE DELETE ON case_events
  FOR EACH ROW EXECUTE FUNCTION layernet_require_audited_delete();
CREATE TRIGGER case_events_no_truncate BEFORE TRUNCATE ON case_events
  FOR EACH STATEMENT EXECUTE FUNCTION layernet_reject_delete();

-- Cases themselves are never deleted outside the audited deletion path.
CREATE TRIGGER investigation_cases_audited_delete BEFORE DELETE ON investigation_cases
  FOR EACH ROW EXECUTE FUNCTION layernet_require_audited_delete();
CREATE TRIGGER investigation_cases_no_truncate BEFORE TRUNCATE ON investigation_cases
  FOR EACH STATEMENT EXECUTE FUNCTION layernet_reject_delete();
CREATE TRIGGER case_transactions_no_truncate BEFORE TRUNCATE ON case_transactions
  FOR EACH STATEMENT EXECUTE FUNCTION layernet_reject_delete();
