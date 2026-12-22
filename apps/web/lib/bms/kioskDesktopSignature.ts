import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import { promisify } from "node:util";
import { openStoredFileStream } from "@/lib/storage";

const run = promisify(execFile);
const NSIS_HEADER = Buffer.from("efbeadde4e756c6c736f6674496e7374", "hex");

const HEADER_BYTES = 4 * 1024 * 1024;

function isWindowsNsisHeader(header: Buffer): boolean {
  if (header.length < 256 || header.toString("ascii", 0, 2) !== "MZ") return false;
  const peOffset = header.readUInt32LE(0x3c);
  if (peOffset + 26 > header.length || header.toString("ascii", peOffset, peOffset + 4) !== "PE\0\0") return false;
  const optionalHeader = header.readUInt16LE(peOffset + 24);
  return (optionalHeader === 0x10b || optionalHeader === 0x20b) && header.includes(NSIS_HEADER);
}

async function hasWindowsNsisHeader(path: string): Promise<boolean> {
  const file = await open(path, "r");
  try {
    const header = Buffer.alloc(HEADER_BYTES);
    const { bytesRead } = await file.read(header, 0, header.length, 0);
    return isWindowsNsisHeader(header.subarray(0, bytesRead));
  } finally { await file.close(); }
}

/** Check previously published files too; their stored signature status alone is not format evidence. */
export async function storedKioskInstallerFormatValid(relpath: string): Promise<boolean> {
  const stream = await openStoredFileStream(relpath);
  const chunks: Buffer[] = [];
  let length = 0;
  try {
    for await (const chunk of stream) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      const part = bytes.subarray(0, HEADER_BYTES - length);
      chunks.push(part);
      length += part.length;
      if (length >= HEADER_BYTES) break;
    }
    return isWindowsNsisHeader(Buffer.concat(chunks, length));
  } finally { stream.destroy(); }
}
export type KioskSignatureEvidence = {
  status: "VALID" | "INVALID" | "UNAVAILABLE";
  verifier: "windows-authenticode" | "osslsigncode" | null;
  thumbprint: string | null;
};

/** Verify the actual stored bytes. No filename, form field or caller assertion is signature evidence. */
export async function verifyStoredKioskInstaller(
  relpath: string, expectedSha256: string, expectedSize: number,
): Promise<{ integrity: boolean; formatValid: boolean; signature: KioskSignatureEvidence }> {
  const directory = await mkdtemp(join(tmpdir(), "bms-kiosk-signature-"));
  const target = join(directory, "installer.exe");
  try {
    const hash = createHash("sha256");
    let size = 0;
    const tap = new Transform({ transform(chunk: Buffer, _encoding, callback) {
      size += chunk.length;
      hash.update(chunk);
      callback(null, chunk);
    } });
    await pipeline(await openStoredFileStream(relpath), tap, createWriteStream(target, { flags: "wx" }));
    if (size !== expectedSize || hash.digest("hex") !== expectedSha256.toLowerCase()) {
      return { integrity: false, formatValid: false, signature: { status: "INVALID", verifier: null, thumbprint: null } };
    }
    const formatValid = await hasWindowsNsisHeader(target);
    if (!formatValid) return { integrity: true, formatValid: false,
      signature: { status: "INVALID", verifier: null, thumbprint: null } };
    if (process.platform === "win32") {
      const literal = target.replace(/'/g, "''");
      const script = `$s=Get-AuthenticodeSignature -LiteralPath '${literal}'; `
        + `[pscustomobject]@{Status=[string]$s.Status;Thumbprint=[string]$s.SignerCertificate.Thumbprint}`
        + ` | ConvertTo-Json -Compress`;
      try {
        const { stdout } = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand",
          Buffer.from(script, "utf16le").toString("base64")], { timeout: 120_000, maxBuffer: 64 * 1024 });
        const verdict = JSON.parse(stdout.trim());
        return { integrity: true, formatValid: true, signature: {
          status: verdict.Status === "Valid" ? "VALID" : "INVALID",
          verifier: "windows-authenticode", thumbprint: /^[0-9a-f]{40}$/i.test(verdict.Thumbprint)
            ? verdict.Thumbprint.toLowerCase() : null,
        } };
      } catch { return { integrity: true, formatValid: true,
        signature: { status: "UNAVAILABLE", verifier: null, thumbprint: null } }; }
    }
    try {
      await run("osslsigncode", ["verify", "-in", target], { timeout: 120_000, maxBuffer: 64 * 1024 });
      return { integrity: true, formatValid: true,
        signature: { status: "VALID", verifier: "osslsigncode", thumbprint: null } };
    } catch (error) {
      return { integrity: true, formatValid: true, signature: {
        status: (error as NodeJS.ErrnoException).code === "ENOENT" || (error as { killed?: boolean }).killed
          ? "UNAVAILABLE" : "INVALID",
        verifier: "osslsigncode", thumbprint: null,
      } };
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
}
