-- Minimal structural fixture for 10.152. No production dump or credentials.
CREATE ROLE bms_app;
CREATE TABLE users (id uuid PRIMARY KEY);
CREATE TABLE bms_orders (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL, restaurant_check_id uuid,
  UNIQUE (tenant_id, id)
);
CREATE TABLE bms_restaurant_check_items (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL, UNIQUE (tenant_id, id)
);
CREATE TABLE bms_order_items (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL, order_id uuid NOT NULL,
  restaurant_check_item_id uuid
);
CREATE TABLE bms_order_extra_lines (tenant_id uuid NOT NULL, order_id uuid NOT NULL);
CREATE TABLE bms_restaurant_kiosk_submissions (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL, location_id uuid NOT NULL, status text NOT NULL
);
CREATE TABLE bms_restaurant_kiosk_submission_items (
  tenant_id uuid NOT NULL, location_id uuid NOT NULL, submission_id uuid NOT NULL,
  check_item_id uuid NOT NULL
);
CREATE TABLE bms_restaurant_qr_submissions (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL, status text NOT NULL,
  UNIQUE (tenant_id, id)
);
CREATE TABLE bms_restaurant_qr_submission_items (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL, submission_id uuid NOT NULL,
  accepted_check_item_id uuid
);
GRANT SELECT ON bms_orders, bms_restaurant_check_items, bms_order_items,
  bms_order_extra_lines, bms_restaurant_kiosk_submissions,
  bms_restaurant_kiosk_submission_items, bms_restaurant_qr_submissions,
  bms_restaurant_qr_submission_items TO bms_app;
