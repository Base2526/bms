import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const read = (path: string) => readFile(new URL(path, root), "utf8");

test("kiosk report keeps channel accounting intact and refuses invented line revenue", async () => {
  const [service, route, ui, reports, pos, trace] = await Promise.all([
    read("apps/web/lib/bms/restaurantKioskAttribution.ts"),
    read("apps/web/app/api/bms/reports/kiosk-attribution/route.ts"),
    read("apps/web/app/(admin)/admin/reports/KioskAttributionCard.tsx"),
    read("apps/web/lib/bms/reports.ts"),
    read("apps/web/components/pos/RestaurantKioskPanel.tsx"),
    read("apps/web/components/admin/RestaurantKioskTrace.tsx"),
  ]);
  assert.match(service, /bms_restaurant_kiosk_submission_items/);
  assert.match(service, /restaurant_check_item_id/);
  assert.match(service, /COUNT\(DISTINCT/);
  assert.match(service, /status IN \('PAID','PACKING','SHIPPED','COMPLETED','RETURNED'\)/);
  assert.match(service, /m\.check_item_id=oi\.restaurant_check_item_id/);
  assert.match(service, /kiosk_count>0 AND origin_kind='MIXED'/);
  assert.match(service, /kiosk_count>0 AND origin_kind IN \('PARTIAL','MIXED_PARTIAL'\)/);
  assert.match(service, /o\.paid_at >=/);
  assert.match(service, /revenue:\s*null/);
  assert.match(route, /authorizeAdminRoute\("report\.view"\)/);
  assert.match(route, /userCanAccessLocation/);
  assert.match(ui, /BMS Kiosk/);
  assert.match(ui, /KioskAttribution/);
  assert.match(reports, /GROUP BY channel/);
  assert.match(pos, /BMS Kiosk/);
  // POS shows a verified device only from the server's 10.155 link, otherwise "unknown".
  assert.match(pos, /submission\.deviceId && submission\.deviceLabel/);
  assert.match(pos, /ไม่ทราบเครื่องที่ส่ง/);
  assert.match(await read("apps/web/lib/bms/restaurantKiosk.ts"), /LEFT JOIN bms_restaurant_kiosk_devices d\s+ON d\.tenant_id = s\.tenant_id AND d\.location_id = s\.location_id AND d\.id = s\.device_id/);
  assert.match(trace, /BMS Kiosk/);
  assert.doesNotMatch(service, /UPDATE bms_orders SET channel/);
});
