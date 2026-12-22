const TIMEOUT_MS = 8000;
const MAX_RESPONSE_BYTES = 16_384;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class KioskDeviceApiError extends Error {
  constructor(code) { super(code); this.name = "KioskDeviceApiError"; this.code = code; }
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
    } catch (error) { throw new KioskDeviceApiError(error?.name === "TimeoutError" ? "TIMEOUT" : "NETWORK"); }
    if (response.status >= 300 && response.status < 400) throw new KioskDeviceApiError("REDIRECT");
    if (response.status === 410) {
      const data = await readJson(response);
      if (data.code === (workflow === "retail" ? "UNAVAILABLE" : "KIOSK_UNAVAILABLE"))
        throw new KioskDeviceApiError("BINDING");
      throw new KioskDeviceApiError("INVALID_RESPONSE");
    }
    if (response.status === 429) throw new KioskDeviceApiError("RATE_LIMITED");
    if (response.status === 408) throw new KioskDeviceApiError("TIMEOUT");
    if (response.status >= 500) {
      let code;
      try { code = (await readJson(response))?.code; } catch {}
      throw new KioskDeviceApiError(code === "RATE_LIMIT_UNAVAILABLE" ? "REDIS_UNAVAILABLE" : "SERVER");
    }
    if (!response.ok) throw new KioskDeviceApiError("INVALID_RESPONSE");
    let data;
    data = await readJson(response);
    if (typeof data?.storeName !== "string" || !data.storeName.trim()
      || typeof data?.locationName !== "string" || !data.locationName.trim()) {
      throw new KioskDeviceApiError("INVALID_RESPONSE");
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
    } catch (error) { throw new KioskDeviceApiError(error?.name === "TimeoutError" ? "TIMEOUT" : "NETWORK"); }
    if (response.status >= 300 && response.status < 400) throw new KioskDeviceApiError("REDIRECT");
    if (response.status === 401) throw new KioskDeviceApiError("REVOKED");
    if (response.status === 429) throw new KioskDeviceApiError("RATE_LIMITED");
    if (response.status === 408) throw new KioskDeviceApiError("TIMEOUT");
    let data;
    try { data = await readJson(response); }
    catch (error) { throw new KioskDeviceApiError(response.status >= 500 ? "SERVER" : error.code); }
    if (response.status >= 500) throw new KioskDeviceApiError(
      data?.code === "RATE_LIMIT_UNAVAILABLE" ? "REDIS_UNAVAILABLE" : "SERVER");
    if (!response.ok) {
      if (body?.action === "bind" && [409, 410].includes(response.status)) throw new KioskDeviceApiError(
        ["WRONG_BRANCH", "PIN_CHANGED", "NO_PIN", "URL_UNAVAILABLE"].includes(data?.code)
          ? data.code : "BINDING");
      if (body?.action !== "verifyPin" || ![403, 423].includes(response.status))
        throw new KioskDeviceApiError("INVALID_RESPONSE");
      if (data?.status === "LOCKED" && response.status === 423) throw new KioskDeviceApiError("LOCKED");
      if (data?.status === "NO_PIN" && response.status === 403) throw new KioskDeviceApiError("NO_PIN");
      if (data?.status === "INVALID" && response.status === 403) throw new KioskDeviceApiError("INVALID_PIN");
      throw new KioskDeviceApiError("INVALID_RESPONSE");
    }
    return data;
  }
  return {
    publicMenu,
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
