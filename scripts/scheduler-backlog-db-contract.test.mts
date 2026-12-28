import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { randomUUID } from "node:crypto";

// The query an operator runs on production before the scheduler is enabled. It must run against the real
// schema, change nothing, print counts only, and agree with what the riskiest job then really does.
assert.match(String(process.env.POSTGRES_DB), /test/, "throwaway database only");
const { closeDatabasePool, getClient, query } = await import("../apps/web/lib/db.ts");
const { releaseExpiredOrders } = await import("../apps/web/lib/bms/orders.ts");
const sql = readFileSync(new URL("../db/checks/scheduler-backlog.sql", import.meta.url), "utf8");
const jobs: Array<{ name: string }> = JSON.parse(readFileSync(new URL("../apps/web/scheduler/jobs.json", import.meta.url), "utf8"));
const tenant = randomUUID();
const secretName = "FAKE-backlog-customer";

type Row = Record<string, string>;
async function backlog(): Promise<Row[]> {
  const client = await getClient();
  try {
    const results = await client.query(sql) as unknown as Array<{ command: string; rows: Row[] }>;
    return results.find((result) => result.command === "SELECT")!.rows;
  } finally { client.release(); }
}
const total = (rows: Row[], job: string, effect: RegExp, column = "total") =>
  rows.filter((row) => row.job === job && effect.test(row.effect)).reduce((sum, row) => sum + Number(row[column]), 0);

let empty: Row[];
before(async () => {
  empty = await backlog();
  await query("INSERT INTO bms_tenants (id, name, slug) VALUES ($1, 'FAKE backlog', $2)", [tenant, `fake-${tenant.slice(0, 8)}`]);
  const customer = randomUUID();
  await query("INSERT INTO bms_customers (id, tenant_id, name, email) VALUES ($1, $2, $3, 'fake@example.invalid')", [customer, tenant, secretName]);
  const location = randomUUID();
  await query("INSERT INTO bms_locations (id, tenant_id, code, name) VALUES ($1, $2, 'FAKE', 'FAKE branch')", [location, tenant]);
  for (const [age, owner] of [["40 days", customer], ["2 days", null], ["1 minute", customer]] as const) {
    await query(`INSERT INTO bms_orders (tenant_id, customer_id, status, channel, total_amount, created_at, location_id)
      VALUES ($1, $2, 'PENDING', 'web', 10, now() - $3::interval, $4)`, [tenant, owner, age, location]);
  }
});
after(async () => { await closeDatabasePool(); });

test("counts old orders by age, and only customers who would really get an email", async () => {
  const rows = await backlog();
  const added = (effect: RegExp, column?: string) => total(rows, "release-expired", effect, column) - total(empty, "release-expired", effect, column);
  assert.equal(added(/cancelled, stock/), 2);
  assert.equal(added(/cancelled, stock/, "over_30_days"), 1);
  assert.equal(added(/cancelled, stock/, "days_1_to_7"), 1);
  assert.equal(added(/emailed/), 1);
  assert.doesNotMatch(JSON.stringify(rows), new RegExp(`${secretName}|example\\.invalid|${tenant}`));
});

test("the count matches what the job cancels, however old the order is", async () => {
  const result = await releaseExpiredOrders(30, tenant);
  assert.deepEqual([result.released, result.failed.length], [2, 0]);
  const emails = await query<{ count: number }>(
    "SELECT count(*)::int AS count FROM bms_order_status_emails WHERE tenant_id = $1 AND status_key = 'cancelled' AND created_at > now() - interval '1 hour'", [tenant]);
  // The 24-hour limit on emails does not help here: the message is new even when the order is not.
  assert.equal(emails.rows[0].count, 1);
});

test("reads only, and names every job that has a backlog", async () => {
  assert.match(sql, /^BEGIN TRANSACTION READ ONLY;$/m);
  assert.match(sql, /^ROLLBACK;$/m);
  const named = new Set([...sql.matchAll(/^\s*SELECT '([a-z-]+)'/gm)].map((match) => match[1]));
  const explained = ["ai-health", "log-retention"];
  assert.deepEqual([...named, ...explained].sort(), jobs.map((job) => job.name).sort());
});
