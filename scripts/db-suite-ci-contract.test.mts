// The database contracts only protect a merge while CI runs all of them.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const repo = path.resolve(import.meta.dirname, "..");
const read = (file: string) => readFileSync(path.join(repo, file), "utf8").replace(/\r\n/g, "\n");

test("CI runs the whole database suite in its own job", () => {
  const workflow = read(".github/workflows/gate.yml").replace(/^\s*#.*$/gm, "");
  const job = workflow.split(/^  (?=\w+:$)/m).find((part) => part.startsWith("database:"));
  assert.ok(job, "gate.yml needs a database job");
  // No filter and no continue-on-error: a partial or ignored run would look like a full green one.
  assert.match(job, /^\s+run: npm run test:db:suite$/m);
  assert.doesNotMatch(job, /continue-on-error|secrets\./);
  assert.equal(JSON.parse(read("apps/web/package.json")).scripts["test:db:suite"], "node ../../scripts/run-db-suite.mjs");
});

test("a file leaves the database suite only by name, with a reason", () => {
  const runner = read("scripts/run-db-suite.mjs");
  const skipped = [...runner.match(/const SKIPPED = \{([\s\S]*?)\n\};/)![1].matchAll(/"([\w.-]+)":\s*"([^"]+)"/g)];
  assert.deepEqual(skipped.map((match) => match[1]), ["freemium-restored-db-contract.test.mts"]);
  for (const [, file, reason] of skipped) {
    assert.ok(existsSync(path.join(repo, "scripts", file)), `${file} is gone`);
    assert.ok(reason.length >= 40, `${file} needs a real reason`);
  }
});
