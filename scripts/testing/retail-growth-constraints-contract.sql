-- Run after retail-growth-migration-contract.sql on the same disposable synthetic instance.
BEGIN;
INSERT INTO bms_customers(id,tenant_id) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000010','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  ('bbbbbbbb-0000-0000-0000-000000000010','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
INSERT INTO bms_orders(id,tenant_id) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000011','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  ('bbbbbbbb-0000-0000-0000-000000000011','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
INSERT INTO bms_order_items(tenant_id) VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
INSERT INTO bms_retention_cases(id,tenant_id) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000012','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
INSERT INTO bms_retention_campaigns(id,tenant_id,title,period_key,message_body,max_recipients,created_by,request_key,payload_hash)
  VALUES
  ('aaaaaaaa-0000-0000-0000-000000000013','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','Campaign one','12/2026','Hello from the shop',10,'11111111-1111-1111-1111-111111111111','aaaaaaaa-0000-0000-0000-000000000020','hash-a'),
  ('aaaaaaaa-0000-0000-0000-000000000014','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','Campaign two','12/2026','Hello from the shop',10,'11111111-1111-1111-1111-111111111111','aaaaaaaa-0000-0000-0000-000000000021','hash-b');
INSERT INTO bms_retention_campaign_recipients(tenant_id,campaign_id,case_id,customer_id,period_key)
  VALUES('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    'aaaaaaaa-0000-0000-0000-000000000013','aaaaaaaa-0000-0000-0000-000000000012',
    'aaaaaaaa-0000-0000-0000-000000000010','12/2026');

DO $$
DECLARE line_id bigint;
BEGIN
  IF NOT has_sequence_privilege('bms_app', 'bms_customer_return_events_id_seq', 'USAGE') OR
     NOT has_sequence_privilege('bms_app', 'bms_retention_campaign_events_id_seq', 'USAGE')
  THEN RAISE EXCEPTION 'App role lacks event sequence grants'; END IF;
  BEGIN
    INSERT INTO bms_retention_campaign_recipients(tenant_id,campaign_id,case_id,customer_id,period_key)
      VALUES('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'aaaaaaaa-0000-0000-0000-000000000014','aaaaaaaa-0000-0000-0000-000000000012',
        'aaaaaaaa-0000-0000-0000-000000000010','12/2026');
    RAISE EXCEPTION 'Same customer was enrolled twice in one period';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO bms_customer_return_tokens(tenant_id,order_id,token_hash,issued_by,expires_at)
      VALUES('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'bbbbbbbb-0000-0000-0000-000000000011','cross-tenant',
        '11111111-1111-1111-1111-111111111111',now()+interval '1 day');
    RAISE EXCEPTION 'Cross-tenant order token was accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  SELECT id INTO line_id FROM bms_order_items WHERE tenant_id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' LIMIT 1;
  INSERT INTO bms_customer_return_requests(tenant_id,order_id,location_id,order_item_id,customer_id,
    requested_qty,reason,idempotency_key,payload_hash)
    VALUES('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','aaaaaaaa-0000-0000-0000-000000000011',
      'aaaaaaaa-0000-0000-0000-000000000001',line_id,'aaaaaaaa-0000-0000-0000-000000000010',
      1,'Fixture reason one','request-one','hash-one');
  BEGIN
    INSERT INTO bms_customer_return_requests(tenant_id,order_id,location_id,order_item_id,customer_id,
      requested_qty,reason,idempotency_key,payload_hash)
      VALUES('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','aaaaaaaa-0000-0000-0000-000000000011',
        'aaaaaaaa-0000-0000-0000-000000000001',line_id,'aaaaaaaa-0000-0000-0000-000000000010',
        1,'Fixture reason two','request-two','hash-two');
    RAISE EXCEPTION 'Second active request on a line was accepted';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
END $$;
ROLLBACK;
