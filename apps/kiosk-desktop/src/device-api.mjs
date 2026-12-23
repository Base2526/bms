const TIMEOUT_MS = 8000;
const MAX_RESPONSE_BYTES = 16_384;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class KioskDeviceApiError extends Error {
  constructor(code, httpStatus) {
    super(code);
    this.name = "KioskDeviceApiError";
    this.code = code;
    if (httpStatus) this.httpStatus = httpStatus;
  }
}

function transportError(error) {
  const failure = new KioskDeviceApiError(error?.name === "TimeoutError" ? "TIMEOUT" : "NETWORK");
  // Electron names the cause only in the message. The screen keeps showing NETWORK; the event tells
  // a certificate problem or a redirect (net.fetch rejects those too) from an unplugged cable.
  const message = String(error?.message);
  if (/\bERR_(?:CERT|SSL)_/.test(message)) failure.eventCode = "KIOSK_TLS";
  else if (message === "Redirect was cancelled") failure.eventCode = "KIOSK_REDIRECT";
  return failure;
}

function retryAfterMs(response) {
  const value = response.headers.get("retry-after")?.trim();
  if (!value) return undefined;
  const wait = /^\d{1,9}$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return wait > 0 ? wait : undefined;
}

async function readJson(response) {
  if (!/^application\/(?:[\w.-]+\+)?json(?:\s*;|\s*$)/i.test(response.headers.get("content-type") ?? "")) {
    throw new KioskDeviceApiError("INVALID_RESPONSE");
  }
  const reader = response.body?.getReader();
  if (!reader) throw new KioskDeviceApiError("INVALID_RESPONSE");
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      let next;
      try { next = await reader.read(); }
      catch (error) { throw new KioskDeviceApiError(error?.name === "TimeoutError" ? "TIMEOUT" : "NETWORK"); }
      const { done, value } = next;
      if (done) break;
      length += value.byteLength;
      if (length > MAX_RESPONSE_BYTES) throw new KioskDeviceApiError("INVALID_RESPONSE");
      chunks.push(value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("bad payload");
    return data;
  } catch (error) {
    if (error instanceof KioskDeviceApiError) throw error;
    throw new KioskDeviceApiError(error?.name === "TimeoutError" ? "TIMEOUT" : "INVALID_RESPONSE");
  } finally { void reader.cancel().catch(() => {}); }
}

export function createKioskDeviceApi(fetcher = globalThis.fetch) {
  async function publicMenu(origin, publicToken, workflow = "restaurant") {
    let response;
    try {
      response = await fetcher(new URL(`/api/bms/${workflow === "retail" ? "retail-kiosk" : "restaurant-kiosk"}/${encodeURIComponent(publicToken)}?identity=1`, origin),
        { method: "GET", redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (error) { throw transportError(error); }
    if (response.status >= 300 && response.status < 400) throw new KioskDeviceApiError("REDIRECT", response.status);
    if (response.status === 410) {
      const data = await readJson(response);
      if (data.code === (workflow === "retail" ? "UNAVAILABLE" : "KIOSK_UNAVAILABLE"))
        throw new KioskDeviceApiError("BINDING", response.status);
      throw new KioskDeviceApiError("INVALID_RESPONSE", response.status);
    }
    if (response.status === 429) throw new KioskDeviceApiError("RATE_LIMITED", response.status);
    if (response.status === 408) throw new KioskDeviceApiError("TIMEOUT", response.status);
    if (response.status >= 500) {
      let code;
      try { code = (await readJson(response))?.code; } catch {}
      throw new KioskDeviceApiError(code === "RATE_LIMIT_UNAVAILABLE" ? "REDIS_UNAVAILABLE" : "SERVER", response.status);
    }
    if (!response.ok) throw new KioskDeviceApiError("INVALID_RESPONSE", response.status);
    let data;
    data = await readJson(response);
    if (typeof data?.storeName !== "string" || !data.storeName.trim()
      || typeof data?.locationName !== "string" || !data.locationName.trim()) {
      throw new KioskDeviceApiError("INVALID_RESPONSE", response.status);
    }
    return { storeName: data.storeName, locationName: data.locationName };
  }
  async function call(origin, deviceToken, method, body, workflow = "restaurant") {
    let response;
    try {
      response = await fetcher(new URL(`/api/bms/${workflow === "retail" ? "retail-kiosk-device" : "restaurant-kiosk-device"}`, origin), {
        method, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { "x-kiosk-device-token": deviceToken,
          ...(body ? { "content-type": "application/json" } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch (error) { throw transportError(error); }
    if (response.status >= 300 && response.status < 400) throw new KioskDeviceApiError("REDIRECT", response.status);
    if (response.status === 401) throw new KioskDeviceApiError("REVOKED", response.status);
    if (response.status === 429) throw new KioskDeviceApiError("RATE_LIMITED", response.status);
    if (response.status === 408) throw new KioskDeviceApiError("TIMEOUT", response.status);
    let data;
    try { data = await readJson(response); }
    catch (error) { throw new KioskDeviceApiError(response.status >= 500 ? "SERVER" : error.code, response.status); }
    if (response.status >= 500) throw new KioskDeviceApiError(
      data?.code === "RATE_LIMIT_UNAVAILABLE" ? "REDIS_UNAVAILABLE" : "SERVER", response.status);
    if (!response.ok) {
      if (body?.action === "bind" && [409, 410].includes(response.status)) throw new KioskDeviceApiError(
        ["WRONG_BRANCH", "PIN_CHANGED", "NO_PIN", "URL_UNAVAILABLE"].includes(data?.code)
          ? data.code : "BINDING", response.status);
      if (body?.action !== "verifyPin" || ![403, 423].includes(response.status))
        throw new KioskDeviceApiError("INVALID_RESPONSE", response.status);
      if (data?.status === "LOCKED" && response.status === 423) throw new KioskDeviceApiError("LOCKED", response.status);
      if (data?.status === "NO_PIN" && response.status === 403) throw new KioskDeviceApiError("NO_PIN", response.status);
      if (data?.status === "INVALID" && response.status === 403) throw new KioskDeviceApiError("INVALID_PIN", response.status);
      throw new KioskDeviceApiError("INVALID_RESPONSE", response.status);
    }
    return data;
  }
  return {
    publicMenu,
    /** Coded kiosk events only. Throws with a `diagnosticReason` when the batch must be kept. */
    async uploadDiagnostics(origin, deviceToken, events) {
      let response;
      try {
        response = await fetcher(new URL("/api/bms/kiosk-diagnostics/events", origin), {
          method: "POST", redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS),
          headers: { "x-kiosk-device-token": deviceToken, "content-type": "application/json" },
          body: JSON.stringify({ events }),
        });
      } catch (error) {
        throw Object.assign(transportError(error), { diagnosticReason: "network_or_timeout" });
      }
      const status = response.status;
      if (status !== 200) {
        void response.body?.cancel().catch(() => {});
        throw Object.assign(new KioskDeviceApiError("UPLOAD_FAILED", status), {
          retryAfterMs: retryAfterMs(response),
          diagnosticReason: status === 401 ? "token_rejected" : status === 403 ? "permission_denied"
            : status === 429 ? "rate_limited" : status >= 500 ? "server_error"
              : status >= 400 ? "payload_rejected" : "transport_failure",
        });
      }
      try { return await readJson(response); }
      catch (error) {
        throw Object.assign(error, { diagnosticReason: error.code === "INVALID_RESPONSE"
          ? "invalid_acknowledgement" : "network_or_timeout" });
      }
    },
    async status(origin, token, workflow = "restaurant") {
      const data = await call(origin, token, "GET", undefined, workflow);
      if (typeof data?.pinConfigured !== "boolean" || !UUID.test(data?.pinVersion ?? "")
        || typeof data?.storeName !== "string" || !data.storeName.trim()
        || typeof data?.locationName !== "string" || !data.locationName.trim()) {
        throw new KioskDeviceApiError("INVALID_RESPONSE");
      }
      return data;
    },
    async bind(origin, token, publicToken, pinVersion, workflow = "restaurant") {
      const data = await call(origin, token, "POST", { action: "bind", publicToken, pinVersion }, workflow);
      if (typeof data?.storeName !== "string" || !data.storeName.trim()
        || typeof data?.locationName !== "string" || !data.locationName.trim()) {
        throw new KioskDeviceApiError("INVALID_RESPONSE");
      }
      return data;
    },
    async verifyPin(origin, token, pin, workflow = "restaurant") {
      const data = await call(origin, token, "POST", { action: "verifyPin", pin }, workflow);
      if (data?.status !== "OK" || !UUID.test(data?.pinVersion ?? "")) {
        throw new KioskDeviceApiError("INVALID_RESPONSE");
      }
      return data;
    },
  };
}
