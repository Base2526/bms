-- Persist the digest of the complete validated POS sale request with its order.
-- A retry key may only replay a matching request. Existing rows remain NULL because
-- the original request body cannot be reconstructed from a receipt snapshot.
ALTER TABLE bms_orders ADD COLUMN IF NOT EXISTS pos_sale_request_hash TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'bms_orders'::regclass
       AND conname = 'bms_orders_pos_sale_request_hash_format'
  ) THEN
    ALTER TABLE bms_orders ADD CONSTRAINT bms_orders_pos_sale_request_hash_format
      CHECK (pos_sale_request_hash IS NULL OR pos_sale_request_hash ~ '^[0-9a-f]{64}$');
  END IF;
END $$;

COMMENT ON COLUMN bms_orders.pos_sale_request_hash IS
  'SHA-256 digest of the original POS sale request, excluding ephemeral restaurant claim ID. NULL for non-POS and legacy rows. Same key plus a different or unknown digest cannot write-replay.';

-- ROLLBACK (only after stopping the Web release that writes this column):
-- ALTER TABLE bms_orders DROP CONSTRAINT IF EXISTS bms_orders_pos_sale_request_hash_format;
-- ALTER TABLE bms_orders DROP COLUMN IF EXISTS pos_sale_request_hash;
