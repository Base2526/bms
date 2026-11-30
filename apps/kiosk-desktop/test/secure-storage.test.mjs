import { test } from "node:test";
import assert from "node:assert/strict";
import { kioskSecureStorageReady } from "../src/secure-storage.mjs";

test("Linux kiosk accepts only identified encrypted keyring backends", () => {
  for (const backend of ["gnome_libsecret", "kwallet", "kwallet5", "kwallet6"]) {
    assert.equal(kioskSecureStorageReady("linux", true, backend), true);
  }
  for (const backend of ["basic_text", "unknown", null, undefined]) {
    assert.equal(kioskSecureStorageReady("linux", true, backend), false);
  }
  assert.equal(kioskSecureStorageReady("linux", false, "gnome_libsecret"), false);
  assert.equal(kioskSecureStorageReady("win32", true, "basic_text"), false);
});
