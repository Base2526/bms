// Screens must not call unknown money zero, call a pending refund finished, or change stock without a warning.
// Source checks only: they prove the wiring, not how the dialog looks. The amounts are proven on a real
// schema by order-money-recheck-db-contract.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path: string) => readFileSync(new URL(`../apps/${path}`, import.meta.url), "utf8")
  .replace(/\r\n/g, "\n").replace(/^\s*\/\/.*$/gm, "");
const admin = (page: string) => read(`web/app/(admin)/admin/${page}/page.tsx`);
const before = (source: string, first: string, second: string) => {
  const [a, b] = [source.indexOf(first), source.indexOf(second)];
  assert.ok(a >= 0, `missing: ${first}`);
  assert.ok(b > a, `${second} must come after: ${first}`);
};
const pos = read("web/app/(pos)/pos/page.tsx");

test("unknown gross profit is never shown as zero", () => {
  const reports = admin("reports");
  assert.doesNotMatch(reports, /profit\?\.(?:profit|marginPct) \?\? 0/);
  assert.equal(reports.match(/profit\?\.(?:profit|marginPct) \?\? t\("admin_reports\.profit_unknown"\)/g)?.length, 2);
});

test("the billing page carries no internal design notes", () => {
  assert.doesNotMatch(admin("billing"), /advice_/);
  for (const lang of ["th", "en"]) assert.doesNotMatch(read(`web/i18n/${lang}.ts`), /advice_(?:credits|ledger|byok)_/);
});

test("wastage asks before stock is cut", () => {
  before(admin("wastage"), "if (!accepted) return;", "await record({");
});

test("recording a second payment for one order asks first", () => {
  const payment = admin("payment");
  assert.match(payment, /bmsPayments\(orderId: \$orderId, status: PENDING/);
  before(payment, 'title: t("admin_payment.duplicate_title")', "submit({ variables: {");
});

test("receiving an expired lot asks first on Admin, the register and mobile", () => {
  before(admin("purchase"), 'title: t("admin_purchase.receive_expired_title")', "setPendingReceipt(variables);");
  before(pos, "const expired = stockReceiveUncertain", 'action: "receive",');
  before(read("mobile/src/screens/operations/PurchaseReceiving.tsx"), "if (expired.length)", "await savePendingPurchaseReceipt(");
});

test("a void with money still owed does not say the refund is done", () => {
  before(pos, "Number(data.pendingRefundAmount ?? 0) > 0", "ยกเลิกบิลแล้ว · คืนเงิน ฿{v0}");
  assert.match(read("mobile/src/screens/sell/SaleDetailScreen.tsx"), /result\.settlementStatus === 'PENDING'/);
});

test("choosing a damaged return tells staff the item goes back to sellable stock", () => {
  for (const source of [pos, read("mobile/src/screens/sell/SaleDetailScreen.tsx")]) {
    assert.match(source, /DAMAGED[\s\S]{0,60}QUALITY_ISSUE[\s\S]{0,260}ของที่รับคืนจะกลับเข้าสต็อกพร้อมขาย/);
  }
});
