import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";

import pg from "pg";

import {
  compatibleMigrationChecksums,
  migrationChecksum,
  previouslyAppliedMigrationChecksums,
} from "./retail-local-migration-checksum.mjs";

const { Client } = pg;
const VERSIONED = /^(\d+)\.(\d+)__.*\.sql$/;
const SPECIAL_ROLE_MIGRATION = "001_normalize_roles_phase1.sql";
const EXCLUDED = new Map([
  ["001_normalize_roles_phase1_ROLLBACK.sql", "rollback script"],
  ["002_normalize_roles_phase3_cleanup.sql", "breaking cleanup is not part of the live schema"],
  ["tenant+cough+diarrhea.sql", "tenant-specific pharmacy template"],
  ["1.24__roles.sql", "superseded incompatible role schema; 001 is authoritative"],
]);
// Preserve checksum-ledger continuity for migrations renumbered after parallel branches merged.
const RENAMED_MIGRATIONS = new Map([
  [
    // 10.170 was also taken by the POS pairing codes; the SQL itself is unchanged.
    "10.176__bms_inventory_restock_rls_fail_closed.sql",
    {
      name: "10.170__bms_inventory_restock_rls_fail_closed.sql",
      checksums: new Set([
        "1133cfec1a01ef8ee264ab7ba5fc1b6575793a9d7fd5e3354c7f5461ff40ecaa",
        "81f87ec714c3229b3a2a9ffd92108832c5c6171051e6af846524d1c4788710d0",
      ]),
    },
  ],
  [
    "10.168__bms_action_source_items.sql",
    {
      name: "10.164__bms_action_source_items.sql",
      checksums: new Set([
        "d5a1b6c36b9bd33463ea2de31395b313ad34f2fdb685690eb83ed887ee0f8f1a",
        "a9bec36e43f2e59788884191458ec13640bb7c4e0e0fc05d8ace11ec1f5eff93",
      ]),
    },
  ],
  [
    "10.131__bms_audit_attribution_security_events.sql",
    {
      name: "10.122__bms_audit_attribution_security_events.sql",
      checksums: new Set([
        "1fab3476ace8a61cfcd1dbad3d9872e0616576bca9edb5ed80bb8458e153c2f9",
        "32b7c1b0cc10c5aa34702ee8bde3a45e2ef7f4012ea14ba68dbef9e46acc149d",
      ]),
    },
  ],
  [
    "10.132__bms_audit_legacy_actor_lookup.sql",
    {
      name: "10.123__bms_audit_legacy_actor_lookup.sql",
      checksums: new Set([
        "a5e3d8a92360b5d5ab0b611626831e2d995a0490f35c403134b016993d9fbe19",
        "5f1768024e981dad5ab7e1e8460a74428cec4d68e67f26727fc765e2215b01b4",
      ]),
    },
  ],
  [
    "10.29__bms_retail_local_macos_x64_release_assets.sql",
    {
      name: "10.26__bms_retail_local_macos_x64_release_assets.sql",
      checksums: new Set([
        "d5a3594cb8e0092395abc5d5f0f73ccada06e26d40789b13035234479b7fb00a",
        "ea02ed4551ea7b024be8c8fe9f0edba159f3a1604b24a791fa18a3bbea3aeb18",
      ]),
    },
  ],
  [
    "10.30__bms_onboarding_seed_archetypes.sql",
    {
      name: "10.27__bms_onboarding_seed_archetypes.sql",
      checksums: new Set([
        "678faccab66f024719d2b86bc5ec6cb8265fc86d4ffbdfcdfe6a30f9fc82c3d2",
        "d8a442ffa4f42d790859fa0e7927a080faf4ed4dd94db99175f73d04901305cd",
      ]),
    },
  ],
]);

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function dbConfig() {
  return {
    host: required("POSTGRES_HOST"),
    port: Number(process.env.POSTGRES_PORT || 5432),
    database: required("POSTGRES_DB"),
    user: required("POSTGRES_USER"),
    password: required("POSTGRES_PASSWORD"),
  };
}

function withoutTransactionWrappers(sql) {
  return sql
    .split(/\r?\n/)
    .filter((line) => !/^\s*(BEGIN|COMMIT|ROLLBACK|START\s+TRANSACTION)\s*;\s*$/i.test(line))
    .join("\n");
}

function compareVersions(a, b) {
  const av = a.match(VERSIONED);
  const bv = b.match(VERSIONED);
  if (!av || !bv) return a.localeCompare(b, "en");
  return Number(av[1]) - Number(bv[1]) || Number(av[2]) - Number(bv[2]) || a.localeCompare(b, "en");
}

async function migrationFiles(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const versioned = entries
    .filter((entry) => entry.isFile() && VERSIONED.test(entry.name) && !EXCLUDED.has(entry.name))
    .map((entry) => entry.name)
    .sort(compareVersions);

  const roleInsertAt = versioned.findIndex((name) => compareVersions(name, "1.24__roles.sql") >= 0);
  versioned.splice(roleInsertAt < 0 ? versioned.length : roleInsertAt, 0, SPECIAL_ROLE_MIGRATION);

  const undeclared = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
    .map((entry) => entry.name)
    .filter((name) => !VERSIONED.test(name) && name !== SPECIAL_ROLE_MIGRATION && !EXCLUDED.has(name));
  if (undeclared.length) throw new Error(`Unclassified SQL migrations: ${undeclared.join(", ")}`);
  return versioned;
}

async function applyOne(client, name, sql) {
  const digest = migrationChecksum(sql);
  const existing = await client.query(
    `SELECT checksum FROM bms_local_schema_migrations WHERE name = $1`,
    [name],
  );
  if (existing.rows[0]) {
    const existingChecksum = existing.rows[0].checksum;
    const previousChecksum = previouslyAppliedMigrationChecksums(name).has(existingChecksum);
    if (!compatibleMigrationChecksums(sql).has(existingChecksum) && !previousChecksum) {
      throw new Error(`Migration ${name} changed after it was applied; refusing to continue`);
    }
    if (previousChecksum) {
      // Keep the ledger's evidence of the exact SQL that this database ran.
      console.log(`skip  ${name} (pre-timeout checksum)`);
      return;
    }
    if (existingChecksum !== digest) {
      await client.query(
        `UPDATE bms_local_schema_migrations SET checksum = $1 WHERE name = $2 AND checksum = $3`,
        [digest, name, existingChecksum],
      );
      console.log(`normalize checksum ${name}`);
    }
    console.log(`skip  ${name}`);
    return;
  }

  const renamedFrom = RENAMED_MIGRATIONS.get(name);
  if (renamedFrom) {
    const legacy = await client.query(
      `SELECT checksum FROM bms_local_schema_migrations WHERE name = $1`,
      [renamedFrom.name],
    );
    if (legacy.rows[0]) {
      if (!renamedFrom.checksums.has(legacy.rows[0].checksum)) {
        throw new Error(`Migration ${renamedFrom.name} changed after it was applied; refusing to rename it`);
      }
      await client.query(
        `UPDATE bms_local_schema_migrations SET name = $1, checksum = $2 WHERE name = $3`,
        [name, digest, renamedFrom.name],
      );
      console.log(`rename ${renamedFrom.name} -> ${name}`);
      return;
    }
  }

  console.log(`apply ${name}`);
  await client.query("BEGIN");
  try {
    await client.query(withoutTransactionWrappers(sql));
    await client.query(
      `INSERT INTO bms_local_schema_migrations(name, checksum) VALUES ($1, $2)`,
      [name, digest],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw new Error(`Migration ${name} failed: ${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  }
}

async function main() {
  if (process.env.BMS_DEPLOYMENT_MODE !== "retail-local") {
    throw new Error("BMS_DEPLOYMENT_MODE=retail-local is required for the local migration runner");
  }

  const migrationsDir = path.resolve(required("BMS_MIGRATIONS_DIR"));
  const initFile = path.resolve(required("BMS_DB_INIT_FILE"));
  const client = new Client(dbConfig());
  await client.connect();
  try {
    await client.query("SELECT pg_advisory_lock(hashtext('bms-retail-local-migrations'))");
    const initSql = await fs.readFile(initFile, "utf8");
    await client.query(withoutTransactionWrappers(initSql));
    await client.query(`
      CREATE TABLE IF NOT EXISTS bms_local_schema_migrations (
        name TEXT PRIMARY KEY,
        checksum TEXT NOT NULL CHECK (checksum ~ '^[0-9a-f]{64}$'),
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await applyOne(client, "000__base.sql", initSql);

    for (const name of await migrationFiles(migrationsDir)) {
      const sql = await fs.readFile(path.join(migrationsDir, name), "utf8");
      await applyOne(client, name, sql);
    }
  } finally {
    await client.query("SELECT pg_advisory_unlock(hashtext('bms-retail-local-migrations'))").catch(() => undefined);
    await client.end();
  }
  console.log("Retail Local schema is current");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack || error.message : String(error));
  process.exitCode = 1;
});
