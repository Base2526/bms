// =============================================================
// Staff permissions never run with a different storefront identity (recheck 2026-12-07, K3).
// -------------------------------------------------------------
// Under `x-scope: web` the GraphQL context carries both the storefront user cookie and the staff
// cookie. loadPermissions() authorises from the staff account while requireAuth().author_id names
// the storefront user first, so a staff write could be credited to another person. A permission
// check now refuses that pairing; the same account, staff-only, or admin scope behave as before.
// The Administrator role is used so the check runs without a database.
// =============================================================
import assert from "node:assert/strict";
import test from "node:test";
import { loadPermissions } from "../apps/web/lib/bms/permissions.ts";

const admin = { id: "11111111-1111-4111-8111-111111111111", role: "Administrator", tenant_id: "t" };

test("web scope with a different storefront user is refused before any permission is granted", async () => {
  await assert.rejects(
    loadPermissions({ scope: "web", admin, user: { id: "22222222-2222-4222-8222-222222222222" } }),
    (error: any) => error?.extensions?.reason === "MIXED_IDENTITY" && error?.extensions?.code === "FORBIDDEN",
  );
});

test("the same account, staff-only web scope and admin scope keep their permissions", async () => {
  for (const ctx of [
    { scope: "web", admin, user: { id: admin.id } },
    { scope: "web", admin, user: null },
    { scope: "admin", admin, user: { id: "22222222-2222-4222-8222-222222222222" } },
  ]) {
    const perms = await loadPermissions(ctx);
    assert.ok(perms.has("report.view"), `${ctx.scope} keeps Administrator permissions`);
  }
});
