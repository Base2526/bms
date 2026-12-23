-- 10.178 Buffet costing: packages, cost plans, service rounds, kitchen log, stock evidence, POS heads.
--
-- Additive only. No existing table, column, constraint or row is changed.
-- What stays authoritative elsewhere:
--   * selling price  -> bms_products / packs / branch prices / windows / promotions
--   * stock and cost -> bms_stock_movements + bms_inventory_value_entries (existing writers)
--   * sales, returns -> bms_orders / bms_order_items / bms_pos_returns
-- These tables only link those rows to a buffet package and a service round.
--
-- Needs: 9.44 (restaurant checks), 9.52 (NON_STOCK), 10.60-10.62 (recipes), 10.67 (valuation).
-- Re-runnable: every statement is IF NOT EXISTS / DROP-then-CREATE / ON CONFLICT DO NOTHING.
BEGIN;

CREATE TABLE IF NOT EXISTS bms_buffet_packages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  code text NOT NULL CHECK (code ~ '^[A-Z0-9_-]{1,30}$'),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  name_en text CHECK (name_en IS NULL OR char_length(name_en) BETWEEN 1 AND 120),
  kind text NOT NULL CHECK (kind IN ('STANDARD','PREMIUM','WEEKEND','LUNCH','DINNER','SEAFOOD','HOTEL_BREAKFAST')),
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','ACTIVE','ARCHIVED')),
  current_version integer NOT NULL DEFAULT 1 CHECK (current_version > 0),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code)
);

-- Immutable edit history. `definition` is the normalized package content written by the service.
CREATE TABLE IF NOT EXISTS bms_buffet_package_versions (
  tenant_id uuid NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  package_id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  definition jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object'),
  change_note text CHECK (change_note IS NULL OR char_length(change_note) <= 300),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, package_id, version),
  FOREIGN KEY (tenant_id, package_id) REFERENCES bms_buffet_packages(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS bms_buffet_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  package_id uuid NOT NULL,
  location_id uuid,
  title text NOT NULL CHECK (char_length(title) BETWEEN 2 AND 120),
  current_version integer NOT NULL DEFAULT 1 CHECK (current_version > 0),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, package_id) REFERENCES bms_buffet_packages(tenant_id, id),
  FOREIGN KEY (tenant_id, location_id) REFERENCES bms_locations(tenant_id, id)
);

-- Inputs, resolved recipe costs and results as they were on the day the plan was saved.
CREATE TABLE IF NOT EXISTS bms_buffet_plan_versions (
  tenant_id uuid NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  plan_id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  package_version integer NOT NULL CHECK (package_version > 0),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  input_snapshot jsonb NOT NULL,
  result_snapshot jsonb NOT NULL,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, plan_id, version),
  FOREIGN KEY (tenant_id, plan_id) REFERENCES bms_buffet_plans(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS bms_buffet_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  location_id uuid NOT NULL,
  service_date date NOT NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 80),
  planned_guests integer CHECK (planned_guests IS NULL OR planned_guests BETWEEN 1 AND 100000),
  plan_id uuid,
  plan_version integer,
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','CLOSED','FINALIZED','VOID')),
  version integer NOT NULL DEFAULT 1,
  opened_by uuid NOT NULL REFERENCES users(id),
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_by uuid REFERENCES users(id),
  closed_at timestamptz,
  finalized_by uuid REFERENCES users(id),
  finalized_at timestamptz,
  void_reason text CHECK (void_reason IS NULL OR char_length(void_reason) BETWEEN 3 AND 300),
  voided_by uuid REFERENCES users(id),
  voided_at timestamptz,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, location_id) REFERENCES bms_locations(tenant_id, id),
  FOREIGN KEY (tenant_id, plan_id, plan_version) REFERENCES bms_buffet_plan_versions(tenant_id, plan_id, version),
  CHECK ((plan_id IS NULL) = (plan_version IS NULL)),
  CHECK (status NOT IN ('CLOSED','FINALIZED') OR closed_at IS NOT NULL),
  CHECK (status <> 'FINALIZED' OR finalized_at IS NOT NULL),
  CHECK (status <> 'VOID' OR (voided_at IS NOT NULL AND void_reason IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS bms_buffet_runs_live_title
  ON bms_buffet_runs (tenant_id, location_id, service_date, lower(title)) WHERE status <> 'VOID';
CREATE INDEX IF NOT EXISTS bms_buffet_runs_period
  ON bms_buffet_runs (tenant_id, service_date, location_id);

CREATE TABLE IF NOT EXISTS bms_buffet_run_packages (
  tenant_id uuid NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  run_id uuid NOT NULL,
  package_id uuid NOT NULL,
  package_version integer NOT NULL,
  PRIMARY KEY (tenant_id, run_id, package_id),
  FOREIGN KEY (tenant_id, run_id) REFERENCES bms_buffet_runs(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, package_id, package_version)
    REFERENCES bms_buffet_package_versions(tenant_id, package_id, version)
);

-- Physical stock evidence of one round. movement_id is unique across the shop, so one movement can
-- never be counted in two rounds or twice in the same round.
CREATE TABLE IF NOT EXISTS bms_buffet_stock_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  run_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('ISSUE','RETURN','WASTE')),
  section text NOT NULL CHECK (section IN ('FOOD','BEVERAGE')),
  movement_id bigint NOT NULL,
  source_link_id uuid,
  product_sku text NOT NULL,
  product_name text NOT NULL,
  size text NOT NULL,
  base_unit text NOT NULL,
  qty integer NOT NULL CHECK (qty > 0),
  lots jsonb NOT NULL DEFAULT '[]'::jsonb,
  wastage_id uuid,
  production_id uuid,
  recipe_id uuid,
  recipe_version integer,
  is_refill boolean NOT NULL DEFAULT false,
  reason text CHECK (reason IS NULL OR char_length(reason) BETWEEN 1 AND 300),
  note text CHECK (note IS NULL OR char_length(note) <= 500),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, movement_id),
  FOREIGN KEY (tenant_id, run_id) REFERENCES bms_buffet_runs(tenant_id, id),
  FOREIGN KEY (tenant_id, source_link_id) REFERENCES bms_buffet_stock_links(tenant_id, id),
  FOREIGN KEY (tenant_id, production_id) REFERENCES bms_operation_production(tenant_id, id),
  CHECK ((kind = 'RETURN') = (source_link_id IS NOT NULL)),
  CHECK (kind <> 'WASTE' OR reason IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS bms_buffet_stock_links_run ON bms_buffet_stock_links (tenant_id, run_id, created_at, id);
CREATE INDEX IF NOT EXISTS bms_buffet_stock_links_source ON bms_buffet_stock_links (tenant_id, source_link_id)
  WHERE source_link_id IS NOT NULL;

-- Kitchen log. Reports only: nothing here moves stock. A correction voids a row and points to its replacement.
CREATE TABLE IF NOT EXISTS bms_buffet_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  run_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('PREPARED','SERVED','REFILL','LEFTOVER','WASTE','GUESTS')),
  item_name text NOT NULL CHECK (char_length(item_name) BETWEEN 1 AND 160),
  recipe_id uuid,
  recipe_version integer,
  stock_link_id uuid,
  tier_kind text CHECK (tier_kind IS NULL OR tier_kind IN ('ADULT','CHILD','SENIOR','OTHER')),
  qty numeric(14,3) NOT NULL CHECK (qty > 0),
  unit text NOT NULL CHECK (char_length(unit) BETWEEN 1 AND 30),
  -- Recipe catalog estimate per unit when the row was recorded. Never added to actual cost.
  estimated_unit_cost numeric(20,6) CHECK (estimated_unit_cost IS NULL OR estimated_unit_cost >= 0),
  occurred_at timestamptz NOT NULL,
  reason text CHECK (reason IS NULL OR char_length(reason) BETWEEN 1 AND 300),
  note text CHECK (note IS NULL OR char_length(note) <= 500),
  replaces_id uuid,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','VOID')),
  void_reason text CHECK (void_reason IS NULL OR char_length(void_reason) BETWEEN 3 AND 300),
  voided_by uuid REFERENCES users(id),
  voided_at timestamptz,
  recorded_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, run_id) REFERENCES bms_buffet_runs(tenant_id, id),
  FOREIGN KEY (tenant_id, stock_link_id) REFERENCES bms_buffet_stock_links(tenant_id, id),
  FOREIGN KEY (tenant_id, replaces_id) REFERENCES bms_buffet_entries(tenant_id, id),
  CHECK (kind <> 'WASTE' OR reason IS NOT NULL),
  CHECK ((kind = 'GUESTS') = (tier_kind IS NOT NULL)),
  CHECK (kind <> 'GUESTS' OR (qty = trunc(qty) AND note IS NOT NULL)),
  CHECK (stock_link_id IS NULL OR (kind IN ('LEFTOVER','WASTE') AND qty = trunc(qty))),
  CHECK (status <> 'VOID' OR (void_reason IS NOT NULL AND voided_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS bms_buffet_entries_run ON bms_buffet_entries (tenant_id, run_id, occurred_at, id);

-- One row per buffet line on a restaurant bill. Follows the check item through split/merge/move, so the
-- paid order line (bms_order_items.restaurant_check_item_id) can be reported by package without guessing.
CREATE TABLE IF NOT EXISTS bms_buffet_admissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  location_id uuid NOT NULL,
  check_item_id uuid NOT NULL,
  package_id uuid NOT NULL,
  package_version integer NOT NULL,
  run_id uuid,
  line_kind text NOT NULL CHECK (line_kind IN ('HEAD','SURCHARGE')),
  tier_code text,
  tier_kind text CHECK (tier_kind IS NULL OR tier_kind IN ('ADULT','CHILD','SENIOR','OTHER')),
  cost_weight_bps integer NOT NULL DEFAULT 10000 CHECK (cost_weight_bps BETWEEN 0 AND 100000),
  label text NOT NULL,
  qty integer NOT NULL CHECK (qty > 0),
  unit_price numeric(12,2) NOT NULL CHECK (unit_price >= 0),
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, check_item_id),
  FOREIGN KEY (tenant_id, location_id) REFERENCES bms_locations(tenant_id, id),
  FOREIGN KEY (tenant_id, check_item_id) REFERENCES bms_restaurant_check_items(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, package_id, package_version)
    REFERENCES bms_buffet_package_versions(tenant_id, package_id, version),
  FOREIGN KEY (tenant_id, run_id) REFERENCES bms_buffet_runs(tenant_id, id),
  CHECK ((line_kind = 'HEAD') = (tier_code IS NOT NULL AND tier_kind IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS bms_buffet_admissions_run ON bms_buffet_admissions (tenant_id, run_id) WHERE run_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS bms_buffet_admissions_day ON bms_buffet_admissions (tenant_id, created_at);

-- Retry evidence for every buffet command, including the POS one.
CREATE TABLE IF NOT EXISTS bms_buffet_requests (
  tenant_id uuid NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  request_key uuid NOT NULL,
  action text NOT NULL,
  payload_hash text NOT NULL CHECK (payload_hash ~ '^[a-f0-9]{64}$'),
  result jsonb NOT NULL,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, request_key)
);

DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['bms_buffet_packages','bms_buffet_package_versions','bms_buffet_plans',
    'bms_buffet_plan_versions','bms_buffet_runs','bms_buffet_run_packages','bms_buffet_stock_links',
    'bms_buffet_entries','bms_buffet_admissions','bms_buffet_requests'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = NULLIF(current_setting(''bms.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''bms.tenant_id'', true), '''')::uuid)', t);
    EXECUTE format('GRANT SELECT, INSERT ON %I TO bms_app', t);
    EXECUTE format('REVOKE UPDATE, DELETE ON %I FROM bms_app', t);
  END LOOP;
END $$;
-- Mutable state only. Versions, stock links, admissions and requests are append-only.
GRANT UPDATE (name, name_en, kind, status, current_version, updated_at) ON bms_buffet_packages TO bms_app;
GRANT UPDATE (title, current_version, updated_at) ON bms_buffet_plans TO bms_app;
GRANT UPDATE (status, version, closed_by, closed_at, finalized_by, finalized_at, void_reason, voided_by, voided_at)
  ON bms_buffet_runs TO bms_app;
GRANT UPDATE (status, void_reason, voided_by, voided_at) ON bms_buffet_entries TO bms_app;

-- Administrator is a code-level super role. Other roles are granted per shop on /admin/permissions.
INSERT INTO bms_role_permissions (tenant_id, role_id, permission)
SELECT t.id, r.id, p.permission
FROM bms_tenants t CROSS JOIN roles r
CROSS JOIN (VALUES ('buffet.view'), ('buffet.manage'), ('buffet.record')) AS p(permission)
WHERE r.name = 'Manager'
ON CONFLICT (tenant_id, role_id, permission) DO NOTHING;

COMMENT ON TABLE bms_buffet_stock_links IS
  'Actual buffet cost = value entries of ISSUE movements - RETURN + WASTE. Production is provenance only and is never added again.';
COMMENT ON TABLE bms_buffet_entries IS
  'Kitchen report rows. LEFTOVER and WASTE here never create sellable stock and never add cost.';

COMMIT;
-- VERIFY (read-only):
--   SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname LIKE 'bms_buffet_%' AND relkind = 'r';
--   SELECT permission, count(*) FROM bms_role_permissions WHERE permission LIKE 'buffet.%' GROUP BY permission;
-- ROLLBACK: deploy the previous web build first (the POS package picker and /admin/buffet read these tables).
--   Stock movements, value entries, bills and prices already written stay valid without these tables. Back up the
--   bms_buffet_* tables, then DROP them in reverse order and DELETE permissions LIKE 'buffet.%'.
