import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { reconcileFeatureInventory } from "./featureInventoryReconciliation.mts";

const root = path.resolve(import.meta.dirname, "..");
const cli = path.join(root, "apps/web/node_modules/tsx/dist/cli.mjs");
const script = path.join(root, "scripts/release-features.mts");
const run = (...args: string[]) => spawnSync(process.execPath, [cli, script, ...args], {
  cwd: root, encoding: "utf8",
});

test("release inventory validates its evidence and emits a commit-bound diff", () => {
  const checked = run("--check");
  assert.equal(checked.status, 0, checked.stderr);
  const temporary = mkdtempSync(path.join(os.tmpdir(), "bms-release-feature-test-"));
  try {
    const first = path.join(temporary, "first");
    const second = path.join(temporary, "second");
    const initial = run("--version", "test-1", "--output", first, "--allow-dirty");
    assert.equal(initial.status, 0, initial.stderr);
    const manifest = JSON.parse(readFileSync(path.join(first, "release-features.json"), "utf8"));
    assert.match(manifest.commit, /^[0-9a-f]{40}$/);
    assert.equal(manifest.version, "test-1");
    assert.equal(manifest.featureCount, manifest.features.length);
    assert.ok(manifest.features.some((feature: { id: string }) => feature.id === "inventory.transfer-lots"));
    assert.ok(manifest.features.some((feature: { id: string }) => feature.id === "pos.pickup-queue"));
    assert.deepEqual(
      manifest.features.find((feature: { id: string }) => feature.id === "pos.queue-board-media")?.requires,
      ["Migration 10.115", "Public image storage", "Target-device and display verification"],
    );
    assert.ok(manifest.features.some((feature: { id: string }) => feature.id === "operations.quality"));
    assert.deepEqual(
      manifest.features.find((feature: { id: string }) => feature.id === "receivables.credit-sales")?.tests,
      ["scripts/ar-contract.test.mts", "scripts/ar-db-contract.test.mts"],
    );
    assert.equal(manifest.scope, "reconciled");
    const evidence = manifest.features.find((feature: { id: string }) => feature.id === "receivables.credit-sales")?.evidence;
    assert.deepEqual(evidence, {
      code: "AVAILABLE", linkedSuites: { pure: 1, database: 1, app: 0 }, pilot: "NOT_RECORDED", production: "NOT_RECORDED",
    }, "code, suites, pilot and production are separate answers");
    assert.deepEqual(manifest.unmappedTests, [], "all registered features require test links");
    for (const id of ["settings.marketplaces", "shipping.carrier-integrations"]) {
      assert.ok(manifest.features.find((feature: { id: string }) => feature.id === id)?.tests.length);
    }

    const compared = run("--version", "test-2", "--output", second, "--previous", path.join(first, "release-features.json"), "--allow-dirty");
    assert.equal(compared.status, 0, compared.stderr);
    const diff = JSON.parse(readFileSync(path.join(second, "release-features.json"), "utf8"));
    assert.deepEqual(diff.changes, { added: [], changed: [], removed: [] });
    assert.equal(diff.catalogHash, manifest.catalogHash);
  } finally {
    const safe = path.resolve(temporary);
    assert.ok(safe.startsWith(path.resolve(os.tmpdir()) + path.sep) && path.basename(safe).startsWith("bms-release-feature-test-"));
    rmSync(safe, { recursive: true, force: true });
  }
});

test("release inventory rejects an invalid version", () => {
  const result = run("--version", "../escape", "--output", "ignored", "--allow-dirty");
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Invalid release version/);
});

test("the human inventory and the registry cannot drift apart", () => {
  const known = [{ id: "a.ready", status: "AVAILABLE" }, { id: "b.pilot", status: "PILOT" }];
  const page = (...rows: string[]) => ["| คำ | ความหมาย |", "| --- | --- |", "| ✅ | not a feature row |", "",
    "| ฟีเจอร์ | สถานะ | migration | ID |", "| --- | --- | --- | --- |", ...rows, ""].join("\n");
  const problems = (...rows: string[]) => reconcileFeatureInventory(page(...rows), known).problems;
  const good = ["| A | ✅ | — | `a.ready` |", "| B \\| C | 🧪 | — | `b.pilot` |"];

  assert.deepEqual(reconcileFeatureInventory(page(...good, "| Later | 📋 | — | — |"), known), { rows: 3, planned: 1, problems: [] });
  assert.match(problems(good[0]).join(), /b\.pilot is registered but not in the inventory/);
  assert.match(problems(...good, "| D | ✅ | — | — |").join(), /line 9 has no feature ID/);
  assert.match(problems(...good, "| D | ✅ | — | `c.unknown` |").join(), /line 9 names an unknown ID c\.unknown/);
  assert.match(problems(...good, "| D | ✅ | — | `a.ready` `b.pilot` |").join(), /line 9 says ready but b\.pilot is PILOT/);
  assert.match(problems(...good, "| D | ✅ | — |").join(), /line 9 has 3 cells, expected 4/);
  assert.match(problems(...good, "| D | 📋 | — | `a.ready` |").join(), /line 9 is planned but names a\.ready/);
  assert.match(reconcileFeatureInventory("| ฟีเจอร์ | สถานะ |\n| --- | --- |\n| A | ✅ |", known).problems.join(), /has no ID column/);
  assert.match(reconcileFeatureInventory("no tables", known).problems.join(), /no feature tables/);
});
