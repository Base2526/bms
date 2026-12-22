-- Versioned restaurant opening plans are planning evidence only. They never post to
-- expenses, payments, inventory, tax or accounting ledgers.
ALTER TABLE bms_store_profile
  ADD COLUMN IF NOT EXISTS storefront_theme_color TEXT;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid = 'bms_store_profile'::regclass AND conname = 'bms_store_profile_storefront_theme_color_check') THEN
    ALTER TABLE bms_store_profile ADD CONSTRAINT bms_store_profile_storefront_theme_color_check
      CHECK (storefront_theme_color IS NULL OR storefront_theme_color ~ '^#[0-9A-Fa-f]{6}$');
  END IF;
END $$;

-- Campaign metadata is a plan: budget is not an expense, and additional planned
-- channels do not create provider calls. Existing delivery remains LINE-only.
ALTER TABLE bms_retention_campaigns
  ADD COLUMN IF NOT EXISTS planned_budget_minor NUMERIC(20,0),
  ADD COLUMN IF NOT EXISTS scheduled_start_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS scheduled_end_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS target_segments TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS target_membership_tier_ids UUID[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS linked_coupon_id UUID,
  ADD COLUMN IF NOT EXISTS linked_promotion_ids BIGINT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS planned_channels TEXT[] NOT NULL DEFAULT ARRAY['LINE']::TEXT[];

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
    WHERE conrelid = 'bms_retention_campaigns'::regclass AND conname = 'bms_retention_campaigns_planning_check') THEN
    ALTER TABLE bms_retention_campaigns ADD CONSTRAINT bms_retention_campaigns_planning_check CHECK (
      (planned_budget_minor IS NULL OR planned_budget_minor >= 0)
      AND (scheduled_start_at IS NULL OR scheduled_end_at IS NULL OR scheduled_end_at > scheduled_start_at)
      AND cardinality(target_segments) <= 20
      AND cardinality(target_membership_tier_ids) <= 20
      AND cardinality(linked_promotion_ids) <= 50
      AND cardinality(planned_channels) BETWEEN 1 AND 3
      AND planned_channels <@ ARRAY['LINE','IN_STORE','PUBLIC_STOREFRONT']::TEXT[]
    );
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS bms_restaurant_launch_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  location_id UUID,
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 3 AND 120),
  archived_at TIMESTAMPTZ,
  created_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, location_id) REFERENCES bms_locations(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS bms_restaurant_launch_plans_tenant_updated_idx
  ON bms_restaurant_launch_plans (tenant_id, updated_at DESC, id);

CREATE TABLE IF NOT EXISTS bms_restaurant_launch_scenarios (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  plan_id UUID NOT NULL,
  title TEXT NOT NULL CHECK (char_length(title) BETWEEN 2 AND 80),
  current_version INTEGER NOT NULL DEFAULT 0 CHECK (current_version >= 0),
  archived_at TIMESTAMPTZ,
  created_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, plan_id) REFERENCES bms_restaurant_launch_plans(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS bms_restaurant_launch_scenarios_plan_idx
  ON bms_restaurant_launch_scenarios (tenant_id, plan_id, updated_at DESC, id);

CREATE TABLE IF NOT EXISTS bms_restaurant_launch_scenario_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  scenario_id UUID NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  input_snapshot JSONB NOT NULL CHECK (jsonb_typeof(input_snapshot) = 'object'),
  projection_snapshot JSONB NOT NULL CHECK (jsonb_typeof(projection_snapshot) = 'object'),
  created_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, scenario_id, version),
  FOREIGN KEY (tenant_id, scenario_id) REFERENCES bms_restaurant_launch_scenarios(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS bms_restaurant_launch_scenario_versions_history_idx
  ON bms_restaurant_launch_scenario_versions (tenant_id, scenario_id, version DESC);

CREATE TABLE IF NOT EXISTS bms_restaurant_launch_requests (
  tenant_id UUID NOT NULL REFERENCES bms_tenants(id) ON DELETE CASCADE,
  request_id UUID NOT NULL,
  payload_hash TEXT NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  plan_id UUID NOT NULL,
  scenario_id UUID NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, request_id),
  FOREIGN KEY (tenant_id, plan_id) REFERENCES bms_restaurant_launch_plans(tenant_id, id),
  FOREIGN KEY (tenant_id, scenario_id, version)
    REFERENCES bms_restaurant_launch_scenario_versions(tenant_id, scenario_id, version)
);

DO $$ DECLARE table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['bms_restaurant_launch_plans','bms_restaurant_launch_scenarios',
    'bms_restaurant_launch_scenario_versions','bms_restaurant_launch_requests'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', table_name||'_tenant_isolation', table_name);
    EXECUTE format('CREATE POLICY %I ON %I USING (tenant_id = NULLIF(current_setting(''bms.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''bms.tenant_id'', true), '''')::uuid)',
      table_name||'_tenant_isolation', table_name);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON bms_restaurant_launch_plans, bms_restaurant_launch_scenarios TO bms_app;
GRANT SELECT, INSERT ON bms_restaurant_launch_scenario_versions, bms_restaurant_launch_requests TO bms_app;

-- ROLLBACK: stop the restaurant planning UI/API first; export approved planning evidence if needed;
-- then drop the request, version, scenario and plan tables in that order and drop the added profile
-- and campaign planning columns. This does not delete or rewrite financial ledger evidence.
