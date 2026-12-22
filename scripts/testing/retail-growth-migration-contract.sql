-- Run only on the synthetic, disposable retail-growth migration instance.
INSERT INTO bms_tenants(id) VALUES
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
INSERT INTO users(id) VALUES ('11111111-1111-1111-1111-111111111111');
INSERT INTO bms_locations(id,tenant_id) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  ('bbbbbbbb-0000-0000-0000-000000000001','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
INSERT INTO bms_actions(id,tenant_id) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000002','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');

DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM pg_class WHERE relname IN (
    'bms_action_source_items','bms_purchase_suggestion_previews',
    'bms_customer_return_tokens','bms_customer_return_requests',
    'bms_customer_return_events','bms_customer_return_evidence',
    'bms_retention_marketing_consents','bms_retention_campaigns',
    'bms_retention_campaign_recipients','bms_retention_campaign_events')
    AND relrowsecurity AND relforcerowsecurity;
  IF n <> 10 THEN RAISE EXCEPTION 'Expected 10 forced RLS tables, got %', n; END IF;
  SELECT count(*) INTO n FROM pg_policies WHERE tablename IN (
    'bms_action_source_items','bms_purchase_suggestion_previews',
    'bms_customer_return_tokens','bms_customer_return_requests',
    'bms_customer_return_events','bms_customer_return_evidence',
    'bms_retention_marketing_consents','bms_retention_campaigns',
    'bms_retention_campaign_recipients','bms_retention_campaign_events');
  IF n <> 10 THEN RAISE EXCEPTION 'Expected 10 tenant policies, got %', n; END IF;
END $$;

BEGIN;
SET LOCAL ROLE bms_app;
SET LOCAL bms.tenant_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
INSERT INTO bms_action_source_items(tenant_id,action_id,source_type,source_id,location_id,source_state)
  VALUES('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    'aaaaaaaa-0000-0000-0000-000000000002','PAYMENT_SLIP',
    'aaaaaaaa-0000-0000-0000-000000000003',
    'aaaaaaaa-0000-0000-0000-000000000001','PENDING');
DO $$ BEGIN
  IF (SELECT count(*) FROM bms_action_source_items) <> 1 THEN RAISE EXCEPTION 'Own row unavailable'; END IF;
END $$;
SET LOCAL bms.tenant_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
DO $$ BEGIN
  IF (SELECT count(*) FROM bms_action_source_items) <> 0 THEN RAISE EXCEPTION 'Cross-tenant read leaked'; END IF;
  BEGIN
    INSERT INTO bms_action_source_items(tenant_id,action_id,source_type,source_id,location_id,source_state)
      VALUES('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'aaaaaaaa-0000-0000-0000-000000000002','PACKING_ORDER',
        'aaaaaaaa-0000-0000-0000-000000000004',
        'aaaaaaaa-0000-0000-0000-000000000001','PACKING');
    RAISE EXCEPTION 'Cross-tenant insert was accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
ROLLBACK;
