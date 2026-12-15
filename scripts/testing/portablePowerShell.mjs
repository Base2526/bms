import { spawnSync } from "node:child_process";

// Only for fixtures using portable .NET APIs or mocked Windows cmdlets.
// Windows still exercises the original interpreters and fails if they are missing.
export const windowsPowerShell = process.platform === "win32" ? "powershell.exe" : "pwsh";

const lookupError = process.platform === "win32" ? undefined :
  spawnSync("pwsh", ["-NoProfile", "-NonInteractive", "-Version"], {
    timeout: 10_000, stdio: "ignore",
  }).error;
export const skipPortablePowerShell = lookupError && "code" in lookupError && lookupError.code === "ENOENT"
  ? "Install PowerShell 7 (pwsh) to run this fixture" : false;
