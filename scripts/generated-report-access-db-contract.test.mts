import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { query } from "../apps/web/lib/db.ts";
import { findGeneratedReportByFileId, listGeneratedReports } from "../apps/web/lib/bms/reportEngine.ts";
import { assertCostingTestDatabase } from "./testing/restaurantCostingFixture.mts";

test("report history and repeat download recheck current tenant, source permissions and branch scope", async () => {
  await assertCostingTestDatabase();
  const tenantId = randomUUID();
  const otherTenant = randomUUID();
  const files: number[] = [];
  await query("INSERT INTO bms_tenants(id,name,slug) VALUES ($1,'FAKE report access',$2),($3,'FAKE other report access',$4)",
    [tenantId, `fake-report-access-${tenantId}`, otherTenant, `fake-report-access-${otherTenant}`]);
  try {
    const locations = [];
    for (const [code, branchCode] of [["A", "00000"], ["B", "00001"]]) {
      const location = await query<{ id: string }>(
        `INSERT INTO bms_locations(tenant_id,code,name,branch_code,is_head_office,active)
         VALUES($1,$2,$2,$3,$4,TRUE) RETURNING id`, [tenantId, code, branchCode, code === "A"]);
      locations.push(location.rows[0].id);
    }
    const user = (await query<{ id: string }>(
      `INSERT INTO users(name,username,email,role,role_id,tenant_id,password_hash,fake_test)
       SELECT 'FAKE report access',$2,$2,'Administrator',id,$1,'x',TRUE FROM roles
       WHERE name='Administrator' ORDER BY id LIMIT 1 RETURNING id`,
      [tenantId, `fake-report-access-${tenantId}@example.invalid`])).rows[0].id;
    await query("INSERT INTO bms_user_allowed_locations(tenant_id,user_id,location_id) VALUES($1,$2,$3)",
      [tenantId, user, locations[0]]);
    const cases = [
      { type: "VAT_SALES", params: { locationId: locations[0], locationIds: [locations[0]] } },
      { type: "VAT_SALES", params: { locationId: locations[1], locationIds: [locations[1]] } },
      { type: "VAT_PURCHASE", params: { locationId: locations[0], locationIds: [locations[0]] } },
      { type: "STOCK_LEDGER", params: { locationId: locations[0], locationIds: [locations[0]] } },
      { type: "VAT_SALES", params: {} },
    ];
    for (const item of cases) {
      const file = (await query<{ id: number }>(
        `INSERT INTO files(filename,original_name,mimetype,relpath,visibility,tenant_id)
         VALUES('fake.csv','fake.csv','text/csv',$1,'private',$2) RETURNING id`,
        [`fake/reports/${randomUUID()}.csv`, tenantId])).rows[0].id;
      files.push(file);
      await query(
        `INSERT INTO bms_generated_reports(tenant_id,report_type,format,params,file_id,generated_by)
         VALUES($1,$2,'CSV',$3::jsonb,$4,'FAKE actor')`,
        [tenantId, item.type, JSON.stringify(item.params), file]);
    }
    const ctx = { admin: { id: user, tenant_id: tenantId }, __bmsPerms: new Set(["report.view", "tax.document.view"]) };
    const visible = await listGeneratedReports(tenantId, 50, ctx);
    assert.deepEqual(new Set(visible.map((row) => row.fileId)), new Set([files[0], files[3]]));
    assert.equal((await findGeneratedReportByFileId(tenantId, files[0], ctx))?.file_id, files[0]);
    assert.equal(await findGeneratedReportByFileId(tenantId, files[1], ctx), null);
    assert.equal(await findGeneratedReportByFileId(tenantId, files[2], ctx), null);
    assert.equal(await findGeneratedReportByFileId(tenantId, files[4], ctx), null);
    assert.equal(await findGeneratedReportByFileId(otherTenant, files[0], ctx), null);

    ctx.__bmsPerms = new Set(["report.view", "tax.document.view", "expense.view"]);
    assert.equal((await findGeneratedReportByFileId(tenantId, files[2], ctx))?.file_id, files[2]);
    await query("DELETE FROM bms_user_allowed_locations WHERE tenant_id=$1 AND user_id=$2", [tenantId, user]);
    await query("INSERT INTO bms_user_allowed_locations(tenant_id,user_id,location_id) VALUES($1,$2,$3)",
      [tenantId, user, locations[1]]);
    assert.equal(await findGeneratedReportByFileId(tenantId, files[0], ctx), null, "old download loses access after branch reassignment");
    assert.equal((await findGeneratedReportByFileId(tenantId, files[1], ctx))?.file_id, files[1]);
    ctx.__bmsPerms = new Set(["report.view"]);
    assert.equal(await findGeneratedReportByFileId(tenantId, files[1], ctx), null, "source permission is checked again");
  } finally {
    await query("DELETE FROM bms_generated_reports WHERE tenant_id=$1", [tenantId]);
    for (const file of files) await query("DELETE FROM files WHERE id=$1", [file]);
    await query("DELETE FROM bms_user_allowed_locations WHERE tenant_id=$1", [tenantId]);
    await query("DELETE FROM users WHERE tenant_id=$1", [tenantId]);
    await query("DELETE FROM bms_locations WHERE tenant_id=$1", [tenantId]);
    await query("DELETE FROM bms_tenants WHERE id IN ($1,$2)", [tenantId, otherTenant]);
  }
});
