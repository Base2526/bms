import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, writeFile, mkdir, rm, symlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { validateJourney } from './ui-journey/schema.mjs';
import { validateUiJourneyBundle } from '../apps/web/lib/bms/uiJourneyBundle.ts';

const root = path.dirname(fileURLToPath(import.meta.url));
const onePixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL/nwAAAABJRU5ErkJggg==', 'base64');

test('journey validator checks provenance, graph and image bytes; builder copies only validated assets', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'bms-journey-'));
  try {
    await mkdir(path.join(directory, 'assets'));
    await writeFile(path.join(directory, 'assets', 'screen.png'), onePixel);
    const resultBytes = Buffer.from(JSON.stringify({ exitCode: 0, sourceRevision: 'abc123' }));
    await writeFile(path.join(directory, 'result.json'), resultBytes);
    const journey = {
      schemaVersion: 1, flowId: 'fixture-flow', title: 'Fixture flow', revision: 'abc123',
      environment: 'fixture', capturedAt: '2026-12-16T00:00:00Z', actor: 'tester', fixture: true,
      tenantScope: 'synthetic', privacyClassification: 'synthetic', reviewer: 'pending-human-review',
      captureContext: { platform: 'browser', device: 'fixture Chrome', locales: ['en'], viewports: ['390x844'], themes: ['unspecified'] },
      surfaces: ['public-web'],
      nodes: [
        { id: 'start', kind: 'screen', status: 'observed', title: 'Start', evidence: [],
          image: { path: 'assets/screen.png', sha256: createHash('sha256').update(onePixel).digest('hex'), captureMethod: 'fixture browser', fixture: true } },
        { id: 'result', kind: 'backend', status: 'test-backed', title: 'Result',
          evidence: [{ label: 'Run', path: 'result.json', sha256: createHash('sha256').update(resultBytes).digest('hex'), result: 'PASS', revision: 'abc123' }] },
      ], edges: [{ from: 'start', to: 'result', label: 'Submit' }],
    };
    await validateJourney(journey, directory);
    await assert.rejects(validateJourney({ ...journey, edges: [{ from: 'result', to: 'start', label: 'Retry' }, ...journey.edges] }, directory), /cycle/);
    await assert.rejects(validateJourney({ ...journey, nodes: [{ ...journey.nodes[0], image: { ...journey.nodes[0].image, path: '../screen.png' } }, journey.nodes[1]] }, directory), /unsafe/);
    await assert.rejects(validateJourney({ ...journey, nodes: [{ ...journey.nodes[0], image: { ...journey.nodes[0].image, path: 'https://example.test/image.png' } }, journey.nodes[1]] }, directory), /unsafe|URL/);
    try {
      const outside = path.join(os.tmpdir(), `bms-journey-outside-${process.pid}.png`);
      await writeFile(outside, onePixel);
      try {
        await symlink(outside, path.join(directory, 'assets', 'link.png'));
        await assert.rejects(validateJourney({ ...journey, nodes: [{ ...journey.nodes[0], image: { ...journey.nodes[0].image, path: 'assets/link.png' } }, journey.nodes[1]] }, directory), /escapes/);
      } finally { await rm(outside, { force: true }); }
    } catch (error: any) {
      if (!['EPERM', 'EACCES', 'ENOTSUP'].includes(error?.code)) throw error;
    }
    await assert.rejects(validateJourney({ ...journey, nodes: [{ ...journey.nodes[0], image: { ...journey.nodes[0].image, sha256: '0'.repeat(64) } }, journey.nodes[1]] }, directory), /checksum/);
    await assert.rejects(validateJourney({ ...journey, nodes: [journey.nodes[0], { ...journey.nodes[1], evidence: [{ ...journey.nodes[1].evidence[0], revision: 'wrong' }] }] }, directory), /revision mismatch/);
    const spec = path.join(directory, 'journey.json');
    await writeFile(spec, JSON.stringify(journey));
    const output = path.join(directory, 'site');
    const built = spawnSync(process.execPath, [path.join(root, 'ui-journey', 'cli.mjs'), 'build', spec, '--output', output], { encoding: 'utf8' });
    assert.equal(built.status, 0, built.stderr);
    assert.deepEqual(await readFile(path.join(output, 'assets', 'screen.png')), onePixel);
    assert.match(await readFile(path.join(output, 'index.html'), 'utf8'), /viewer\.js/);
    const bundlePath = path.join(directory, 'review.bundle.json');
    const packed = spawnSync(process.execPath, [path.join(root, 'ui-journey', 'pack.mjs'), spec, '--output', bundlePath], { encoding: 'utf8' });
    assert.equal(packed.status, 0, packed.stderr);
    const bundle = JSON.parse(await readFile(bundlePath, 'utf8'));
    assert.throws(() => validateUiJourneyBundle(bundle), /confirmation/);
    assert.equal(validateUiJourneyBundle({ ...bundle, confirm: true, inspectedPixels: true }).assets.length, 2);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
