-- LayerNet migration 0007: transactions uploaded from a CSV file.
--
-- Allows one more truthful provenance kind, 'csv-upload', next to the three
-- from migration 0001. It only widens a CHECK: no row, column, grant or other
-- constraint changes, and code from before this migration keeps working.
-- Apply it before deploying code that writes 'csv-upload'.

ALTER TABLE transaction_facts DROP CONSTRAINT transaction_facts_provenance_kind_check;
ALTER TABLE transaction_facts
  ADD CONSTRAINT transaction_facts_provenance_kind_check
  CHECK (provenance_kind IN ('manual-entry', 'api-ingest', 'legacy-local-import', 'csv-upload'));
