// Lists every surface of the system from tracked source, so a recheck cannot skip one unnoticed.
//   node scripts/recheck-coverage.mjs <file.tsv>          create or refresh the list; answers already given are kept
//   node scripts/recheck-coverage.mjs <file.tsv> --check  exit 1 while a row lacks a result, a case code or evidence
// Columns and case codes: docs/business/full-system-recheck-prompt-2026-12-26-th.md. It reads files only.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

if (!process.argv[2]?.endsWith(".tsv")) throw new Error("Usage: node scripts/recheck-coverage.mjs <file.tsv> [--check]");
const out = path.resolve(process.argv[2]);
process.chdir(path.resolve(import.meta.dirname, ".."));
const tracked = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8", maxBuffer: 1e9 }).split("\0").filter(existsSync);
const files = (re) => tracked.filter((file) => re.test(file));
const text = (file) => readFileSync(file, "utf8");
const all = (file, re) => [...text(file).matchAll(re)].map((m) => m[1]);
const rows = new Map();
const add = (tier, kind, id, source) => rows.has(`${kind}\t${id}`) || rows.set(`${kind}\t${id}`, { tier, kind, id, source });
const isTest = /(^|\/)(tests?|__tests__|mocks|fixtures)\/|\.test\.|_test\.go$/;

// API: one row per route and method.
for (const file of files(/^apps\/web\/app\/.*\/route\.tsx?$/)) {
  const url = file.replace(/^apps\/web\/app|\/route\.tsx?$/g, "").replace(/\/\([^)]+\)/g, "");
  const source = text(file);
  const methods = ["GET", "POST", "PUT", "PATCH", "DELETE"].filter((m) =>
    new RegExp(`export\\s+(async\\s+)?(function|const)\\s+${m}\\b|export\\s*(const\\s*)?\\{[^}]*\\b${m}\\b`).test(source));
  for (const method of methods.length ? methods : ["?"]) add(method === "GET" ? "B" : "A", "api", `${method} ${url}`, file);
}
// GraphQL: every field of Query, Mutation and Subscription.
const { buildSchema } = createRequire(`${process.cwd()}/apps/web/package.json`)("graphql");
const schema = buildSchema(text("schema.graphql"));
const resolvers = files(/^(apps\/web\/graphql|packages\/graphql-core)\/.*\.ts$/).map((file) => [file, text(file)]);
for (const type of [schema.getQueryType(), schema.getMutationType(), schema.getSubscriptionType()]) {
  for (const name of Object.keys(type.getFields())) {
    const at = resolvers.find(([, source]) => new RegExp(`^\\s*(async\\s+)?${name}\\s*(:\\s*(async|\\(|\\{|[a-z])|\\((?!.*\\):\\s*\\[?[A-Z]))`, "m").test(source));
    add(type.name === "Query" ? "B" : "A", `gql-${type.name.toLowerCase()}`, name, at?.[0] ?? "schema.graphql");
  }
}
// Screens.
for (const file of files(/^apps\/web\/app\/.*page\.tsx$/)) add("A", "page", file.replace(/^apps\/web\/app|\/?page\.tsx$/g, "") || "/", file);
for (const file of files(/^apps\/web\/(app|components)\/.*\.tsx$/)) if (!/\/(page|layout|route)\.tsx$/.test(file)) add("B", "component", file.replace("apps/web/", ""), file);
for (const file of files(/^apps\/mobile\/src\/(screens|components)\/.*\.tsx$/)) if (!isTest.test(file)) add("A", "mobile", file.replace("apps/mobile/src/", ""), file);
for (const file of files(/^apps\/(desktop|kiosk-desktop)\/(src|renderer)\/.*\.(m?js|cjs|html)$/)) add("B", "electron", file.replace("apps/", ""), file);
for (const file of files(/^apps\/(desktop|kiosk-desktop)\/src\/.*\.mjs$/)) for (const id of all(file, /ipcMain\.(?:handle|on)\(\s*["']([^"']+)/g)) add("A", "ipc", id, file);
for (const file of files(/^apps\/kiosk-android\/.*\.kt$|^apps\/retail-local-agent\/.*\.go$|^apps\/ws\/src\/.*\.ts$|^packages\/[^/]+\/src\/.*\.ts$|^apps\/mobile\/src\/(lib|state|graphql|navigation)\/.*\.tsx?$/))
  if (!isTest.test(file)) add("B", "client-core", file, file);
// Business logic, AI tools, permissions, scheduled jobs and live events.
for (const file of files(/^apps\/web\/lib\/.*\.tsx?$/)) if (!isTest.test(file)) add(/\b(INSERT INTO|UPDATE bms_|DELETE FROM)\b/.test(text(file)) ? "A" : "B", "service", file.replace("apps/web/lib/", ""), file);
for (const file of files(/^apps\/web\/lib\/bms\/tools\/(catalog|boardGameAnalytics)\.ts$/)) {
  // Superset on purpose: any snake_case text on a name line or first in a tool factory, and one-word names.
  const names = [...all(file, /^\s*name:\s*"([a-z]+)",?$/gm), ...all(file, /Tool\(\s*"([a-z]+(?:_[a-z]+)+)"/g),
    ...all(file, /\bname:([^\n]*)/g).flatMap((line) => line.match(/(?<=")[a-z]+(?:_[a-z]+)+(?=")/g) ?? [])];
  for (const id of names) add("A", "ai-tool", id, file);
}
const permissions = "apps/web/lib/bms/permissions.ts";
const block = /BMS_PERMISSIONS = \[([\s\S]*?)\n\]/.exec(text(permissions))[1];
for (const [, id] of block.matchAll(/^\s*"([a-z_.]+)"/gm)) add("B", "permission", id, permissions);
for (const job of JSON.parse(text("apps/web/scheduler/jobs.json"))) add("A", "job", job.name, `apps/web/app${job.path.split("?")[0]}/route.ts`);
for (const id of all("packages/realtime/src/events.ts", /^\s+"([a-z_]+(?:\.[a-z_]+)+)",/gm)) add("B", "event", id, "packages/realtime/src/events.ts");
// Database: tables and functions, with the newest migration that defines them.
const number = (file) => /\/(\d+)\.(\d+)/.exec(file)?.slice(1).map(Number) ?? [0, 0];
for (const file of files(/^db\/migrations\/\d+\.\d+.*\.sql$/).sort((a, b) => number(b)[0] - number(a)[0] || number(b)[1] - number(a)[1])) {
  for (const id of all(file, /^\s*CREATE TABLE (?:IF NOT EXISTS )?(?:public\.)?([a-z_0-9]+)\s*(?:\(|$)/gim)) add("B", "table", id, file);
  for (const id of all(file, /CREATE (?:OR REPLACE )?FUNCTION (?:public\.)?([a-z_0-9]+)/gi)) add("B", "db-function", id, file);
}
// Settings, deploy and CI files, and the declared features.
for (const file of files(/^apps\/(web|ws)\/.*\.(ts|tsx|js|mjs)$/)) if (!isTest.test(file)) for (const id of all(file, /process\.env\.([A-Z][A-Z0-9_]+)/g)) add("B", "env", id, file);
for (const file of files(/^docker-compose(\.prod)?\.yml$/)) for (const id of all(file, /^ {6,}([A-Z][A-Z0-9_]+):/gm)) add("B", "env", id, file);
for (const file of files(/^(deploy|\.github)\/.*\.(sh|ps1|psm1|ya?ml)$|(^|\/)Dockerfile[^/]*$|^docker-compose[^/]*\.yml$/)) add("B", "ops", file, file);
for (const feature of JSON.parse(text("scripts/release-feature-registry.json")).features) add("A", "feature", feature.id, feature.source ?? "scripts/release-feature-registry.json");

const HEAD = ["tier", "kind", "id", "source", "result", "cases", "evidence"];
const old = new Map(!existsSync(out) ? [] : text(out).split(/\r?\n/).slice(1).filter(Boolean).map((line) => {
  const cell = line.split("\t");
  return [`${cell[1]}\t${cell[2]}`, cell];
}));
const table = [...rows].map(([key, row]) => {
  const cell = old.get(key) ?? [];
  return { ...row, result: cell[4] || "TODO", cases: cell[5] ?? "", evidence: cell[6] ?? "" };
});
const count = (list, by) => Object.entries(list.reduce((sum, row) => ({ ...sum, [row[by]]: (sum[row[by]] ?? 0) + 1 }), {})).map(([k, n]) => `${k} ${n}`).join(" · ");

if (process.argv.includes("--check")) {
  const UI = ["page", "mobile", "component"], SERVER = ["api", "gql-query", "gql-mutation", "gql-subscription", "ai-tool", "job", "ipc"];
  const codes = (letter, n) => Array.from({ length: n }, (_, i) => `${letter}${i + 1}`);
  const problem = (row) => {
    if (!["CHECKED", "FIXED", "BLOCKED", "N/A"].includes(row.result)) return "no result yet";
    if (["BLOCKED", "N/A"].includes(row.result)) return row.evidence.trim().length < 15 ? "needs a reason" : "";
    const need = UI.includes(row.kind) ? codes("U", 8) : SERVER.includes(row.kind) ? codes("C", 12) : [];
    const seen = row.cases.split(/[\s,]+/).map((code) => code.replace(/^-/, ""));
    const missing = need.filter((code) => !seen.includes(code));
    if (missing.length) return `not considered: ${missing.join(" ")}`;
    const paths = row.evidence.match(/[\w@()[\]./-]+\.[a-z]+/gi) ?? [];
    if (!paths.some((file) => existsSync(file))) return "evidence must name an existing file";
    if ((row.tier === "A" || row.result === "FIXED") && !paths.some((file) => existsSync(file) && /test|smoke/i.test(file))) return "evidence must name a test or smoke";
    return "";
  };
  const bad = table.map((row) => [row, problem(row)]).filter(([, why]) => why);
  for (const [row, why] of bad.slice(0, 40)) console.log(`✗ ${row.tier} ${row.kind} ${row.id}: ${why}`);
  const missing = [...rows.keys()].filter((key) => !old.has(key)).length, gone = [...old.keys()].filter((key) => !rows.has(key));
  for (const [evidence, n] of Object.entries(table.reduce((sum, row) => ({ ...sum, [row.evidence]: (sum[row.evidence] ?? 0) + 1 }), {})))
    if (evidence && n > 25) console.log(`! same evidence on ${n} rows, sample them: ${evidence.slice(0, 90)}`);
  console.log(`rows ${table.length} | incomplete ${bad.length} | new in source, not in the file ${missing} | no longer in source ${gone.length}`);
  console.log(count(table, "result"));
  process.exit(bad.length || missing ? 1 : 0);
}
writeFileSync(out, [HEAD, ...table.map((row) => HEAD.map((key) => row[key]))].map((row) => row.join("\t")).join("\n") + "\n");
console.log(`${table.length} rows · ${count(table, "tier")}\n${count(table, "kind")}`);
