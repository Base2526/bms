// Which shop a failed Kiosk request belongs to. The credential the request already carries is
// looked up again on the server; nothing the client says about its shop is read, and the
// credential itself never leaves this module except as an in-memory throttle key.

const KIOSK_PATH = /^\/api\/bms\/(restaurant|retail)-kiosk(?:(-device)|\/([A-Za-z0-9_-]{43})(?:\/.*)?)$/;

const DIAGNOSTICS_PATH = "/api/bms/kiosk-diagnostics/events";

type KioskCredential = { kind: "restaurant" | "retail" | "either"; device: boolean; value: string };

function parse(request: Request | undefined): KioskCredential | null {
  try {
    const { pathname } = new URL(request!.url);
    if (pathname === DIAGNOSTICS_PATH) {
      const value = request!.headers.get("x-kiosk-device-token")?.trim();
      return value ? { kind: "either", device: true, value } : null;
    }
    const match = KIOSK_PATH.exec(pathname);
    if (!match) return null;
    const value = match[2] ? request!.headers.get("x-kiosk-device-token")?.trim() : match[3];
    return value ? { kind: match[1] as KioskCredential["kind"], device: Boolean(match[2]), value } : null;
  } catch {
    return null;
  }
}

export function kioskRequestCredential(request: Request | undefined): string | null {
  return parse(request)?.value ?? null;
}

/** Null when the credential is unknown, revoked or unreadable: an unattributed row, never a guess. */
export async function kioskErrorTenant(request: Request | undefined): Promise<string | null> {
  const credential = parse(request);
  if (!credential) return null;
  try {
    if (credential.kind === "either") {
      return (await (await import("./kioskDeviceIdentity")).kioskDeviceIdentity(credential.value))?.tenantId ?? null;
    }
    if (credential.kind === "restaurant") {
      return credential.device
        ? await (await import("./restaurantKioskDevices")).restaurantKioskDeviceTenant(credential.value)
        : (await (await import("./restaurantKiosk")).restaurantKioskScope(credential.value)).tenantId;
    }
    return credential.device
      ? await (await import("./retailKioskDevices")).retailKioskDeviceTenant(credential.value)
      : (await (await import("./retailKiosk")).retailKioskScope(credential.value)).tenantId;
  } catch {
    return null;
  }
}
