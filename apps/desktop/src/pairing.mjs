import desktopLocale from '../renderer/locale.cjs';
const { posText } = desktopLocale;
const TOKEN_SHAPE = /^pos_[A-Za-z0-9_-]{16,}$/;

function isLoopback(hostname) {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

export function normalizeServerUrl(raw) {
  const input = String(raw ?? "").trim();
  if (!input) return null;
  const withScheme = /^https?:\/\//i.test(input) ? input : `https://${input}`;
  let parsed;
  try {
    parsed = new URL(withScheme);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password) return null;
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopback(parsed.hostname))) return null;
  if (!parsed.hostname || parsed.search || parsed.hash) return null;
  return parsed.origin;
}

export function parsePairingInput({ serverUrl, pairingInput }) {
  const input = String(pairingInput ?? "").trim();
  if (!input) return { ok: false, error: posText("กรุณาวางลิงก์จับคู่หรือ token ของเครื่องขาย") };

  let token = input;
  let serverFromLink = null;
  if (/^https?:\/\//i.test(input)) {
    let parsed;
    try {
      parsed = new URL(input);
    } catch {
      return { ok: false, error: posText("ลิงก์จับคู่ไม่ถูกต้อง") };
    }
    token = parsed.searchParams.get("t") ?? parsed.searchParams.get("token") ?? "";
    serverFromLink = normalizeServerUrl(parsed.origin);
    if (!serverFromLink) return { ok: false, error: posText("Server URL ไม่ถูกต้อง ระบบจริงต้องใช้ HTTPS") };
    if (!token) return { ok: false, error: posText("ลิงก์นี้ไม่มี token กรุณาคัดลอกลิงก์จับคู่จากหน้าจัดการเครื่อง POS") };
  } else if (/^bmspos:\/\//i.test(input)) {
    let parsed;
    try {
      parsed = new URL(input);
    } catch {
      return { ok: false, error: posText("ลิงก์ bmspos ไม่ถูกต้อง") };
    }
    token = parsed.searchParams.get("t") ?? parsed.searchParams.get("token") ?? "";
    const host = parsed.searchParams.get("h") ?? parsed.searchParams.get("host") ?? parsed.searchParams.get("server");
    serverFromLink = host ? normalizeServerUrl(host) : null;
    if (host && !serverFromLink) return { ok: false, error: posText("Server URL ไม่ถูกต้อง ระบบจริงต้องใช้ HTTPS") };
  }

  if (!TOKEN_SHAPE.test(token)) return { ok: false, error: posText("token ไม่ถูกต้อง ต้องขึ้นต้นด้วย pos_ และคัดลอกมาให้ครบ") };
  const normalizedServer = serverFromLink ?? normalizeServerUrl(serverUrl);
  if (!normalizedServer) return { ok: false, error: posText("Server URL ไม่ถูกต้อง ระบบจริงต้องใช้ HTTPS") };
  return { ok: true, serverUrl: normalizedServer, token };
}

const PAIRING_CODE = /^pcd_[A-Za-z0-9_-]{32}$/;
const CA_PIN = /^sha256\/[A-Za-z0-9+/]{43}=$/;

/**
 * One-time pairing code (10.170): the v2 QR text `bmspos://pair?v=2&c=…&h=…[&fp=…]`, or a typed
 * `pcd_` code with the server entered separately. Returns null for anything else, so the caller
 * falls through to the token/link parser. `fp` pins the shop CA and is only valid for HTTPS.
 */
export function parsePairingCodeInput({ serverUrl, pairingInput, confirmedCaPin }) {
  const input = String(pairingInput ?? "").trim();
  const confirmed = confirmedCaPin == null || confirmedCaPin === "" ? null : String(confirmedCaPin);
  if (confirmed !== null && !CA_PIN.test(confirmed)) {
    return { ok: false, error: posText("กุญแจใบรับรองของร้านไม่ถูกต้อง กรุณาเริ่มจับคู่ใหม่") };
  }
  if (PAIRING_CODE.test(input)) {
    const server = normalizeServerUrl(serverUrl);
    if (!server) return { ok: false, error: posText("กรอก Server URL ที่แสดงบนหน้าจอจับคู่ในระบบหลังบ้าน (ต้องเป็น HTTPS)") };
    if (confirmed && !server.startsWith("https://")) return { ok: false, error: posText("Server URL ไม่ถูกต้อง ระบบจริงต้องใช้ HTTPS") };
    return { ok: true, kind: "code", serverUrl: server, code: input, caPin: confirmed };
  }
  if (!/^bmspos:\/\/pair\?/i.test(input) || !/[?&]v=2(&|$)/.test(input)) return null;
  if (input.length > 2048 || /[#\s]/.test(input)) return { ok: false, error: posText("QR จับคู่ไม่ถูกต้อง") };
  const fields = Object.create(null);
  for (const part of input.slice(input.indexOf("?") + 1).split("&")) {
    const pieces = part.split("=");
    let key;
    let value;
    try {
      key = decodeURIComponent(pieces[0]);
      value = decodeURIComponent(pieces[1] ?? "");
    } catch {
      return { ok: false, error: posText("QR จับคู่ไม่ถูกต้อง") };
    }
    if (pieces.length !== 2 || !["v", "c", "h", "fp"].includes(key) || fields[key] !== undefined) {
      return { ok: false, error: posText("QR จับคู่ไม่ถูกต้อง") };
    }
    fields[key] = value;
  }
  if (fields.v !== "2" || !PAIRING_CODE.test(fields.c ?? "")) return { ok: false, error: posText("QR จับคู่ไม่ถูกต้อง") };
  const server = normalizeServerUrl(fields.h);
  if (!server || !server.startsWith("https://")) return { ok: false, error: posText("Server URL ไม่ถูกต้อง ระบบจริงต้องใช้ HTTPS") };
  if (fields.fp !== undefined && !CA_PIN.test(fields.fp)) return { ok: false, error: posText("QR จับคู่ไม่ถูกต้อง") };
  // A typed confirmation can never replace the pin the QR carries.
  if (fields.fp !== undefined && confirmed && confirmed !== fields.fp) return { ok: false, error: posText("QR จับคู่ไม่ถูกต้อง") };
  return { ok: true, kind: "code", serverUrl: server, code: fields.c, caPin: fields.fp ?? confirmed };
}

export function isPairingCaPin(value) {
  return typeof value === "string" && CA_PIN.test(value);
}

export function parsePairingHandoff(input, now = Date.now()) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const keys = Object.keys(input).sort();
  if (keys.join(",") !== "expiresAt,serverUrl,token,version") return null;
  if (input.version !== 1 || typeof input.expiresAt !== "string") return null;
  const expiresAt = Date.parse(input.expiresAt);
  if (!Number.isFinite(expiresAt) || expiresAt <= now || expiresAt > now + 15 * 60_000) return null;
  const parsed = parsePairingInput({ serverUrl: input.serverUrl, pairingInput: input.token });
  return parsed.ok ? parsed : null;
}
