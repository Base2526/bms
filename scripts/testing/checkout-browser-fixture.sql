-- Synthetic, checkout-read-only schema for an ephemeral PostgreSQL container.
-- This is deliberately not a replacement for the full BMS migration history.
CREATE TABLE bms_tenants (id uuid PRIMARY KEY, name text NOT NULL);
CREATE TABLE bms_locations (id uuid PRIMARY KEY, tenant_id uuid NOT NULL, name text NOT NULL);
CREATE TABLE bms_customers (id uuid PRIMARY KEY, tenant_id uuid NOT NULL, name text, phone text, deleted_at timestamptz);
CREATE TABLE bms_customer_addresses (id uuid PRIMARY KEY, tenant_id uuid NOT NULL, customer_id uuid NOT NULL,
  label text, address text, is_default boolean, address_type text, province_code text, district_code text,
  subdistrict_code text, postcode text);
CREATE TABLE bms_orders (id uuid PRIMARY KEY, tenant_id uuid NOT NULL, channel text NOT NULL,
  customer_ref text, customer_id uuid, location_id uuid, status text NOT NULL, created_at timestamptz NOT NULL,
  fulfillment_type text, retail_fulfillment_type text, retail_pickup_ready_at timestamptz,
  retail_pickup_handover_at timestamptz, total_amount numeric NOT NULL, discount_amount numeric NOT NULL,
  coupon_code text, shipping_fee numeric NOT NULL);
CREATE TABLE bms_products (tenant_id uuid NOT NULL, sku text NOT NULL, name text NOT NULL,
  PRIMARY KEY (tenant_id, sku));
CREATE TABLE bms_order_items (order_id uuid NOT NULL, product_sku text NOT NULL, size text NOT NULL,
  qty integer NOT NULL, unit_price numeric NOT NULL, line_amount numeric NOT NULL, product_name text);
CREATE TABLE bms_payments (id uuid PRIMARY KEY, tenant_id uuid NOT NULL, order_id uuid NOT NULL,
  method text, amount numeric, status text, slip_url text, slip_ref text, created_at timestamptz);
CREATE TABLE bms_shipments (id uuid PRIMARY KEY, tenant_id uuid NOT NULL, order_id uuid NOT NULL, status text,
  carrier text, tracking_no text, created_at timestamptz);
CREATE TABLE bms_store_profile (tenant_id uuid PRIMARY KEY,
  business_archetype text, business_type text, ai_language text, ai_ordering_style text,
  ai_required_fields jsonb, ai_interpret_short_replies boolean, ai_handoff_after_failed_turns integer,
  receipt_language_mode text, about text, address text, phone text, contact_email text, website text,
  logo_url text, customer_display_background_url text, customer_display_promo_slides jsonb,
  customer_display_promo_interval_seconds integer, tax_id text, timezone text, country text, currency text,
  business_hours text, restaurant_order_hours jsonb, restaurant_orders_paused boolean,
  restaurant_merchant_absorb_limit numeric, shipping_policy text, return_policy text,
  payment_accounts jsonb, shipping_flat_rate numeric, shipping_free_threshold numeric,
  shipping_est_days_min integer, shipping_est_days_max integer, enabled_carriers jsonb,
  shipping_mode text, shipping_origin_province text, shipping_origin_postcode text,
  shipping_zone_rates jsonb, shipping_weight_tiers jsonb, email_theme_color text, email_footer_text text,
  barcode_master_contribution_enabled boolean, province_code text, district_code text,
  subdistrict_code text, province text, district text, subdistrict text, postcode text, storefront_theme_color text);

INSERT INTO bms_tenants VALUES
  ('11111111-1111-4111-8111-111111111111', 'FAKE Checkout Shop'),
  ('22222222-2222-4222-8222-222222222222', 'FAKE Other Shop');
INSERT INTO bms_orders VALUES
  ('33333333-3333-4333-8333-333333333333', '11111111-1111-4111-8111-111111111111',
   'web', NULL, NULL, NULL, 'PENDING', now(), NULL, NULL, NULL, NULL, 125.00, 0, NULL, 15.00);
INSERT INTO bms_products VALUES
  ('11111111-1111-4111-8111-111111111111', 'FAKE-CHECKOUT-ITEM', 'FAKE Checkout Item');
INSERT INTO bms_order_items VALUES
  ('33333333-3333-4333-8333-333333333333', 'FAKE-CHECKOUT-ITEM', 'BASE', 1, 125.00, 125.00,
   'FAKE Checkout Item');
-- No receiving account and no payment provider: the browser can review but cannot submit money.
INSERT INTO bms_store_profile(tenant_id, currency, payment_accounts) VALUES
  ('11111111-1111-4111-8111-111111111111', 'THB', '[]');
