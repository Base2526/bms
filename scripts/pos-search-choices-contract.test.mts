import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { posSearchChoices } from "../apps/web/lib/pos/searchChoices";

const read = (file: string) => readFileSync(new URL(`../apps/web/${file}`, import.meta.url), "utf8");

test("a recipe menu whose own stock is 0 can be picked from the search result", () => {
  const choices = posSearchChoices({
    availability: "AVAILABLE", stockTracked: false, availableTotal: 0,
    availableSizes: [{ size: "STD", available: 0 }],
  });
  assert.deepEqual(choices.rowPick, { size: "STD" });
  assert.deepEqual(choices.sizes.map((variant) => variant.size), ["STD"]);
});

test("a recipe menu with several sizes offers every size and does not guess one", () => {
  const choices = posSearchChoices({
    availability: "AVAILABLE", stockTracked: false, availableTotal: 0,
    availableSizes: [{ size: "S", available: 0 }, { size: "L", available: 0 }],
  });
  assert.equal(choices.rowPick, null);
  assert.deepEqual(choices.sizes.map((variant) => variant.size), ["S", "L"]);
});

test("a non-stock product without a size row is resolved by its code, never silently ignored", () => {
  const choices = posSearchChoices({ availability: "AVAILABLE", stockTracked: false, availableTotal: 0, availableSizes: [] });
  assert.deepEqual(choices.rowPick, { size: null });
});

test("real stock keeps its rule: a size with nothing left cannot be picked", () => {
  const availableSizes = [{ size: "S", available: 0 }, { size: "M", available: 4 }];
  for (const stockTracked of [true, undefined]) {
    const choices = posSearchChoices({ availability: "AVAILABLE", stockTracked, availableTotal: 4, availableSizes });
    assert.deepEqual(choices.sizes.map((variant) => variant.size), ["M"]);
    assert.deepEqual(choices.rowPick, { size: "M" });
  }
  const empty = posSearchChoices({ stockTracked: true, availableTotal: 0, availableSizes: [{ size: "S", available: 0 }] });
  assert.equal(empty.rowPick, null);
  assert.deepEqual(empty.sizes, []);
});

test("a menu marked sold out today cannot be picked, whatever its stock policy", () => {
  for (const stockTracked of [true, false]) {
    const choices = posSearchChoices({
      availability: "SOLD_OUT_TODAY", stockTracked, availableTotal: 5, availableSizes: [{ size: "STD", available: 5 }],
    });
    assert.equal(choices.soldOutToday, true);
    assert.equal(choices.rowPick, null);
    assert.deepEqual(choices.sizes, []);
  }
});

test("both register routes tell the screen whether the number is real stock", () => {
  assert.match(read("app/api/pos/search/route.ts"),
    /stockTracked: item\.stockPolicy !== "RECIPE" && item\.stockPolicy !== "NON_STOCK"/);
  const scan = read("app/api/pos/scan/route.ts");
  assert.match(scan, /isPosVariantStockTracked\(device\.tenantId, hit\.sku\)/);
  assert.match(scan, /available,\s+stockTracked,/);
});
