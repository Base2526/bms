import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { query } from "../apps/web/lib/db.ts";
import { runScheduledDigests, storeLocalNow, upsertReportSubscription } from "../apps/web/lib/bms/reportDigest.ts";
import { makeBoardGameShop, removeBoardGameShop, type BoardGameShop } from "./testing/boardGameShop.mts";

/** A failed scheduled report is tried again; a delivered or uncertain one never is. LINE is a local stub and mail points at a closed local port. */
let shop: BoardGameShop;
const USER = `U${"a".repeat(32)}`, SECOND = `U${"b".repeat(32)}`;
const realFetch = globalThis.fetch;
const mailEnv = { MAIL_PROVIDER: "smtp", SMTP_HOST: "127.0.0.1", SMTP_PORT: "1", SMTP_USER: "FAKE", SMTP_PASS: "FAKE", MAIL_FROM: "fake@example.invalid" };
const savedEnv = Object.fromEntries(Object.keys(mailEnv).map((name) => [name, process.env[name]]));
let answers: Array<number | "timeout">, sentTo: string[];

before(async () => {
  Object.assign(process.env, mailEnv);
  globalThis.fetch = (async (url: any, init: any) => {
    assert.equal(String(url), "https://api.line.me/v2/bot/message/push");
    sentTo.push(JSON.parse(init.body).to);
    const answer = answers.shift() ?? 200;
    if (answer === "timeout") throw new TypeError("fetch failed", { cause: Object.assign(new Error("t"), { code: "UND_ERR_HEADERS_TIMEOUT" }) });
    return new Response("{}", { status: answer });
  }) as typeof fetch;
  shop = await makeBoardGameShop("digest", 1);
  await query("UPDATE bms_tenants SET plan='business' WHERE id=$1", [shop.tenantId]);
  await query("INSERT INTO bms_tenant_channels(tenant_id,channel,access_token,active,status) VALUES ($1,'line','FAKE-token',TRUE,'connected')", [shop.tenantId]);
});
beforeEach(async () => {
  answers = []; sentTo = [];
  await query("DELETE FROM bms_report_deliveries WHERE tenant_id=$1", [shop.tenantId]);
  await query("DELETE FROM bms_report_subscriptions WHERE tenant_id=$1", [shop.tenantId]);
});
after(async () => {
  globalThis.fetch = realFetch;
  for (const [name, value] of Object.entries(savedEnv)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
  if (!shop) return;
  for (const table of ["bms_report_deliveries", "bms_report_subscriptions", "bms_tenant_channels", "bms_audit_log"])
    await query(`DELETE FROM ${table} WHERE tenant_id=$1`, [shop.tenantId]);
  await removeBoardGameShop(shop.tenantId);
});

/** Enabled long ago and due since midnight. */
const schedule = (line: string, email: string | null = null) => query(`INSERT INTO bms_report_subscriptions
  (tenant_id,frequency,send_hour,email_enabled,recipient_email,line_enabled,line_user_id,enabled,last_period_key)
  VALUES ($1,'DAILY',0,$2,$3,TRUE,$4,TRUE,'DAILY:2000-01-01')`, [shop.tenantId, email !== null, email, line]);
const run = async () => (await runScheduledDigests()).results.filter((row) => row.tenantId === shop.tenantId);
const status = async () => (await query("SELECT last_status, last_period_key FROM bms_report_subscriptions WHERE tenant_id=$1", [shop.tenantId])).rows[0] as any;

test("a refused report is sent again by the next run, once", async () => {
  await schedule(USER);
  answers = [429];
  assert.equal((await run())[0].overallStatus, "FAILED");
  assert.equal((await status()).last_status, "FAILED");
  assert.equal((await run())[0].overallStatus, "SUCCESS");
  assert.deepEqual(await run(), []);
  assert.equal(sentTo.length, 2);
});

test("an uncertain answer or a partly delivered report is never repeated", async () => {
  await schedule(USER);
  answers = ["timeout"];
  await run();
  assert.deepEqual(await run(), []);
  await query("DELETE FROM bms_report_deliveries WHERE tenant_id=$1", [shop.tenantId]);
  await query("DELETE FROM bms_report_subscriptions WHERE tenant_id=$1", [shop.tenantId]);
  await schedule(`${USER}, ${SECOND}`);
  answers = [200, 400];
  await run();
  assert.deepEqual(await run(), []);
  assert.deepEqual(sentTo, [USER, USER, SECOND]);
});

test("only the failed channel is tried again, at most three times", async () => {
  await schedule(USER, "owner@example.invalid");
  for (let hour = 0; hour < 5; hour += 1) await run();
  assert.deepEqual(sentTo, [USER], "LINE got its one report");
  const rows = (await query(`SELECT channel, status, COUNT(*)::int n FROM bms_report_deliveries WHERE tenant_id=$1
    GROUP BY 1,2 ORDER BY 1`, [shop.tenantId])).rows;
  assert.deepEqual(rows, [{ channel: "EMAIL", status: "FAILED", n: 3 }, { channel: "LINE", status: "SUCCESS", n: 1 }]);
});

test("switching a schedule on or moving it after its hour starts with the next round", async () => {
  const hour = storeLocalNow("Asia/Bangkok").hour;
  const save = (input: object) => upsertReportSubscription(shop.tenantId, { emailEnabled: false, lineEnabled: true, lineUserId: USER, ...input });
  await save({ enabled: true, frequency: "DAILY", sendHour: hour });
  assert.deepEqual(await run(), []);
  // A new round tomorrow: yesterday's key is no longer the current one.
  await query("UPDATE bms_report_subscriptions SET last_period_key='DAILY:2000-01-01' WHERE tenant_id=$1", [shop.tenantId]);
  await save({ recipientEmail: "owner@example.invalid" });
  assert.equal((await run())[0].overallStatus, "SUCCESS", "saving a recipient does not skip a due round");
  assert.equal(sentTo.length, 1);
});
