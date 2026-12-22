-- Assisted food_beverage TAKEAWAY kiosk. Separate from restaurant checks and KDS.
-- A public URL submits proposals only; the existing POS sale service owns money and stock.
CREATE TABLE IF NOT EXISTS bms_retail_kiosks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  location_id UUID NOT NULL,
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, location_id, id),
  FOREIGN KEY (tenant_id, location_id) REFERENCES bms_locations(tenant_id, id) ON DELETE CASCADE,
  CHECK ((active AND revoked_at IS NULL) OR (NOT active AND revoked_at IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_bms_retail_kiosks_active_branch
  ON bms_retail_kiosks (tenant_id, location_id) WHERE active;

-- Explicit branch opt-in; RETAIL_POS alone never publishes a product to the guest.
CREATE TABLE IF NOT EXISTS bms_retail_kiosk_products (
  tenant_id UUID NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  location_id UUID NOT NULL,
  product_sku TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, location_id, product_sku),
  FOREIGN KEY (tenant_id, location_id) REFERENCES bms_locations(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, product_sku) REFERENCES bms_products(tenant_id, sku) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS bms_retail_kiosk_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  location_id UUID NOT NULL,
  kiosk_id UUID NOT NULL,
  idempotency_key TEXT NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 120),
  items JSONB NOT NULL CHECK (jsonb_typeof(items) = 'array' AND jsonb_array_length(items) BETWEEN 1 AND 20),
  estimate_amount NUMERIC(14,2) NOT NULL CHECK (estimate_amount >= 0),
  quote_fingerprint TEXT NOT NULL CHECK (length(quote_fingerprint) = 64),
  accepted_amount NUMERIC(14,2) CHECK (accepted_amount IS NULL OR accepted_amount >= 0),
  accepted_fingerprint TEXT CHECK (accepted_fingerprint IS NULL OR length(accepted_fingerprint) = 64),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACCEPTED','REJECTED','EXPIRED','SOLD')),
  rejection_reason TEXT CHECK (rejection_reason IS NULL OR length(btrim(rejection_reason)) BETWEEN 1 AND 300),
  reviewed_by UUID REFERENCES users(id),
  reviewed_at TIMESTAMPTZ,
  order_id UUID,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, kiosk_id, idempotency_key),
  UNIQUE (tenant_id, order_id),
  FOREIGN KEY (tenant_id, location_id, kiosk_id)
    REFERENCES bms_retail_kiosks(tenant_id, location_id, id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES bms_orders(tenant_id, id),
  CHECK (
    (status IN ('PENDING','EXPIRED') AND reviewed_by IS NULL AND reviewed_at IS NULL AND order_id IS NULL AND rejection_reason IS NULL AND accepted_amount IS NULL AND accepted_fingerprint IS NULL)
    OR (status = 'REJECTED' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND order_id IS NULL AND rejection_reason IS NOT NULL AND accepted_amount IS NULL AND accepted_fingerprint IS NULL)
    OR (status = 'ACCEPTED' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND order_id IS NULL AND rejection_reason IS NULL AND accepted_amount IS NOT NULL AND accepted_fingerprint IS NOT NULL)
    OR (status = 'SOLD' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND order_id IS NOT NULL AND rejection_reason IS NULL AND accepted_amount IS NOT NULL AND accepted_fingerprint IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS idx_bms_retail_kiosk_inbox
  ON bms_retail_kiosk_submissions(tenant_id, location_id, status, submitted_at DESC);

-- Native maintenance identity is separate from POS and restaurant Kiosk credentials.
CREATE TABLE IF NOT EXISTS bms_retail_kiosk_devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  location_id UUID NOT NULL,
  label TEXT NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 80),
  credential_hash TEXT NOT NULL UNIQUE CHECK (length(credential_hash) = 64),
  pin_hash TEXT,
  pin_set_at TIMESTAMPTZ,
  pin_revision UUID NOT NULL DEFAULT gen_random_uuid(),
  pin_failures INTEGER NOT NULL DEFAULT 0 CHECK (pin_failures >= 0),
  pin_locked_until TIMESTAMPTZ,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, location_id) REFERENCES bms_locations(tenant_id, id) ON DELETE CASCADE,
  CHECK ((active AND revoked_at IS NULL) OR (NOT active AND revoked_at IS NOT NULL)),
  CHECK ((pin_hash IS NULL) = (pin_set_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_bms_retail_kiosk_devices_active_branch
  ON bms_retail_kiosk_devices (tenant_id, location_id) WHERE active;

DO $$ DECLARE t TEXT; BEGIN
  FOREACH t IN ARRAY ARRAY[
    'bms_retail_kiosks','bms_retail_kiosk_products','bms_retail_kiosk_submissions','bms_retail_kiosk_devices'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO bms_app', t);
  END LOOP;
END $$;
DROP POLICY IF EXISTS bms_retail_kiosks_tenant ON bms_retail_kiosks;
CREATE POLICY bms_retail_kiosks_tenant ON bms_retail_kiosks
  USING (tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid
    OR (active AND token_hash = NULLIF(current_setting('bms.retail_kiosk_token_hash', true), '')))
  WITH CHECK (tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid);
DROP POLICY IF EXISTS bms_retail_kiosk_devices_tenant ON bms_retail_kiosk_devices;
CREATE POLICY bms_retail_kiosk_devices_tenant ON bms_retail_kiosk_devices
  USING (tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid
    OR (active AND credential_hash = NULLIF(current_setting('bms.retail_kiosk_device_hash', true), '')))
  WITH CHECK (tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid);
DO $$ DECLARE t TEXT; BEGIN
  FOREACH t IN ARRAY ARRAY['bms_retail_kiosk_products','bms_retail_kiosk_submissions'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_tenant', t);
    EXECUTE format($p$CREATE POLICY %I ON %I
      USING (tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid)$p$,
      t || '_tenant', t);
  END LOOP;
END $$;

SELECT public.create_revision_trigger('bms_retail_kiosks');
SELECT public.create_revision_trigger('bms_retail_kiosk_products');
SELECT public.create_revision_trigger('bms_retail_kiosk_submissions');
SELECT public.create_revision_trigger('bms_retail_kiosk_devices');
-- The shared revision helper's default COALESCE policy is permissive when the
-- tenant GUC is unset. Replace it for every new revision table before use.
DO $$ DECLARE t TEXT; BEGIN
  FOREACH t IN ARRAY ARRAY[
    'bms_retail_kiosks_revisions','bms_retail_kiosk_products_revisions',
    'bms_retail_kiosk_submissions_revisions','bms_retail_kiosk_devices_revisions'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_tenant_isolation', t);
    EXECUTE format($p$CREATE POLICY %I ON %I
      USING (tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid)$p$,
      t || '_tenant_isolation', t);
  END LOOP;
END $$;
-- The generic snapshot contains credential/PIN hashes; replace only this trigger.
CREATE OR REPLACE FUNCTION public.bms_retail_kiosk_device_safe_revision() RETURNS trigger
LANGUAGE plpgsql AS $$ BEGIN
  INSERT INTO bms_retail_kiosk_devices_revisions(tenant_id, editor_id, revision_id, snapshot)
  VALUES (OLD.tenant_id, NULLIF(current_setting('app.editor_id', true), '')::uuid,
    NULLIF(current_setting('app.revision_id', true), '')::uuid,
    to_jsonb(OLD) - 'credential_hash' - 'pin_hash');
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS bms_retail_kiosk_devices_rev_trg ON bms_retail_kiosk_devices;
CREATE TRIGGER bms_retail_kiosk_devices_rev_trg BEFORE UPDATE ON bms_retail_kiosk_devices
  FOR EACH ROW EXECUTE FUNCTION public.bms_retail_kiosk_device_safe_revision();
COMMENT ON TABLE bms_retail_kiosk_submissions IS
  'Staff-reviewed food_beverage TAKEAWAY proposals. No order, stock, cash, drawer or receipt on submission.';
INSERT INTO bms_role_permissions(tenant_id, role_id, permission)
SELECT t.id, r.id, 'retail.kiosk.manage'
  FROM bms_tenants t CROSS JOIN roles r
 WHERE r.name='Manager'
ON CONFLICT DO NOTHING;
-- ROLLBACK: disable retail Kiosk routes and revoke devices first. Retain sold proposal/order
-- evidence; do not drop these tables while financial attribution may reference them.
