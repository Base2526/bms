// ลบร้านทดสอบได้ครบทุกโมดูล: เทียบคำสั่งลบจริงของ deleteTenant() กับ foreign key ทั้งฐาน
// Runs only against a throwaway database and deletes only the test- shops it creates.
//
// ทำไมไม่พอที่จะ seed ทุกโมดูล: ตารางใหม่ที่อ้าง users/สินค้า/ออร์เดอร์แบบไม่ cascade ทำให้ปุ่มลบร้านล้ม
// เฉพาะร้านที่เคยใช้ฟีเจอร์นั้น เทสที่ไม่ได้ seed ฟีเจอร์ใหม่จึงเขียวต่อไป ไฟล์นี้อ่าน pg_constraint แทน
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { query } from "../apps/web/lib/db";
import { provisionTestShop } from "../apps/web/lib/bms/testShop";
import { deleteTenant } from "../apps/web/lib/bms/platform";
import { seedFakeCustomers, seedFakeProducts, seedFakeStaff } from "../apps/web/lib/bms/devSeed";

const LOCAL = ["localhost", "127.0.0.1", "::1", "postgres", "db"];

/** Tables a purge must refuse to touch. The reason is the review; an unused entry fails. */
const REFUSED: Record<string, string> = {
  bms_local_installation: "One row per Retail Local machine. A shop bound to an installed till is not a throwaway shop.",
  bms_kiosk_desktop_releases: "Installers belong to the platform. A publisher's account must not disappear with a test shop.",
  bms_clinic_signed_notes: "Signed clinical notes refuse DELETE by trigger. A shop that holds one stays until a person decides.",
  bms_clinic_attachments: "Signed clinical attachments refuse DELETE by trigger, like the notes they belong to.",
};

type Fk = { child: string; parent: string; action: string; columns: string[]; required: boolean };
type Step = { kind: "delete"; table: string } | { kind: "release"; table: string; columns: string[] };

/** Every statement deleteTenant() really sends, in order. */
async function recordPurge(tenantId: string): Promise<Step[]> {
  const { Client } = createRequire(new URL("../apps/web/package.json", import.meta.url))("pg");
  const original = Client.prototype.query;
  const sent: string[] = [];
  Client.prototype.query = function (this: unknown, ...args: unknown[]) {
    const text = typeof args[0] === "string" ? args[0] : (args[0] as { text?: string } | undefined)?.text;
    if (text) sent.push(text.replace(/\s+/g, " ").trim());
    return original.apply(this, args);
  };
  try { await deleteTenant(tenantId); } finally { Client.prototype.query = original; }
  return sent.flatMap((sql): Step[] => {
    const whole = sql.match(/^DELETE FROM (\w+) WHERE (?:tenant_id|id) = ANY\(\$1::uuid\[\]\)(?: RETURNING \w+)?$/);
    if (whole) return [{ kind: "delete", table: whole[1] }];
    const release = sql.match(/^UPDATE (\w+) SET ((?:\w+ = NULL(?:, )?)+) WHERE tenant_id = ANY\(\$1::uuid\[\]\)/);
    if (release) return [{ kind: "release", table: release[1], columns: [...release[2].matchAll(/(\w+) = NULL/g)].map((m) => m[1]) }];
    return []; // A conditional delete proves nothing about the rows it leaves behind.
  });
}

/**
 * Walk the statements over the foreign keys. PostgreSQL runs cascades level by level and checks
 * a blocking key one level after its parent row went, so a child is only safe when it left in an
 * earlier statement or no deeper than its parent in the same one.
 */
function blockedDeletes(steps: Step[], fks: Fk[], emitting: Set<string>): string[] {
  const gone = new Set<string>();
  const released = new Set<string>();
  const problems = new Set<string>();
  for (const step of steps) {
    if (step.kind === "release") { step.columns.forEach((column) => released.add(`${step.table}.${column}`)); continue; }
    const depth = new Map([[step.table, 0]]);
    for (const [table, level] of depth) {
      for (const fk of fks) {
        if (fk.parent === table && fk.action === "c" && fk.required && !gone.has(fk.child) && !depth.has(fk.child)) depth.set(fk.child, level + 1);
      }
    }
    for (const [table, level] of depth) {
      // Realtime triggers write an outbox row for the shop; after the shop is gone that insert fails.
      if (step.table === "bms_tenants" && emitting.has(table)) problems.add(`${table}: emits a realtime event after its tenant is gone`);
      for (const fk of fks) {
        if (fk.parent !== table || fk.child === table || (fk.action !== "a" && fk.action !== "r") || gone.has(fk.child)) continue;
        if (fk.columns.some((column) => released.has(`${fk.child}.${column}`))) continue;
        const childLevel = depth.get(fk.child);
        if (childLevel === undefined || childLevel > level) problems.add(`${fk.child} (${fk.columns.join(",")}) blocks ${step.table === table ? table : `${table} via ${step.table}`}`);
      }
    }
    for (const table of depth.keys()) gone.add(table);
  }
  return [...problems].sort();
}

test("the walk sees a missing delete, a wrong order and a late cascade", () => {
  const fk = (child: string, parent: string, action: string, columns = ["x_id"], required = true): Fk => ({ child, parent, action, columns, required });
  const del = (table: string): Step => ({ kind: "delete", table });
  const none = new Set<string>();
  assert.equal(blockedDeletes([del("users")], [fk("pay", "users", "a")], none).length, 1);
  assert.deepEqual(blockedDeletes([del("pay"), del("users")], [fk("pay", "users", "a")], none), []);
  assert.equal(blockedDeletes([del("users"), del("pay")], [fk("pay", "users", "a")], none).length, 1);
  assert.deepEqual(blockedDeletes([{ kind: "release", table: "pay", columns: ["x_id"] }, del("users")], [fk("pay", "users", "a")], none), []);
  assert.deepEqual(blockedDeletes([del("t")], [fk("a", "t", "c"), fk("b", "t", "c"), fk("b", "a", "a")], none), [], "siblings leave together");
  assert.equal(blockedDeletes([del("t")], [fk("a", "t", "c"), fk("b", "t", "c"), fk("line", "b", "c"), fk("line", "a", "a")], none).length, 1, "a deeper cascade is too late");
  assert.equal(blockedDeletes([del("t")], [fk("a", "t", "c", ["t_id"], false), fk("a", "t", "a")], none).length, 1, "an optional cascade key may leave rows");
  assert.equal(blockedDeletes([del("bms_tenants")], [fk("floor", "bms_tenants", "c")], new Set(["floor"])).length, 1);
});

test("a test shop that used payroll, quotations, counts and store credit can be deleted", async () => {
  assert.ok(LOCAL.includes(process.env.POSTGRES_HOST ?? ""), "local test DB required");
  const { tenantId } = await provisionTestShop({ name: "purge rows contract", businessArchetype: "general_retail", planCode: "pro" });
  await seedFakeStaff(tenantId, 2, undefined, "general_retail");
  await seedFakeProducts(tenantId, 2, "general_retail");
  await seedFakeCustomers(tenantId, 1);
  const people = (await query<{ id: string }>("SELECT id FROM users WHERE tenant_id = $1 ORDER BY id LIMIT 2", [tenantId])).rows;
  const [worker, manager] = people.map((row) => row.id);
  const item = (await query<{ sku: string; size: string }>(
    "SELECT product_sku AS sku, code AS size FROM bms_product_variants WHERE tenant_id = $1 LIMIT 1", [tenantId])).rows[0];
  const location = (await query<{ id: string }>("SELECT id FROM bms_locations WHERE tenant_id = $1 LIMIT 1", [tenantId])).rows[0].id;
  const customer = (await query<{ id: string }>("SELECT id FROM bms_customers WHERE tenant_id = $1 LIMIT 1", [tenantId])).rows[0].id;
  assert.ok(worker && manager && item && location && customer, "the shop has staff, a product and a customer");
  await query("INSERT INTO bms_payroll_holidays (tenant_id, holiday_date, name, created_by) VALUES ($1, '2026-12-31', 'FAKE holiday', $2)", [tenantId, manager]);
  await query(
    `INSERT INTO bms_payroll_employee_rates (tenant_id, user_id, location_id, pay_basis, rate_minor, effective_from, created_by)
     VALUES ($1, $2, $3, 'DAILY', 50000, '2026-12-01', $4)`, [tenantId, worker, location, manager]);
  await query(
    `INSERT INTO bms_payroll_time_entries (tenant_id, location_id, user_id, work_date, started_at, ended_at, day_type, source, recorded_by)
     VALUES ($1, $2, $3, '2026-12-01', '2026-12-01T02:00Z', '2026-12-01T10:00Z', 'WORKDAY', 'MANUAL', $4)`, [tenantId, location, worker, manager]);
  await query(
    `WITH quote AS (
       INSERT INTO bms_sales_quotations (id, root_id, tenant_id, location_id, customer_id, quote_no, revision_no, project_name,
         delivery_terms, shipping_fee, subtotal, total, expires_at, prepared_by, request_key, request_hash)
       SELECT id, id, $1::uuid, $2::uuid, $3::uuid, 'FAKE-QUOTE-1', 1, 'FAKE project', 'PICKUP', 0, 10, 10, now() + interval '1 day', $4::uuid,
              'fake-request', repeat('a', 64) FROM (SELECT gen_random_uuid() AS id) new RETURNING id)
     INSERT INTO bms_sales_quotation_lines (tenant_id, quote_id, line_no, product_sku, size, pack_qty, base_qty, unit_name,
       list_unit_price, agreed_unit_price, line_discount, line_amount, vat_category)
     SELECT $1::uuid, id, 1, $5, $6, 1, 1, 'ชิ้น', 10, 10, 0, 10, 'V' FROM quote`, [tenantId, location, customer, manager, item.sku, item.size]);
  await query(
    `WITH counted AS (INSERT INTO bms_stock_counts (tenant_id, count_no, location_id, created_by) VALUES ($1::uuid, 'FAKE-COUNT-1', $2, $3) RETURNING id)
     INSERT INTO bms_stock_count_items (tenant_id, count_id, product_sku, size, snapshot_qty, counted_qty)
     SELECT $1::uuid, id, $4, $5, 1, 1 FROM counted`, [tenantId, location, manager, item.sku, item.size]);
  await query(
    `WITH credit AS (INSERT INTO bms_store_credits (tenant_id, code, issued_by) VALUES ($1::uuid, 'FAKE-CREDIT-1', $2::uuid) RETURNING id)
     INSERT INTO bms_store_credit_ledger (tenant_id, credit_id, kind, amount, actor_user_id) SELECT $1::uuid, id, 'ISSUE', 10, $2::uuid FROM credit`,
    [tenantId, manager]);
  // Red proof of the shape: without the purge order these rows make a plain delete fail.
  await assert.rejects(query("DELETE FROM users WHERE tenant_id = $1", [tenantId]), (error: { code?: string }) => error.code === "23503");
  await deleteTenant(tenantId);
  const tables = ["users", "bms_products", "bms_customers", "bms_payroll_time_entries", "bms_sales_quotation_lines",
    "bms_stock_count_items", "bms_store_credit_ledger"];
  for (const table of tables) {
    const left = await query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE tenant_id = $1`, [tenantId]);
    assert.equal(left.rows[0].n, 0, `${table} still has rows`);
  }
});

test("no table can stop a whole test shop from being deleted", async () => {
  assert.ok(LOCAL.includes(process.env.POSTGRES_HOST ?? ""), "local test DB required");
  const shop = await provisionTestShop({ name: "purge order contract", businessArchetype: "general_retail", planCode: "pro" });
  const steps = await recordPurge(shop.tenantId);
  assert.ok(steps.some((step) => step.kind === "delete" && step.table === "bms_tenants"), "the recorder saw the purge");

  const fks = (await query<Fk>(
    `SELECT c.conrelid::regclass::text AS child, c.confrelid::regclass::text AS parent, c.confdeltype::text AS action,
            ARRAY(SELECT a.attname::text FROM unnest(c.conkey) k JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k) AS columns,
            NOT EXISTS (SELECT 1 FROM unnest(c.conkey) k JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k
                         WHERE NOT a.attnotnull) AS required
       FROM pg_constraint c WHERE c.contype = 'f'`)).rows;
  assert.ok(fks.length > 1000, `only ${fks.length} foreign keys: not a full schema`);
  const emitting = new Set((await query<{ t: string }>(
    `SELECT DISTINCT tg.tgrelid::regclass::text AS t FROM pg_trigger tg JOIN pg_proc p ON p.oid = tg.tgfoid
      WHERE NOT tg.tgisinternal AND (tg.tgtype & 8) = 8 AND p.prosrc ~ 'bms_emit_realtime_event'`)).rows.map((row) => row.t));
  assert.ok(emitting.size > 0, "realtime triggers not found");

  const problems = blockedDeletes(steps, fks, emitting);
  const refused = (problem: string) => Object.keys(REFUSED).find((table) => problem.startsWith(`${table} `));
  assert.deepEqual(problems.filter((problem) => !refused(problem)), []);
  for (const [table, reason] of Object.entries(REFUSED)) {
    assert.ok(problems.some((problem) => refused(problem) === table), `${table} no longer needs its exemption`);
    assert.ok(reason.length >= 40, `${table} needs a real reason`);
  }
});
