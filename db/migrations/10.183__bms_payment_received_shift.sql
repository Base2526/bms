-- 10.183: which shift's drawer received a deposit payment.
-- Settling a deposit moves the bill to the shift that hands the goods over (bms_orders.pos_shift_id).
-- Cash was counted by that column, so yesterday's deposit moved into today's drawer: today came up
-- short and yesterday's closed report changed. NULL = the money belongs to the bill's own shift.
-- Additive and safe to run twice. Bills already settled keep the shift they are counted in today.
-- An order made on the web or in the Inbox has no shift of its own; its deposit row knows the shift.
-- Run this file again right after the web build is deployed: until then the old build still writes
-- deposit payments without the column. The second run only fills those rows.
-- What it cannot repair: a report recomputed for an earlier shift now shows deposit money that was
-- counted elsewhere before, while the total frozen when that shift closed stays as it was; and money
-- added to an old deposit in a later shift is pinned to the shift that opened the deposit.
-- BEFORE (read-only), the rows this file will change:
--   SELECT count(*) FROM bms_payments p
--     JOIN bms_orders o ON o.tenant_id = p.tenant_id AND o.id = p.order_id
--     JOIN bms_pos_deposits d ON d.tenant_id = o.tenant_id AND d.order_id = o.id AND d.status = 'OPEN'
--    WHERE p.status = 'CONFIRMED' AND COALESCE(o.pos_shift_id, d.shift_id) IS NOT NULL;
BEGIN;
ALTER TABLE bms_payments
  ADD COLUMN IF NOT EXISTS received_shift_id uuid REFERENCES bms_pos_shifts(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_bms_payments_received_shift
  ON bms_payments (tenant_id, received_shift_id) WHERE received_shift_id IS NOT NULL;

-- Open deposits only: pin their money to the shift that counts it now, before a pickup can move it.
UPDATE bms_payments p
   SET received_shift_id = COALESCE(o.pos_shift_id, d.shift_id)
  FROM bms_orders o
  JOIN bms_pos_deposits d ON d.tenant_id = o.tenant_id AND d.order_id = o.id AND d.status = 'OPEN'
 WHERE p.tenant_id = o.tenant_id AND p.order_id = o.id
   AND p.status = 'CONFIRMED' AND p.received_shift_id IS NULL AND COALESCE(o.pos_shift_id, d.shift_id) IS NOT NULL;
COMMIT;
-- VERIFY (read-only): SELECT count(*) FROM bms_payments WHERE received_shift_id IS NOT NULL;
-- ROLLBACK: deploy the previous web build; it ignores the column. Leave the column in place.
