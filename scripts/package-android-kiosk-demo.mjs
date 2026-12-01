// Snapshot only the public restaurant kiosk client assets for the offline debug APK.
// Run after a production Web build with `next start -p 3198` running locally.
import { readFile, writeFile, mkdir, cp, rm } from "node:fs/promises";
import { dirname, resolve, join, relative, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const build = resolve(repo, "apps/web/.next");
const output = resolve(repo, "apps/kiosk-android/app/src/debug/assets/demo-site");
const token = "A".repeat(43);
const base = new URL(process.argv[2] || "http://127.0.0.1:3198");
if (!(["localhost", "127.0.0.1"].includes(base.hostname) && base.protocol === "http:"))
  throw new Error("Only a local Next production server may be packaged");
const response = await fetch(new URL(`/kiosk/${token}`, base));
if (!response.ok) throw new Error(`Kiosk page returned HTTP ${response.status}`);
const html = await response.text();
if (!html.includes("<head>") || !html.includes("BMS ORDER"))
  throw new Error("The production Kiosk HTML was not found");
const paths = [...new Set([...html.matchAll(/(?:src|href)="(\/_next\/static[^"?]+)(?:\?[^\"]*)?"/g)]
  .map((match) => decodeURIComponent(match[1])))];
if (paths.length < 15) throw new Error("Unexpectedly few production assets");
await rm(join(output, "_next"), { recursive: true, force: true });
await rm(join(output, "web-static"), { recursive: true, force: true });
for (const path of paths) {
  const source = resolve(build, `.${path.replace(/^\/_next/, "")}`);
  const root = resolve(build, "static");
  if (!(source.startsWith(root + "/") && !isAbsolute(relative(root, source))))
    throw new Error("Invalid asset path");
  // Android's asset packager excludes directory names beginning with '_'.
  const destination = resolve(output, path.replace(/^\/_next\/static/, "web-static"));
  await mkdir(dirname(destination), { recursive: true });
  await cp(source, destination);
}
const fixtureScript = await readFile(join(output, "demo-fixture.js"), "utf8");
if (!fixtureScript.includes("Offline demo cannot use the network"))
  throw new Error("The fixture fetch guard is missing");
const page = html.replace("<head>", '<head><script src="/demo-fixture.js"></script>');
await writeFile(join(output, "index.html"), page);
const favicon = await fetch(new URL("/favicon.ico", base));
if (favicon.ok) await writeFile(join(output, "favicon.ico"), Buffer.from(await favicon.arrayBuffer()));
await writeFile(join(output, "manifest.txt"),
  [`/kiosk/${token}`, "/demo-fixture.js", "/favicon.ico", ...paths].join("\n") + "\n");
await writeFile(join(output, "source-build.txt"),
  `Next production BUILD_ID: ${(await readFile(join(build, "BUILD_ID"), "utf8")).trim()}\n`);
console.log(`Packaged ${paths.length} Kiosk assets for the offline Android debug APK`);
