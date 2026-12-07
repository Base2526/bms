// =============================================================
// POS device reads show only the last four phone digits (POS + backend recheck 2026-12-07, K9b).
// -------------------------------------------------------------
// Member search (REST + GraphQL, three-character substring), recent/last sale and deposit lookups
// answer a device token without a cashier PIN and returned full customer phone numbers. Every client
// only displays these values, so the mappers that feed exclusively device surfaces now mask them.
// The restaurant waitlist keeps the guest phone on purpose: it is branch scoped and staff phone the
// guest when the table is ready.
// =============================================================
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { maskPhoneForDevice } from "../apps/web/lib/bms/phoneMask.ts";

const read = (rel: string) => readFileSync(new URL(`../apps/web/${rel}`, import.meta.url), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .split(/\r?\n/)
  .map((line) => line.replace(/^\s*\/\/.*$/, ""))
  .join("\n");

test("maskPhoneForDevice keeps only the last four digits", () => {
  assert.equal(maskPhoneForDevice("0812345678"), "xxxxxx5678");
  assert.equal(maskPhoneForDevice("081-234-5678"), "xxxxxx5678");
  assert.equal(maskPhoneForDevice("+66 81 234 5678"), "xxxxxxx5678");
  assert.equal(maskPhoneForDevice("1234"), "xxxx", "a short value never shows itself whole");
  assert.equal(maskPhoneForDevice(""), null);
  assert.equal(maskPhoneForDevice(null), null);
  assert.equal(maskPhoneForDevice(undefined), null);
});

test("the device-only mappers mask the phone", () => {
  assert.match(read("lib/bms/membership.ts"), /phone: maskPhoneForDevice\(member\.phone\),/);
  assert.match(read("lib/bms/pos.ts"), /memberPhone: maskPhoneForDevice\(row\.member_phone\),/);
  assert.match(read("lib/bms/deposits.ts"), /customerPhone: maskPhoneForDevice\(r\.customer_phone\),/);
});

test("masked mappers stay device-only: no admin GraphQL or admin route imports them", () => {
  const pos = read("graphql/bmsPos.ts") + read("graphql/bmsMembership.ts");
  assert.equal(/toPosMemberSummary|listRecentPosSales|getLatestPosSale|searchDeposits|listDeposits/.test(pos), false,
    "an admin screen that needs the full number must use its own read, not these device mappers");
});
