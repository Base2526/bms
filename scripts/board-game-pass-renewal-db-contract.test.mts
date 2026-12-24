/**
 * Automatic member-pass renewal against a real Postgres: when it charges and what period it sells.
 *
 * Writes only to its own throwaway tenant. Run: `npm run test:db:suite -- board-game-pass-renewal`.
 */
import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { query } from "../apps/web/lib/db.ts";
import {
  createBoardGamePassRenewal, runDueBoardGamePassRenewals, updateBoardGamePassRenewal,
} from "../apps/web/lib/bms/boardGamePassRenewals.ts";
import { makeBoardGameShop, removeBoardGameShop, type BoardGameShop } from "./testing/boardGameShop.mts";

const DAY = 86_400_000;
let shop: BoardGameShop;
let planId = "";
before(async () => {
  shop = await makeBoardGameShop("bg-renewal");
  planId = (await query<{ id: string }>(`INSERT INTO bms_board_game_pass_plans
      (tenant_id, code, name, kind, price, duration_days) VALUES ($1,'FAKE30','FAKE 30 days','UNLIMITED',100,30)
    RETURNING id`, [shop.tenantId])).rows[0].id;
});
after(async () => { if (shop) await removeBoardGameShop(shop.tenantId); });

/** A 30-day pass that runs out in `endsInDays`, with a renewal funded by `balance` baht. */
async function renewal(endsInDays: number, balance: number) {
  const code = shop.key("credit").toUpperCase();
  const customer = (await query<{ id: string }>(`INSERT INTO bms_customers (tenant_id, name, member_no, tags)
    VALUES ($1,$2,$2,ARRAY['fake']) RETURNING id`, [shop.tenantId, code])).rows[0].id;
  await query(`INSERT INTO bms_store_credits (tenant_id, code, customer_id, balance) VALUES ($1,$2,$3,$4)`,
    [shop.tenantId, code, customer, balance]);
  const expires = new Date(Date.now() + endsInDays * DAY);
  const pass = (await query<{ id: string }>(`INSERT INTO bms_board_game_member_passes
      (tenant_id, customer_id, plan_id, plan_code, plan_name, kind, price_paid, starts_at, expires_at,
       issue_idempotency_key, issue_request_hash, issued_by)
    VALUES ($1,$2,$3,'FAKE30','FAKE 30 days','UNLIMITED',100,$4,$5,$6,$7,$8) RETURNING id`,
  [shop.tenantId, customer, planId, new Date(expires.getTime() - 30 * DAY), expires,
    shop.key("issue"), "a".repeat(64), shop.staffId])).rows[0].id;
  const created = await createBoardGamePassRenewal(shop.tenantId, { memberPassId: pass, storeCreditCode: code }, shop.staffId);
  return { id: created.id, code };
}
// One second ahead: the database writes "due now" in microseconds, and a JavaScript clock read in the
// same millisecond would be a fraction earlier.
const run = (renewalId: string, now = new Date(Date.now() + 1000)) =>
  runDueBoardGamePassRenewals({ tenantId: shop.tenantId, renewalId, now });
const change = (id: string, action: "pause" | "resume") =>
  updateBoardGamePassRenewal(shop.tenantId, id, { action }, shop.staffId);
/** Pretend the due date was `days` ago: the renewal has been waiting since then. */
const backdate = (id: string, days: number) => query(`UPDATE bms_board_game_pass_renewals
  SET renew_at = now() - make_interval(days => $3), next_attempt_at = now() - make_interval(days => $3)
  WHERE tenant_id = $1 AND id = $2`, [shop.tenantId, id, days]);
const row = async (id: string) => (await query<any>(
  "SELECT * FROM bms_board_game_pass_renewals WHERE tenant_id=$1 AND id=$2", [shop.tenantId, id])).rows[0];
const passes = async (id: string) => (await query<{ starts_at: Date; expires_at: Date }>(
  "SELECT starts_at, expires_at FROM bms_board_game_member_passes WHERE tenant_id=$1 AND renewal_id=$2 ORDER BY starts_at",
  [shop.tenantId, id])).rows;
const balance = async (code: string) => Number((await query<{ balance: string }>(
  "SELECT balance FROM bms_store_credits WHERE tenant_id=$1 AND code=$2", [shop.tenantId, code])).rows[0].balance);

test("resuming before the due date charges nothing until the due date", async () => {
  const early = await renewal(20, 500);
  await change(early.id, "pause");
  await change(early.id, "resume");
  assert.equal((await run(early.id)).succeeded, 0, "the current pass still has 20 days left");
  assert.equal(await balance(early.code), 500);
  assert.equal((await run(early.id, new Date(Date.now() + 21 * DAY))).succeeded, 1, "it renews when it is really due");
  assert.equal(await balance(early.code), 400);
});

test("a long pause is not billed for the months nobody could play", async () => {
  const paused = await renewal(1, 1000);
  await change(paused.id, "pause");
  await backdate(paused.id, 90);
  await change(paused.id, "resume");
  for (let i = 0; i < 4; i += 1) await run(paused.id);
  const issued = await passes(paused.id);
  assert.equal(issued.length, 1, "one resume sells one period");
  assert.equal(await balance(paused.code), 900);
  assert.ok(issued[0].starts_at.getTime() > Date.now() - 60_000, "the new period starts now, not 90 days ago");
  assert.ok(issued[0].expires_at.getTime() > Date.now() + 29 * DAY);
  assert.equal((await row(paused.id)).renew_at.getTime(), issued[0].expires_at.getTime());
});

test("a renewal unpaid for longer than one period sells one period from the day it is paid", async () => {
  const unpaid = await renewal(1, 0);
  await backdate(unpaid.id, 70);
  assert.equal((await run(unpaid.id)).insufficientCredit, 1);
  await query("UPDATE bms_store_credits SET balance=1000 WHERE tenant_id=$1 AND code=$2", [shop.tenantId, unpaid.code]);
  assert.equal((await row(unpaid.id)).status, "PAST_DUE");
  assert.equal((await run(unpaid.id)).scanned, 0, "the daily retry is not due yet");
  await change(unpaid.id, "resume");
  assert.equal((await run(unpaid.id)).succeeded, 1, "an overdue renewal may be retried at once");
  for (let i = 0; i < 3; i += 1) await run(unpaid.id);
  assert.equal(await balance(unpaid.code), 900);
  const [pass] = await passes(unpaid.id);
  assert.ok(pass.expires_at.getTime() > Date.now() + 29 * DAY);
});

test("resuming a renewal that is already active changes nothing", async () => {
  const active = await renewal(20, 500);
  const before = await row(active.id);
  await change(active.id, "resume");
  assert.deepEqual(await row(active.id), before);
  const audit = await query("SELECT 1 FROM bms_audit_log WHERE tenant_id=$1 AND target=$2 AND action='board_game.pass_renewal_resume'",
    [shop.tenantId, active.id]);
  assert.equal(audit.rowCount, 0, "nothing happened, so there is nothing to record");
});

test("one billing cycle can be charged only once, whatever day it is paid", async () => {
  const once = await renewal(1, 1000);
  await backdate(once.id, 40);
  const due = (await row(once.id)).renew_at;
  assert.equal((await run(once.id)).succeeded, 1);
  // Put the same cycle back, as a restored row or a lost update would.
  await query(`UPDATE bms_board_game_pass_renewals SET renew_at=$3, next_attempt_at=$3 WHERE tenant_id=$1 AND id=$2`,
    [shop.tenantId, once.id, due]);
  assert.equal((await run(once.id, new Date(Date.now() + 60_000))).succeeded, 0);
  assert.equal((await passes(once.id)).length, 1);
  assert.equal(await balance(once.code), 900);
});
