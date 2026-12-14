-- Reviewed, short-lived purchase suggestions. A preview is not a purchase order or stock receipt.
CREATE TABLE IF NOT EXISTS bms_purchase_suggestion_previews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  actor_id UUID NOT NULL REFERENCES users(id),
  location_id UUID NOT NULL,
  supplier_id UUID NOT NULL,
  items JSONB NOT NULL CHECK (jsonb_typeof(items) = 'array'),
  evidence_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PREVIEW' CHECK (status IN ('PREVIEW','CONFIRMED')),
  po_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '10 minutes'),
  FOREIGN KEY (tenant_id, location_id) REFERENCES bms_locations(tenant_id, id),
  FOREIGN KEY (tenant_id, supplier_id) REFERENCES bms_suppliers(tenant_id, id),
  FOREIGN KEY (tenant_id, po_id) REFERENCES bms_purchase_orders(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS bms_purchase_suggestion_previews_actor_idx
  ON bms_purchase_suggestion_previews (tenant_id, actor_id, created_at DESC);
ALTER TABLE bms_purchase_suggestion_previews ENABLE ROW LEVEL SECURITY;
ALTER TABLE bms_purchase_suggestion_previews FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS bms_purchase_suggestion_previews_tenant_isolation ON bms_purchase_suggestion_previews;
CREATE POLICY bms_purchase_suggestion_previews_tenant_isolation ON bms_purchase_suggestion_previews
  USING (tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE ON bms_purchase_suggestion_previews TO bms_app;
-- ROLLBACK: stop preview/confirm traffic, preserve issued PO/audit history, then drop the preview table.
