// Run through scripts/run-contract-tests.mjs db permission-catalog on a disposable restored DB.
// This exercises the real grant store and request-local permission cache, not every product action.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { query } from "../apps/web/lib/db.ts";
import { BMS_PERMISSIONS, listRolesWithPermissions, myPermissions, requirePermission } from "../apps/web/lib/bms/permissions.ts";
import { bmsDashboardResolvers } from "../apps/web/graphql/bmsDashboard.ts";
import { bmsMobileOperationsResolvers } from "../apps/web/graphql/bmsMobileOperations.ts";
import { bmsReportsResolvers } from "../apps/web/graphql/bmsReports.ts";
import { reportRouteScope } from "../apps/web/app/api/bms/reports/scope.ts";

test("every catalog permission grants independently, revokes, and stays tenant and branch scoped", async (t) => {
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(process.env.POSTGRES_HOST ?? ""));
  assert.match(process.env.POSTGRES_DB ?? "", /(?:^|_)(?:test|fixture|qa)(?:_|$)/);
  const primary = randomUUID(), other = randomUUID();
  const admin = randomUUID(), clerk = randomUUID(), peer = randomUUID();
  const a = randomUUID(), b = randomUUID(), foreign = randomUUID();
  const context = (id: string, tenant = primary, role = "Sales") =>
    ({ scope: "admin" as const, admin: { id, tenant_id: tenant, role, email: `fake-${id}@example.invalid` } });
  const owner = () => context(admin, primary, "Administrator");
  const staff = () => context(clerk);
  const sales = (await query<{ id: string }>("SELECT id FROM roles WHERE name='Sales' AND is_active")).rows[0].id;
  const forbidden = { extensions: { code: "FORBIDDEN", http: { status: 403 } } };
  const apply = (permissions: string[], ctx = owner(), confirmed = true) =>
    bmsDashboardResolvers.Mutation.bmsSetRolePermissions(null, { roleId: sales, permissions, confirmed }, ctx);
  const matrix = async (tenant: string) => (await listRolesWithPermissions(tenant)).find(r => r.id === sales)?.permissions;
  try {
    for (const id of [primary, other]) {
      await query("INSERT INTO bms_tenants(id,name,slug,plan) VALUES ($1,'FAKE permissions',$2,'business')",
        [id, `fake-grants-${id}`]);
    }
    for (const [id, tenantId, role] of [[admin, primary, "Administrator"], [clerk, primary, "Sales"], [peer, other, "Sales"]]) {
      await query(`INSERT INTO users(id,tenant_id,name,email,username,role,role_id,password_hash,is_email_verified,fake_test)
        SELECT $1,$2,$3,$3,$3,name,id,'!',true,true FROM roles WHERE name=$4`,
      [id, tenantId, `fake-${id}@example.invalid`, role]);
    }
    for (const [id, tenantId, code] of [[a,primary,"00000"],[b,primary,"00001"],[foreign,other,"00000"]]) {
      await query(`INSERT INTO bms_locations(id,tenant_id,name,code,branch_code,active)
        VALUES ($1,$2,$3,$3,$3,true)`, [id,tenantId,code]);
    }
    await query("DELETE FROM bms_role_permissions WHERE tenant_id IN ($1,$2) AND role_id=$3", [primary, other, sales]);
    await query("INSERT INTO bms_role_permissions(tenant_id,role_id,permission) VALUES ($1,$2,'product.view')", [other,sales]);

    await t.test("administrator confirmation and permission names are enforced before any write", async () => {
      await assert.rejects(apply(["report.view"], staff()), forbidden);
      await assert.rejects(apply(["report.view"], owner(), false), { extensions: { code: "BAD_USER_INPUT" } });
      await assert.rejects(apply(["fake.invalid"]), { extensions: { code: "BAD_USER_INPUT" } });
      assert.deepEqual(await matrix(primary), []);
      assert.equal((await query("SELECT id FROM bms_audit_log WHERE tenant_id=$1 AND action='rbac.set'", [primary])).rowCount, 0);
    });

    const empty = staff();
    const superUser = owner();
    assert.equal(new Set(BMS_PERMISSIONS).size, BMS_PERMISSIONS.length);
    for (const permission of BMS_PERMISSIONS) {
      await t.test(permission, async () => {
        await requirePermission(superUser, permission);
        await assert.rejects(requirePermission(empty, permission),
          { extensions: { code: "FORBIDDEN", permission, http: { status: 403 } } });
        assert.equal(await apply([permission]), true);
        const ctx = staff();
        await requirePermission(ctx, permission);
        assert.deepEqual(await myPermissions(ctx), [permission]);
      });
    }
    assert.equal(await apply([]), true);
    const revoked = staff();
    for (const permission of BMS_PERMISSIONS) {
      await assert.rejects(requirePermission(revoked, permission),
        { extensions: { code: "FORBIDDEN", permission, http: { status: 403 } } });
    }
    assert.deepEqual(await matrix(primary), []);
    assert.deepEqual(await myPermissions(context(peer, other)), ["product.view"]);
    assert.deepEqual(await matrix(other), ["product.view"]);
    const audits = await query<{ actor: string; meta: { added: string[]; removed: string[] } }>(
      "SELECT actor, meta FROM bms_audit_log WHERE tenant_id=$1 AND action='rbac.set' AND target=$2", [primary,sales]);
    assert.equal(audits.rowCount, BMS_PERMISSIONS.length + 1);
    assert.ok(audits.rows.every(row => row.actor === admin));
    for (const key of ["added", "removed"] as const) {
      assert.deepEqual(audits.rows.flatMap(row => row.meta[key]).sort(), [...BMS_PERMISSIONS].sort());
    }

    await t.test("branch filter and return summaries never widen when the user has restricted branches", async () => {
      assert.equal(await apply(["report.view"]), true);
      const grant = (id: string) => query("INSERT INTO bms_user_allowed_locations(tenant_id,user_id,location_id) VALUES ($1,$2,$3)",
        [primary,clerk,id]);
      const rest = (id?: string) => reportRouteScope({
        ok: true, tenantId: primary, adminId: clerk, admin: staff().admin, ctx: staff(),
      }, new URL("http://localhost/reports" + (id ? "?locationId=" + id : "")));
      await grant(a);
      assert.deepEqual(await rest(), { ok: true, locationId: a });
      for (const [requested, status] of [[b,403],[foreign,403],["invalid",400]] as const) {
        const scope = await rest(requested);
        assert.ok(!scope.ok && scope.response.status === status);
      }
      const management = await bmsReportsResolvers.Query.bmsManagementReport(null, {}, staff());
      assert.deepEqual(management.branches.map(row => row.locationId), [a]);
      await grant(b);
      const missing = await rest();
      assert.ok(!missing.ok && missing.response.status === 400);
      assert.deepEqual(await rest(b), { ok: true, locationId: b });
      for (const fn of [bmsMobileOperationsResolvers.Query.bmsPosReturnSummary,
        bmsMobileOperationsResolvers.Query.bmsPosReturnAuditSummary]) {
        await assert.rejects(fn(null, {}, staff()), { extensions: { code: "BAD_USER_INPUT", reason: "PICK_BRANCH" } });
      }
    });
  } finally {
    for (const table of ["bms_user_allowed_locations", "bms_role_permissions", "bms_locations", "bms_audit_log", "users"]) {
      await query(`DELETE FROM ${table} WHERE tenant_id IN ($1,$2)`, [primary,other]);
    }
    await query("DELETE FROM bms_tenants WHERE id IN ($1,$2)", [primary,other]);
  }
});
