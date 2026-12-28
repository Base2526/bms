#!/usr/bin/env node
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { validateJourney } from './schema.mjs';

const [source, flag, outputArg] = process.argv.slice(2);
if (!source || flag !== '--output' || !outputArg) throw new Error('Use: pack SPEC.json --output BUNDLE.json');
const spec = path.resolve(source);
const base = path.dirname(spec);
const baseReal = await realpath(base);
const manifest = JSON.parse(await readFile(spec, 'utf8'));
await validateJourney(manifest, base);
const refs = new Set([
  ...manifest.nodes.map(node => node.image?.path).filter(Boolean),
  ...manifest.nodes.flatMap(node => node.evidence.map(item => item.path)),
]);
assert.ok(refs.size <= 100, 'too many assets');
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json', '.txt': 'text/plain' };
let total = 0;
const assets = [];
for (const ref of refs) {
  const sourceReal = await realpath(path.join(base, ...ref.split('/')));
  assert.ok(sourceReal.startsWith(baseReal + path.sep), `asset escapes review: ${ref}`);
  const bytes = await readFile(sourceReal);
  total += bytes.length;
  assert.ok(bytes.length && bytes.length <= 8 * 1024 * 1024 && total <= 25 * 1024 * 1024, 'asset limit exceeded');
  const mime = MIME[path.extname(ref).toLowerCase()];
  assert.ok(mime, `unsupported evidence type: ${ref}`);
  assets.push({ path: ref, mime, sha256: createHash('sha256').update(bytes).digest('hex'), base64: bytes.toString('base64') });
}
const bundle = { manifest, assets, confirm: false, inspectedPixels: false };
await writeFile(path.resolve(outputArg), JSON.stringify(bundle), { flag: 'wx' });
console.log(`Packed ${manifest.flowId}: ${refs.size} assets, ${total} bytes. Inspect every image and metadata field before publishing.`);
