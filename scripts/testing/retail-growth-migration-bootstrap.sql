-- Synthetic prerequisite schema for isolated 10.165–10.168 migration syntax/RLS checks.
-- This is deliberately not an application bootstrap or a replacement for a restored DB.
CREATE ROLE bms_app NOLOGIN NOBYPASSRLS;
CREATE TABLE bms_tenants (id uuid PRIMARY KEY);
CREATE TABLE users (id uuid PRIMARY KEY);
CREATE TABLE bms_actions (id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES bms_tenants(id));
CREATE TABLE bms_locations (id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES bms_tenants(id), UNIQUE(tenant_id,id));
CREATE TABLE bms_suppliers (id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES bms_tenants(id), UNIQUE(tenant_id,id));
CREATE TABLE bms_purchase_orders (id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES bms_tenants(id), UNIQUE(tenant_id,id));
CREATE TABLE bms_orders (id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES bms_tenants(id), UNIQUE(tenant_id,id));
CREATE TABLE bms_order_items (id bigserial PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES bms_tenants(id), UNIQUE(tenant_id,id));
CREATE TABLE bms_pos_returns (id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES bms_tenants(id), UNIQUE(tenant_id,id));
CREATE TABLE bms_customers (id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES bms_tenants(id), UNIQUE(tenant_id,id));
CREATE TABLE bms_retention_cases (id uuid PRIMARY KEY, tenant_id uuid NOT NULL REFERENCES bms_tenants(id), UNIQUE(tenant_id,id));
