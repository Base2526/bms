import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createKioskConfigStore, KioskConfigRestoreError, LOCKED_MODE, STAFF_WINDOW_MODE, displayModeForDevice } from "../src/config-store.mjs";
import { kioskSecureStorageReady } from "../src/secure-storage.mjs";

const config = { url: `https://bms.jachoei.com/kiosk/${"a".repeat(43)}`,
  deviceToken: `bmsk_${"b".repeat(43)}` };
test("Mac defaults new and legacy devices to a window but honors explicit locked mode", () => {
  assert.equal(displayModeForDevice(null, "darwin"), STAFF_WINDOW_MODE);
  assert.equal(displayModeForDevice(config, "darwin"), STAFF_WINDOW_MODE);
  assert.equal(displayModeForDevice({ ...config, displayMode: LOCKED_MODE }, "darwin"), LOCKED_MODE);
  assert.equal(displayModeForDevice({ ...config, displayMode: STAFF_WINDOW_MODE }, "darwin"), STAFF_WINDOW_MODE);
  assert.equal(displayModeForDevice(config, "win32"), LOCKED_MODE);
});
test("encrypted config is atomic, absent config is distinct from corruption", async () => {
  const dir = await mkdtemp(join(tmpdir(), "bms-kiosk-test-"));
  try {
    const file = join(dir, "config.json");
    const store = createKioskConfigStore(file, (s) => Buffer.from(s).toString("base64"),
      (s) => Buffer.from(s, "base64").toString(), ["https://bms.jachoei.com"]);
    assert.equal(await store.read(), null);
    await store.write(config);
    assert.deepEqual(await store.read(), config);
    const rotated = { ...config, url: `https://bms.jachoei.com/kiosk/${"c".repeat(43)}` };
    await store.write(rotated);
    assert.deepEqual(await store.read(), rotated);
    const staffWindow = { ...rotated, displayMode: STAFF_WINDOW_MODE };
    await store.write(staffWindow);
    assert.deepEqual(await store.read(), staffWindow);
    const locked = { ...rotated, displayMode: LOCKED_MODE };
    await store.write(locked);
    assert.deepEqual(await store.read(), locked);
    await store.write(staffWindow);
    const raw = await readFile(file, "utf8");
    assert.equal(raw.includes(config.deviceToken), false);
    assert.equal(raw.includes(config.url), false);
    assert.equal(raw.includes(rotated.url), false);
    assert.equal(raw.includes(STAFF_WINDOW_MODE), false);
    await assert.rejects(store.write({ ...staffWindow, displayMode: "UNKNOWN" }), /Invalid kiosk configuration/);
    let backend = "gnome_libsecret";
    const checked = createKioskConfigStore(file, (s) => {
      if (!kioskSecureStorageReady("linux", true, backend)) throw Error("keyring unavailable");
      return Buffer.from(s).toString("base64");
    }, (s) => Buffer.from(s, "base64").toString(), ["https://bms.jachoei.com"]);
    backend = "basic_text";
    await assert.rejects(checked.write(config), /keyring unavailable/);
    assert.deepEqual(await store.read(), staffWindow, "a keyring fallback must not replace encrypted configuration");
    const broken = createKioskConfigStore(file, () => "", () => { throw Error("lost OS key"); }, ["https://bms.jachoei.com"]);
    await assert.rejects(broken.read(), KioskConfigRestoreError);
    assert.deepEqual(await store.read(), staffWindow);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
