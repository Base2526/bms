// The builds running now: this web process and every ws process that reported in. Read-only.
import { sharedRedisClient } from "@/lib/cache";
import { getBuildTime } from "@/lib/buildInfo";
import { query } from "@/lib/db";
import { serverRelease } from "@/lib/log/serverRelease";
import { isRetailLocalDeployment } from "./deploymentMode";
import { readServiceReleases, type ServiceRelease } from "../../../../packages/realtime/src/serviceRelease";

/** Compares with the branch that deploys. It opens GitHub; the server itself never asks GitHub. */
const COMPARE_URL = "https://github.com/Base2526/bms/compare/";

export type VersionState = "MATCH" | "MISMATCH" | "WS_SILENT" | "UNKNOWN";

export type ServerVersions = {
  web: ServiceRelease;
  ws: { ok: true; running: ServiceRelease[] } | { ok: false; error: string };
  state: VersionState;
  compareUrl: string | null;
};

export function versionState(web: string, ws: string[] | null): VersionState {
  if (!ws) return "UNKNOWN";
  if (!ws.length) return "WS_SILENT";
  const known = new Set([web, ...ws].filter((release) => release !== "unknown"));
  if (known.size > 1) return "MISMATCH";
  // A build without its commit proves neither a match nor a difference.
  return [web, ...ws].includes("unknown") ? "UNKNOWN" : "MATCH";
}

/** Null for a build that does not know its commit, such as a dev server. */
export function knownServerRelease(): string | null {
  const release = serverRelease();
  return release === "unknown" ? null : release;
}

export async function getServerVersions(): Promise<ServerVersions> {
  const web = { release: serverRelease(), startedAt: new Date(Date.now() - process.uptime() * 1000).toISOString() };
  const known = knownServerRelease();
  const compareUrl = known ? `${COMPARE_URL}${known}...develop` : null;
  try {
    const running = await readServiceReleases(sharedRedisClient, "ws");
    return { web, ws: { ok: true, running }, state: versionState(web.release, running.map((row) => row.release)), compareUrl };
  } catch (error) {
    return { web, ws: { ok: false, error: error instanceof Error ? error.message : String(error) }, state: versionState(web.release, null), compareUrl };
  }
}

export type ServerAbout = { builtAt: string | null; deployment: "CLOUD" | "RETAIL_LOCAL"; databaseOk: boolean };

/** For the About dialog. States that the database answers, never why it does not. */
export async function getServerAbout(): Promise<ServerAbout> {
  const builtAt = getBuildTime();
  return {
    builtAt: Number.isFinite(Date.parse(builtAt)) ? builtAt : null,
    deployment: isRetailLocalDeployment() ? "RETAIL_LOCAL" : "CLOUD",
    databaseOk: await query("SELECT 1").then(() => true, () => false),
  };
}
