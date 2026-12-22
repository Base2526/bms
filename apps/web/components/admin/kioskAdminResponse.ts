/** JSON endpoints for Kiosk administration must not be mistaken for an empty list or release. */
export type KioskAdminResponse =
  | { kind: "ok"; body: Record<string, unknown>; status: number }
  | { kind: "http"; body: Record<string, unknown> | null; status: number }
  | { kind: "invalid"; body: null; status: number };

export async function readKioskAdminResponse(response: Response): Promise<KioskAdminResponse> {
  const type = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  const isJson = type === "application/json" || Boolean(type?.startsWith("application/") && type.endsWith("+json"));
  let body: Record<string, unknown> | null = null;
  if (isJson) {
    try {
      const text = await response.text();
      if (text.trim() && text.length <= 1_048_576) {
        const value: unknown = JSON.parse(text);
        if (value !== null && typeof value === "object" && !Array.isArray(value)) {
          body = value as Record<string, unknown>;
        }
      }
    } catch { /* A truncated or unreadable response is invalid, not an empty result. */ }
  }
  if (!response.ok) return { kind: "http", body, status: response.status };
  return body ? { kind: "ok", body, status: response.status } : { kind: "invalid", body: null, status: response.status };
}
