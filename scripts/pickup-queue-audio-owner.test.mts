import assert from "node:assert/strict";
import test from "node:test";
import { shouldPlayCashierQueueAnnouncement } from "../apps/web/lib/pos/cashierQueueAudio.ts";
import { markQueueBoardAudioPresent, clearQueueBoardAudioPresent } from "../apps/web/lib/pos/queueBoardAudioPresence.ts";

test("managed queue audio owner prevents a second cashier announcement", async () => {
  const previousWindow = globalThis.window;
  let muted = false;
  let audioDisplayId: string | null = "ipad";
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => key.includes("queueBoardSound") && muted ? "0" : values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
  globalThis.window = {
    bmsDesktop: {
      getQueueDisplayState: async () => ({ audioDisplayId, activeDisplayIds: ["ipad"] }),
      getStorageNamespace: async () => "paired-till",
    },
    localStorage: storage,
  } as unknown as Window & typeof globalThis;
  try {
    assert.equal(await shouldPlayCashierQueueAnnouncement("device-token"), true,
      "a screen still starting audio must not silence the cashier");
    const ownMark = markQueueBoardAudioPresent("paired-till");
    assert.equal(await shouldPlayCashierQueueAnnouncement("device-token"), false);
    const presenceKey = [...values.keys()].find((key) => key.includes("queueBoardAudioPresence"))!;
    values.set(presenceKey, String(Date.now() - 4000));
    assert.equal(await shouldPlayCashierQueueAnnouncement("device-token"), true,
      "an old board signal must not silence a new call");
    const renewedMark = markQueueBoardAudioPresent("paired-till");
    clearQueueBoardAudioPresent("paired-till", ownMark);
    assert.equal(await shouldPlayCashierQueueAnnouncement("device-token"), false,
      "closing an earlier window must not erase the current audio owner's signal");
    muted = true;
    assert.equal(await shouldPlayCashierQueueAnnouncement("device-token"), true);
    muted = false;
    clearQueueBoardAudioPresent("paired-till", renewedMark);
    assert.equal(await shouldPlayCashierQueueAnnouncement("device-token"), true,
      "a disconnected screen hands audio back to the cashier");
    audioDisplayId = null;
    assert.equal(await shouldPlayCashierQueueAnnouncement("device-token"), true);
  } finally {
    globalThis.window = previousWindow;
  }
});

test("a legacy queue popup can own sound without Desktop display IPC", async () => {
  const previousWindow = globalThis.window;
  const values = new Map<string, string>();
  globalThis.window = { localStorage: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  } } as unknown as Window & typeof globalThis;
  try {
    const mark = markQueueBoardAudioPresent("device-token");
    assert.equal(await shouldPlayCashierQueueAnnouncement("device-token"), false);
    clearQueueBoardAudioPresent("device-token", mark);
    assert.equal(await shouldPlayCashierQueueAnnouncement("device-token"), true);
  } finally {
    globalThis.window = previousWindow;
  }
});
