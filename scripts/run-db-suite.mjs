// =============================================================
// The whole database contract suite in one command, on databases it builds itself.
// -------------------------------------------------------------
//   cd apps/web && npm run test:db:suite                 # everything
//   cd apps/web && npm run test:db:suite -- loyalty pos  # files whose name contains a filter
//   ... -- --keep      leave the container running (and reuse it with --reuse)
//   ... -- --stop      remove the container a --keep run left behind
//
// Needs Docker and nothing else: no dump, no secret, no shared database. It starts its own
// Postgres in memory, builds the schema from zero with the Retail Local migration runner,
// seeds synthetic shops, then gives every contract file its own clone, so files can run side
// by side and one file's leftovers never decide another file's result.
//
// `run-contract-tests.mjs db` stays the way to run a file against a database you prepared.
// Files that insist on a database name, port or opt-in flag get exactly that, inside this
// container only. A file that cannot run here is listed in SKIPPED with its reason.
// =============================================================
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SCRIPTS = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(SCRIPTS, "..");
const WEB = path.join(REPO, "apps", "web");
const OUT = path.join(REPO, ".test-output", "db-suite");
const STATE = path.join(OUT, "container.json");
const LABEL = "purpose=bms-db-suite";
const CONTAINER = "bms-db-suite";
const EVIDENCE_CONTAINER = "bms-db-suite-evidence";
const TEMPLATE = "bms_db_suite_test";
const PORT = "5433";
/** Ports some contracts demand by number. All of them lead to the same throwaway server. */
const PORTS = [PORT, "5544", "5547"];
const EVIDENCE_PORT = "55453";

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const filters = args.filter((arg) => !arg.startsWith("--"));
const unknown = args.filter((arg) => arg.startsWith("--") && !["--keep", "--reuse", "--stop"].includes(arg));
if (unknown.length) { console.error(`unknown option: ${unknown.join(" ")}`); process.exit(2); }

/** Every entry is printed in the summary; a reason is mandatory and the file must exist. */
const SKIPPED = {
  "freemium-restored-db-contract.test.mts":
    "checks a restored copy of a real database, which this suite must never have",
};
const CLINIC_FILES = readdirSync(path.join(REPO, "db/migrations")).filter((file) => /^10\.14[1-3]__/.test(file)).sort()
  .map((file) => `db/migrations/${file}`);
const CLINIC = {
  empty: true, db: "clinic_pilot_test", port: "5544", env: { BMS_CLINIC_FIXTURE_DB: "1" },
  files: ["scripts/infra/clinic-pilot-fixture-base.sql", ...CLINIC_FILES],
};
/** Files whose database is not a plain clone of the seeded template. */
const SPECIAL = {
  "clinic-pilot-access-db-contract.test.mts": CLINIC,
  "clinic-pilot-calendar-db-contract.test.mts": CLINIC,
  "clinic-pilot-db-contract.test.mts": CLINIC,
  "cross-sku-promotion-db-contract.test.mts": { db: "bms_gift_test_1" },
  "operation-checklists-db-contract.test.mts": { empty: true },
  "restaurant-kiosk-attribution-db-contract.test.mts": { db: "bms_kiosk_fixture_2" },
  "retail-kiosk-db-contract.test.mts": { db: "bms_kiosk_fixture_1" },
  "retail-transaction-trace-db-contract.test.mts": {
    db: "bms_qa_transaction_trace",
    sql: "ALTER DATABASE bms_qa_transaction_trace SET bms.trace_disposable='bms_qa_transaction_trace'",
  },
  "order-list-batch-db-contract.test.mts": { files: ["scripts/testing/db-suite-orders.sql"] },
  // Creates the bms_app role itself, so it needs a server that does not have one yet, and it
  // connects with this fixed test-only login.
  "customer-answer-evidence-db-contract.test.mts": {
    ownServer: { user: "postgres", password: "FAKE-evidence-test-only" }, db: "evidence_test", port: EVIDENCE_PORT,
  },
};
/** Opt-in flags that mean "this database may be thrown away", which is always true here. */
const DISPOSABLE_FLAGS = [
  "BMS_TEAM_DISPOSABLE_DB", "BMS_INBOX_DISPOSABLE_DB", "BMS_AUDIT_DISPOSABLE_DB", "BMS_EVIDENCE_DISPOSABLE_DB",
  "BMS_POS_PAIRING_DISPOSABLE_DB", "BMS_TRACE_DISPOSABLE", "BMS_KIOSK_RESTORED_DB",
];

const docker = (argv, options = {}) =>
  execFileSync("docker", argv, { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], maxBuffer: 64 << 20, ...options });
const psql = (container, user, db, input) =>
  docker(["exec", "-i", container, "psql", "-U", user, "-d", db, "-v", "ON_ERROR_STOP=1", "-Atq"], { input });

/** Only ever touches containers this script created: name and label must both match. */
function removeOwn(name) {
  const ids = docker(["ps", "-aq", "--filter", `name=^${name}$`, "--filter", `label=${LABEL}`]).trim();
  if (ids) docker(["rm", "-f", ...ids.split(/\s+/)]);
}

async function startServer(name, { user, db, ports, password, extra = [] }) {
  removeOwn(name);
  try {
    docker(["run", "-d", "--name", name, "--label", LABEL, ...ports.flatMap((port) => ["-p", `127.0.0.1:${port}:5432`]),
      "--tmpfs", "/var/lib/postgresql/data:rw,size=3g", "-e", "POSTGRES_USER", "-e", "POSTGRES_PASSWORD", "-e", "POSTGRES_DB",
      "postgres:16-alpine", "postgres", "-c", "shared_preload_libraries=pg_stat_statements", "-c", "fsync=off", ...extra],
    { env: { ...process.env, MSYS_NO_PATHCONV: "1", POSTGRES_USER: user, POSTGRES_PASSWORD: password, POSTGRES_DB: db } });
  } catch (error) {
    removeOwn(name);
    throw new Error(`Postgres did not start. Ports ${ports.join(", ")} must be free (stop bms-postgres-realtime-test if it is running).\n${error.stderr ?? error}`);
  }
  // The image restarts Postgres once after init; only a TCP answer means it is the final server.
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try { docker(["exec", name, "psql", "-h", "127.0.0.1", "-U", user, "-d", db, "-Atqc", "SELECT 1"], { env: process.env }); return; }
    catch { await new Promise((resolve) => setTimeout(resolve, 500)); }
  }
  throw new Error(`${name} never accepted connections`);
}

function childEnv(password, extra) {
  const env = { ...process.env, POSTGRES_HOST: "127.0.0.1", POSTGRES_USER: "app", POSTGRES_PASSWORD: password,
    // The default is /app/storage, which exists only in the container image.
    STORAGE_DIR: path.join(OUT, "storage"),
    // Nothing listens there: a contract that needs Redis must bring its own fake.
    REDIS_URL: "redis://127.0.0.1:1", ...extra };
  for (const key of ["ANTHROPIC_API_KEY", "DEEPSEEK_API_KEY", "SLACK_WEBHOOK_URL", "DATABASE_URL",
    // Without these no mail provider can be reached, so a fixture address is never written to.
    "SENDGRID_API_KEY", "GMAIL_SMTP_APP_PASSWORD", "SMTP_PASS"]) delete env[key];
  if (!extra.BMS_DEPLOYMENT_MODE) delete env.BMS_DEPLOYMENT_MODE;
  return env;
}

async function buildTemplate(password) {
  await startServer(CONTAINER, { user: "app", db: TEMPLATE, ports: PORTS, password, extra: ["-c", "max_connections=300"] });
  const base = { POSTGRES_PORT: PORT, POSTGRES_DB: TEMPLATE };
  execFileSync(process.execPath, ["scripts/retail-local-migrate.mjs"], { cwd: WEB, stdio: ["ignore", "pipe", "inherit"], maxBuffer: 64 << 20,
    env: childEnv(password, { ...base, BMS_DEPLOYMENT_MODE: "retail-local", BMS_DB_INIT_FILE: "../../db/init.sql", BMS_MIGRATIONS_DIR: "../../db/migrations" }) });
  const readiness = psql(CONTAINER, "app", TEMPLATE, `${readFileSync(path.join(REPO, "db/checks/schema-readiness.sql"), "utf8")}
SELECT 'missing=' || count(*) FROM bms_schema_readiness WHERE NOT ok;`);
  if (!/^missing=0$/m.test(readiness)) throw new Error(`a database built from zero fails schema readiness:\n${readiness}`);
  execFileSync(process.execPath, [path.join(WEB, "node_modules/tsx/dist/cli.mjs"), "--import",
    pathToFileURL(path.join(SCRIPTS, "testing/next-runtime-shim.mjs")).href, "../../scripts/testing/db-suite-seed.mts"],
  { cwd: WEB, stdio: ["ignore", "pipe", "inherit"], env: childEnv(password, { ...base, BMS_ALLOW_FAKE_SEED: "1" }) });
}

function databaseFor(file, index) {
  const special = SPECIAL[file] ?? {};
  const source = readFileSync(path.join(SCRIPTS, file), "utf8");
  const text = [source, ...[...source.matchAll(/from ["'](\.\/testing\/[\w.-]+)["']/g)]
    .map((match) => readFileSync(path.join(SCRIPTS, match[1]), "utf8"))].join("\n");
  const db = special.db ?? text.match(/POSTGRES_DB\s*(?:!==|,)\s*["'](\w+)["']/)?.[1]
    ?? text.match(/\[\s*["'](\w+)["'][^\]]*\]\.includes\(process\.env\.POSTGRES_DB/)?.[1] ?? `bms_c${index}_test`;
  const port = special.port ?? text.match(/POSTGRES_PORT\s*(?:!==|,)\s*["'](\d+)["']/)?.[1] ?? PORT;
  return { ...special, db, port: port === "5432" ? PORT : port };
}

let admin = Promise.resolve();
/** CREATE DATABASE ... TEMPLATE refuses to run beside another copy of the same template. */
const oneAtATime = (work) => (admin = admin.then(work, work));
const busy = new Map();

async function runFile(file, index, password) {
  const target = databaseFor(file, index);
  while (busy.has(target.db)) await busy.get(target.db);
  let release;
  busy.set(target.db, new Promise((resolve) => { release = resolve; }));
  const started = Date.now();
  try {
    if (target.ownServer) {
      await startServer(EVIDENCE_CONTAINER, { ...target.ownServer, db: target.db, ports: [target.port] });
    } else {
      await oneAtATime(() => {
        psql(CONTAINER, "app", "postgres", `DROP DATABASE IF EXISTS ${target.db} WITH (FORCE);\nCREATE DATABASE ${target.db} TEMPLATE ${target.empty ? "template0" : TEMPLATE};\n${target.sql ?? ""}`);
        for (const sql of target.files ?? []) {
          // Roles belong to the server, which already has bms_app.
          psql(CONTAINER, "app", target.db, readFileSync(path.join(REPO, sql), "utf8").replace(/^CREATE ROLE bms_app[^;]*;/m, ""));
        }
      });
    }
    const env = childEnv(password, { POSTGRES_DB: target.db, POSTGRES_PORT: target.port,
      BMS_TEST_OUTPUT_DIR: path.join(OUT, file), ...Object.fromEntries(DISPOSABLE_FLAGS.map((key) => [key, "1"])), ...target.env });
    const output = await new Promise((resolve) => {
      let text = "";
      const child = spawn(process.execPath, ["scripts/run-contract-tests.mjs", "db", file.replace(/\.test\.mts$/, "")], { cwd: REPO, env, windowsHide: true });
      const timer = setTimeout(() => child.kill(), 240_000);
      child.stdout.on("data", (data) => { text += data; });
      child.stderr.on("data", (data) => { text += data; });
      child.on("close", (code) => { clearTimeout(timer); resolve(`${text}\nexit=${code}`); });
    });
    writeFileSync(path.join(OUT, `${file}.log`), output);
    const count = (key) => Number(output.match(new RegExp(`(?:#|ℹ) ${key} (\\d+)`))?.[1] ?? 0);
    return { file, ok: /\nexit=0$/.test(output) && count("pass") > 0, pass: count("pass"), fail: count("fail"), skipped: count("skipped"), ms: Date.now() - started, output };
  } catch (error) {
    writeFileSync(path.join(OUT, `${file}.log`), String(error.stderr ?? error.stack ?? error));
    return { file, ok: false, pass: 0, fail: 1, skipped: 0, ms: Date.now() - started, output: String(error.stderr ?? error) };
  } finally {
    if (target.ownServer) removeOwn(EVIDENCE_CONTAINER);
    else await oneAtATime(() => { try { psql(CONTAINER, "app", "postgres", `DROP DATABASE IF EXISTS ${target.db} WITH (FORCE)`); } catch { /* reported by the next file */ } });
    busy.delete(target.db);
    release();
  }
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  if (flag("--stop")) { removeOwn(CONTAINER); removeOwn(EVIDENCE_CONTAINER); rmSync(STATE, { force: true }); return 0; }

  const listing = execFileSync(process.execPath, ["scripts/run-contract-tests.mjs", "db", "--list"], { cwd: REPO, encoding: "utf8" });
  const every = JSON.parse(listing.slice(listing.indexOf("["))).map((file) => path.basename(file));
  for (const name of [...Object.keys(SKIPPED), ...Object.keys(SPECIAL)]) {
    if (!every.includes(name)) { console.error(`${name} is configured here but no longer exists`); return 2; }
  }
  const chosen = every.filter((file) => !filters.length || filters.some((filter) => file.includes(filter)));
  const files = chosen.filter((file) => !(file in SKIPPED));
  if (!files.length) { console.error(`no database contract matches: ${filters.join(" ")}`); return 2; }

  const started = Date.now();
  const reuse = flag("--reuse") && existsSync(STATE);
  const password = reuse ? JSON.parse(readFileSync(STATE, "utf8")).password : randomBytes(18).toString("hex");
  try {
    if (!reuse) {
      console.log("[db-suite] building a database from zero...");
      await buildTemplate(password);
      if (flag("--keep")) writeFileSync(STATE, JSON.stringify({ container: CONTAINER, port: PORT, database: TEMPLATE, user: "app", password }), { mode: 0o600 });
      console.log(`[db-suite] schema and synthetic shops ready after ${Math.round((Date.now() - started) / 1000)}s`);
    }
    const queue = files.map((file, index) => [file, index + 1]);
    const results = [];
    const workers = Math.max(1, Math.min(Number(process.env.BMS_DB_SUITE_WORKERS || 6), files.length));
    await Promise.all(Array.from({ length: workers }, async () => {
      while (queue.length) {
        const result = await runFile(...queue.shift(), password);
        results.push(result);
        if (!result.ok) console.log(`✖ ${result.file} (pass ${result.pass}, fail ${result.fail})`);
      }
    }));
    const failed = results.filter((result) => !result.ok).sort((a, b) => a.file.localeCompare(b.file));
    for (const result of failed) {
      console.log(`\n===== ${result.file} =====`);
      const from = result.output.indexOf("failing tests:");
      console.log((from >= 0 ? result.output.slice(from) : result.output.slice(-4000)).slice(0, 6000));
    }
    const sum = (key) => results.reduce((total, result) => total + result[key], 0);
    for (const file of chosen.filter((name) => name in SKIPPED)) console.log(`[db-suite] skipped ${file}: ${SKIPPED[file]}`);
    console.log(`[db-suite] files ${results.length}, failed ${failed.length} | tests passed ${sum("pass")}, failed ${sum("fail")}, skipped ${sum("skipped")} | ${Math.round((Date.now() - started) / 1000)}s | logs in .test-output/db-suite`);
    return failed.length ? 1 : 0;
  } finally {
    if (!reuse && !flag("--keep")) { removeOwn(CONTAINER); rmSync(STATE, { force: true }); }
  }
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => { try { removeOwn(EVIDENCE_CONTAINER); if (!flag("--keep") && !flag("--reuse")) removeOwn(CONTAINER); } finally { process.exit(130); } });
}
process.exitCode = await main().catch((error) => { console.error(error.message ?? error); return 1; });
