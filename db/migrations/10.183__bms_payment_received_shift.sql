-- 10.183: which shift's drawer received a deposit payment.
-- Settling a deposit moves the bill to the shift that hands the goods over (bms_orders.pos_shift_id).
-- Cash was counted by that column, so yesterday's deposit moved into today's drawer: today came up
-- short and yesterday's closed report changed. NULL = the money belongs to the bill's own shift.
-- Additive and safe to run twice. Bills already settled keep the shift they are counted in today.
-- BEFORE (read-only): SELECT count(*) FROM bms_pos_deposits WHERE status = 'OPEN';
BEGIN;
ALTER TABLE bms_payments
  ADD COLUMN IF NOT EXISTS received_shift_id uuid REFERENCES bms_pos_shifts(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_bms_payments_received_shift
  ON bms_payments (tenant_id, received_shift_id) WHERE received_shift_id IS NOT NULL;

-- Open deposits only: pin their money to the shift that counts it now, before a pickup can move it.
UPDATE bms_payments p
   SET received_shift_id = o.pos_shift_id
  FROM bms_orders o
  JOIN bms_pos_deposits d ON d.tenant_id = o.tenant_id AND d.order_id = o.id AND d.status = 'OPEN'
 WHERE p.tenant_id = o.tenant_id AND p.order_id = o.id
   AND p.status = 'CONFIRMED' AND p.received_shift_id IS NULL AND o.pos_shift_id IS NOT NULL;
COMMIT;
-- VERIFY (read-only): SELECT count(*) FROM bms_payments WHERE received_shift_id IS NOT NULL;
-- ROLLBACK: deploy the previous web build; it ignores the column. Leave the column in place.
