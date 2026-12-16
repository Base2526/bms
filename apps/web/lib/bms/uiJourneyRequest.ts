import { UiJourneyValidationError } from "./uiJourneyBundle";

export function isUiJourneySameOrigin(request: Request): boolean {
  const first = (value: string | null) => (value ?? "").split(",", 1)[0].trim();
  const origin = first(request.headers.get("origin"));
  const host = first(request.headers.get("x-forwarded-host")) || first(request.headers.get("host"));
  const protocol = first(request.headers.get("x-forwarded-proto")) || new URL(request.url).protocol.slice(0, -1);
  return Boolean(origin && host && ["http", "https"].includes(protocol) && origin === `${protocol}://${host}`);
}

export async function readUiJourneyJson(request: Request, maxBytes: number): Promise<unknown> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    throw new UiJourneyValidationError("JSON content type required");
  }
  const reader = request.body?.getReader();
  if (!reader) throw new UiJourneyValidationError("Missing request body");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new UiJourneyValidationError("Review request is too large");
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch (error) {
    if (error instanceof UiJourneyValidationError) throw error;
    throw new UiJourneyValidationError("Invalid JSON");
  } finally {
    reader.releaseLock();
  }
}
