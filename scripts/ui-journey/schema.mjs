import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

const NODE_KINDS = new Set(['screen', 'action', 'decision', 'backend', 'outcome', 'gap']);
const STATUSES = new Set(['observed', 'test-backed', 'source-confirmed', 'unverified']);
const IMAGE_TYPES = new Map([['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'], ['.webp', 'image/webp']]);
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

function nonEmpty(value, name) {
  assert.equal(typeof value, 'string', `${name} must be a string`);
  assert.ok(value.trim().length > 0 && value.length <= 500, `${name} must be nonempty and at most 500 characters`);
}

function localPath(value, name) {
  nonEmpty(value, name);
  assert.ok(!path.isAbsolute(value) && !/^[A-Za-z]:/.test(value), `${name} must be relative`);
  assert.ok(!value.includes('\\') && !value.split('/').some(part => !part || part === '.' || part === '..'), `${name} is unsafe`);
  assert.ok(/^[a-zA-Z0-9_-][a-zA-Z0-9_./-]*$/.test(value) && value.split('/').every(part => !part.startsWith('.')), `${name} is unsafe`);
  assert.ok(!/^[a-z][a-z0-9+.-]*:/i.test(value), `${name} cannot be a URL`);
}

async function checkedFile(baseReal, relative, name) {
  localPath(relative, name);
  const target = await realpath(path.join(baseReal, ...relative.split('/')));
  assert.ok(target.startsWith(baseReal + path.sep), `${name} escapes the review directory`);
  const info = await stat(target);
  assert.ok(info.isFile(), `${name} must be a file`);
  return { target, info };
}

function imageMime(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png';
  if (bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'image/jpeg';
  if (bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  return null;
}

export async function validateJourney(input, baseDirectory) {
  assert.ok(input && typeof input === 'object' && !Array.isArray(input), 'journey must be an object');
  assert.equal(input.schemaVersion, 1, 'unsupported journey schema');
  for (const key of ['flowId', 'title', 'revision', 'environment', 'capturedAt', 'actor']) nonEmpty(input[key], key);
  nonEmpty(input.reviewer, 'reviewer');
  assert.ok(['synthetic', 'redacted-single-tenant', 'platform', 'unverified'].includes(input.tenantScope), 'invalid tenantScope');
  assert.ok(['synthetic', 'pending-review', 'redacted-approved'].includes(input.privacyClassification), 'invalid privacyClassification');
  if (input.fixture) assert.equal(input.privacyClassification, 'synthetic', 'fixture privacy classification mismatch');
  if (!input.fixture) assert.notEqual(input.tenantScope, 'synthetic', 'real capture cannot use synthetic tenant scope');
  assert.ok(input.captureContext && typeof input.captureContext === 'object' && !Array.isArray(input.captureContext), 'captureContext is required');
  for (const key of ['platform', 'device']) nonEmpty(input.captureContext[key], `captureContext.${key}`);
  for (const key of ['locales', 'viewports', 'themes']) {
    assert.ok(Array.isArray(input.captureContext[key]) && input.captureContext[key].length > 0, `captureContext.${key} is required`);
    input.captureContext[key].forEach((value, i) => nonEmpty(value, `captureContext.${key}[${i}]`));
  }
  assert.match(input.flowId, /^[a-z0-9][a-z0-9._-]{0,79}$/, 'invalid flowId');
  assert.ok(!Number.isNaN(Date.parse(input.capturedAt)), 'capturedAt must be a date');
  assert.equal(typeof input.fixture, 'boolean', 'fixture must be boolean');
  assert.ok(Array.isArray(input.surfaces) && input.surfaces.length > 0, 'surfaces are required');
  input.surfaces.forEach((surface, i) => nonEmpty(surface, `surfaces[${i}]`));
  assert.ok(Array.isArray(input.nodes) && input.nodes.length > 0, 'nodes are required');
  assert.ok(Array.isArray(input.edges), 'edges are required');
  assert.ok(input.nodes.length <= 200 && input.edges.length <= 400, 'journey graph is too large');
  const baseReal = await realpath(baseDirectory);
  const ids = new Set();
  const assets = [];
  for (const [index, node] of input.nodes.entries()) {
    const prefix = `nodes[${index}]`;
    assert.ok(node && typeof node === 'object' && !Array.isArray(node), `${prefix} must be an object`);
    nonEmpty(node.id, `${prefix}.id`);
    assert.match(node.id, /^[a-z0-9][a-z0-9._-]{0,79}$/, `${prefix}.id is invalid`);
    assert.ok(!ids.has(node.id), `duplicate node id: ${node.id}`);
    ids.add(node.id);
    assert.ok(NODE_KINDS.has(node.kind), `${prefix}.kind is invalid`);
    assert.ok(STATUSES.has(node.status), `${prefix}.status is invalid`);
    nonEmpty(node.title, `${prefix}.title`);
    if (node.description !== undefined) nonEmpty(node.description, `${prefix}.description`);
    assert.ok(Array.isArray(node.evidence), `${prefix}.evidence must be an array`);
    for (const [evidenceIndex, evidence] of node.evidence.entries()) {
      const label = `${prefix}.evidence[${evidenceIndex}]`;
      assert.ok(evidence && typeof evidence === 'object', `${label} must be an object`);
      nonEmpty(evidence.label, `${label}.label`);
      localPath(evidence.path, `${label}.path`);
      assert.match(evidence.sha256, /^[a-f0-9]{64}$/, `${label}.sha256 is invalid`);
      if (evidence.revision !== undefined) assert.equal(evidence.revision, input.revision, `${label} revision mismatch`);
      if (node.status === 'test-backed') {
        assert.equal(evidence.result, 'PASS', `${label} needs a PASS result`);
        assert.equal(evidence.revision, input.revision, `${label} needs the same revision`);
      }
      const checked = await checkedFile(baseReal, evidence.path, `${label}.path`);
      assert.ok(checked.info.size <= MAX_IMAGE_BYTES, `${label} exceeds 8 MiB`);
      assert.equal(createHash('sha256').update(await readFile(checked.target)).digest('hex'), evidence.sha256, `${label} checksum mismatch`);
      if (node.status === 'test-backed') {
        assert.equal(path.extname(checked.target).toLowerCase(), '.json', `${label} must reference a JSON run result`);
        const result = JSON.parse(await readFile(checked.target, 'utf8'));
        assert.equal(result.exitCode, 0, `${label} is not a passing run`);
        assert.equal(result.sourceRevision, input.revision, `${label} run revision mismatch`);
      }
    }
    if (node.status === 'test-backed') assert.ok(node.evidence.length > 0, `${prefix} needs test evidence`);
    if (node.image !== undefined) {
      assert.equal(node.kind, 'screen', `${prefix}.image requires a screen node`);
      const img = node.image;
      localPath(img.path, `${prefix}.image.path`);
      assert.match(img.sha256, /^[a-f0-9]{64}$/, `${prefix}.image.sha256 is invalid`);
      nonEmpty(img.captureMethod, `${prefix}.image.captureMethod`);
      assert.equal(typeof img.fixture, 'boolean', `${prefix}.image.fixture must be boolean`);
      assert.equal(img.fixture, input.fixture, `${prefix}.image fixture mismatch`);
      const { target, info } = await checkedFile(baseReal, img.path, `${prefix}.image.path`);
      assert.ok(info.size <= MAX_IMAGE_BYTES, `${prefix}.image exceeds 8 MiB`);
      const bytes = await readFile(target);
      const extension = path.extname(target).toLowerCase();
      assert.equal(imageMime(bytes), IMAGE_TYPES.get(extension), `${prefix}.image MIME mismatch`);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), img.sha256, `${prefix}.image checksum mismatch`);
      assets.push({ path: img.path, bytes, mime: IMAGE_TYPES.get(extension) });
    }
  }
  for (const [index, edge] of input.edges.entries()) {
    assert.ok(edge && typeof edge === 'object', `edges[${index}] must be an object`);
    assert.ok(ids.has(edge.from) && ids.has(edge.to), `edges[${index}] references an unknown node`);
    assert.notEqual(edge.from, edge.to, `edges[${index}] is a self-loop`);
    nonEmpty(edge.label, `edges[${index}].label`);
  }
  const incoming = new Map([...ids].map(id => [id, 0]));
  for (const edge of input.edges) incoming.set(edge.to, incoming.get(edge.to) + 1);
  const queue = [...incoming].filter(([, count]) => count === 0).map(([id]) => id);
  let visited = 0;
  while (queue.length) {
    const id = queue.shift();
    visited++;
    for (const edge of input.edges.filter(item => item.from === id)) {
      const count = incoming.get(edge.to) - 1;
      incoming.set(edge.to, count);
      if (count === 0) queue.push(edge.to);
    }
  }
  assert.equal(visited, ids.size, 'journey graph must not contain a cycle');
  return { journey: input, assets };
}
