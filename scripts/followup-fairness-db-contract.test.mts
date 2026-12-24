import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { query } from "../apps/web/lib/db.ts";
import { runDueFollowups } from "../apps/web/lib/bms/followups.ts";

/** Every row is synthetic; `FAKE-` customer references are never sent to a provider. */
const tag = `FAKE-followup-${Date.now()}`;
const shops: string[] = [];
async function shop(name: string) {
  const id = (await query<{ id: string }>("INSERT INTO bms_tenants (name, slug) VALUES ($1,$2) RETURNING id",
    [`${tag} ${name}`, `${tag}-${name}`.toLowerCase()])).rows[0].id;
  shops.push(id);
  return id;
}
const rule = (tenantId: string, intent: string, delay = 1) => query(`INSERT INTO bms_followup_rules
  (tenant_id, intent, delay_minutes, max_retry, message_goal, template, business_hours_only)
  VALUES ($1,$2,$3,1,'CLOSE_SALE','FAKE follow-up',FALSE)`, [tenantId, intent, delay]);
/** Conversations whose customer wrote `body` some hours ago; a higher number is older. */
async function chats(tenantId: string, count: number, body: string, hoursAgo: number) {
  await query(`WITH c AS (
      INSERT INTO bms_conversations (tenant_id, channel, customer_ref, status, last_sender_type, last_message, last_message_at)
      SELECT $1,'line','FAKE-' || gen_random_uuid(),'OPEN','ai',$3, now() - make_interval(hours => $4) - make_interval(secs => n)
        FROM generate_series(1,$2::int) n RETURNING id, last_message_at)
    INSERT INTO bms_messages (tenant_id, conversation_id, direction, body, sender, created_at)
    SELECT $1, c.id, 'IN', $3, 'customer', c.last_message_at FROM c`, [tenantId, count, body, hoursAgo]);
}
const count = async (table: string, tenantId: string, where = "TRUE") => Number((await query<{ n: string }>(
  `SELECT count(*) AS n FROM ${table} WHERE tenant_id=$1 AND ${where}`, [tenantId])).rows[0].n);

let quiet = "", served = "", broken = "", busy = "";
before(async () => {
  quiet = await shop("quiet"); served = await shop("served"); broken = await shop("broken"); busy = await shop("busy");
});
after(async () => {
  await query("DROP TRIGGER IF EXISTS fake_followup_failure ON bms_followup_jobs");
  await query("DROP FUNCTION IF EXISTS fake_followup_failure()");
  for (const table of ["bms_followup_history", "bms_followup_jobs", "bms_followup_rules", "bms_conversation_intents",
    "bms_messages", "bms_conversations", "bms_audit_log"])
    await query(`DELETE FROM ${table} WHERE tenant_id = ANY($1::uuid[])`, [shops]);
  await query("DELETE FROM bms_tenants WHERE id = ANY($1::uuid[])", [shops]);
});

test("a shop without rules never costs classification and never holds another shop back", async () => {
  await chats(quiet, 210, "ราคาเท่าไหร่", 48);
  await chats(served, 1, "ราคาเท่าไหร่", 2);
  await rule(served, "ASK_PRICE");
  const result = await runDueFollowups();
  assert.equal(result.failed, 0);
  assert.equal(await count("bms_conversation_intents", quiet), 0);
  assert.equal(await count("bms_followup_jobs", quiet), 0);
  assert.equal(await count("bms_followup_jobs", served), 1);
  assert.equal(await count("bms_followup_history", served, "outcome='SENT'"), 1);
});

test("conversations without a matching rule are looked at once, then make room for newer ones", async () => {
  await chats(busy, 60, "ขอบคุณค่ะ", 30);
  await rule(busy, "ASK_PRICE", 100_000);
  await runDueFollowups();
  assert.equal(await count("bms_conversation_intents", busy), 50, "one shop's share of a run");
  await chats(busy, 1, "ราคาเท่าไหร่", 1);
  await runDueFollowups();
  assert.equal(await count("bms_conversation_intents", busy), 61);
  assert.equal(await count("bms_followup_jobs", busy, "status='PENDING'"), 1);
  await runDueFollowups();
  assert.equal(await count("bms_conversation_intents", busy), 61, "nothing new was said, so nothing is classified again");
});

test("one shop's failure is counted while every other shop is still served", async () => {
  await rule(broken, "ASK_PRICE");
  await chats(broken, 2, "ราคาเท่าไหร่", 20);
  await query(`CREATE FUNCTION fake_followup_failure() RETURNS trigger LANGUAGE plpgsql AS
    'BEGIN RAISE EXCEPTION ''FAKE shop failure''; END'`);
  await query(`CREATE TRIGGER fake_followup_failure BEFORE INSERT ON bms_followup_jobs
    FOR EACH ROW WHEN (NEW.tenant_id = '${broken}'::uuid) EXECUTE FUNCTION fake_followup_failure()`);
  await chats(served, 1, "ราคาเท่าไหร่", 2);
  const result = await runDueFollowups();
  assert.equal(result.failed, 2);
  assert.equal(await count("bms_followup_history", served, "outcome='SENT'"), 2);
  assert.equal(await count("bms_followup_jobs", broken), 0);
});
