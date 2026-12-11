import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const catalog = JSON.parse(readFileSync(path.join(root, 'scripts/browser-smoke-catalog.json'), 'utf8'));
export const smokes = catalog.smokes;
export const adjacent = catalog.adjacent;
export const groups = ['pr', 'isolated-checkout', 'isolated-retail', 'isolated-installer', 'isolated-monthly', 'isolated-costing'];

export function validateBrowserCatalog() {
  assert.equal(catalog.schemaVersion, 1);
  const actual = readdirSync(path.join(root, 'scripts'))
    .filter(name => name.endsWith('-browser-smoke.mjs')).map(name => `scripts/${name}`).sort();
  const listed = smokes.map(entry => entry.file).sort();
  assert.deepEqual(listed, actual, 'Each browser smoke must have one explicit catalog entry');
  for (const entry of smokes) {
    assert.ok(groups.includes(entry.group), `${entry.file}: unknown group`);
    assert.ok(['web-next', 'local-file', 'checkout-synthetic-db', 'retail-local-stack', 'installer-test-server',
      'monthly-package-test-server', 'costing-local-https'].includes(entry.server), `${entry.file}: unknown server`);
    assert.ok(['chrome', 'firefox', 'raw-chrome'].includes(entry.browser), `${entry.file}: unknown browser`);
    assert.equal(typeof entry.realBackendWrites, 'boolean', `${entry.file}: writes not classified`);
    assert.ok(Array.isArray(entry.services) && entry.services.length, `${entry.file}: services missing`);
    if (entry.group === 'pr') {
      assert.equal(entry.realBackendWrites, false, `${entry.file}: real write in PR`);
      assert.ok(['web-next', 'local-file'].includes(entry.server), `${entry.file}: external server in PR`);
    }
  }
  for (const entry of adjacent) assert.ok(readFileSync(path.join(root, entry.file)).length);
  return { total: smokes.length, groups: Object.fromEntries(groups.map(group =>
    [group, smokes.filter(entry => entry.group === group).length])) };
}
