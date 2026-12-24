// A socket that closes while Redis is still granting its place must give that place back.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

// By path: the name "graphql" is a folder alias of apps/web here.
const load = (file: string) => createRequire(import.meta.url)(fileURLToPath(new URL(`../apps/ws/node_modules/${file}`, import.meta.url)));
const { makeServer } = load("graphql-ws/lib/index.js");
const { buildSchema } = load("graphql/index.js");
const gateway = readFileSync(new URL("../apps/ws/src/ws.ts", import.meta.url), "utf8").replace(/^\s*\/\/.*$/gm, "");

test("graphql-ws reports an early close through onClose only, which is where the gateway cleans up", async () => {
  const calls: string[] = [];
  let connecting!: () => void;
  const started = new Promise<void>((done) => { connecting = done; });
  const server = makeServer({
    schema: buildSchema("type Query { ok: Boolean }"),
    onConnect: () => { connecting(); return new Promise<boolean>(() => undefined); },
    onDisconnect: () => { calls.push("disconnect"); },
    onClose: () => { calls.push("close"); },
  });
  let receive!: (data: string) => Promise<void>;
  const closed = server.opened({ protocol: "graphql-transport-ws", send: async () => undefined, close: () => undefined,
    onMessage: (listener: (data: string) => Promise<void>) => { receive = listener; } }, {});
  void receive(JSON.stringify({ type: "connection_init" }));
  await started;
  await closed(1006, "");
  assert.deepEqual(calls, ["close"]);
  assert.match(gateway, /onClose: async \(ctx\) => \{[\s\S]{0,700}releaseRealtimeConnectionLease\(state\.leaseKeys\)/);
  assert.doesNotMatch(gateway, /onDisconnect:/);
});

test("the gateway returns a place that was granted after the socket had gone", () => {
  const acquired = gateway.indexOf("await acquireRealtimeConnectionLease(");
  const check = gateway.search(/if \(socket\.readyState !== WebSocket\.OPEN\) \{\s*await releaseRealtimeConnectionLease\(limits\.map\(\(item\) => item\.key\)\);\s*throw new Error\("SOCKET_CLOSED"\)/);
  const stored = gateway.indexOf("states.set(socket, {");
  assert.ok(acquired > 0 && check > acquired && stored > check, "acquire → still open? → remember");
});
