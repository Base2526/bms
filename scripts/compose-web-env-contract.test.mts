import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/**
 * Compose passes a container only the variables its `environment:` names. One the code reads but no file
 * names stays empty however carefully the owner fills in .env.prod, and nothing reports it: failure alerts
 * were silent that way until 2026-12-25.
 */
const ROOT = fileURLToPath(new URL("../", import.meta.url));
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");

/** Read by web code but deliberately not passed. Each reason is what an owner needs to know. */
const EXEMPT: Record<string, string> = {
  AUTH_SECRET: "older name; every reader falls back to JWT_SECRET",
  NEXTAUTH_SECRET: "older name; every BMS reader falls back to JWT_SECRET",
  BMS_COUPON_CLAIM_SECRET: "optional split of the coupon key; falls back to JWT_SECRET",
  BMS_COUPON_WALLET_SECRET: "optional split of the coupon key; falls back to JWT_SECRET",
  BASE_URL: "log origin outside Docker; NEXT_PUBLIC_BASE_URL is passed",
  VERCEL_URL: "set by Vercel only",
  NEXT_PUBLIC_VERCEL_URL: "set by Vercel only",
  PORT: "server default 3000 is what the image exposes",
  HOSTNAME: "set by Docker",
  NEXT_RUNTIME: "set by Next.js",
  BMS_SOURCE_COMMIT: "baked into the image by the Dockerfile",
  NEXT_PUBLIC_BUILD_TIME: "set by next.config.js at build time",
  BMS_LOCAL_LICENSE_UI_DIR: "Retail Local only; its own compose file sets it",
  NEXT_PUBLIC_ASSET_BASE: "empty means the same origin",
  NEXT_PUBLIC_WEB_BASE: "old community chat link; has a built-in default",
  NEXT_PUBLIC_WEB_URL: "old community chat link; has a built-in default",
  ETAX_ENABLED: "e-Tax submission has no verified provider and must stay off",
  ETAX_PROVIDER: "e-Tax submission has no verified provider and must stay off",
  ETAX_SIGNER: "e-Tax submission has no verified provider and must stay off",
  FLASH_API_KEY: "waits for the merchant contract", FLASH_MERCHANT_ID: "waits for the merchant contract", FLASH_MOCK: "waits for the merchant contract",
  KERRY_API_KEY: "waits for the merchant contract", KERRY_ACCOUNT_ID: "waits for the merchant contract", KERRY_MOCK: "waits for the merchant contract",
  PHARMACY_AI_MODEL: "pharmacy intake is off; code default applies",
  PHARMACY_AI_PROVIDER: "pharmacy intake is off; code default applies",
  PHARMACY_ASSESSMENT_TTL_MINUTES: "pharmacy intake is off; code default applies",
  REALTIME_CLEANUP_INTERVAL_MS: "tuning value with a safe code default",
};

/** Passed in production; development runs without them on purpose. */
const NOT_IN_DEVELOPMENT: Record<string, string> = {
  WEB_NAME: "code default is enough", BMS_ALLOW_FAKE_SEED: "sample data is always allowed in development",
};

const SOURCES = ["app", "components", "graphql", "lib", "middleware.ts", "instrumentation.ts", "instrumentation.node.ts",
  "server.mjs", "server-config.mjs", "answer-evidence-retention.mjs"];

function used(): Map<string, string> {
  const found = new Map<string, string>();
  const visit = (file: string) => {
    if (statSync(file).isDirectory()) return void readdirSync(file).forEach((name) => visit(path.join(file, name)));
    if (!/\.(ts|tsx|mjs)$/.test(file)) return;
    const source = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    const add = (name: string) => { if (!found.has(name)) found.set(name, path.relative(ROOT, file)); };
    for (const match of source.matchAll(/\benv(?:\.|\?\.|\[["'])([A-Z][A-Z0-9_]{2,})/g)) add(match[1]);
    // A helper that reads process.env[name] is given the names as plain strings.
    for (const [, helper] of source.matchAll(/function (\w+)\((?:name|envName)\b[^{]*\{[^}]*process\.env\[/g))
      for (const match of source.matchAll(new RegExp(`\\b${helper}\\(\\s*["']([A-Z][A-Z0-9_]+)["']`, "g"))) add(match[1]);
  };
  SOURCES.forEach((name) => visit(path.join(ROOT, "apps/web", name)));
  return found;
}

function webEnvironment(file: string): Set<string> {
  const names = new Set<string>();
  let service = "", inside = false;
  for (const line of read(file).split(/\r?\n/)) {
    const top = line.match(/^ {2}([\w-]+):/);
    if (top) { service = top[1]; inside = false; }
    else if (/^ {4}\w+:/.test(line)) inside = /^ {4}environment:/.test(line);
    else if (inside && service === "web") { const name = line.match(/^ {6}([A-Z][A-Z0-9_]*):/); if (name) names.add(name[1]); }
  }
  assert.ok(names.size > 30, `${file}: web environment not found`);
  return names;
}

const FILES = ["docker-compose.yml", "docker-compose.prod.yml", "docker-compose.dev.yml"];

test("every variable web reads reaches the container, in production and in development", () => {
  const [base, prod, dev] = FILES.map(webEnvironment);
  const names = used();
  assert.ok(names.size > 100, "the source scan found too little to be trusted");
  for (const [label, overlay] of [["production", prod], ["development", dev]] as const)
    assert.deepEqual([...names].filter(([name]) => !base.has(name) && !overlay.has(name) && !EXEMPT[name]
      && !(overlay === dev && NOT_IN_DEVELOPMENT[name])).map(([name, file]) => `${name} (${file})`), [], label);
  assert.deepEqual(Object.keys(NOT_IN_DEVELOPMENT).filter((name) => !names.has(name) || dev.has(name) || !prod.has(name)), []);
  assert.deepEqual(Object.keys(EXEMPT).filter((name) => !names.has(name) || base.has(name) || prod.has(name)), [], "exemptions no longer needed");
});

test("alerts, support mail, barcode lookup and Mac downloads are optional in all three files", () => {
  for (const file of FILES) {
    const source = read(file), names = webEnvironment(file);
    for (const name of ["SLACK_WEBHOOK_URL", "BMS_FAILURE_ALERT_COOLDOWN_MINUTES", "BMS_BARCODE_LOOKUP_API_KEY",
      "RETAIL_LOCAL_MACOS_ARM64_DOWNLOAD_URL", "RETAIL_LOCAL_MACOS_X64_DOWNLOAD_URL", "NEXT_PUBLIC_SUPPORT_TO_EMAIL"]) {
      assert.ok(names.has(name), `${file}: ${name}`);
      if (name !== "NEXT_PUBLIC_SUPPORT_TO_EMAIL") assert.ok(source.includes(`${name}: \${${name}:-}`), `${file}: ${name} must default to empty`);
    }
  }
});
