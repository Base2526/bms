// What one branch may see of another, and whether a closed tax month really changed.
// Run: cd apps/web && npm run test:db:suite -- branch-privacy-recheck
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

import { query } from "../apps/web/lib/db.ts";
import { createExpenseDocument } from "../apps/web/lib/bms/expenseDocuments.ts";
import { createOrder } from "../apps/web/lib/bms/orders.ts";
import { submitPayment } from "../apps/web/lib/bms/payments.ts";
import { canAccessPaymentSlip } from "../apps/web/lib/bms/recordBranch.ts";
import { executeTaxControl, readTaxControlArchive } from "../apps/web/lib/bms/taxDocumentControls.ts";
import { withCostingFixture } from "./testing/restaurantCostingFixture.mts";

test("a slip image opens only for people of the branch that is being paid", async () => withCostingFixture(async (f) => {
  await f.product("FAKE-P", 1, 107);
  await query(`INSERT INTO bms_product_sales_surfaces (tenant_id, product_sku, surface) VALUES ($1, 'FAKE-P', 'ONLINE_ORDER')`, [f.tenant]);
  for (const [index, slipUrl] of ["/api/files/910001", "https://shop.example.test/api/files/910002?v=1"].entries()) {
    const made: any = await createOrder({ tenantId: f.tenant, channel: "web", locationId: f.locations[index], items: [{ sku: "FAKE-P", size: "BASE", qty: 1 }] } as any);
    assert.equal(made.status, "CREATED", JSON.stringify(made));
    assert.equal((await submitPayment({ tenantId: f.tenant, orderId: made.orderId, method: "BANK_TRANSFER", slipUrl })).status, "SUBMITTED");
  }
  const sees = async () => Promise.all([910001, 910002, 91000, 910003].map((id) => canAccessPaymentSlip(f.tenant, f.actor, id)));
  assert.deepEqual(await sees(), [true, true, true, true], "no branch limit");
  await query(`INSERT INTO bms_user_allowed_locations (tenant_id, user_id, location_id) VALUES ($1, $2, $3)`, [f.tenant, f.actor, f.locations[0]]);
  assert.deepEqual(await sees(), [true, false, false, false], "own branch only; an id that is a prefix or unlinked is not a match");
  const route = readFileSync(new URL("../apps/web/app/api/files/[id]/route.ts", import.meta.url), "utf8");
  assert.match(route, /requirePermission\(auth\.ctx, "payment\.view"\)[\s\S]{0,220}if \(!\(await canAccessPaymentSlip\(auth\.tenantId, String\(auth\.adminId\), id\)\)\)\s+return NextResponse\.json\(\{ error: "file not found" \}, \{ status: 404 \}\)/);
}));

test("a closed tax month reports a difference only when a document really changed", async () => {
  // Closed months are append-only evidence, so this uses a long-past month of the synthetic shop.
  const { tenant, actor, role, location } = (await query<any>(
    `SELECT u.tenant_id AS tenant, u.id AS actor, r.name AS role,
            (SELECT id FROM bms_locations l WHERE l.tenant_id = u.tenant_id AND l.active ORDER BY is_head_office DESC, created_at LIMIT 1) AS location
       FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name = 'Administrator' AND u.tenant_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM bms_locations l WHERE l.tenant_id = u.tenant_id AND l.active) ORDER BY u.created_at LIMIT 1`)).rows[0];
  const ctx = { scope: "admin", admin: { id: actor, tenant_id: tenant, role } };
  await query(`UPDATE bms_store_profile SET vat_registered = TRUE WHERE tenant_id = $1`, [tenant]);
  const expense = () => createExpenseDocument(tenant, actor, { locationId: location, category: "RENT", documentKind: "TAX_INVOICE", payeeName: "FAKE supplier", payeeTaxId: "0105555555554", payeeBranchCode: "00000", documentNo: `FAKE-${randomUUID()}`,
    documentDate: "2020-01-15", vatClaimMonth: "2020-01-01", amountBeforeVat: 100, vatAmount: 7, idempotencyKey: randomUUID() } as any);
  await expense();
  const request = { action: "CLOSE", locationId: location, month: "2020-01", reason: "FAKE close", idempotencyKey: randomUUID() };
  const preview: any = await executeTaxControl(ctx, request);
  const closed: any = await executeTaxControl(ctx, { ...request, confirmed: true, reviewHash: preview.reviewHash });
  assert.equal(closed.status, "COMPLETED");
  assert.equal((await readTaxControlArchive(ctx, closed.id, true) as any).drifted, false, "nothing changed");
  await expense();
  assert.equal((await readTaxControlArchive(ctx, closed.id, true) as any).drifted, true, "a new document in the month");
});
