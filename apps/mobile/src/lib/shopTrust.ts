import { NativeModules } from 'react-native';
import { posText } from '../i18n/catalog';

// Shop CA pinning for a Local POS Server on the shop LAN (docs/architecture/local-pos-server-lan.md).
//
// The one-time pairing QR of a LAN server carries `fp`, the SHA-256 of its shop CA's public key.
// The native module (Android: com.bms.pos.shoptrust, iOS: ios/BmsShopTrust) makes React Native's
// fetch and WebSocket accept that server only with a chain issued by that CA, and never consult the
// system trust store for it. Every other host keeps the platform's normal verdict.
//
// Pins are public key hashes, not secrets. A pin only ever names a private IPv4 address (the
// certificate the LAN tool issues has an IP SAN), so a crafted QR cannot take over trust for a
// public domain. Without the native module a pinned server is refused, never tried with weaker trust.

export interface ShopTrustEntry {
  host: string;
  pin: string;
}

interface NativeShopTrust {
  setPinnedHosts(entries: ShopTrustEntry[]): Promise<void>;
  getPinnedHosts(): Promise<ShopTrustEntry[]>;
}

/** Anything that names a server and, for a LAN server, its shop CA pin. */
export interface PinnableTarget {
  serverUrl: string;
  caPin?: string | null;
}

const CA_PIN = /^sha256\/[A-Za-z0-9+/]{43}=$/;
const IPV4_ORIGIN = /^https:\/\/(\d{1,3}(?:\.\d{1,3}){3})(?::\d{1,5})?$/;

export const LAN_TRUST_UNSUPPORTED = (): string =>
  posText("แอปรุ่นนี้ตรวจใบรับรองของเซิร์ฟเวอร์ในร้านไม่ได้ จึงไม่เชื่อมต่อ กรุณาอัปเดตแอป BMS POS+ หรือจับคู่กับเซิร์ฟเวอร์ Cloud");

export const LAN_TRUST_INVALID = (): string =>
  posText("QR นี้ระบุใบรับรองของร้านให้ที่อยู่ที่ไม่ใช่เครือข่ายในร้าน จึงไม่เชื่อมต่อ กรุณาสร้าง QR จับคู่ใหม่จากเซิร์ฟเวอร์ในร้าน");

function nativeModule(): NativeShopTrust | null {
  const candidate = (NativeModules as Record<string, unknown>).BmsShopTrust as
    | Partial<NativeShopTrust>
    | undefined;
  return candidate &&
    typeof candidate.setPinnedHosts === 'function' &&
    typeof candidate.getPinnedHosts === 'function'
    ? (candidate as NativeShopTrust)
    : null;
}

/** True when this binary can verify a shop CA (the native module is linked). */
export function shopTrustSupported(): boolean {
  return nativeModule() !== null;
}

/** `https://<private IPv4>[:port]` → the IPv4 host; anything else → null. */
export function privateIpv4Host(serverUrl: string): string | null {
  const match = IPV4_ORIGIN.exec(serverUrl);
  if (!match) return null;
  const parts = match[1].split('.');
  if (parts.some(part => part.length > 1 && part.startsWith('0'))) return null;
  const octets = parts.map(Number);
  if (octets.some(octet => octet > 255)) return null;
  const [a, b] = octets;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
    ? match[1]
    : null;
}

/** Pin entries for these targets, earlier targets winning a shared host. Throws on an invalid pin. */
export function shopTrustEntries(
  targets: ReadonlyArray<PinnableTarget | null | undefined>,
): ShopTrustEntry[] {
  const entries: ShopTrustEntry[] = [];
  for (const target of targets) {
    if (!target?.caPin) continue;
    const host = privateIpv4Host(target.serverUrl);
    if (!host || !CA_PIN.test(target.caPin)) throw new Error(LAN_TRUST_INVALID());
    if (!entries.some(entry => entry.host === host)) entries.push({ host, pin: target.caPin });
  }
  return entries;
}

/**
 * Replace the pinned hosts with exactly these targets' pins. Call it before the first request to
 * a restored or newly paired server, and with the remaining targets after unpairing.
 */
export async function applyShopTrust(
  targets: ReadonlyArray<PinnableTarget | null | undefined>,
): Promise<void> {
  const entries = shopTrustEntries(targets);
  const native = nativeModule();
  if (!native) {
    if (entries.length > 0) throw new Error(LAN_TRUST_UNSUPPORTED());
    return;
  }
  await native.setPinnedHosts(entries);
}

/**
 * Pin a candidate server for one pairing attempt on top of what is pinned now, so the current
 * pairing keeps working if the attempt fails. Returns the function that restores the previous pins.
 */
export async function pinForPairingAttempt(
  candidate: PinnableTarget,
): Promise<() => Promise<void>> {
  const [entry] = shopTrustEntries([candidate]);
  if (!entry) return async () => undefined;
  const native = nativeModule();
  if (!native) throw new Error(LAN_TRUST_UNSUPPORTED());
  const previous = await native.getPinnedHosts();
  await native.setPinnedHosts([entry, ...previous.filter(pinned => pinned.host !== entry.host)]);
  return () => native.setPinnedHosts(previous);
}
