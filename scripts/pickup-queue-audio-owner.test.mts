import assert from "node:assert/strict";
import test from "node:test";
import { shouldPlayCashierQueueAnnouncement } from "../apps/web/lib/pos/cashierQueueAudio.ts";

test("managed queue audio owner prevents a second cashier announcement", async () => {
  const previousWindow = globalThis.window;
  let muted = false;
  let audioDisplayId: string | null = "ipad";
  const storage = {
    getItem: () => muted ? "0" : null,
  };
  globalThis.window = {
    bmsDesktop: {
      getQueueDisplayState: async () => ({ audioDisplayId, activeDisplayIds: ["ipad"] }),
      getStorageNamespace: async () => "paired-till",
    },
    localStorage: storage,
  } as unknown as Window & typeof globalThis;
  try {
    assert.equal(await shouldPlayCashierQueueAnnouncement("device-token"), false);
    muted = true;
    assert.equal(await shouldPlayCashierQueueAnnouncement("device-token"), true);
    muted = false;
    audioDisplayId = null;
    assert.equal(await shouldPlayCashierQueueAnnouncement("device-token"), true);
  } finally {
    globalThis.window = previousWindow;
  }
});
