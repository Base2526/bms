-- 10.177 Stock-first onboarding: products without a selling price yet, opening stock
-- documents, and an opt-in list of the modules a shop wants to see.
--
-- Additive only. No existing product, balance, movement, permission or module changes:
--   * every existing product keeps selling_price_unset = FALSE;
--   * a shop without a row in bms_business_module_settings keeps the full menu it has today.
-- Safe to run again.

-- "No selling price yet" is not the same fact as "sells for 0". The marker only means
-- something while price is still 0, so any existing writer that stores a real price ends it
-- without having to know this column exists. It grants nothing: publishing with a sales
-- surface still needs an effective price above 0 (getProductReadinessInTx).
ALTER TABLE bms_products
  ADD COLUMN IF NOT EXISTS selling_price_unset BOOLEAN NOT NULL DEFAULT FALSE;
COMMENT ON COLUMN bms_products.selling_price_unset IS
  'TRUE with price = 0 means the shop has not set a selling price. Ignored once price > 0.';

-- Presentation preference, never authorization and never a kill switch. A module that already
-- holds data stays visible whatever this row says (lib/bms/businessModules.ts).
CREATE TABLE IF NOT EXISTS bms_business_module_settings (
  tenant_id UUID PRIMARY KEY REFERENCES bms_tenants(id) ON DELETE CASCADE,
  modules TEXT[] NOT NULL DEFAULT '{}',
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT bms_business_module_settings_known CHECK (
    modules <@ ARRAY['PROCUREMENT','INSIGHTS','POS','ORDERS','CRM','PRODUCTION']::text[]
  )
);

-- One posted document per go-live batch. Append-only evidence: a wrong figure is corrected
-- with a stock count, never by editing or deleting the opening.
CREATE TABLE IF NOT EXISTS bms_opening_stock_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  opening_no TEXT NOT NULL,
  location_id UUID NOT NULL,
  cutoff_date DATE NOT NULL,
  evidence TEXT NOT NULL CHECK (char_length(evidence) BETWEEN 3 AND 500),
  created_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, opening_no),
  FOREIGN KEY (tenant_id, location_id) REFERENCES bms_locations(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS bms_opening_stock_documents_recent_idx
  ON bms_opening_stock_documents (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS bms_opening_stock_lines (
  id BIGSERIAL PRIMARY KEY,
  tenant_id UUID NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  document_id UUID NOT NULL,
  location_id UUID NOT NULL,
  product_sku TEXT NOT NULL,
  size TEXT NOT NULL,
  base_unit TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  lot_no TEXT CHECK (lot_no IS NULL OR char_length(lot_no) BETWEEN 1 AND 120),
  expiry_date DATE,
  movement_id BIGINT NOT NULL REFERENCES bms_stock_movements(id),
  CHECK (expiry_date IS NULL OR lot_no IS NOT NULL),
  UNIQUE (tenant_id, movement_id),
  FOREIGN KEY (tenant_id, document_id) REFERENCES bms_opening_stock_documents(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, product_sku) REFERENCES bms_products(tenant_id, sku)
);
-- Two people importing the same sheet at once cannot both open the same variant.
CREATE UNIQUE INDEX IF NOT EXISTS bms_opening_stock_lines_once
  ON bms_opening_stock_lines (tenant_id, location_id, product_sku, size, COALESCE(lot_no, ''));
CREATE INDEX IF NOT EXISTS bms_opening_stock_lines_document_idx
  ON bms_opening_stock_lines (tenant_id, document_id);

DO $$ DECLARE t TEXT; BEGIN
  FOREACH t IN ARRAY ARRAY['bms_business_module_settings', 'bms_opening_stock_documents', 'bms_opening_stock_lines'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_tenant_isolation', t);
    EXECUTE format(
      'CREATE POLICY %I ON %I USING (tenant_id = NULLIF(current_setting(''bms.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''bms.tenant_id'', true), '''')::uuid)',
      t || '_tenant_isolation', t
    );
    EXECUTE format('REVOKE ALL ON %I FROM bms_app', t);
    EXECUTE format('GRANT SELECT, INSERT ON %I TO bms_app', t);
  END LOOP;
END $$;
GRANT UPDATE (modules, updated_by, updated_at) ON bms_business_module_settings TO bms_app;
GRANT DELETE ON bms_business_module_settings TO bms_app;
GRANT USAGE, SELECT ON SEQUENCE bms_opening_stock_lines_id_seq TO bms_app;

-- ROLLBACK: go back to the previous application build first. Keep the opening documents and
-- their movements; they are stock history. bms_business_module_settings can be emptied to give
-- every shop the full menu again. Leave selling_price_unset in place: the old build ignores it.
