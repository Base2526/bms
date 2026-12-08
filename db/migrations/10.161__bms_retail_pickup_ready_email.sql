-- Retail Click & Collect ready email. Only sent after staff marks ready and commits.
-- Re-running preserves any later operator-published version.
INSERT INTO email_templates
  (key, locale, version, is_active, is_published, subject_tpl, html_tpl, text_tpl)
VALUES
  ('order.pickup.ready', 'th', 1, true, true,
   'ออร์เดอร์รับเอง #{{order_ref}} พร้อมรับแล้ว — {{store_name}}',
   '<p>สวัสดีคุณ{{customer_name}}, ออร์เดอร์ #{{order_ref}} ของ {{store_name}} พร้อมรับ{{#pickup_location_name}}ที่ {{pickup_location_name}}{{/pickup_location_name}}แล้ว</p><p>โปรดแจ้งรหัสออร์เดอร์กับพนักงานเมื่อมารับสินค้า การแจ้งนี้ยังไม่ใช่หลักฐานว่าส่งมอบแล้ว</p>',
   'ออร์เดอร์รับเอง #{{order_ref}} พร้อมรับ{{#pickup_location_name}}ที่ {{pickup_location_name}}{{/pickup_location_name}}แล้ว โปรดแจ้งรหัสออร์เดอร์กับพนักงาน — {{store_name}}'),
  ('order.pickup.ready', 'en', 1, true, true,
   'Pickup order #{{order_ref}} is ready — {{store_name}}',
   '<p>Hi {{customer_name}}, pickup order #{{order_ref}} from {{store_name}} is ready{{#pickup_location_name}} at {{pickup_location_name}}{{/pickup_location_name}}.</p><p>Please present your order reference to staff when collecting. This message is not proof of handover.</p>',
   'Pickup order #{{order_ref}} is ready{{#pickup_location_name}} at {{pickup_location_name}}{{/pickup_location_name}}. Present your order reference to staff — {{store_name}}')
ON CONFLICT (key, locale, version) DO NOTHING;

-- ROLLBACK: deploy the previous caller first; retain published template history.
