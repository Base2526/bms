-- Exact, tenant-bound source evidence for operational Action Center items.
-- ROLLBACK: disable the source-item application code before dropping this table;
-- retain action/audit history. This migration does not move money or stock.
CREATE UNIQUE INDEX IF NOT EXISTS bms_actions_tenant_id_id_unique
  ON bms_actions (tenant_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS bms_locations_tenant_id_id_unique
  ON bms_locations (tenant_id, id);

CREATE TABLE IF NOT EXISTS bms_action_source_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  action_id UUID NOT NULL,
  source_type TEXT NOT NULL CONSTRAINT bms_action_source_items_source_type_check
    CHECK (source_type IN ('PAYMENT_SLIP','PACKING_ORDER')),
  source_id UUID NOT NULL,
  location_id UUID NOT NULL,
  source_state TEXT NOT NULL,
  resolution_state TEXT NOT NULL DEFAULT 'OPEN'
    CHECK (resolution_state IN ('OPEN','RESOLVED','UNKNOWN')),
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  verified_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ,
  UNIQUE (tenant_id, source_type, source_id),
  UNIQUE (tenant_id, action_id),
  FOREIGN KEY (tenant_id, action_id) REFERENCES bms_actions(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, location_id) REFERENCES bms_locations(tenant_id, id)
);

CREATE INDEX IF NOT EXISTS bms_action_source_items_open_idx
  ON bms_action_source_items (tenant_id, resolution_state, source_type, last_seen_at DESC);

ALTER TABLE bms_action_source_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE bms_action_source_items FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS bms_action_source_items_tenant_isolation ON bms_action_source_items;
CREATE POLICY bms_action_source_items_tenant_isolation ON bms_action_source_items
  USING (tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE ON bms_action_source_items TO bms_app;
