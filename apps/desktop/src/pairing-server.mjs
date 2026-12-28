import desktopLocale from '../renderer/locale.cjs';
import { randomUUID } from 'node:crypto';
const { posText } = desktopLocale;
export class PairingServerResponseError extends Error {
  constructor(status, userMessage) {
    super(`Pairing server responded with HTTP ${status}`);
    this.name = "PairingServerResponseError";
    this.status = status;
    this.userMessage = userMessage;
  }
}

export function assertPairingServerResponse(response) {
  if (response?.ok) return;
  const status = Number(response?.status) || 0;
  if (status === 401) {
    throw new PairingServerResponseError(
      status,
      posText("Server ไม่รับ Device Token (HTTP 401) กรุณาให้ผู้ดูแลตรวจ URL สถานะเครื่อง และการออก token ใหม่ให้เครื่องเดิมก่อนจับคู่เครื่องใหม่"),
    );
  }
  if (status === 403) {
    throw new PairingServerResponseError(
      status,
      posText("เครื่องนี้ไม่มีสิทธิ์เข้าใช้งาน Server (HTTP 403) กรุณาติดต่อผู้ดูแลร้านเพื่อตรวจสิทธิ์"),
    );
  }
  if (status >= 500) {
    throw new PairingServerResponseError(
      status,
      posText("Server ยังไม่พร้อมใช้งาน (HTTP {v0}) กรุณาลองใหม่หรือตรวจสอบสถานะ Server", { v0: status }),
    );
  }
  if (status === 429) {
    throw new PairingServerResponseError(status,
      posText("ส่งคำขอถี่เกินไป (HTTP 429) รอสักครู่แล้วลองตรวจการเชื่อมต่อใหม่ ไม่ต้องเปลี่ยน Server หรือออก token ใหม่"));
  }
  if (status === 408) {
    throw new PairingServerResponseError(status,
      posText("การตรวจเครื่องหมดเวลารอ (HTTP 408) ตรวจเครือข่ายและสถานะ Server แล้วลองใหม่ ข้อมูลจับคู่เดิมยังอยู่"));
  }
  throw new PairingServerResponseError(
    status,
    status > 0
      ? posText("Server ไม่รองรับการเชื่อมต่อ BMS POS+ (HTTP {v0}) กรุณาตรวจสอบ URL หรือเปลี่ยน Server", { v0: status })
      : posText("Server ตอบกลับไม่ถูกต้อง กรุณาตรวจสอบ URL หรือเปลี่ยน Server"),
  );
}

/** Bound both headers and body reads. A proxy login page is not a verified POS session. */
export async function fetchPairingSession(pairing, fetcher, timeoutMs = 5_000) {
  const controller = new AbortController();
  const attemptId = randomUUID();
  const startedAt = Date.now();
  let serverResponded = false;
  let timer;
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        const error = new Error("Pairing server request timed out");
        error.code = 'POS_TIMEOUT';
        error.userMessage = posText("เซิร์ฟเวอร์ไม่ตอบภายในเวลาที่กำหนด กรุณาตรวจเครือข่ายหรือเซิร์ฟเวอร์แล้วลองใหม่");
        reject(error);
      }, timeoutMs);
    });
    return await Promise.race([(async () => {
      const response = await fetcher(new URL("/api/pos/session", pairing.serverUrl), {
        method: "GET", cache: "no-store", redirect: "manual", signal: controller.signal,
        headers: { "x-pos-device-token": pairing.token, "x-pos-attempt-id": attemptId },
      });
      serverResponded = response.headers?.get?.('x-pos-attempt-id') === attemptId;
      assertPairingServerResponse(response);
      let session;
      try { session = await response.json(); } catch {
        throw new PairingServerResponseError(response.status, posText("เซิร์ฟเวอร์ตอบข้อมูลที่ไม่ใช่ BMS POS+ กรุณาตรวจ URL และการเชื่อมต่อ"));
      }
      if (typeof session?.device?.id !== "string" || !session.device.id.trim()
        || typeof session?.device?.code !== "string" || !session.device.code.trim()) {
        throw new PairingServerResponseError(response.status, posText("เซิร์ฟเวอร์ไม่ส่งข้อมูลเครื่อง BMS POS+ กรุณาตรวจ URL แล้วลองใหม่"));
      }
      return session;
    })(), timeout]);
  } catch (error) {
    if (error && typeof error === 'object') {
      error.attemptId = attemptId;
      error.serverResponded = serverResponded;
      error.durationMs = Date.now() - startedAt;
    }
    throw error;
  } finally { clearTimeout(timer); }
}

const DEVICE_TOKEN = /^pos_[A-Za-z0-9_-]{43}$/;

/**
 * Exchange a one-time pairing code for this register's device token. The server consumes the
 * code and rotates the token in one transaction, so a lost response cannot be retried: the
 * operator issues a new code. Never logs or returns the code.
 */
export async function redeemPairingCode({ serverUrl, code }, fetcher, timeoutMs = 10_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  try {
    response = await fetcher(new URL("/api/bms/pos-pairing/redeem", serverUrl), {
      method: "POST", cache: "no-store", redirect: "error", signal: controller.signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code }),
    });
  } catch (error) {
    const failure = new Error("Pairing code redeem failed");
    failure.code = controller.signal.aborted ? "POS_TIMEOUT" : "POS_NETWORK";
    failure.cause = error;
    failure.userMessage = controller.signal.aborted
      ? posText("เซิร์ฟเวอร์ไม่ตอบภายในเวลาที่กำหนด กรุณาตรวจเครือข่ายหรือเซิร์ฟเวอร์แล้วลองใหม่")
      : posText("เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาตรวจ URL อินเทอร์เน็ต และใบรับรอง HTTPS");
    throw failure;
  } finally {
    clearTimeout(timer);
  }
  const status = Number(response?.status) || 0;
  if (status === 400) {
    throw new PairingServerResponseError(status,
      posText("รหัสจับคู่ใช้ไม่ได้ (ใช้ไปแล้ว หมดอายุ หรือพิมพ์ไม่ครบ) กรุณาสร้าง QR จับคู่ใหม่จากหน้าจัดการเครื่อง POS"));
  }
  if (status === 404 || status === 405) {
    throw new PairingServerResponseError(status,
      posText("เซิร์ฟเวอร์นี้ยังไม่รองรับรหัสจับคู่ กรุณาอัปเดตเซิร์ฟเวอร์ หรือใช้ลิงก์จับคู่แบบเดิม"));
  }
  assertPairingServerResponse(response);
  let body;
  try { body = await response.json(); } catch { body = null; }
  if (!DEVICE_TOKEN.test(String(body?.token ?? "")) || typeof body?.device?.id !== "string") {
    throw new PairingServerResponseError(status, posText("เซิร์ฟเวอร์ตอบข้อมูลที่ไม่ใช่ BMS POS+ กรุณาตรวจ URL และการเชื่อมต่อ"));
  }
  return { token: body.token, deviceId: body.device.id };
}

export function canRecoverByStartingManagedLocalRuntime(error) {
  return !(error instanceof PairingServerResponseError) || error.status >= 500;
}

export function adminUrlForServer(serverUrl) {
  return new URL("/admin/login", serverUrl).toString();
}

// Where a POS-only machine (no Retail Local server) creates its pairing link.
export const BMS_CLOUD_SERVER_URL = "https://bms.jachoei.com";

export function cloudAdminUrl() {
  return adminUrlForServer(BMS_CLOUD_SERVER_URL);
}
