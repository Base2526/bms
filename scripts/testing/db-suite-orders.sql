-- Rows order-list-batch needs: two shops with stock, orders and lines. Loaded by run-db-suite.mjs.
INSERT INTO bms_products(tenant_id,sku,name,price,active) SELECT id,'FAKE-B-'||g,'FAKE B',100,TRUE FROM bms_tenants CROSS JOIN generate_series(1,2) g WHERE slug<>'default';
INSERT INTO bms_inventory(tenant_id,location_id,product_sku,size,current_stock,reserved_stock)
 SELECT p.tenant_id,l.id,p.sku,'M',10,0 FROM bms_products p JOIN bms_locations l ON l.tenant_id=p.tenant_id WHERE p.sku LIKE 'FAKE-B-%';
WITH t AS (SELECT id FROM bms_tenants t WHERE EXISTS (SELECT 1 FROM bms_inventory i WHERE i.tenant_id=t.id) ORDER BY created_at LIMIT 2), o AS (
 INSERT INTO bms_orders(tenant_id,location_id,channel,status,total_amount,customer_id)
 SELECT t.id,(SELECT i.location_id FROM bms_inventory i WHERE i.tenant_id=t.id ORDER BY i.location_id LIMIT 1),'pos','PENDING',100,
  (SELECT c.id FROM bms_customers c WHERE c.tenant_id=t.id ORDER BY c.id OFFSET g%3 LIMIT 1) FROM t CROSS JOIN generate_series(1,4) g RETURNING id,tenant_id,location_id)
INSERT INTO bms_order_items(tenant_id,location_id,order_id,product_sku,product_name,size,qty,unit_price,receipt_unit_price,line_amount)
 SELECT o.tenant_id,o.location_id,o.id,i.product_sku,i.product_sku,i.size,1,100,100,100 FROM o JOIN LATERAL
  (SELECT product_sku,size FROM bms_inventory x WHERE x.tenant_id=o.tenant_id AND x.location_id=o.location_id ORDER BY 1,2 LIMIT 2) i ON TRUE;
