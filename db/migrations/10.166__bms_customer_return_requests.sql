-- Customer after-sale requests are evidence only. They never move money or inventory.
CREATE TABLE IF NOT EXISTS bms_customer_return_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  order_id UUID NOT NULL,
  purpose TEXT NOT NULL DEFAULT 'RETURN_REQUEST' CHECK (purpose='RETURN_REQUEST'),
  token_hash TEXT NOT NULL,
  issued_by UUID NOT NULL REFERENCES users(id),
  issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  UNIQUE (tenant_id, token_hash),
  FOREIGN KEY (tenant_id, order_id) REFERENCES bms_orders(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS bms_customer_return_tokens_order_idx
  ON bms_customer_return_tokens (tenant_id, order_id, issued_at DESC);

CREATE TABLE IF NOT EXISTS bms_customer_return_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  order_id UUID NOT NULL,
  location_id UUID NOT NULL,
  order_item_id BIGINT NOT NULL,
  customer_id UUID NOT NULL,
  requested_qty INTEGER NOT NULL CHECK (requested_qty > 0),
  reason TEXT NOT NULL CHECK (char_length(reason) BETWEEN 5 AND 1000),
  status TEXT NOT NULL DEFAULT 'REQUESTED' CHECK (status IN
    ('REQUESTED','NEEDS_INFO','APPROVED_FOR_PROCESSING','REJECTED','RETURN_RECORDED')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  idempotency_key TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  staff_note TEXT,
  reviewed_by UUID REFERENCES users(id),
  reviewed_at TIMESTAMPTZ,
  pos_return_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, idempotency_key),
  FOREIGN KEY (tenant_id, order_id) REFERENCES bms_orders(tenant_id, id),
  FOREIGN KEY (tenant_id, location_id) REFERENCES bms_locations(tenant_id, id),
  FOREIGN KEY (tenant_id, order_item_id) REFERENCES bms_order_items(tenant_id, id),
  FOREIGN KEY (tenant_id, pos_return_id) REFERENCES bms_pos_returns(tenant_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS bms_customer_return_requests_active_line_idx
  ON bms_customer_return_requests (tenant_id, order_item_id)
  WHERE status IN ('REQUESTED','NEEDS_INFO','APPROVED_FOR_PROCESSING');
CREATE INDEX IF NOT EXISTS bms_customer_return_requests_queue_idx
  ON bms_customer_return_requests (tenant_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS bms_customer_return_events (
  id BIGSERIAL PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  request_id UUID NOT NULL,
  status TEXT NOT NULL,
  actor TEXT NOT NULL,
  public_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, request_id) REFERENCES bms_customer_return_requests(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS bms_customer_return_events_request_idx
  ON bms_customer_return_events (tenant_id, request_id, id);

CREATE TABLE IF NOT EXISTS bms_customer_return_evidence (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  request_id UUID NOT NULL,
  mime_type TEXT NOT NULL CHECK (mime_type IN ('image/jpeg','image/png','image/webp')),
  bytes BYTEA NOT NULL CHECK (octet_length(bytes) BETWEEN 1 AND 2097152),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, request_id) REFERENCES bms_customer_return_requests(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS bms_customer_return_evidence_request_idx
  ON bms_customer_return_evidence (tenant_id, request_id);

DO $$ DECLARE table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['bms_customer_return_tokens','bms_customer_return_requests',
    'bms_customer_return_events','bms_customer_return_evidence'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', table_name||'_tenant_isolation', table_name);
    EXECUTE format('CREATE POLICY %I ON %I USING (tenant_id = NULLIF(current_setting(''bms.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''bms.tenant_id'', true), '''')::uuid)',
      table_name||'_tenant_isolation', table_name);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO bms_app', table_name);
  END LOOP;
END $$;
GRANT USAGE, SELECT ON SEQUENCE bms_customer_return_events_id_seq TO bms_app;
-- ROLLBACK: stop token issuance/public routes, preserve refund/stock history, then drop these evidence tables.
