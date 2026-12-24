// Production positions: a chunk offset becomes a source line, and the process log keeps a line
// even in a build whose console calls were removed.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as fsPromises from "node:fs/promises";
import * as nodeModule from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { knownDiagnosticCode } from "../apps/web/scheduler/diagnostics.mjs";
import { loadWithStubs } from "./testing/webhookHarness.mts";

const evidenceModule = loadWithStubs("apps/web/lib/log/errorEvidence.ts", { "../../scheduler/diagnostics.mjs": { knownDiagnosticCode } });
const release = loadWithStubs("apps/web/lib/log/serverRelease.ts", {});
let reads: string[] = [];
const load = () => loadWithStubs("apps/web/lib/log/faultEvidence.server.ts", {
  "server-only": {}, "node:module": nodeModule, "node:path": { default: path },
  "node:fs/promises": { readFile: (file: string, encoding: "utf8") => { reads.push(file); return fsPromises.readFile(file, encoding); } },
  "./errorEvidence": evidenceModule, "./serverRelease": release,
});
const evidence = (...frames: string[]) => ({ name: "Error", sqlstate: null, code: null, frames, faultFrame: frames[0] ?? null });

test("a chunk position resolves to the source line and each map is read once", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "bms-maps-"));
  const cwd = process.cwd();
  try {
    mkdirSync(path.join(dir, ".next/server/chunks"), { recursive: true });
    writeFileSync(path.join(dir, ".next/server/chunks/12.js.map"), JSON.stringify({
      version: 3, names: [], mappings: "AAAA,UCSI", // column 0: first source 1:1 · column 10: second source 10:5
      sources: ["webpack://_N_E/./node_modules/pg/lib/client.js", "webpack://web/./lib/bms/pos.ts"],
    }));
    process.chdir(dir);
    reads = [];
    const { locateEvidence } = load();
    const input = evidence("apps/web/.next/server/chunks/12.js:1:1", "apps/web/.next/server/chunks/12.js:1:11", "apps/web/.next/server/chunks/99.js:1:7");
    const located = await locateEvidence(input);
    assert.deepEqual(located.frames, ["node_modules/pg/lib/client.js:1:1", "apps/web/lib/bms/pos.ts:10:5", "apps/web/.next/server/chunks/99.js:1:7"]);
    assert.equal(located.faultFrame, "apps/web/lib/bms/pos.ts:10:5");
    assert.equal(reads.length, 2);
    await locateEvidence(input);
    assert.equal(reads.length, 2, "answers, including a missing map, are remembered");
  } finally { process.chdir(cwd); rmSync(dir, { recursive: true, force: true }); }
});

test("a frame cannot point the reader outside the server build", async () => {
  reads = [];
  await load().locateEvidence(evidence("apps/web/.next/server/../../../secret.js:1:1", "apps/web/lib/a.ts:1:1"));
  assert.deepEqual(reads, []);
});

test("the release is a commit or \"unknown\", never whatever the environment holds", () => {
  const { normalizeRelease } = release;
  const commit = "900A397B8f1e2d3c4b5a69788796a5b4c3d2e1f0";
  assert.equal(normalizeRelease(commit), "900a397b8f1e");
  for (const value of [undefined, "", "unknown", "main", "900a397", `${commit}ff`, "https://token@host/x", " ; rm -rf"]) {
    assert.equal(normalizeRelease(value), "unknown", String(value));
  }
});

test("the fallback line survives removeConsole and carries only what it was given", () => {
  assert.match(readFileSync(new URL("../apps/web/next.config.js", import.meta.url), "utf8"), /removeConsole: true/);
  const written: string[] = [];
  const original = process.stderr.write;
  process.stderr.write = ((text: string) => { written.push(text); return true; }) as typeof process.stderr.write;
  try { load().writeFaultLine("api.route.unhandled", { routeName: "POST /api/pos/sale", error: "DatabaseError (42703)" }); }
  finally { process.stderr.write = original; }
  assert.equal(written.length, 1);
  const line = JSON.parse(written[0]);
  assert.deepEqual([line.event, line.routeName, line.error, line.release], ["api.route.unhandled", "POST /api/pos/sale", "DatabaseError (42703)", "unknown"]);
  assert.doesNotMatch(readFileSync(new URL("../apps/web/lib/log/faultEvidence.server.ts", import.meta.url), "utf8").replace(/^\s*(?:\/\/|\*).*$/gm, ""), /console\./);
});

test("server maps stay out of the public build output", () => {
  const config = readFileSync(new URL("../apps/web/next.config.js", import.meta.url), "utf8");
  // Always-on maps got the production image build killed for memory, so they are opt-in.
  assert.match(config, /serverSourceMaps: process\.env\.NEXT_SERVER_SOURCE_MAPS === "1"/);
  assert.match(config, /productionBrowserSourceMaps: false/);
});
