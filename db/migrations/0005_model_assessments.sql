-- LayerNet migration 0005: model assessments become the only new assessments.
--
-- Additive only; no existing row is changed or re-validated.
--
--   * risk_assessments.explanation stores the structured, model-derived
--     evidence of a model assessment (exact Shapley values and history
--     occlusion effects; see lib/ml/explain.ts and ModelExplanationSchema).
--   * A model assessment must carry its explanation; rules assessments carry
--     none.
--   * New rules assessments are refused unless they are imported historical
--     scores (legacy_import). Rows recorded before this migration keep their
--     original rules scores: the constraints are NOT VALID, so PostgreSQL
--     checks every new row but never re-checks or rewrites existing ones.
--
-- The runtime role's table-level SELECT/INSERT grants (0004) cover the new
-- column; no grant change is needed.

ALTER TABLE risk_assessments
  ADD COLUMN explanation jsonb CHECK (explanation IS NULL OR jsonb_typeof(explanation) = 'object');

ALTER TABLE risk_assessments
  ADD CONSTRAINT risk_assessments_model_explained
  CHECK ((assessor_kind = 'model') = (explanation IS NOT NULL)) NOT VALID;

ALTER TABLE risk_assessments
  ADD CONSTRAINT risk_assessments_no_new_rules
  CHECK (assessor_kind <> 'rules' OR legacy_import) NOT VALID;
