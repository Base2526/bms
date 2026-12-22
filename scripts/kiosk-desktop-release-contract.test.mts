import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Readable } from "node:stream";
import test from "node:test";
import { hashKioskInstaller, parseWindowsKioskInstallerName } from "../apps/web/components/admin/kioskInstallerFile.ts";
import {
  kioskReleaseMayDownload, kioskReleaseMayPublish, kioskSignerApproved, validateKioskReleaseMetadata,
} from "../apps/web/lib/bms/kioskDesktopReleasePolicy.ts";

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const root = new URL("../", import.meta.url);
const read = (path: string) => readFile(new URL(path, root), "utf8");
/** Source without comments, so a comment describing a rule never satisfies it. */
const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/^[ \t]*\/\/.*$/gm, "").replace(/^[ \t]*--.*$/gm, "");
const readCode = async (path: string) => code(await read(path));

test("Windows installer selection fills version and hashes the selected bytes in chunks", async () => {
  const name = "BMS-Kiosk-Setup-0.1.0-pilot.17-x64.exe";
  assert.deepEqual(parseWindowsKioskInstallerName(name), { version: "0.1.0-pilot.17", architecture: "x64" });
  for (const invalid of ["BMS-Kiosk-Setup-0.1.0-pilot.17-arm64.dmg", "BMS-POS-Setup-0.1.0-x64.exe",
    "BMS-Kiosk-Setup-0.1.0-pilot.17-x86.exe"]) assert.equal(parseWindowsKioskInstallerName(invalid), null);
  const content = Buffer.alloc(6 * 1024 * 1024, 0x61);
  const file = new File([content], name);
  const progress: number[] = [];
  assert.equal(await hashKioskInstaller(file, (percent) => progress.push(percent)), sha(content.toString()));
  assert.deepEqual(progress, [67, 100]);
  await assert.rejects(hashKioskInstaller(file, () => undefined, AbortSignal.abort()));
  await assert.rejects(hashKioskInstaller(new File([], name), () => undefined));
});

test("Kiosk release identity rejects POS packages, mismatched versions, channels and checksums", () => {
  const base = { filename: "BMS-Kiosk-Setup-0.1.0-pilot.2-x64.exe", size: 100,
    storedSha256: sha("binary"), expectedSha256: sha("binary"), version: "0.1.0-pilot.2",
    channel: "pilot", minOs: "Windows 10 x64", releaseNotes: "pilot" };
  assert.deepEqual(validateKioskReleaseMetadata(base)?.version, base.version);
  for (const patch of [
    { filename: "BMS-POS-Plus-Setup-0.1.0-pilot.2-x64.exe" },
    { filename: "BMS-Kiosk-Setup-0.1.0-pilot.3-x64.exe" },
    { filename: "BMS-Kiosk-Setup-0.1.0-pilot.2-x86.exe" },
    { version: "0.1.0-pilot.3" }, { version: "not-semver" }, { channel: "internal" },
    { expectedSha256: sha("other") }, { size: 0 }, { minOs: "" },
  ]) assert.equal(validateKioskReleaseMetadata({ ...base, ...patch }), null);
});

test("draft, hidden, unsigned and tampered releases are never eligible for download", () => {
  const publish = { status: "DRAFT", integrity: true, signatureStatus: "VALID", signerApproved: true };
  assert.equal(kioskReleaseMayPublish(publish), true);
  assert.equal(kioskReleaseMayPublish({ ...publish, integrity: false }), false);
  assert.equal(kioskReleaseMayPublish({ ...publish, signatureStatus: "INVALID" }), false);
  assert.equal(kioskReleaseMayPublish({ ...publish, signerApproved: false }), false);
  assert.equal(kioskReleaseMayPublish({ ...publish, status: "HIDDEN" }), false);
  const download = { status: "PUBLISHED", signatureStatus: "VALID", branchGrantActive: true,
    fileIntegrity: true, signerApproved: true };
  assert.equal(kioskReleaseMayDownload(download), true);
  for (const patch of [{ status: "DRAFT" }, { status: "HIDDEN" },
    { signatureStatus: "UNAVAILABLE" }, { branchGrantActive: false }, { fileIntegrity: false },
    { signerApproved: false }]) {
    assert.equal(kioskReleaseMayDownload({ ...download, ...patch }), false);
  }
});

test("installer signer is allowlisted by verified certificate thumbprint, never by signature status alone", () => {
  const signer = "A".repeat(40);
  assert.equal(kioskSignerApproved(signer.toLowerCase(), signer), true);
  assert.equal(kioskSignerApproved(signer, `${"b".repeat(40)}, ${signer.toLowerCase()}`), true);
  for (const configured of [undefined, "", "not-a-thumbprint", `${signer},bad`]) {
    assert.equal(kioskSignerApproved(signer, configured), false);
  }
  assert.equal(kioskSignerApproved(null, signer), false);
  assert.equal(kioskSignerApproved("b".repeat(40), signer), false);
});

test("Kiosk multipart upload streams bytes with its own fields and bound", async (t) => {
  const { __setStorageDriverForTest } = await import("../apps/web/lib/storageDrivers/index.ts");
  let received = 0;
  __setStorageDriverForTest({ name: "kiosk-upload-test", shared: false,
    async write() {}, async delete() {}, async read() { return Buffer.alloc(0); },
    async stat() { return null; }, async openStream() { return Readable.from([]); },
    async writeStream(_key, stream) {
      const hash = createHash("sha256");
      for await (const chunk of stream as AsyncIterable<Buffer>) {
        received += chunk.length; hash.update(chunk);
      }
      return { size: received, checksum: hash.digest("hex") };
    },
  });
  t.after(() => __setStorageDriverForTest(null));
  const { parseRetailLocalReleaseUploadStream } = await import("../apps/web/lib/bms/retailLocalReleaseUpload.ts");
  const options = { maxBytes: 32, allowedFields: ["version", "channel", "sha256", "minOs", "releaseNotes"],
    requiredBeforeFile: ["version", "channel", "sha256", "minOs"] };
  const form = new FormData();
  form.append("version", "0.1.0-pilot.2"); form.append("channel", "pilot");
  form.append("sha256", sha("binary")); form.append("minOs", "Windows 10 x64");
  form.append("file", new Blob(["binary"]), "BMS-Kiosk-Setup-0.1.0-pilot.2-x64.exe");
  const req = new Request("http://localhost/upload", { method: "POST", body: form });
  const parsed = await parseRetailLocalReleaseUploadStream(
    Readable.fromWeb(req.body as any), Object.fromEntries(req.headers), options);
  assert.equal(parsed.storedFile.size, 6);
  assert.equal(parsed.storedFile.checksum, sha("binary"));
  assert.equal(received, 6);
  assert.equal(parsed.fields.version, "0.1.0-pilot.2");
  const oversized = new FormData();
  oversized.append("version", "0.1.0-pilot.2"); oversized.append("channel", "pilot");
  oversized.append("sha256", sha("x".repeat(40))); oversized.append("minOs", "Windows 10 x64");
  oversized.append("file", new Blob(["x".repeat(40)]), "BMS-Kiosk-Setup-0.1.0-pilot.2-x64.exe");
  const largeRequest = new Request("http://localhost/upload", { method: "POST", body: oversized });
  await assert.rejects(parseRetailLocalReleaseUploadStream(
    Readable.fromWeb(largeRequest.body as any), Object.fromEntries(largeRequest.headers), options),
  (error: unknown) => (error as { status?: number }).status === 413);
});

test("signature verification checks stored bytes and rejects non-NSIS content", async (t) => {
  const { __setStorageDriverForTest } = await import("../apps/web/lib/storageDrivers/index.ts");
  let payload = Buffer.alloc(512);
  payload.write("MZ", 0, "ascii");
  payload.writeUInt32LE(0x80, 0x3c);
  payload.write("PE\0\0", 0x80, "ascii");
  payload.writeUInt16LE(0x10b, 0x80 + 24);
  payload.writeUInt32LE(0xdeadbeef, 0xfc);
  payload.write("NullsoftInst", 0x100, "ascii");
  __setStorageDriverForTest({ name: "kiosk-signature-test", shared: false,
    async write() {}, async delete() {}, async read() { return payload; },
    async stat() { return { size: payload.length }; },
    async openStream() { return Readable.from([payload]); },
    async writeStream() { return { size: 0, checksum: sha("") }; },
  });
  t.after(() => __setStorageDriverForTest(null));
  const { storedKioskInstallerFormatValid, verifyStoredKioskInstaller } =
    await import("../apps/web/lib/bms/kioskDesktopSignature.ts");
  assert.equal(await storedKioskInstallerFormatValid("fixture"), true);
  const verified = await verifyStoredKioskInstaller("fixture", createHash("sha256").update(payload).digest("hex"), payload.length);
  assert.equal(verified.integrity, true);
  assert.equal(verified.formatValid, true);
  if (process.platform === "win32") assert.equal(verified.signature.status, "INVALID");
  assert.notEqual(verified.signature.status, "VALID");
  const altered = await verifyStoredKioskInstaller("fixture", sha("different"), payload.length);
  assert.equal(altered.integrity, false);
  assert.equal(altered.signature.status, "INVALID");
  payload = Buffer.from("not a Windows installer");
  assert.equal(await storedKioskInstallerFormatValid("fixture"), false);
  const wrongFormat = await verifyStoredKioskInstaller("fixture", sha(payload.toString()), payload.length);
  assert.equal(wrongFormat.integrity, true);
  assert.equal(wrongFormat.formatValid, false);
  assert.equal(wrongFormat.signature.status, "INVALID");
});

test("release migration and routes preserve branch scope, RLS and private streaming", async () => {
  const migration = await readCode("db/migrations/10.147__bms_kiosk_desktop_releases.sql");
  const service = await readCode("apps/web/lib/bms/kioskDesktopReleases.ts");
  const download = await readCode("apps/web/app/api/bms/kiosk-desktop-releases/[id]/download/route.ts");
  const summary = await readCode("apps/web/app/api/bms/kiosk-desktop-releases/route.ts");
  const upload = await readCode("apps/web/pages/api/admin/kiosk-desktop-releases-upload.ts");
  const verify = await readCode("apps/web/app/api/admin/kiosk-desktop-releases/[id]/verify/route.ts");
  const generic = await readCode("apps/web/app/api/files/[id]/route.ts");
  assert.match(migration, /UNIQUE \(app_kind, platform, channel, version\)/);
  assert.match(migration, /FOREIGN KEY \(tenant_id, location_id\)/);
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /FORCE ROW LEVEL SECURITY/);
  assert.match(migration, /create_revision_trigger\('bms_kiosk_desktop_release_branches'\)/);
  assert.match(service, /beginTenantTx\(client, input\.tenantId/);
  assert.match(service, /kioskTenantRead\(input\.tenantId/);
  assert.match(service, /inspectStoredFile/);
  assert.match(service, /BMS_KIOSK_APPROVED_SIGNER_THUMBPRINTS/);
  assert.match(download, /authorizeAdminRoute\("restaurant\.floor\.manage"\)/);
  assert.match(download, /userCanAccessLocation/);
  assert.match(download, /distributedRateLimit/);
  // The page summary is rate-limited and never re-hashes the installer; downloads do.
  assert.match(summary, /distributedRateLimit\(`kiosk-release-summary:\$\{auth\.adminId\}`/);
  assert.match(service, /findKioskDesktopReleaseForBranch\(\{ \.\.\.input, verifyStoredBytes: false \}\)/);
  assert.match(service, /if \(input\.verifyStoredBytes !== false\) await assertStoredIntegrity\(row\);/);
  const downloadPath = service.slice(service.indexOf("async function downloadRow"));
  assert.ok(downloadPath.startsWith("async function downloadRow"), "downloadRow anchor");
  const downloadEnd = downloadPath.search(/\r?\n\}/);
  assert.ok(downloadEnd > 0, "downloadRow end anchor");
  assert.doesNotMatch(downloadPath.slice(0, downloadEnd), /verifyStoredBytes/);
  assert.match(upload, /authorizePlatformAdminCookieHeader/);
  assert.match(verify, /authorizePlatformAdminRoute/);
  assert.match(verify, /inspectKioskDesktopReleaseForPublisher/);
  assert.match(upload, /bodyParser: false/);
  assert.match(generic, /"\.exe"/);
});
