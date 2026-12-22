import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { validateUiJourneyBundle } from '../apps/web/lib/bms/uiJourneyBundle.ts';

const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL/nwAAAABJRU5ErkJggg==', 'base64');
const sha256 = createHash('sha256').update(image).digest('hex');
const result = Buffer.from('{"exitCode":0,"sourceRevision":"abc123"}\n');
const resultSha = createHash('sha256').update(result).digest('hex');

function bundle() {
  return {
    confirm: true, inspectedPixels: true,
    manifest: {
      schemaVersion: 1, flowId: 'fixture-flow', title: 'Fixture flow', revision: 'abc123',
      environment: 'fixture', capturedAt: '2026-12-16T00:00:00Z', actor: 'tester', fixture: true,
      tenantScope: 'synthetic', privacyClassification: 'synthetic', reviewer: 'pending-human-review',
      captureContext: { platform: 'browser', device: 'fixture Chrome', locales: ['en'], viewports: ['390x844'], themes: ['unspecified'] },
      surfaces: ['public-web'],
      nodes: [
        { id: 'start', kind: 'screen', status: 'observed', title: 'Start', evidence: [], image: { path: 'assets/screen.png', sha256, captureMethod: 'Playwright', fixture: true } },
        { id: 'result', kind: 'backend', status: 'test-backed', title: 'Result', evidence: [{ label: 'Smoke result', path: 'result.json', sha256: resultSha, result: 'PASS', revision: 'abc123' }] },
      ], edges: [{ from: 'start', to: 'result', label: 'Submit' }],
    },
    assets: [
      { path: 'assets/screen.png', mime: 'image/png', sha256, base64: image.toString('base64') },
      { path: 'result.json', mime: 'application/json', sha256: resultSha, base64: result.toString('base64') },
    ],
  };
}

test('publish bundle requires explicit review and rejects hidden fields, bad assets, cycles and false test evidence', () => {
  assert.equal(validateUiJourneyBundle(bundle()).total, image.length + result.length);
  assert.throws(() => validateUiJourneyBundle({ ...bundle(), confirm: false }), /confirmation/);
  const hidden = bundle();
  (hidden.manifest as any).token = 'hidden';
  assert.throws(() => validateUiJourneyBundle(hidden), /Unexpected review field/);
  const traversal = bundle();
  traversal.assets[0].path = '../screen.png';
  assert.throws(() => validateUiJourneyBundle(traversal), /asset path/);
  const badImage = bundle();
  badImage.assets[0].mime = 'image/jpeg';
  assert.throws(() => validateUiJourneyBundle(badImage), /MIME mismatch/);
  const cycle = bundle();
  cycle.manifest.edges.push({ from: 'result', to: 'start', label: 'Back' });
  assert.throws(() => validateUiJourneyBundle(cycle), /Cyclic graph/);
  const falseTest = bundle();
  falseTest.manifest.nodes[1].evidence[0].result = 'FAIL';
  assert.throws(() => validateUiJourneyBundle(falseTest), /Test-backed evidence/);
  const missingPrivacy = bundle();
  missingPrivacy.manifest.privacyClassification = 'pending-review';
  assert.throws(() => validateUiJourneyBundle(missingPrivacy), /Privacy review/);
  const missingScope = bundle();
  missingScope.manifest.tenantScope = 'unverified';
  assert.throws(() => validateUiJourneyBundle(missingScope), /tenant scope/);
  const falseReal = bundle();
  falseReal.manifest.fixture = false;
  falseReal.manifest.privacyClassification = 'redacted-approved';
  falseReal.manifest.nodes[0].image.fixture = false;
  assert.throws(() => validateUiJourneyBundle(falseReal), /synthetic tenant scope/);
});
