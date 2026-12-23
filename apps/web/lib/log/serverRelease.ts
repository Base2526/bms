// The commit this process was built from, so a log row can be read against the right source.
// BMS_SOURCE_COMMIT is baked into the image (Dockerfile build arg), not set per environment.

/** 12 characters identify a commit and stay below the log redactor's 32-digit hex rule. */
const LENGTH = 12;

export function normalizeRelease(value: unknown): string {
  const text = typeof value === "string" ? value.trim().toLowerCase() : "";
  return /^[0-9a-f]{12,40}$/.test(text) ? text.slice(0, LENGTH) : "unknown";
}

export function serverRelease(): string {
  return normalizeRelease(process.env.BMS_SOURCE_COMMIT);
}
