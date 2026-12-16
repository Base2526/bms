#!/usr/bin/env node
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const output = process.argv[2] ? path.resolve(process.argv[2]) : path.join(root, '.test-output', 'ui-journey', 'coverage.json');
const catalog = JSON.parse(await readFile(path.join(root, 'scripts', 'browser-smoke-catalog.json'), 'utf8'));
const flows = JSON.parse(await readFile(path.join(root, 'scripts', 'ui-journey', 'flows.json'), 'utf8'));
if (flows.schemaVersion !== 1 || !Array.isArray(flows.flows)) throw new Error('Invalid flow inventory');
const flowIds = new Set();
const catalogPaths = new Set(catalog.smokes.map(entry => entry.file));
for (const flow of flows.flows) {
  if (flowIds.has(flow.flowId)) throw new Error(`Duplicate flowId: ${flow.flowId}`);
  flowIds.add(flow.flowId);
  if (!['test-candidate', 'partial-fixture-capture', 'not-covered'].includes(flow.status)) throw new Error(`Invalid coverage status: ${flow.flowId}`);
  for (const check of flow.checks) if (!catalogPaths.has(check)) throw new Error(`Unknown browser check for ${flow.flowId}: ${check}`);
}

async function files(directory) {
  const entries = await readdir(path.join(root, directory), { withFileTypes: true }).catch(error => error.code === 'ENOENT' ? [] : Promise.reject(error));
  const result = [];
  for (const entry of entries) {
    const relative = path.posix.join(directory.replaceAll('\\', '/'), entry.name);
    if (entry.isDirectory() && !['node_modules', 'build', 'dist', '.next', '.gradle', 'Pods'].includes(entry.name)) result.push(...await files(relative));
    else if (entry.isFile()) result.push(relative);
  }
  return result;
}

function browserSurface(file) {
  if (/kiosk/i.test(file)) return 'kiosk-web';
  if (/pos|receipt|cashier|desktop|return|stock-rejection/i.test(file)) return 'pos-web-desktop';
  return 'web-frontend';
}

const browser = catalog.smokes.map(entry => ({
  path: entry.file,
  group: entry.group,
  surface: browserSurface(entry.file),
  evidence: 'test-candidate',
  note: 'Catalog membership is not a passing run or a journey capture',
}));
const contracts = (await files('scripts')).filter(file => /\.test\.m(?:t|j)s$/.test(file) && !/browser/i.test(file))
  .map(file => ({ path: file, surface: 'repository-contract', evidence: 'test-candidate', note: 'Inspect before assigning this check to a backend flow' }));
const mobile = (await files('apps/mobile')).filter(file => /(?:\.test\.[jt]sx?$|__tests__\/.*\.[jt]sx?$)/.test(file))
  .map(file => ({ path: file, surface: 'mobile-pos', evidence: 'test-candidate' }));
const desktop = (await files('apps/desktop/test')).filter(file => /\.test\.mjs$/.test(file))
  .map(file => ({ path: file, surface: 'desktop-pos', evidence: 'test-candidate' }));
const kioskDesktop = (await files('apps/kiosk-desktop/test')).filter(file => /\.test\.mjs$/.test(file))
  .map(file => ({ path: file, surface: 'kiosk-desktop', evidence: 'test-candidate' }));
const kioskAndroid = (await files('apps/kiosk-android/app/src/test')).filter(file => /Test\.kt$/.test(file))
  .map(file => ({ path: file, surface: 'kiosk-android', evidence: 'test-candidate' }));
const report = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  note: 'Inventory of candidate checks, not proof that a flow passed. Review artifacts and release evidence are separate.',
  counts: { browser: browser.length, contracts: contracts.length, mobile: mobile.length, desktop: desktop.length, kioskDesktop: kioskDesktop.length, kioskAndroid: kioskAndroid.length },
  flows: flows.flows,
  checks: [...browser, ...contracts, ...mobile, ...desktop, ...kioskDesktop, ...kioskAndroid],
};
await mkdir(path.dirname(output), { recursive: true });
await writeFile(output, JSON.stringify(report, null, 2) + '\n', { flag: 'w' });
console.log(`${JSON.stringify(report.counts)} → ${output}`);
