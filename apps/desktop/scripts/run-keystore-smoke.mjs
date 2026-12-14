import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// A synchronous safeStorage call can block Electron's event loop, including its own timeout.
export function runKeystoreProbe(executable, args, timeout) {
  const profile = mkdtempSync(path.join(tmpdir(), "bms-keystore-smoke-"));
  try {
    const result = spawnSync(executable, args, {
      env: { ...process.env, BMS_TEST_KEYSTORE_PROFILE: profile },
      stdio: "inherit",
      timeout,
      killSignal: "SIGKILL",
    });
    if (result.error) throw result.error;
    return result.status ?? 1;
  } finally {
    rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { default: electron } = await import("electron");
  const probe = fileURLToPath(new URL("../test/keystore-smoke.mjs", import.meta.url));
  try {
    process.exitCode = runKeystoreProbe(electron, [probe], 30_000);
  } catch (error) {
    if (error.code !== "ETIMEDOUT") throw error;
    console.error("Keystore smoke timed out after 30 seconds");
    process.exitCode = 1;
  }
}
