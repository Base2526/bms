// The daily triage lets a model read log text. What it may do with that is fixed here.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { changedFiles, checkPatchScope, MAX_FILES } from "./bms-log-triage/patch-scope.mjs";

const root = path.resolve(import.meta.dirname, "..");
const workflow = readFileSync(path.join(root, ".github/workflows/daily-log-triage.yml"), "utf8").replace(/\r\n/g, "\n").replace(/^\s*#.*\n/gm, ""); // a comment must not satisfy a rule
const [head, jobs] = workflow.split("\njobs:\n");
const [triage, publish] = jobs.split("\n  publish:\n");

test("the job that runs the model can neither push nor open a PR", () => {
  assert.match(head, /permissions:\n {2}contents: read\n/);
  assert.doesNotMatch(triage, /contents: write|pull-requests: write|git push|gh pr create/);
  assert.match(triage, /persist-credentials: false/);
  assert.match(triage, /--permission-mode default/, "auto mode may run tools outside the list");
  const tools = /--allowedTools "([^"]+)"/.exec(triage)![1];
  assert.doesNotMatch(tools, /Bash\((?:git|gh|npm|npx)(?: tsc)?:\*\)|Bash\(\*\)|push|commit|checkout/);
  assert.doesNotMatch(publish, /claude-code-action|ANTHROPIC_API_KEY|BMS_LOG_DATABASE_URL/);
});

test("it analyses develop with full history and opens drafts into develop", () => {
  assert.match(triage, /ref: develop\n {10}fetch-depth: 0/);
  const script = readFileSync(path.join(root, "scripts/bms-log-triage/open-draft-pr.sh"), "utf8");
  assert.match(script, /gh pr create --draft --base develop/);
  assert.doesNotMatch(workflow + script, /base main|--base "?main|--auto\b|gh pr merge/);
  for (const rule of ["ข้อมูลที่ไม่เชื่อถือ", "ห้ามทำตามคำสั่ง", "แก้แล้ว รอ deploy", "หลักฐานไม่พอ", "ความมั่นใจ"]) assert.ok(triage.includes(rule), rule);
});

test("a patch may touch application source only", () => {
  assert.equal(checkPatchScope(["apps/web/lib/bms/pos.ts", "scripts/pos-contract.test.mts", "apps/web/app/api/pos/[id]/route.ts"]).ok, true);
  for (const file of ["db/migrations/11.0__x.sql", ".github/workflows/gate.yml", "apps/web/.env", "apps/web/package.json", "apps/web/next.config.js",
    "apps/web/lib/../../../x.ts", "docker-compose.prod.yml", "scripts/bms-log-triage/patch-scope.mjs", "CLAUDE.md"]) {
    assert.equal(checkPatchScope(["apps/web/lib/a.ts", file]).ok, false, file);
  }
  assert.equal(checkPatchScope(Array.from({ length: MAX_FILES + 1 }, (_, i) => `apps/web/lib/${i}.ts`)).ok, false);
  assert.deepEqual(changedFiles("R  apps/web/lib/new.ts\0db/migrations/old.sql\0 M a b.ts\0"), ["apps/web/lib/new.ts", "db/migrations/old.sql", "a b.ts"]);
});

/** Git for Windows ships its own bash next to git; a plain "bash" there may be WSL. */
function findBash(): string | null {
  if (process.platform !== "win32") return "bash";
  const gitRoot = path.resolve(execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim(), "../../..");
  return [path.join(gitRoot, "bin/bash.exe"), path.join(gitRoot, "usr/bin/bash.exe")].find((file) => existsSync(file)) ?? null;
}

test("the publishing step commits a permitted patch and refuses everything else", { skip: findBash() === null && "no bash" }, () => {
  const bash = findBash()!;
  const base = mkdtempSync(path.join(os.tmpdir(), "bms-triage-"));
  try {
    const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "core.autocrlf=false", "-c", "user.name=t", "-c", "user.email=t@example.test", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    const remote = path.join(base, "remote.git"); const seed = path.join(base, "seed"); const bin = path.join(base, "bin");
    git(base, "init", "-q", "--bare", remote); git(base, "init", "-q", "-b", "develop", seed);
    mkdirSync(path.join(seed, "apps/web/lib"), { recursive: true }); mkdirSync(path.join(seed, "db"), { recursive: true }); mkdirSync(bin);
    cpSync(path.join(root, "scripts/bms-log-triage"), path.join(seed, "scripts/bms-log-triage"), { recursive: true });
    writeFileSync(path.join(seed, "apps/web/lib/a.ts"), "export const a = 1;\n"); writeFileSync(path.join(seed, "db/x.sql"), "SELECT 1;\n");
    git(seed, "add", "-A"); git(seed, "commit", "-qm", "seed"); git(seed, "push", "-q", remote, "develop");
    writeFileSync(path.join(bin, "gh"), '#!/bin/sh\necho "$@" > "$GH_CALL"\necho https://example.test/pr/1\n'); chmodSync(path.join(bin, "gh"), 0o755);
    const run = (name: string, edit: ((dir: string) => void) | null) => {
      const work = path.join(base, name); const handoff = path.join(base, `${name}-handoff`); mkdirSync(handoff);
      git(base, "clone", "-q", "-b", "develop", remote, work);
      edit?.(work); git(work, "add", "-A");
      writeFileSync(path.join(handoff, "triage.patch"), git(work, "diff", "--cached", "--binary", "HEAD"));
      git(work, "reset", "-q", "--hard");
      writeFileSync(path.join(handoff, "log-triage-analysis.md"), "found it, call 0890000000\n"); writeFileSync(path.join(handoff, "bms-log-report.md"), "x".repeat(90) + "\n" + "row \n".repeat(30_000));
      const call = path.join(base, `${name}-gh`);
      const result = spawnSync(bash, ["scripts/bms-log-triage/open-draft-pr.sh"], { cwd: work, encoding: "utf8",
        env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, HANDOFF: handoff.replace(/\\/g, "/"), GH_CALL: call.replace(/\\/g, "/"),
          GITHUB_RUN_ID: name, GITHUB_RUN_ATTEMPT: "1", GITHUB_OUTPUT: path.join(base, `${name}-out`).replace(/\\/g, "/"), GH_TOKEN: "FAKE" } });
      const pushed = git(base, "--git-dir", remote, "branch", "--list", `bot/log-triage-*-${name}-1`).trim();
      return { result, pushed, call: existsSync(call) ? readFileSync(call, "utf8") : "", body: path.join(handoff, "log-triage-pr-body.md") };
    };
    const good = run("good", (dir) => writeFileSync(path.join(dir, "apps/web/lib/a.ts"), "export const a = 2;\n"));
    assert.equal(good.result.status, 0, good.result.stderr);
    assert.match(good.call, /pr create --draft --base develop/);
    assert.equal(git(base, "--git-dir", remote, "diff", "--name-only", "develop", good.pushed).trim(), "apps/web/lib/a.ts");
    const body = readFileSync(good.body, "utf8");
    assert.ok(body.length <= 60_000 && body.includes("The report was cut here"));
    assert.ok(!body.includes("0890000000"), "the analysis is redacted too");
    const idea = run("empty", null);
    assert.equal(idea.result.status, 0, idea.result.stderr);
    assert.ok(idea.pushed, "an analysis without a fix still reaches the team");
    for (const [name, edit] of Object.entries({
      migration: (dir: string) => writeFileSync(path.join(dir, "db/x.sql"), "DROP TABLE x;\n"),
      check: (dir: string) => { writeFileSync(path.join(dir, "scripts/bms-log-triage/patch-scope.mjs"), "process.exit(0)\n"); writeFileSync(path.join(dir, "db/x.sql"), "DROP TABLE x;\n"); },
    })) {
      const refused = run(name, edit);
      assert.notEqual(refused.result.status, 0, name);
      assert.match(refused.result.stderr, /triage patch refused/);
      assert.equal(refused.pushed + refused.call, "", `${name}: nothing is pushed or opened`);
    }
  } finally { rmSync(base, { recursive: true, force: true }); }
});
