// Setting up a register in a plain browser: pairing by code without the app, and a printer test that is not a sale.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildDrawerKick, buildPrinterTestPage } from "../apps/web/lib/pos/escpos.ts";

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const page = read("apps/web/app/(pos)/pos/page.tsx");
const slice = (source: string, from: string, to: string) => {
  const start = source.indexOf(from); const end = source.indexOf(to, start + from.length);
  assert.ok(start >= 0 && end > start, `${from} … ${to}`);
  return source.slice(start, end);
};

test("the test page is short, cut, and never opens the drawer or looks like a bill", () => {
  const bytes = buildPrinterTestPage({ title: "Test page, not a receipt", lines: ["Register: POS-01", "ภาษาไทย", "x".repeat(60)] }, { columns: 32 });
  const has = (sequence: number[]) => bytes.some((_, at) => sequence.every((value, offset) => bytes[at + offset] === value));
  assert.ok(has([0x1b, 0x40]) && has([0x1d, 0x56, 0x42]), "reset and cut");
  assert.ok(!has([0x1b, 0x70]), "drawer pulse");
  assert.ok(!has([0x1d, 0x6b]), "barcode");
  assert.ok([...buildDrawerKick()].join().includes("27,112"), "the drawer check above looks for the right bytes");
  const text = String.fromCharCode(...bytes);
  assert.match(text, /Test page, not a receipt/);
  assert.ok(text.split("\n").every((line) => line.replace(/[^ -~\u00a1-\u00fb]/g, "").length <= 40), "long lines wrap");
});

test("printing a test calls no server, opens no drawer and only claims it was sent", () => {
  const body = slice(page, "async function printTestPage()", "async function setupPrinter()");
  assert.match(body, /buildPrinterTestPage\(/);
  assert.match(body, /printBrowserTarget\("test"\)/);
  assert.doesNotMatch(body, /fetch\(|posFetch|buildDrawerKick|buildReceipt|setReceipt|idempotencyKey/);
  assert.match(body, /ส่งใบทดสอบไปที่เครื่องพิมพ์แล้ว/);
  assert.doesNotMatch(body, /พิมพ์สำเร็จ/);
  // The Desktop app has its own test print with a chosen printer.
  assert.match(page, /\{!hasDesktopPrinterBridge\(\) && \(\s*<button onClick=\{\(\) => void printTestPage\(\)\}/);
  const css = read("apps/web/app/globals.css");
  assert.match(css, /body\[data-pos-print-target="test"\] > :not\(#pos-printer-test\)/);
  assert.match(css, /@media screen \{\s*#pos-printer-test \{ display: none; \}/);
});

test("the pairing dialog explains the browser way and copies the code without leaking it", () => {
  const admin = read("apps/web/app/(admin)/admin/pos-devices/page.tsx");
  const dialog = slice(admin, "one_time_qr_code_label_m2a04", "</Modal>");
  assert.match(dialog, /copyPairingValue\(pairingCode\.code,/);
  assert.match(dialog, /one_time_qr_browser_help_m2a11", \{ v0: `\$\{serverUrl\}\/pos` \}/);
  assert.doesNotMatch(admin, /console\.\w+\([^)]*pairingCode|\?code=|#code=/);
  for (const file of ["th", "en"]) {
    const texts = read(`apps/web/i18n/${file}.ts`);
    assert.match(texts, /one_time_qr_copy_code_m2a10: "/, file);
    assert.match(texts, /one_time_qr_browser_help_m2a11: ".*\{v0\}/, file);
  }
});
