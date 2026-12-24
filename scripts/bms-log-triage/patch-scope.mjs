// =============================================================
// What the triage model may change. Runs on a clean checkout with the patch applied, before commit.
// -------------------------------------------------------------
// The model reads text that came from logs, so its output is not trusted with a push. It only
// edits files in a read-only job; open-draft-pr.sh calls this in a second job that has no model.
//   node scripts/bms-log-triage/patch-scope.mjs   → prints the files to commit, exit 1 on any other change
// =============================================================
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

const ALLOWED = [
  /^apps\/web\/(?:app|components|graphql|lib|i18n)\/.+\.(?:ts|tsx|css)$/,
  /^apps\/ws\/src\/.+\.ts$/,
  /^packages\/[a-z-]+\/src\/.+\.ts$/,
  /^scripts\/[A-Za-z0-9._-]+\.test\.m?ts$/,
];
export const MAX_FILES = 10;

/** `git status --porcelain=v1 -z` lists a rename as two entries; both paths must be allowed. */
export function changedFiles(status) {
  const entries = status.split("\0").filter(Boolean);
  const files = [];
  for (let index = 0; index < entries.length; index += 1) {
    files.push(entries[index].slice(3));
    if (/^[RC]|^.[RC]/.test(entries[index])) files.push(entries[index += 1]);
  }
  return files;
}

export function checkPatchScope(files) {
  const refused = files.filter((file) => file.split("/").includes("..") || !ALLOWED.some((rule) => rule.test(file)));
  if (refused.length) return { ok: false, reason: `outside the triage scope: ${refused.join(", ")}` };
  if (files.length > MAX_FILES) return { ok: false, reason: `${files.length} files changed; a triage patch may touch ${MAX_FILES}` };
  return { ok: true, files };
}

// Node resolves symlinks in import.meta.url but not in argv: without realpath a check started through
// a linked folder (macOS /var, a linked release directory) exits 0 without checking anything.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const result = checkPatchScope(changedFiles(execFileSync("git", ["status", "--porcelain=v1", "-z", "--untracked-files=all"], { encoding: "utf8" })));
  if (!result.ok) { console.error(`triage patch refused: ${result.reason}`); process.exit(1); }
  if (result.files.length) console.log(result.files.join("\n"));
}
