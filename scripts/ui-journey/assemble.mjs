#!/usr/bin/env node
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { validateJourney } from './schema.mjs';

const [attemptArg, ...args] = process.argv.slice(2);
const flag = name => {
  const index = args.indexOf(name);
  return index < 0 ? null : args[index + 1];
};
if (!attemptArg || !flag('--surface')) throw new Error('Use: assemble ATTEMPT --surface SURFACE [--flow FLOW_ID] [--check-result RESULT.json] [--title TITLE]');
const attempt = path.resolve(attemptArg);
const resultBytes = await readFile(path.join(attempt, 'result.json'));
const result = JSON.parse(resultBytes.toString('utf8'));
const resultSha = createHash('sha256').update(resultBytes).digest('hex');
assert.ok(result.file?.startsWith('scripts/') && Number.isInteger(result.exitCode), 'invalid smoke result');
const raw = await readFile(path.join(attempt, 'captures', 'steps.jsonl'), 'utf8');
const steps = raw.trim().split(/\r?\n/).map(line => JSON.parse(line));
assert.ok(steps.length > 0, 'no named review steps captured');
assert.ok(typeof result.sourceRevision === 'string' && /^[a-f0-9]{12}(-dirty-[a-f0-9]{12})?$/.test(result.sourceRevision), 'run result has no source revision');
const revision = result.sourceRevision;
let flowId = path.basename(result.file, '.mjs').replace(/[^a-z0-9._-]/g, '-');
let gaps = [];
let service = null;
if (flag('--flow')) {
  const inventory = JSON.parse(await readFile(new URL('./flows.json', import.meta.url), 'utf8'));
  const flow = inventory.flows.find(item => item.flowId === flag('--flow'));
  assert.ok(flow?.checks.includes(result.file), 'flow is not mapped to this browser check');
  flowId = flow.flowId;
  gaps = flow.gaps;
  service = flow.service ?? null;
}
const nodes = [];
const edges = [];
const lastByVariant = new Map();
for (const [index, step] of steps.entries()) {
  assert.match(step.step, /^[a-z0-9][a-z0-9._-]{0,79}$/);
  assert.match(step.file, /^[0-9]{3}-[a-z0-9._-]+\.png$/);
  assert.match(step.variant, /^[a-z0-9][a-z0-9._-]{0,79}$/);
  const bytes = await readFile(path.join(attempt, 'captures', step.file));
  nodes.push({
    id: `step-${index + 1}`,
    kind: 'screen',
    status: 'observed',
    title: step.step.replaceAll('-', ' '),
    description: `${step.state ?? 'Captured state'} · ${step.variant} · ${result.exitCode === 0 ? 'smoke passed' : 'smoke failed'}`,
    image: { path: `captures/${step.file}`, sha256: createHash('sha256').update(bytes).digest('hex'), captureMethod: 'Playwright named screenshot', fixture: step.fixture === true },
    evidence: [{ label: 'Smoke run result', path: 'result.json', sha256: resultSha, revision, result: result.exitCode === 0 ? 'PASS' : 'FAIL' }],
  });
  const previous = lastByVariant.get(step.variant);
  if (previous) edges.push({ from: previous, to: `step-${index + 1}`, label: 'Next captured state' });
  lastByVariant.set(step.variant, `step-${index + 1}`);
}
const previous = lastByVariant.values().next().value;
let gapSource = previous;
if (service) {
  let evidence = [];
  let status = 'unverified';
  if (flag('--check-result')) {
    const check = JSON.parse(await readFile(path.resolve(flag('--check-result')), 'utf8'));
    assert.equal(check.kind, 'bms-pure-contract', 'unsupported check result');
    assert.equal(check.exitCode, 0, 'backend check did not pass');
    assert.equal(check.sourceRevision, revision, 'backend check belongs to another source revision');
    assert.match(check.filter, /^[a-z0-9][a-z0-9-]{2,100}$/i);
    const relative = 'evidence/backend-contract.json';
    await mkdir(path.join(attempt, 'evidence'), { recursive: true });
    const checkBytes = Buffer.from(JSON.stringify(check, null, 2) + '\n');
    await writeFile(path.join(attempt, relative), checkBytes);
    evidence = [{ label: `Pure contract: ${check.filter}`, path: relative, sha256: createHash('sha256').update(checkBytes).digest('hex'), result: 'PASS', revision }];
    status = 'test-backed';
  }
  nodes.push({ id: 'backend-boundary', kind: 'backend', status, title: 'Backend boundary', description: `${service} · pure check does not prove target DB state`, evidence });
  if (previous) edges.push({ from: previous, to: 'backend-boundary', label: 'Backend check' });
  gapSource = 'backend-boundary';
}
for (const [index, gap] of gaps.entries()) {
  const id = `gap-${index + 1}`;
  nodes.push({ id, kind: 'gap', status: 'unverified', title: gap, description: 'This capture does not verify this step.', evidence: [] });
  if (gapSource) edges.push({ from: gapSource, to: id, label: 'Evidence gap' });
}
const journey = {
  schemaVersion: 1,
  flowId,
  title: flag('--title') ?? flowId.replaceAll('-', ' '),
  revision,
  environment: result.group === 'pr' ? 'PR browser fixture' : `isolated ${result.group}`,
  capturedAt: result.startedAt,
  actor: 'Automated browser fixture',
  fixture: steps.every(step => step.fixture === true),
  tenantScope: steps.every(step => step.fixture === true) ? 'synthetic' : 'unverified',
  privacyClassification: steps.every(step => step.fixture === true) ? 'synthetic' : 'pending-review',
  reviewer: 'pending-human-review',
  captureContext: {
    platform: flag('--surface'), device: 'Playwright headless Chrome',
    locales: [...new Set(steps.map(step => step.variant.split('-')[0]))],
    viewports: [...new Set(steps.map(step => `${step.viewport?.width ?? 'unknown'}x${step.viewport?.height ?? 'unknown'}`))],
    themes: ['unspecified'],
  },
  surfaces: [flag('--surface')],
  nodes,
  edges,
};
await validateJourney(journey, attempt);
const output = path.join(attempt, 'journey.json');
await writeFile(output, JSON.stringify(journey, null, 2) + '\n');
console.log(output);
