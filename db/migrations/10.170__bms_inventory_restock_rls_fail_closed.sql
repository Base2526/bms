-- Close legacy tenant policies when the request has no bms.tenant_id context.
-- Re-running this migration replaces the same policies with the same expression.
DO $$
DECLARE table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'bms_stock_transfers', 'bms_stock_transfer_items',
    'bms_stock_counts', 'bms_stock_count_items',
    'bms_stock_transfer_item_lots',
    'bms_restock_subscriptions', 'bms_restock_deliveries'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', table_name || '_tenant_isolation', table_name);
    EXECUTE format($policy$
      CREATE POLICY %I ON %I
      USING (tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = NULLIF(current_setting('bms.tenant_id', true), '')::uuid)
    $policy$, table_name || '_tenant_isolation', table_name);
  END LOOP;
END $$;

-- ROLLBACK: stop application writes first, then restore the policies from the
-- previously deployed migration only if its fail-open behavior is explicitly required.
