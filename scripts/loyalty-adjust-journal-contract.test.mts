import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import { finishLoyaltyAdjustment, hasPendingLoyaltyAdjustment, prepareLoyaltyAdjustment, type JournalEnvironment } from "../apps/web/lib/loyaltyAdjustJournal.ts";

function fixture() {
  const rows = new Map<string, string>();
  const queues = new Map<string, Promise<void>>();
  const env: JournalEnvironment = {
    storage: {
      getItem: (key) => rows.get(key) ?? null,
      setItem: (key, value) => { rows.set(key, value); },
      removeItem: (key) => { rows.delete(key); },
    },
    locks: {
      async request<T>(name: string, callback: () => Promise<T>): Promise<T> {
        const previous = queues.get(name) ?? Promise.resolve();
        let release!: () => void;
        const current = new Promise<void>((resolve) => { release = resolve; });
        queues.set(name, previous.then(() => current));
        await previous;
        try { return await callback(); } finally { release(); }
      },
    },
    randomUUID,
    digest: async (value) => createHash("sha256").update(value).digest("hex"),
  };
  return { env, rows };
}

const body = { actorId: "staff-1", customerId: "customer-1", points: 50, note: "synthetic fixture reason" };

test("lost response and page reload reuse one durable key without storing raw customer facts", async () => {
  const { env, rows } = fixture();
  const first = await prepareLoyaltyAdjustment(body, env);
  const replay = await prepareLoyaltyAdjustment({ ...body }, env);
  assert.equal(first.status, "READY");
  assert.deepEqual(replay, first);
  assert.equal(await hasPendingLoyaltyAdjustment(body, env), true);
  const stored = [...rows.entries()].flat().join(" ");
  assert.doesNotMatch(stored, /staff-1|customer-1|synthetic fixture reason|"points"|"note"/);
  if (first.status !== "READY") return;
  assert.equal(await finishLoyaltyAdjustment(first.storageKey, first.key, env), true);
  assert.equal(await hasPendingLoyaltyAdjustment(body, env), false);
  const next = await prepareLoyaltyAdjustment(body, env);
  assert.equal(next.status, "READY");
  if (next.status === "READY") assert.notEqual(next.key, first.key);
});

test("changed payload, corrupt record and unavailable storage fail closed", async () => {
  const { env, rows } = fixture();
  const first = await prepareLoyaltyAdjustment(body, env);
  assert.equal(first.status, "READY");
  assert.deepEqual(await prepareLoyaltyAdjustment({ ...body, points: 100 }, env), { status: "CONFLICT" });
  assert.deepEqual(await prepareLoyaltyAdjustment({ ...body, note: "changed" }, env), { status: "CONFLICT" });
  if (first.status !== "READY") return;
  rows.set(first.storageKey, "broken");
  assert.deepEqual(await prepareLoyaltyAdjustment(body, env), { status: "UNAVAILABLE" });
  assert.equal(await finishLoyaltyAdjustment(first.storageKey, first.key, env), false);
  const unavailable = { ...env, storage: { ...env.storage, setItem: () => { throw new Error("quota"); } } };
  rows.clear();
  assert.deepEqual(await prepareLoyaltyAdjustment(body, unavailable), { status: "UNAVAILABLE" });
});

test("concurrent tabs prepare the same request under one lock", async () => {
  const { env } = fixture();
  const results = await Promise.all(Array.from({ length: 8 }, () => prepareLoyaltyAdjustment(body, env)));
  assert.ok(results.every((result) => result.status === "READY"));
  assert.equal(new Set(results.map((result) => result.status === "READY" ? result.key : "bad")).size, 1);
});
