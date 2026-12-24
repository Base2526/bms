// A checker that decides "am I the program being run?" must still say yes when its folder is
// reached through a link. Found 2026-12-23 on macOS, where the temp folder is a link: the triage
// patch check exited 0 without checking, so a patch that dropped a table was accepted.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const ENTRYPOINT = /import\.meta\.url === pathToFileURL\(/;
const scan = (folder: string) => (readdirSync(path.join(root, folder), { recursive: true }) as string[])
  .map((file) => `${folder}/${file.replaceAll("\\", "/")}`)
  .filter((file) => /\.(?:mjs|mts|js)$/.test(file) && !file.includes("node_modules/") && !/\.test\.m[jt]s$/.test(file))
  .filter((file) => ENTRYPOINT.test(readFileSync(path.join(root, file), "utf8")));
const checkers = [...scan("scripts"), ...scan("deploy")];

test("every program that checks its own entry point resolves links first", () => {
  assert.ok(checkers.includes("scripts/bms-log-triage/patch-scope.mjs"));
  assert.ok(checkers.includes("deploy/retail-local/managed-runtime/verify-release.mjs"));
  assert.ok(checkers.includes("deploy/retail-local/managed-runtime/verify-promotion-evidence.mjs"));
  for (const file of checkers) {
    assert.match(readFileSync(path.join(root, file), "utf8"), /import\.meta\.url === pathToFileURL\(realpathSync\(process\.argv\[1\]\)\)\.href/, file);
  }
});

test("a checker started through a linked folder still refuses", () => {
  const base = mkdtempSync(path.join(realpathSync(os.tmpdir()), "bms-linked-cli-"));
  try {
    const linked = path.join(base, "linked");
    symlinkSync(root, linked, "junction");
    for (const file of checkers) {
      // No arguments and no git repository here: each one has to fail, never pass in silence.
      const result = spawnSync(process.execPath, [path.join(linked, file)], { cwd: base, encoding: "utf8" });
      assert.notEqual(result.status, 0, `${file} did nothing and reported success`);
      assert.notEqual(result.stderr.trim(), "", file);
    }
  } finally { rmSync(base, { recursive: true, force: true }); }
});
