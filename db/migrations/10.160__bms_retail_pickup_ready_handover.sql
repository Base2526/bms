-- Retail Click & Collect is distinct from restaurant kitchen pickup.
-- Existing bms_orders RLS and bms_app grants continue to cover these columns.
ALTER TABLE bms_orders
  ADD COLUMN IF NOT EXISTS retail_pickup_ready_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS retail_pickup_ready_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS retail_pickup_handover_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS retail_pickup_handover_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS retail_pickup_handover_proof TEXT;

-- Older audited handovers predate explicit readiness/proof capture. Preserve
-- their event time without inventing a ready event or proof of identity.
UPDATE bms_orders o
   SET retail_pickup_handover_at = a.created_at,
       retail_pickup_handover_proof = 'LEGACY_UNRECORDED'
  FROM bms_audit_log a
 WHERE a.tenant_id = o.tenant_id
   AND a.event_key = 'order.retail_pickup_handover:' || o.id::text
   AND o.retail_fulfillment_type = 'PICKUP'
   AND o.retail_pickup_handover_at IS NULL;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='bms_orders_retail_pickup_evidence_chk') THEN
    ALTER TABLE bms_orders ADD CONSTRAINT bms_orders_retail_pickup_evidence_chk CHECK (
      (retail_pickup_handover_at IS NULL AND retail_pickup_handover_proof IS NULL)
      OR (retail_fulfillment_type='PICKUP' AND retail_pickup_handover_at IS NOT NULL
          AND retail_pickup_handover_proof IN ('ORDER_CODE','LEGACY_UNRECORDED'))
    );
  END IF;
END $$;

COMMENT ON COLUMN bms_orders.retail_pickup_ready_at IS
  'Staff marked a paid retail pickup ready; not proof that the customer collected it.';
COMMENT ON COLUMN bms_orders.retail_pickup_handover_proof IS
  'ORDER_CODE means staff confirmed the presented order reference; LEGACY_UNRECORDED marks old audited handovers without that evidence. No raw identity document is stored.';

-- ROLLBACK: do not drop these columns after rollout; historical ready/handover
-- evidence would be lost. Disable the new caller and restore the prior binary.
