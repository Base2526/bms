import assert from "node:assert/strict";
import crypto from "node:crypto";
import { Readable } from "node:stream";
import test from "node:test";
import { loadWithStubs } from "./testing/webhookHarness.mts";

function fixture(deleteFails = false) {
  const written: string[] = [];
  const deleted: string[] = [];
  const databaseError = new Error("FAKE metadata insert failed");
  const storage = loadWithStubs("apps/web/lib/storage.ts", {
    crypto: { default: crypto },
    stream: { Readable },
    "@/lib/db": { query: async () => { throw databaseError; } },
    "@/lib/storageDrivers": {
      getStorageDriver: () => ({
        write: async (key: string) => { written.push(key); },
        writeStream: async (key: string) => {
          written.push(key);
          return { size: 4, checksum: "FAKE-checksum" };
        },
        delete: async (key: string) => {
          deleted.push(key);
          if (deleteFails) throw new Error("FAKE storage delete failed");
        },
      }),
      toStorageKey: (key: string) => key,
    },
    "@/lib/storageDrivers/local": { STORAGE_DIR: "/tmp/FAKE" },
  });
  return { storage, written, deleted, databaseError };
}

test("file, buffer and stream writes remove orphaned bytes when metadata insert fails", async () => {
  const { storage, written, deleted, databaseError } = fixture();
  const file = new File([Buffer.from("FAKE")], "FAKE.png", { type: "image/png" });
  await assert.rejects(storage.persistWebFile(file, undefined, "private", "tenant-a"),
    (error: unknown) => error === databaseError);
  await assert.rejects(storage.persistBuffer(Buffer.from("FAKE"), "FAKE.txt", "text/plain", "private", "tenant-a"),
    (error: unknown) => error === databaseError);
  await assert.rejects(storage.persistUploadStream({
    filename: "FAKE.png", mimetype: "image/png", createReadStream: () => Readable.from([Buffer.from("FAKE")]),
  }, undefined, { tenantId: "tenant-a" }), (error: unknown) => error === databaseError);
  assert.equal(written.length, 3);
  assert.deepEqual(deleted, written);
});

test("storage cleanup failure preserves the metadata failure", async () => {
  const { storage, written, deleted, databaseError } = fixture(true);
  await assert.rejects(storage.persistBuffer(Buffer.from("FAKE"), "FAKE.txt", "text/plain"),
    (error: unknown) => error === databaseError);
  assert.deepEqual(deleted, written);
});
