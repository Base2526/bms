import { posText } from '../i18n/catalog';
import {
  isPairingCode,
  parsePairingCodeQr,
  type QrPairingCodeTarget,
} from '../../../../packages/pos-client-core/src/pairingQr';
import { normalizeServerUrl } from './pairing';

// One-time pairing code (10.170). The admin's "Pair (one-time QR)" shows
// `bmspos://pair?v=2&c=pcd_…&h=<https origin>[&fp=<shop CA pin>]`, or the code alone to type
// with the server address. Redeeming the code over TLS returns this register's device token;
// the server consumes the code and rotates the token in the same transaction.
//
// A Local POS Server on the shop LAN uses the shop's own CA (`fp`). React Native's fetch and
// WebSocket on iOS and Android can only use the system trust store, and this app has no
// native certificate pinning yet, so such a QR is refused here instead of being tried with a
// weaker trust rule. Desktop BMS POS+ supports it.

export type ParsedPairingCode =
  | { ok: true; target: QrPairingCodeTarget }
  | { ok: false; error: string };

export const LAN_TRUST_UNSUPPORTED = (): string =>
  posText("QR นี้มาจากเซิร์ฟเวอร์ในร้านที่ใช้ใบรับรองของร้านเอง แอปรุ่นนี้บน iPad/Android ยังตรวจใบรับรองแบบนี้ไม่ได้ จึงไม่เชื่อมต่อ ใช้ BMS POS+ Desktop กับเซิร์ฟเวอร์ในร้าน หรือจับคู่กับเซิร์ฟเวอร์ Cloud");

/** null = not a pairing code (the caller tries the token/link parser instead). */
export function parsePairingCodeInput(
  raw: string,
  typedServer: string,
): ParsedPairingCode | null {
  const input = raw.trim();
  if (isPairingCode(input)) {
    const serverUrl = normalizeServerUrl(typedServer, { allowLoopbackHttp: false });
    if (!serverUrl) {
      return {
        ok: false,
        error: posText("กรอก Server URL ที่แสดงบนหน้าจอจับคู่ในระบบหลังบ้าน (ต้องเป็น HTTPS)"),
      };
    }
    return { ok: true, target: { serverUrl, code: input, caPin: null } };
  }
  if (!/^bmspos:\/\/pair\?/i.test(input) || !/[?&]v=2(&|$)/.test(input)) return null;
  const target = parsePairingCodeQr(input);
  return target
    ? { ok: true, target }
    : { ok: false, error: posText("QR จับคู่ไม่ถูกต้อง") };
}

const DEVICE_TOKEN = /^pos_[A-Za-z0-9_-]{43}$/;

/**
 * Exchange the code for the device token. Never puts the code in a URL or an error message.
 * A failed response consumed nothing; a lost successful response needs a new code.
 */
export async function redeemPairingCode(
  target: QrPairingCodeTarget,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 10_000,
): Promise<{ token: string; deviceId: string }> {
  if (target.caPin) throw new Error(LAN_TRUST_UNSUPPORTED());
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetchImpl(`${target.serverUrl}/api/bms/pos-pairing/redeem`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: target.code }),
      signal: controller.signal,
    });
  } catch {
    throw new Error(
      controller.signal.aborted
        ? posText("เซิร์ฟเวอร์ไม่ตอบภายในเวลาที่กำหนด กรุณาตรวจเครือข่ายหรือเซิร์ฟเวอร์แล้วลองใหม่")
        : posText("เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาตรวจ URL อินเทอร์เน็ต และใบรับรอง HTTPS"),
    );
  } finally {
    clearTimeout(timer);
  }
  if (response.status === 400) {
    throw new Error(posText("รหัสจับคู่ใช้ไม่ได้ (ใช้ไปแล้ว หมดอายุ หรือพิมพ์ไม่ครบ) กรุณาสร้าง QR จับคู่ใหม่จากหน้าจัดการเครื่อง POS"));
  }
  if (response.status === 429) {
    throw new Error(posText("ส่งคำขอถี่เกินไป รอสักครู่แล้วลองใหม่"));
  }
  if (response.status === 404 || response.status === 405) {
    throw new Error(posText("เซิร์ฟเวอร์นี้ยังไม่รองรับรหัสจับคู่ กรุณาอัปเดตเซิร์ฟเวอร์ หรือใช้ลิงก์จับคู่แบบเดิม"));
  }
  if (!response.ok) {
    throw new Error(posText("เซิร์ฟเวอร์ยังไม่พร้อม (HTTP {v0}) กรุณาลองใหม่", { v0: response.status }));
  }
  let body: { token?: unknown; device?: { id?: unknown } } | null = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (!DEVICE_TOKEN.test(String(body?.token ?? '')) || typeof body?.device?.id !== 'string') {
    throw new Error(posText("เซิร์ฟเวอร์ตอบข้อมูลที่ไม่ใช่ BMS POS+ กรุณาตรวจ URL และการเชื่อมต่อ"));
  }
  return { token: body!.token as string, deviceId: body!.device!.id as string };
}
