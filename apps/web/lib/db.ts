import { Pool } from "pg";
import type { PoolClient, QueryResult, QueryResultRow } from "pg";
import crypto from "crypto";
import { databaseEnv, requireProductionDatabaseConfig } from "./dbConfig";

type DatabaseGlobal = typeof globalThis & {
  __bmsPostgresPool?: Pool;
  __bmsPostgresSignalHandlerInstalled?: boolean;
};

const databaseGlobal = globalThis as DatabaseGlobal;

// -------------------------------------------------------------
// Pool sizing is explicit because it stops being a per-process concern the
// moment this app runs as more than one instance: total connections to
// Postgres = POSTGRES_POOL_MAX x (web replicas), and blowing past the
// server's `max_connections` fails every instance at once rather than
// degrading. Keep the default at pg's own default (10) so single-instance
// behaviour is unchanged, and lower it per-instance when scaling out.
// -------------------------------------------------------------
function poolInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

function createPool(): Pool {
  const created = new Pool({
    host: databaseEnv("POSTGRES_HOST", "localhost"),
    port: Number(process.env.POSTGRES_PORT || 5432),
    database: databaseEnv("POSTGRES_DB", "appdb"),
    user: databaseEnv("POSTGRES_USER", "app"),
    password: databaseEnv("POSTGRES_PASSWORD", "app"),
    max: poolInt("POSTGRES_POOL_MAX", 10),
    // Hand idle connections back so a scaled-out fleet doesn't pin its peak
    // connection count forever after one traffic spike.
    idleTimeoutMillis: poolInt("POSTGRES_POOL_IDLE_TIMEOUT_MS", 30_000),
    // Fail fast instead of hanging a request forever when the pool is saturated
    // or Postgres is unreachable — an unbounded wait here is what turns one slow
    // query into a whole-instance stall.
    connectionTimeoutMillis: poolInt("POSTGRES_POOL_CONNECT_TIMEOUT_MS", 10_000),
    // The acquisition timeout above cannot reclaim a client that is already
    // running a statement. Let PostgreSQL cancel that statement so the caller's
    // finally block can roll back/release it instead of starving the whole pool.
    statement_timeout: poolInt("POSTGRES_STATEMENT_TIMEOUT_MS", 60_000),
  });

  // A pool-level error (server restart, idle connection killed by the network)
  // is emitted on the pool, not on any query. Without a listener Node treats it
  // as an unhandled 'error' event and kills the process.
  created.on("error", (err) => {
    console.error("[db] idle client error (pool will reconnect)", err?.message ?? err);
  });
  return created;
}

// Next dev invalidates module instances during Fast Refresh. A module-local Pool
// survives long enough to leave its sockets behind while the replacement creates
// another ten, so repeated refreshes can exhaust Postgres even though every
// checked-out client is released correctly. Keep one pool per Node process in dev.
const pool = process.env.NODE_ENV === "production"
  ? createPool()
  : (databaseGlobal.__bmsPostgresPool ??= createPool());

function formatParamMetadata(params?: any[]): string {
  if (!params) return "";
  return params.map((value, index) => {
    let shape: string;
    if (value === null || value === undefined) shape = String(value);
    else if (Buffer.isBuffer(value)) shape = `buffer(${value.byteLength}B)`;
    else if (Array.isArray(value)) shape = `array(${value.length})`;
    else if (typeof value === "string") shape = `string(${Buffer.byteLength(value, "utf8")}B)`;
    else if (value instanceof Date) shape = "date";
    else shape = typeof value;
    return `$${index + 1}=<${shape}>`;
  }).join(", ");
}

function formatDatabaseError(err: any): string {
  const fields = [
    err?.name,
    err?.code ? `code=${err.code}` : null,
    err?.constraint ? `constraint=${err.constraint}` : null,
    err?.table ? `table=${err.table}` : null,
    err?.column ? `column=${err.column}` : null,
  ].filter(Boolean);
  return fields.join(" ") || "DatabaseError";
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: any[]
): Promise<QueryResult<T>> {
  requireProductionDatabaseConfig();
  const start = Date.now();
  try {
    const res = await pool.query<T>(text, params);
    return res;
  } catch (err: any) {
    console.error(
      `[SQL ERROR] ${formatDatabaseError(err)}\n${text.trim()}\nParams: ${formatParamMetadata(params)}`
    );
    throw err;
  }
}

export type TxContext = { revisionId: string };
export type TxWorkResult<T> = { revisionId: string; result: T };

export async function runInTransaction<T>(
  userId: string,
  work: (client: PoolClient, ctx: TxContext) => Promise<T>
): Promise<TxWorkResult<T>> {
  requireProductionDatabaseConfig();
  const client = await pool.connect();
  const revisionId = crypto.randomUUID();

  try {
    await client.query("BEGIN");

    // ✅ ใช้ set_config แทน SET LOCAL (รองรับ $1)
    await client.query(`SELECT set_config('app.editor_id',  $1, true)`, [userId]);
    await client.query(`SELECT set_config('app.revision_id', $1, true)`, [revisionId]);

    const result = await work(client, { revisionId });

    await client.query("COMMIT");
    return { revisionId, result };
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {}
    throw err;
  } finally {
    client.release();
  }
}

export async function getClient(): Promise<PoolClient> {
  requireProductionDatabaseConfig();
  return pool.connect();
}

/** CLI/one-shot jobs must close the shared pool so the process can terminate cleanly. */
export async function closeDatabasePool(): Promise<void> {
  await pool.end();
}

if (!databaseGlobal.__bmsPostgresSignalHandlerInstalled) {
  databaseGlobal.__bmsPostgresSignalHandlerInstalled = true;
  process.once("SIGINT", async () => {
    await pool.end().catch(() => void 0);
    process.exit(0);
  });
}
