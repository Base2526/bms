-- Isolated fixture IDs only. A=aaaaaaaa, B=bbbbbbbb, check=cccccccc.
INSERT INTO users VALUES ('99999999-9999-4999-8999-999999999999');
INSERT INTO bms_orders(id,tenant_id,restaurant_check_id) VALUES
  ('10000000-0000-4000-8000-000000000001','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cccccccc-cccc-4ccc-8ccc-cccccccccccc'),
  ('10000000-0000-4000-8000-000000000002','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cccccccc-cccc-4ccc-8ccc-cccccccccccc'),
  ('10000000-0000-4000-8000-000000000003','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cccccccc-cccc-4ccc-8ccc-cccccccccccc'),
  ('10000000-0000-4000-8000-000000000004','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','cccccccc-cccc-4ccc-8ccc-cccccccccccc'),
  ('10000000-0000-4000-8000-000000000005','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',NULL),
  ('10000000-0000-4000-8000-000000000006','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','cccccccc-cccc-4ccc-8ccc-cccccccccccc');
INSERT INTO bms_restaurant_check_items(id,tenant_id) VALUES
  ('20000000-0000-4000-8000-000000000001','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('20000000-0000-4000-8000-000000000002','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('20000000-0000-4000-8000-000000000003','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('20000000-0000-4000-8000-000000000004','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
  ('20000000-0000-4000-8000-000000000005','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
INSERT INTO bms_order_items(id,tenant_id,order_id,restaurant_check_item_id) VALUES
  ('30000000-0000-4000-8000-000000000001','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001'),
  ('30000000-0000-4000-8000-000000000002','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','10000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000002'),
  ('30000000-0000-4000-8000-000000000003','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','10000000-0000-4000-8000-000000000003','20000000-0000-4000-8000-000000000001'),
  ('30000000-0000-4000-8000-000000000004','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','10000000-0000-4000-8000-000000000003','20000000-0000-4000-8000-000000000002'),
  ('30000000-0000-4000-8000-000000000005','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','10000000-0000-4000-8000-000000000004','20000000-0000-4000-8000-000000000003'),
  ('30000000-0000-4000-8000-000000000006','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','10000000-0000-4000-8000-000000000006','20000000-0000-4000-8000-000000000005');
INSERT INTO bms_restaurant_kiosk_submissions VALUES
  ('40000000-0000-4000-8000-000000000001','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','dddddddd-dddd-4ddd-8ddd-dddddddddddd','ACCEPTED');
INSERT INTO bms_restaurant_kiosk_submission_items VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','dddddddd-dddd-4ddd-8ddd-dddddddddddd','40000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001');
INSERT INTO bms_restaurant_staff_item_origins(tenant_id,check_item_id,actor_id) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','20000000-0000-4000-8000-000000000002','99999999-9999-4999-8999-999999999999'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','20000000-0000-4000-8000-000000000005','99999999-9999-4999-8999-999999999999');
INSERT INTO bms_restaurant_qr_submissions VALUES
  ('50000000-0000-4000-8000-000000000001','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','ACCEPTED');
INSERT INTO bms_restaurant_qr_submission_items VALUES
  ('50000000-0000-4000-8000-000000000002','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
   '50000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000003');
INSERT INTO bms_restaurant_qr_item_origins(tenant_id,submission_id,submission_item_id,check_item_id) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','50000000-0000-4000-8000-000000000001',
   '50000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000003');
INSERT INTO bms_order_entry_origins(tenant_id,order_id,entry_origin) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','10000000-0000-4000-8000-000000000005','ONLINE_CUSTOMER');

SET ROLE bms_app;
SET bms.tenant_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
DO $$
DECLARE t uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
BEGIN
  IF bms_order_origin_kind(t,'10000000-0000-4000-8000-000000000001') <> 'KIOSK_ONLY' THEN RAISE EXCEPTION 'kiosk'; END IF;
  IF bms_order_origin_kind(t,'10000000-0000-4000-8000-000000000002') <> 'POS_STAFF_ONLY' THEN RAISE EXCEPTION 'staff'; END IF;
  IF bms_order_origin_kind(t,'10000000-0000-4000-8000-000000000003') <> 'MIXED' THEN RAISE EXCEPTION 'mixed'; END IF;
  IF bms_order_origin_kind(t,'10000000-0000-4000-8000-000000000004') <> 'ONLINE_ONLY' THEN RAISE EXCEPTION 'online QR'; END IF;
  IF bms_order_origin_kind(t,'10000000-0000-4000-8000-000000000005') <> 'ONLINE_ONLY' THEN RAISE EXCEPTION 'online customer'; END IF;
  IF bms_order_origin_kind(t,'10000000-0000-4000-8000-000000000006') <> 'UNKNOWN' THEN RAISE EXCEPTION 'cross tenant'; END IF;
  IF bms_restaurant_check_item_origin(t,'20000000-0000-4000-8000-000000000001') <> 'KIOSK' THEN RAISE EXCEPTION 'kiosk line'; END IF;
  IF bms_restaurant_check_item_origin(t,'20000000-0000-4000-8000-000000000002') <> 'POS_STAFF' THEN RAISE EXCEPTION 'staff line'; END IF;
  IF bms_restaurant_check_item_origin(t,'20000000-0000-4000-8000-000000000003') <> 'ONLINE_QR' THEN RAISE EXCEPTION 'QR line'; END IF;
  IF bms_restaurant_check_item_origin(t,'20000000-0000-4000-8000-000000000004') <> 'UNKNOWN' THEN RAISE EXCEPTION 'legacy line'; END IF;
  IF (SELECT count(*) FROM bms_restaurant_staff_item_origins WHERE tenant_id <> t) <> 0 THEN RAISE EXCEPTION 'RLS'; END IF;
  IF has_table_privilege('bms_app','bms_restaurant_staff_item_origins','UPDATE') THEN RAISE EXCEPTION 'mutable origin'; END IF;
END $$;
RESET ROLE;
INSERT INTO bms_order_extra_lines VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','10000000-0000-4000-8000-000000000001');
SET ROLE bms_app;
DO $$ BEGIN
  IF bms_order_origin_kind('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','10000000-0000-4000-8000-000000000001') <> 'PARTIAL' THEN
    RAISE EXCEPTION 'unattributed service line'; END IF;
END $$;
RESET ROLE;
-- Authorized fixture/tenant teardown must not be blocked by append-only child evidence.
DELETE FROM bms_orders WHERE id='10000000-0000-4000-8000-000000000005';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM bms_order_entry_origins
      WHERE order_id='10000000-0000-4000-8000-000000000005') THEN RAISE EXCEPTION 'order cleanup'; END IF;
END $$;
DELETE FROM bms_restaurant_check_items WHERE id='20000000-0000-4000-8000-000000000002';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM bms_restaurant_staff_item_origins
      WHERE check_item_id='20000000-0000-4000-8000-000000000002') THEN RAISE EXCEPTION 'check cleanup'; END IF;
END $$;
