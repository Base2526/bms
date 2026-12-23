// Release inventory is read-only. It describes code at HEAD, never tenant enablement.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { reconcileFeatureInventory } from "./featureInventoryReconciliation.mts";
import { SYSTEM_CAPABILITIES } from "../apps/web/lib/bms/assistantKnowledge/capabilities";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const registryPath = path.join(root, "scripts/release-feature-registry.json");
const inventoryPath = "docs/feature-inventory.md";
const allowedStatuses = new Set(["AVAILABLE", "CONDITIONAL", "BETA", "MOCK", "PILOT", "WIP"]);
type Feature = {
  id: string; title: string; status: string; source: string;
  tests: string[]; requires: string[];
};
type Rollout = { pilot?: string; production?: string };
type Registry = {
  schemaVersion: number; scope: string; notes: string; maxUnmappedTests: number;
  capabilityTests?: Record<string, string[]>; rolloutEvidence: Record<string, Rollout>; features: Feature[];
};

const args = process.argv.slice(2);
const option = (name: string) => {
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  if (!args[index + 1] || args[index + 1].startsWith("--")) throw new Error(`${name} needs a value`);
  return args[index + 1];
};
const check = args.includes("--check");
const output = option("--output");
const version = option("--version");
const previous = option("--previous");
const allowDirty = args.includes("--allow-dirty");
const known = new Set(["--check", "--output", "--version", "--previous", "--allow-dirty"]);
for (let i = 0; i < args.length; i++) {
  if (!known.has(args[i])) throw new Error(`Unknown argument: ${args[i]}`);
  if (["--output", "--version", "--previous"].includes(args[i])) i++;
}
if (check && (output || version || previous || allowDirty)) throw new Error("--check takes no other options");
if (!check && (!output || !version)) throw new Error("Use --check or --version <id> --output <directory>");
if (version && !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(version)) throw new Error("Invalid release version");

const registry = JSON.parse(readFileSync(registryPath, "utf8")) as Registry;
if (registry.schemaVersion !== 1 || registry.scope !== "reconciled" ||
  !Number.isSafeInteger(registry.maxUnmappedTests) || registry.maxUnmappedTests < 0 || !Array.isArray(registry.features)) {
  throw new Error("Unsupported release feature registry");
}
if (registry.capabilityTests != null && (typeof registry.capabilityTests !== "object" ||
  Array.isArray(registry.capabilityTests))) throw new Error("Invalid capability test links");
const safeRepoPath = (value: string) => {
  if (!value || path.isAbsolute(value) || value.includes("\\") || value.split("/").includes("..")) {
    throw new Error(`Unsafe repository path: ${value}`);
  }
  const resolved = path.resolve(root, value);
  if (!resolved.startsWith(root + path.sep) || !existsSync(resolved)) throw new Error(`Missing repository path: ${value}`);
  return value;
};
const capabilityIds = new Set(SYSTEM_CAPABILITIES.map(capability => capability.id));
for (const [id, tests] of Object.entries(registry.capabilityTests ?? {})) {
  if (!capabilityIds.has(id) || !Array.isArray(tests) || tests.length === 0) {
    throw new Error(`Invalid capability test links: ${id}`);
  }
}
const features: Feature[] = SYSTEM_CAPABILITIES.map(capability => ({
  id: capability.id,
  title: capability.title.en,
  status: capability.status,
  source: "apps/web/lib/bms/assistantKnowledge/capabilities.ts",
  tests: registry.capabilityTests?.[capability.id] ?? [], // Links identify suites; release execution remains separate.
  requires: [...capability.configurationDependencies],
}));
features.push(...registry.features);
const ids = new Set<string>();
for (const feature of features) {
  if (!/^[a-z][a-z0-9-]*(\.[a-z0-9-]+)+$/.test(feature.id) || ids.has(feature.id)) {
    throw new Error(`Invalid or duplicate feature ID: ${feature.id}`);
  }
  ids.add(feature.id);
  if (!feature.title.trim() || !allowedStatuses.has(feature.status)) throw new Error(`Invalid feature: ${feature.id}`);
  safeRepoPath(feature.source);
  if (!Array.isArray(feature.tests) || !Array.isArray(feature.requires)) throw new Error(`Invalid evidence: ${feature.id}`);
  for (const test of feature.tests) {
    safeRepoPath(test);
    if (!/\.test\.(mts|mjs|ts|tsx)$/.test(test)) throw new Error(`Not a test file: ${test}`);
  }
}
features.sort((a, b) => a.id.localeCompare(b.id));
const inventory = reconcileFeatureInventory(readFileSync(path.join(root, inventoryPath), "utf8"), features);
if (inventory.problems.length) {
  throw new Error(`${inventoryPath} and the release registry disagree:\n- ${inventory.problems.join("\n- ")}`);
}
if (!registry.rolloutEvidence || typeof registry.rolloutEvidence !== "object" || Array.isArray(registry.rolloutEvidence)) {
  throw new Error("Invalid rollout evidence");
}
for (const [id, record] of Object.entries(registry.rolloutEvidence)) {
  if (!ids.has(id) || !Object.keys(record).length || Object.keys(record).some(key => key !== "pilot" && key !== "production")) {
    throw new Error(`Invalid rollout evidence: ${id}`);
  }
  // A claim must point at the written record of that pilot or deployment.
  for (const document of Object.values(record)) if (!safeRepoPath(document).startsWith("docs/")) throw new Error(`Rollout evidence must be a document: ${id}`);
}
/** Four separate questions; a yes to one never answers the next. */
const evidenceOf = (feature: Feature) => {
  const kind = (test: string) => test.startsWith("apps/") ? "app" : /-db-contract\.test\./.test(test) ? "database" : "pure";
  const count = (name: string) => feature.tests.filter(test => kind(test) === name).length;
  return {
    code: feature.status,
    linkedSuites: { pure: count("pure"), database: count("database"), app: count("app") },
    pilot: registry.rolloutEvidence[feature.id]?.pilot ?? "NOT_RECORDED",
    production: registry.rolloutEvidence[feature.id]?.production ?? "NOT_RECORDED",
  };
};
const unmappedTests = features.filter(feature => feature.tests.length === 0).map(feature => feature.id);
if (unmappedTests.length > registry.maxUnmappedTests) {
  throw new Error(`Feature-level test-link debt increased from ${registry.maxUnmappedTests} to ${unmappedTests.length}; add evidence before expanding the baseline`);
}
const git = (...command: string[]) => execFileSync("git", command, { cwd: root, encoding: "utf8" }).trim();
const commit = git("rev-parse", "HEAD");
const dirty = Boolean(git("status", "--porcelain"));
const catalogHash = createHash("sha256").update(JSON.stringify(features)).digest("hex");
console.log(`Registry: ${features.length} known features; ${unmappedTests.length} without feature-level test links; scope=${registry.scope}`);
console.log(`Inventory: ${inventory.rows} rows in ${inventoryPath} match the registry; ${inventory.planned} planned rows have no code`);
console.log(`Commit: ${commit}${dirty ? " (working tree has changes)" : ""}`);
if (check) process.exit(0);
if (dirty && !allowDirty) throw new Error("Release manifest requires a clean working tree; use --allow-dirty only for a local draft");

type Previous = { features: Feature[] };
let changes: { added: string[]; changed: string[]; removed: string[] } | null = null;
if (previous) {
  const prior = JSON.parse(readFileSync(path.resolve(previous), "utf8")) as Previous;
  if (!Array.isArray(prior.features)) throw new Error("Previous manifest has no features array");
  const plain = (feature: Feature) => JSON.stringify([feature.title, feature.status, feature.source, feature.tests, feature.requires]);
  const before = new Map(prior.features.map(feature => [feature.id, feature]));
  const after = new Map(features.map(feature => [feature.id, feature]));
  changes = {
    added: features.filter(feature => !before.has(feature.id)).map(feature => feature.id),
    changed: features.filter(feature => before.has(feature.id) && plain(before.get(feature.id)!) !== plain(feature)).map(feature => feature.id),
    removed: prior.features.filter(feature => !after.has(feature.id)).map(feature => feature.id),
  };
}
const manifest = {
  schemaVersion: 1,
  version,
  commit,
  dirty,
  generatedAt: new Date().toISOString(),
  catalogHash,
  scope: registry.scope,
  notes: registry.notes,
  featureCount: features.length,
  unmappedTests,
  changes,
  features: features.map(feature => ({ ...feature, evidence: evidenceOf(feature) })),
};
const lines = [
  `# BMS release ${version}`,
  "",
  `Commit: \`${commit}\`${dirty ? " (local draft; working tree has changes)" : ""}`,
  `Scope: **${registry.scope}**. ${registry.notes}`,
  "",
  `Known features: ${features.length}. Feature-level test links missing: ${unmappedTests.length}.`,
  "A test link is evidence of a suite, not a claim that the feature passed in this release.",
  "NOT_RECORDED means the repository holds no written record of a pilot or a production rollout for that feature.",
  "Production availability additionally depends on the deployed artifact, target migrations, configuration, plan, tenant permissions and rollout evidence.",
  "",
  ...(changes ? ["## Changes from previous manifest", "", ...(["added", "changed", "removed"] as const).map(kind => `- ${kind}: ${changes[kind].length ? changes[kind].join(", ") : "none"}`), ""] : []),
  "## Known features", "",
  "| ID | Feature | Code status | Suites (pure / database / app) | Pilot | Production | Requirements |", "| --- | --- | --- | --- | --- | --- | --- |",
  ...manifest.features.map(feature => {
    const { linkedSuites: suites, pilot, production } = feature.evidence;
    return `| ${feature.id} | ${feature.title.replaceAll("|", "\\|")} | ${feature.status} | ${suites.pure} / ${suites.database} / ${suites.app} | ${pilot} | ${production} | ${feature.requires.join("; ").replaceAll("|", "\\|")} |`;
  }),
  "",
];
const outputDir = path.resolve(output!);
mkdirSync(outputDir, { recursive: true });
writeFileSync(path.join(outputDir, "release-features.json"), JSON.stringify(manifest, null, 2) + "\n");
writeFileSync(path.join(outputDir, "release-features.md"), lines.join("\n"));
console.log(`Wrote ${path.join(outputDir, "release-features.json")} and release-features.md`);
