-- 10.185: the receiving shift of deposits on orders that never had a shift of their own.
-- 10.183 took the shift from the order. An order made on the web or in the Inbox has none, so its deposit was
-- skipped and its cash still moved into the drawer of the day the goods were collected. The deposit row knows
-- the shift. This also fills deposits of ordinary register bills that 10.183 did not reach.
-- Data only, open deposits only, safe to run twice. Needs 10.183.
-- Run this file again right after the web build is deployed: until then the old build still writes deposit
-- payments without the column. The second run only fills those rows.
-- What it cannot repair: a report recomputed for an earlier shift now shows deposit money that was counted
-- elsewhere before, while the total frozen when that shift closed stays as it was; and money added to an old
-- deposit in a later shift is pinned to the shift that opened the deposit.
-- BEFORE (read-only), the rows this file will change:
--   SELECT count(*) FROM bms_payments p
--     JOIN bms_orders o ON o.tenant_id = p.tenant_id AND o.id = p.order_id
--     JOIN bms_pos_deposits d ON d.tenant_id = o.tenant_id AND d.order_id = o.id AND d.status = 'OPEN'
--    WHERE p.status = 'CONFIRMED' AND p.received_shift_id IS NULL AND COALESCE(o.pos_shift_id, d.shift_id) IS NOT NULL;
BEGIN;
UPDATE bms_payments p
   SET received_shift_id = COALESCE(o.pos_shift_id, d.shift_id)
  FROM bms_orders o
  JOIN bms_pos_deposits d ON d.tenant_id = o.tenant_id AND d.order_id = o.id AND d.status = 'OPEN'
 WHERE p.tenant_id = o.tenant_id AND p.order_id = o.id
   AND p.status = 'CONFIRMED' AND p.received_shift_id IS NULL AND COALESCE(o.pos_shift_id, d.shift_id) IS NOT NULL;
COMMIT;
-- VERIFY (read-only): run the BEFORE query again; it must answer 0.
-- ROLLBACK: deploy the previous web build. The filled values are correct for 10.183 as well, so leave them.
