-- Vínculo exacto entre evoluciones clínicas y prestaciones de un presupuesto,
-- y unicidad de nombres activos del arancel por consultorio.

ALTER TABLE clinical_evolutions ADD COLUMN source_treatment_item_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_evolutions_source_item
  ON clinical_evolutions(workspace_id, source_treatment_plan_id, source_treatment_item_id)
  WHERE deleted_at IS NULL
    AND source_treatment_plan_id IS NOT NULL
    AND source_treatment_item_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_treatment_catalog_unique_name
  ON treatment_catalog(workspace_id, lower(trim(name)))
  WHERE deleted_at IS NULL;
