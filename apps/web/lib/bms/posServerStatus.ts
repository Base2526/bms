// =============================================================
// POS server status — one answer per component, never one green dot for everything
// -------------------------------------------------------------
// A POS that reached this code has, by definition, reached the BMS server (on the
// shop LAN for Retail Local, or over the internet for Cloud). That is a different
// fact from "the internet works": the server deliberately does not probe the
// internet, because no step of the in-store sale path needs it. Reporting
// `internet: NOT_CHECKED` keeps the POS from implying either way.
//
// Cloud sync does not exist yet (docs/architecture/local-pos-server-lan.md M5), so
// Retail Local reports `NOT_AVAILABLE` rather than a fake "synced" state.
//
// Read-only. No tenant data, PII, secret, host path or error text leaves here.
// =============================================================

import { access } from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import { query } from "@/lib/db";
import { deploymentMode, type BmsDeploymentMode } from "@/lib/bms/deploymentMode";
import { STORAGE_DIR } from "@/lib/storageDrivers/local";

export type PosComponentState = "OK" | "FAIL" | "NOT_CHECKED" | "NOT_AVAILABLE" | "NOT_APPLICABLE";

export type PosServerStatus = {
  deploymentMode: BmsDeploymentMode;
  overall: "OK" | "DEGRADED";
  /** Database clock, ISO-8601. Null when the database did not answer. */
  serverTime: string | null;
  /** Business date in Asia/Bangkok from the database clock (YYYY-MM-DD). */
  businessDate: string | null;
  timezone: "Asia/Bangkok";
  components: {
    api: "OK";
    database: "OK" | "FAIL";
    storage: "OK" | "FAIL" | "NOT_CHECKED";
    internet: "NOT_CHECKED";
    cloudSync: "NOT_AVAILABLE" | "NOT_APPLICABLE";
  };
};

export type PosServerStatusProbes = {
  database: () => Promise<{ serverTime: string; businessDate: string }>;
  storage: () => Promise<"OK" | "FAIL" | "NOT_CHECKED">;
  mode: () => BmsDeploymentMode;
};

const PROBE_TIMEOUT_MS = 3_000;

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error("probe timeout")), ms);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

async function probeDatabase(): Promise<{ serverTime: string; businessDate: string }> {
  // DB clock, not the Node clock: the same clock that numbers tax documents.
  const res = await query<{ server_time: string; business_date: string }>(
    `SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS server_time,
            (now() AT TIME ZONE 'Asia/Bangkok')::date::text AS business_date`
  );
  const row = res.rows[0];
  if (!row?.server_time || !row?.business_date) throw new Error("empty clock row");
  return { serverTime: row.server_time, businessDate: row.business_date };
}

async function probeStorage(): Promise<"OK" | "FAIL" | "NOT_CHECKED"> {
  const driver = (process.env.STORAGE_DRIVER || "local").trim().toLowerCase();
  // An S3 check would be a network call on every status poll; it is not part of
  // the in-store sale path, so it is reported as not checked instead.
  if (driver !== "local") return "NOT_CHECKED";
  await access(STORAGE_DIR, fsConstants.W_OK);
  return "OK";
}

export const DEFAULT_POS_SERVER_STATUS_PROBES: PosServerStatusProbes = {
  database: probeDatabase,
  storage: probeStorage,
  mode: deploymentMode,
};

export async function getPosServerStatus(
  probes: PosServerStatusProbes = DEFAULT_POS_SERVER_STATUS_PROBES,
): Promise<PosServerStatus> {
  const mode = probes.mode();
  const [database, storage] = await Promise.allSettled([
    withTimeout(probes.database(), PROBE_TIMEOUT_MS),
    withTimeout(probes.storage(), PROBE_TIMEOUT_MS),
  ]);
  const databaseState = database.status === "fulfilled" ? "OK" : "FAIL";
  const storageState = storage.status === "fulfilled" ? storage.value : "FAIL";
  return {
    deploymentMode: mode,
    overall: databaseState === "OK" && storageState !== "FAIL" ? "OK" : "DEGRADED",
    serverTime: database.status === "fulfilled" ? database.value.serverTime : null,
    businessDate: database.status === "fulfilled" ? database.value.businessDate : null,
    timezone: "Asia/Bangkok",
    components: {
      api: "OK",
      database: databaseState,
      storage: storageState,
      internet: "NOT_CHECKED",
      cloudSync: mode === "retail-local" ? "NOT_AVAILABLE" : "NOT_APPLICABLE",
    },
  };
}
