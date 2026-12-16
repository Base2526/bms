import { createHash } from "node:crypto";

type AssetInput = { path: string; mime: string; sha256: string; base64: string };
export type PublishInput = { manifest: unknown; assets: unknown; confirm: unknown; inspectedPixels: unknown };
export class UiJourneyValidationError extends Error {}

const IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);
const ASSET_MIMES = new Set([...IMAGE_MIMES, "application/json", "text/plain"]);
const MAX_TOTAL = 25 * 1024 * 1024;
const MAX_SINGLE = 8 * 1024 * 1024;

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid review object");
  return value as Record<string, unknown>;
}

function onlyKeys(value: Record<string, unknown>, allowed: readonly string[]): void {
  if (Object.keys(value).some(key => !allowed.includes(key))) throw new Error("Unexpected review field");
}

function text(value: unknown, label: string, max = 500): string {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new Error(`Invalid ${label}`);
  return value;
}

export function assetPath(value: unknown): string {
  const input = text(value, "asset path", 250);
  if (!/^[a-zA-Z0-9_-][a-zA-Z0-9_./-]*$/.test(input) ||
    input.split("/").some(part => !part || part.startsWith(".")) || input.includes("\\")) {
    throw new Error("Invalid asset path");
  }
  return input;
}

function assetMime(bytes: Buffer): string | null {
  if (bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return "image/png";
  if (bytes.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"))) return "image/jpeg";
  if (bytes.subarray(0, 4).toString() === "RIFF" && bytes.subarray(8, 12).toString() === "WEBP") return "image/webp";
  return null;
}

export function validateUiJourneyBundle(input: PublishInput): { manifest: Record<string, unknown>; assets: Array<{ path: string; mime: string; sha256: string; bytes: Buffer }>; total: number } {
  if (input.confirm !== true || input.inspectedPixels !== true) throw new Error("Explicit review confirmation is required");
  const manifest = record(input.manifest);
  onlyKeys(manifest, ["schemaVersion", "flowId", "title", "revision", "environment", "capturedAt", "actor", "fixture", "tenantScope", "privacyClassification", "reviewer", "captureContext", "surfaces", "nodes", "edges"]);
  if (manifest.schemaVersion !== 1) throw new Error("Unsupported journey schema");
  const flowId = text(manifest.flowId, "flowId", 80);
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(flowId)) throw new Error("Invalid flowId");
  text(manifest.title, "title");
  text(manifest.revision, "revision", 120);
  text(manifest.environment, "environment");
  text(manifest.actor, "actor");
  text(manifest.reviewer, "reviewer");
  if (!["synthetic", "redacted-single-tenant", "platform"].includes(String(manifest.tenantScope))) throw new Error("Invalid tenant scope");
  if (!["synthetic", "redacted-approved"].includes(String(manifest.privacyClassification))) throw new Error("Privacy review is incomplete");
  const context = record(manifest.captureContext);
  onlyKeys(context, ["platform", "device", "locales", "viewports", "themes"]);
  text(context.platform, "capture platform");
  text(context.device, "capture device");
  for (const key of ["locales", "viewports", "themes"] as const) {
    if (!Array.isArray(context[key]) || !context[key].length || context[key].length > 20 ||
      !context[key].every(item => typeof item === "string" && item.trim() && item.length <= 80)) throw new Error(`Invalid capture ${key}`);
  }
  if (typeof manifest.capturedAt !== "string" || Number.isNaN(Date.parse(manifest.capturedAt))) throw new Error("Invalid capturedAt");
  if (typeof manifest.fixture !== "boolean") throw new Error("Invalid fixture flag");
  if (manifest.fixture && (manifest.tenantScope !== "synthetic" || manifest.privacyClassification !== "synthetic")) throw new Error("Fixture provenance mismatch");
  if (!manifest.fixture && manifest.privacyClassification !== "redacted-approved") throw new Error("Real capture needs redaction approval");
  if (!manifest.fixture && manifest.tenantScope === "synthetic") throw new Error("Real capture cannot use a synthetic tenant scope");
  if (!Array.isArray(manifest.surfaces) || !manifest.surfaces.length || !manifest.surfaces.every(item => typeof item === "string" && item.length <= 80)) throw new Error("Invalid surfaces");
  if (!Array.isArray(manifest.nodes) || !manifest.nodes.length || manifest.nodes.length > 200 || !Array.isArray(manifest.edges) || manifest.edges.length > 400) throw new Error("Invalid graph size");
  const ids = new Set<string>();
  const required = new Set<string>();
  for (const raw of manifest.nodes) {
    const node = record(raw);
    onlyKeys(node, ["id", "kind", "status", "title", "description", "image", "evidence"]);
    const id = text(node.id, "node id", 80);
    if (!/^[a-z0-9][a-z0-9._-]*$/.test(id) || ids.has(id)) throw new Error("Invalid or duplicate node id");
    ids.add(id);
    if (!["screen", "action", "decision", "backend", "outcome", "gap"].includes(String(node.kind))) throw new Error("Invalid node kind");
    if (!["observed", "test-backed", "source-confirmed", "unverified"].includes(String(node.status))) throw new Error("Invalid evidence status");
    text(node.title, "node title");
    if (node.description !== undefined) text(node.description, "node description", 2000);
    if (!Array.isArray(node.evidence)) throw new Error("Invalid evidence list");
    if (node.status === "test-backed" && !node.evidence.length) throw new Error("Test-backed node requires evidence");
    for (const rawEvidence of node.evidence) {
      const evidence = record(rawEvidence);
      onlyKeys(evidence, ["label", "path", "sha256", "result", "revision"]);
      text(evidence.label, "evidence label");
      if (!/^[a-f0-9]{64}$/.test(String(evidence.sha256))) throw new Error("Invalid evidence checksum");
      required.add(assetPath(evidence.path));
      if (node.status === "test-backed" && (evidence.result !== "PASS" || evidence.revision !== manifest.revision)) throw new Error("Test-backed evidence must be a PASS on this revision");
    }
    if (node.image !== undefined) {
      if (node.kind !== "screen") throw new Error("Only screen nodes can have images");
      const image = record(node.image);
      onlyKeys(image, ["path", "sha256", "captureMethod", "fixture"]);
      required.add(assetPath(image.path));
      if (!/^[a-f0-9]{64}$/.test(String(image.sha256))) throw new Error("Invalid image checksum");
      text(image.captureMethod, "capture method");
      if (image.fixture !== manifest.fixture) throw new Error("Capture fixture mismatch");
    }
  }
  for (const raw of manifest.edges) {
    const edge = record(raw);
    onlyKeys(edge, ["from", "to", "label"]);
    if (!ids.has(String(edge.from)) || !ids.has(String(edge.to)) || edge.from === edge.to) throw new Error("Invalid graph edge");
    text(edge.label, "edge label");
  }
  const incoming = new Map([...ids].map(id => [id, 0]));
  for (const raw of manifest.edges) {
    const edge = record(raw);
    incoming.set(String(edge.to), (incoming.get(String(edge.to)) ?? 0) + 1);
  }
  const queue = [...incoming].filter(([, count]) => count === 0).map(([id]) => id);
  let visited = 0;
  while (queue.length) {
    const id = queue.shift();
    visited++;
    for (const raw of manifest.edges) {
      const edge = record(raw);
      if (edge.from !== id) continue;
      const count = (incoming.get(String(edge.to)) ?? 0) - 1;
      incoming.set(String(edge.to), count);
      if (count === 0) queue.push(String(edge.to));
    }
  }
  if (visited !== ids.size) throw new Error("Cyclic graph");
  if (!Array.isArray(input.assets) || input.assets.length !== required.size || input.assets.length > 100) throw new Error("Assets do not match references");
  const seen = new Set<string>();
  let total = 0;
  const assets = input.assets.map(raw => {
    const asset = record(raw) as AssetInput;
    const path = assetPath(asset.path);
    if (!required.has(path) || seen.has(path) || !ASSET_MIMES.has(asset.mime)) throw new Error("Unexpected asset");
    seen.add(path);
    if (typeof asset.base64 !== "string" || asset.base64.length > MAX_SINGLE * 1.4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(asset.base64)) throw new Error("Invalid asset encoding");
    const bytes = Buffer.from(asset.base64, "base64");
    total += bytes.length;
    if (!bytes.length || bytes.length > MAX_SINGLE || total > MAX_TOTAL) throw new Error("Review assets exceed limit");
    if (IMAGE_MIMES.has(asset.mime) && assetMime(bytes) !== asset.mime) throw new Error("Image MIME mismatch");
    if (createHash("sha256").update(bytes).digest("hex") !== asset.sha256) throw new Error("Asset checksum mismatch");
    return { path, mime: asset.mime, sha256: asset.sha256, bytes };
  });
  for (const raw of manifest.nodes) {
    const node = record(raw);
    for (const rawEvidence of node.evidence as unknown[]) {
      const evidence = record(rawEvidence);
      const asset = assets.find(item => item.path === evidence.path);
      if (!asset || asset.sha256 !== evidence.sha256) throw new Error("Evidence checksum mismatch");
    }
    if (node.status === "test-backed") {
      for (const rawEvidence of node.evidence as unknown[]) {
        const evidence = record(rawEvidence);
        const asset = assets.find(item => item.path === evidence.path);
        if (!asset || asset.mime !== "application/json") throw new Error("Test-backed evidence needs a JSON run result");
        let result: Record<string, unknown>;
        try { result = record(JSON.parse(asset.bytes.toString("utf8"))); }
        catch { throw new Error("Invalid test result JSON"); }
        if (result.exitCode !== 0 || result.sourceRevision !== manifest.revision) throw new Error("Test result does not prove this revision");
      }
    }
    const image = node.image;
    if (!image) continue;
    const source = record(image);
    const asset = assets.find(item => item.path === source.path);
    if (!asset || asset.sha256 !== source.sha256 || !IMAGE_MIMES.has(asset.mime)) throw new Error("Image manifest checksum or MIME mismatch");
  }
  if (JSON.stringify(manifest).length > 256 * 1024) throw new Error("Manifest exceeds limit");
  return { manifest, assets, total };
}
