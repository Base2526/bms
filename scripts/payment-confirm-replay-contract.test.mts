import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("../apps/web/lib/bms/payments.ts", import.meta.url), "utf8");
const confirm = source.slice(source.indexOf("export async function confirmPayment"), source.indexOf("export type SubmitPartResult"));

test("lost confirmation response reads the committed result without repeating side effects", () => {
  assert.match(confirm, /if \(pay\.rows\[0\]\.status === "CONFIRMED"\) \{[\s\S]*?return \{ status: "CONFIRMED", paymentId, orderPaid:/);
  assert.ok(confirm.indexOf('status === "CONFIRMED"') < confirm.indexOf("auditPaymentTransitionInTx"));
  assert.ok(confirm.indexOf('status === "CONFIRMED"') < confirm.indexOf("notifyOrderActionCommitted"));
  assert.match(confirm, /FOR UPDATE/);
});
