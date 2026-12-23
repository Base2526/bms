// =============================================================
// What an exception may leave behind on a path that handles PINs, tokens and customer text.
// -------------------------------------------------------------
// The position in our code is what makes a POS fault fixable, and an exception message is where
// customer data travels. Both live in the same `stack` string, so the split is attacked here.
// =============================================================
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { knownDiagnosticCode } from "../apps/web/scheduler/diagnostics.mjs";
import { loadWithStubs } from "./testing/webhookHarness.mts";

const { safeErrorEvidence, errorEvidenceLabel, errorEvidenceStack, errorEvidenceTrail } = loadWithStubs("apps/web/lib/log/errorEvidence.ts", {
  "../../scheduler/diagnostics.mjs": { knownDiagnosticCode },
});
const root = path.resolve(import.meta.dirname, "..");
const PRIVATE = "PIN 1234 สมชาย 0890000000 customer@example.com Bearer secret";
const fault = (message: string, trace: string[], extra: Record<string, unknown> = {}) => {
  const error = Object.assign(new Error(message), extra);
  error.stack = [`${error.name}: ${message}`, ...trace.map((line) => `    at ${line}`)].join("\n");
  return error;
};

test("a real failure yields its class, SQLSTATE and repository positions without the machine path", () => {
  const evidence = safeErrorEvidence(fault(PRIVATE, [
    "handleSale (C:\\Users\\PRIVATE_PERSON\\bms\\apps\\web\\lib\\bms\\pos.ts:42:8)",
    "Client.query (/srv/PRIVATE_HOST/apps/web/node_modules/pg/lib/client.js:545:17)",
    "async handlePOST (/app/apps/web/.next/server/webpack:/app/api/pos/sale/route.ts:12:3)",
    "node:internal/process/task_queues:103:5",
  ], { name: "error", code: "42703" }));
  assert.deepEqual(evidence, {
    name: "DatabaseError", sqlstate: "42703", code: null,
    frames: ["apps/web/lib/bms/pos.ts:42:8", "node_modules/pg/lib/client.js:545:17", "apps/web/app/api/pos/sale/route.ts:12:3"],
    faultFrame: "apps/web/lib/bms/pos.ts:42:8",
  });
  assert.equal(errorEvidenceLabel(evidence), "DatabaseError (42703)");
  assert.equal(errorEvidenceStack(evidence)!.split("\n")[0], "    at apps/web/lib/bms/pos.ts:42:8");
});

test("a dependency frame is evidence, but the fault is our first own frame", () => {
  const evidence = safeErrorEvidence(fault("x", ["q (/app/apps/web/node_modules/pg/lib/client.js:1:2)", "f (/app/apps/web/lib/a.ts:3:4)"]));
  assert.equal(evidence.faultFrame, "apps/web/lib/a.ts:3:4");
  assert.equal(safeErrorEvidence(fault("x", ["q (/app/node_modules/pg/lib/client.js:1:2)"])).faultFrame, "node_modules/pg/lib/client.js:1:2");
});

test("two failing queries are two faults although both pass through the pool wrapper", () => {
  const query = (caller: string) => safeErrorEvidence(fault("x", [
    "a (/app/apps/web/node_modules/pg-pool/index.js:45:11)", "async query (/app/apps/web/lib/db.ts:99:12)", `async f (/app/${caller})`,
  ], { code: "42703" }));
  const [products, session] = [query("apps/web/lib/bms/products.ts:437:15"), query("apps/web/lib/bms/pos.ts:1672:15")];
  assert.equal(products.faultFrame, "apps/web/lib/bms/products.ts:437:15");
  assert.equal(session.faultFrame, "apps/web/lib/bms/pos.ts:1672:15");
  assert.notEqual(errorEvidenceTrail(products), errorEvidenceTrail(session));
  // A built chunk hides which frame is the wrapper; the trail still separates the callers.
  const built = (offset: number) => errorEvidenceTrail(safeErrorEvidence(fault("x", ["async q (/app/apps/web/.next/server/chunks/1.js:8:2108)", `async f (/app/apps/web/.next/server/chunks/2.js:1:${offset})`])));
  assert.notEqual(built(10), built(20));
  assert.equal(errorEvidenceTrail({ frames: [] }), null);
});

test("lines inside a message that look like frames are never kept", () => {
  const forged = `${PRIVATE}\n    at leak (/app/apps/web/lib/customer-0890000000.ts:12:34)\n    at apps/web/lib/PIN1234.ts:1:1`;
  const evidence = safeErrorEvidence(fault(forged, ["real (/app/apps/web/lib/bms/pos.ts:7:9)"]));
  assert.deepEqual(evidence.frames, ["apps/web/lib/bms/pos.ts:7:9"]);
  // The message was replaced after the throw, so the old one still sits inside the stack.
  const changed = fault(forged, ["real (/app/apps/web/lib/bms/pos.ts:7:9)"]);
  changed.message = "rewritten";
  assert.deepEqual(safeErrorEvidence(changed).frames, []);
  const emptied = fault(forged, ["real (/app/apps/web/lib/bms/pos.ts:7:9)"]);
  emptied.message = "";
  assert.doesNotMatch(JSON.stringify(safeErrorEvidence(emptied)), /0890000000|PIN1234/);
});

test("name and code are lists, so neither becomes a free-text channel", () => {
  for (const [name, code] of [["SomchaiError", "secret error code"], [PRIVATE, "ESOMCHAI"], ["x".repeat(5_000), "SECRT"], [42, 42703], [null, { toString: () => PRIVATE }]]) {
    const evidence = safeErrorEvidence({ name, code, message: PRIVATE, stack: PRIVATE });
    assert.deepEqual(evidence, { name: "Error", sqlstate: null, code: null, frames: [], faultFrame: null });
  }
  assert.equal(safeErrorEvidence(Object.assign(new TypeError("x"), { code: "ECONNREFUSED" })).code, "ECONNREFUSED");
});

test("the wrapped fault is found through originalError and cause, bounded and cycle-safe", () => {
  const inner = fault(PRIVATE, ["insert (/app/apps/web/lib/bms/orders.ts:9:9)"], { name: "error", code: "23505" });
  const wrapped = Object.assign(fault("GraphQL", ["execute (/app/node_modules/graphql/execute.js:1:1)"]), { name: "GraphQLError", originalError: inner });
  const evidence = safeErrorEvidence(wrapped);
  assert.deepEqual([evidence.name, evidence.sqlstate, evidence.faultFrame], ["DatabaseError", "23505", "apps/web/lib/bms/orders.ts:9:9"]);

  const loop: any = fault("a", ["f (/app/apps/web/lib/a.ts:1:1)"]);
  loop.cause = { cause: loop, originalError: loop };
  assert.equal(safeErrorEvidence(loop).faultFrame, "apps/web/lib/a.ts:1:1");

  let deep: any = fault("bottom", ["f (/app/apps/web/lib/deep.ts:1:1)"], { code: "42P01" });
  for (let i = 0; i < 50; i += 1) deep = { cause: deep };
  assert.equal(safeErrorEvidence(deep).sqlstate, null, "a long chain is cut, not walked");
});

test("a hostile value cannot throw out of the error handler", () => {
  const trap = new Proxy({}, { get() { throw new Error(PRIVATE); } });
  for (const value of [null, undefined, "text", 5, trap, { stack: 5, message: {} }, { message: "m", stack: "m" + "\n    at x".repeat(200_000) }]) {
    assert.deepEqual(safeErrorEvidence(value).frames, []);
  }
});

test("every error name our server code sets is on the list", () => {
  const files = (dir: string): string[] => readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    const file = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : files(file);
    return /\.tsx?$/.test(entry.name) ? [file] : [];
  });
  const names = ["apps/web/lib", "apps/web/graphql", "apps/web/app/api", "packages/pos-client-core/src", "packages/realtime/src"]
    .flatMap(files).flatMap((file) => [...readFileSync(path.join(root, file), "utf8").matchAll(/this\.name = ["'](\w+)["']/g)].map((match) => match[1]));
  assert.ok(names.length > 10, "the scan still finds our classes");
  assert.deepEqual([...new Set(names)].filter((name) => safeErrorEvidence({ name }).name !== name), []);
});
