import { test } from "node:test";
import assert from "node:assert/strict";
import { staffWebPreferences, guestWebPreferences, guestMayNavigate, guestFrameMayNavigate, redactExternalReferrer, isMaintenanceShortcut, isStaffPasteShortcut, staffWindowSize } from "../src/window-policy.mjs";

test("staff windows open smaller than the screen and keep a resized window", () => {
  assert.deepEqual(staffWindowSize({ width: 1280, height: 800 }), { width: 960, height: 640 });
  assert.deepEqual(staffWindowSize({ width: 900, height: 650 }), { width: 720, height: 520 });
  assert.deepEqual(staffWindowSize({ width: 1280, height: 800 }, { width: 900, height: 650 }),
    { width: 900, height: 650 });
  assert.deepEqual(staffWindowSize({ width: 800, height: 600 }, { width: 1200, height: 800 }),
    { width: 800, height: 600 });
});

test("maintenance shortcut recognizes the physical K key on macOS", () => {
  const macOptionK = { type: "keyDown", key: "˚", code: "KeyK", control: true, alt: true };
  assert.equal(isMaintenanceShortcut(macOptionK), true);
  assert.equal(isMaintenanceShortcut({ ...macOptionK, type: "keyUp" }), false);
  assert.equal(isMaintenanceShortcut({ ...macOptionK, control: false }), false);
  assert.equal(isMaintenanceShortcut({ ...macOptionK, code: "KeyJ" }), false);
  assert.equal(isMaintenanceShortcut({ ...macOptionK, key: "k", code: "" }), true);
});

test("staff paste shortcut recognizes Command+V across keyboard layouts without other modifiers", () => {
  const commandV = { type: "keyDown", key: "v", code: "KeyV", meta: true, control: false, alt: false, shift: false };
  assert.equal(isStaffPasteShortcut(commandV), true);
  assert.equal(isStaffPasteShortcut({ ...commandV, key: "ใ" }), true);
  assert.equal(isStaffPasteShortcut({ ...commandV, type: "keyUp" }), false);
  assert.equal(isStaffPasteShortcut({ ...commandV, meta: false }), false);
  assert.equal(isStaffPasteShortcut({ ...commandV, alt: true }), false);
  assert.equal(isStaffPasteShortcut({ ...commandV, shift: true }), false);
  assert.equal(isStaffPasteShortcut({ ...commandV, code: "KeyB", key: "b" }), false);
});

test("customer renderer has no staff preload, IPC or persistent partition", () => {
  const staff = staffWebPreferences("/bundled/preload.cjs");
  const guest = guestWebPreferences("bms-kiosk-customer-11111111-1111-4111-8111-111111111111");
  assert.equal(staff.preload, "/bundled/preload.cjs");
  assert.equal(Object.hasOwn(guest, "preload"), false);
  assert.equal(guest.nodeIntegration, false);
  assert.equal(guest.contextIsolation, true);
  assert.equal(guest.sandbox, true);
  assert.equal(guest.partition.startsWith("persist:"), false);
  assert.equal(guestMayNavigate("https://bms.jachoei.com/pos", "https://bms.jachoei.com/kiosk/x"), false);
  assert.equal(guestMayNavigate("https://bms.jachoei.com/kiosk/x", "https://bms.jachoei.com/kiosk/x"), true);
  const headers = { Referer: "https://bms.jachoei.com/kiosk/secret", Accept: "image/webp" };
  assert.deepEqual(redactExternalReferrer("https://images.example.invalid/food.jpg", "https://bms.jachoei.com", headers),
    { Accept: "image/webp" });
  assert.deepEqual(redactExternalReferrer("https://bms.jachoei.com/api/menu", "https://bms.jachoei.com", headers), headers);
});

test("child frames stay on the bound branch origin; the main frame stays on the exact URL", () => {
  const bound = "https://bms.jachoei.com/kiosk/" + "a".repeat(43);
  assert.equal(guestFrameMayNavigate(bound, true, bound), true);
  assert.equal(guestFrameMayNavigate("https://bms.jachoei.com/pos", true, bound), false);
  assert.equal(guestFrameMayNavigate("https://bms.jachoei.com/kiosk/attract/1", false, bound), true);
  assert.equal(guestFrameMayNavigate("about:blank", false, bound), true);
  assert.equal(guestFrameMayNavigate("about:srcdoc", false, bound), true);
  for (const target of ["https://evil.example/", "http://bms.jachoei.com/x", "https://bms.jachoei.com.evil.example/",
    "javascript:alert(1)", "data:text/html,x", "file:///C:/", "not a url"]) {
    assert.equal(guestFrameMayNavigate(target, false, bound), false, target);
  }
});
