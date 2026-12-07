import assert from "node:assert/strict";
import test from "node:test";
import { readKioskHandoff } from "../apps/web/lib/pos/kioskHandoff.ts";

test("shift handoff shows a count only when both server counts are valid", () => {
  assert.deepEqual(readKioskHandoff({ pendingCount: 0, openShiftCount: 1 }),
    { pendingCount: 0, openShiftCount: 1 });
  for (const value of [null, {}, { pendingCount: 2 }, { openShiftCount: 1 },
    { pendingCount: "0", openShiftCount: 1 },
    { pendingCount: -1, openShiftCount: 1 },
    { pendingCount: 0, openShiftCount: Number.NaN }]) {
    assert.equal(readKioskHandoff(value), null);
  }
});
