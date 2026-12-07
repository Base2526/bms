import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";

const INSTALLER_NAME = /^BMS-Kiosk-Setup-(.+)-x64\.exe$/;
const CHUNK_BYTES = 4 * 1024 * 1024;

export function parseWindowsKioskInstallerName(name: string): { version: string; architecture: "x64" } | null {
  const match = INSTALLER_NAME.exec(name);
  return match?.[1] ? { version: match[1], architecture: "x64" } : null;
}

/** Incremental hashing yields between chunks so large installers do not block the admin UI. */
export async function hashKioskInstaller(file: Pick<File, "size" | "slice">,
  onProgress: (percent: number) => void, signal?: AbortSignal): Promise<string> {
  if (!Number.isSafeInteger(file.size) || file.size <= 0 || file.size > 512 * 1024 * 1024) {
    throw new Error();
  }
  const hash = sha256.create();
  for (let offset = 0; offset < file.size; offset += CHUNK_BYTES) {
    if (signal?.aborted) throw new Error();
    const end = Math.min(offset + CHUNK_BYTES, file.size);
    hash.update(new Uint8Array(await file.slice(offset, end).arrayBuffer()));
    onProgress(Math.round(end * 100 / file.size));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  if (signal?.aborted) throw new Error();
  return bytesToHex(hash.digest());
}
