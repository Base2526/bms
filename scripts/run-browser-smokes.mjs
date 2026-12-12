// One reproducible entry point for the cataloged browser smokes. No script is
// selected by a filename glob at execution time: new files require review.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { existsSync } from 'node:fs';
import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { adjacent, groups, root, smokes, validateBrowserCatalog } from './testing/browser-smoke-catalog.mjs';

const args = process.argv.slice(2);
const value = flag => {
  const index = args.indexOf(flag);
  if (index < 0) return null;
  if (!args[index + 1] || args[index + 1].startsWith('--')) throw new Error(`${flag} needs a value`);
  return args[index + 1];
};
const group = value('--group');
const name = value('--name');
const list = args.includes('--list');
const check = args.includes('--check');
const skipBuild = args.includes('--skip-build');
const known = new Set(['--group', '--name', '--list', '--check', '--skip-build']);
for (let i = 0; i < args.length; i++) {
  if (!known.has(args[i])) throw new Error(`Unknown argument: ${args[i]}`);
  if (['--group', '--name'].includes(args[i])) i++;
}
const inventory = validateBrowserCatalog();
if (list) {
  for (const entry of smokes) console.log(`${entry.group}\t${entry.browser}\t${entry.server}\t${entry.realBackendWrites ? 'real-write' : 'no-real-write'}\t${entry.file}`);
  for (const entry of adjacent) console.log(`${entry.group}\t${entry.browser}\t${entry.server}\tadjacent\t${entry.file}`);
  process.exit(0);
}
if (check) { console.log(`Browser catalog: ${inventory.total} smokes; ${JSON.stringify(inventory.groups)}`); process.exit(0); }
if (Boolean(group) === Boolean(name)) throw new Error('Use exactly one of --group or --name');
if (group && !groups.includes(group)) throw new Error(`Unknown group: ${group}`);
const runnable = [...smokes, ...adjacent.filter(entry => entry.group !== 'manual-preview')];
const selected = name ? runnable.filter(entry => path.basename(entry.file) === name || path.basename(entry.file, '.mjs') === name)
  : runnable.filter(entry => entry.group === group);
if (!selected.length) throw new Error(`No cataloged browser smoke for ${name || group}`);
if (name && selected.length !== 1) throw new Error('Ambiguous browser smoke name');
const selectedGroup = selected[0].group;
if (selected.some(entry => entry.group !== selectedGroup)) throw new Error('Mixed fixture and isolated runs are forbidden');
const isPr = selectedGroup === 'pr';
const web = path.join(root, 'apps/web');
const nextCli = path.join(web, 'node_modules/next/dist/bin/next');
const wrapper = path.join(root, 'scripts/testing/playwright-browser-smoke.cjs');
const playwright = createRequire(path.join(web, 'package.json'))('playwright');
const chromePath = [process.env.BMS_CHROME_PATH, playwright.chromium.executablePath(),
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', '/opt/google/chrome/chrome',
  '/usr/bin/google-chrome'].find(candidate => candidate && existsSync(candidate));
const output = path.join(root, '.test-output/browser-smokes');
await mkdir(output, { recursive: true });

function assertDisposableTarget() {
  if (isPr) return;
  assert.equal(process.env.BMS_BROWSER_DISPOSABLE, '1', 'Real-server browser smoke requires BMS_BROWSER_DISPOSABLE=1');
  if (selectedGroup === 'isolated-checkout') return; // Runner creates and verifies its own ephemeral PostgreSQL container.
  if (selectedGroup === 'isolated-retail') return; // localState checks Docker labels, DB name and loopback port.
  if (selectedGroup === 'isolated-costing') {
    assert.ok(process.env.BMS_LIVE_COSTING_FIXTURE, 'Set BMS_LIVE_COSTING_FIXTURE to a disposable account JSON');
    assert.ok(process.env.BMS_SMOKE_URL?.startsWith('https://'), 'Set the local Caddy HTTPS origin');
    return; // Each costing script pins DNS to loopback and checks the connected server address.
  }
  assert.ok(['localhost', '127.0.0.1'].includes(process.env.POSTGRES_HOST), 'PostgreSQL must be loopback');
  const expectedDatabase = selectedGroup === 'isolated-installer'
    ? 'bms_installer_reports_test' : 'bms_freemium_test';
  assert.equal(process.env.POSTGRES_DB, expectedDatabase, 'Unexpected disposable test DB');
  assert.ok(Number(process.env.POSTGRES_PORT) > 1024 && Number(process.env.POSTGRES_PORT) !== 5432,
    'Use a separate loopback PostgreSQL port');
  if (selectedGroup === 'isolated-monthly') assert.ok(process.env.BMS_SMOKE_JWT_SECRET,
    'Set a dedicated BMS_SMOKE_JWT_SECRET and provision synthetic admin users');
}
assertDisposableTarget();
if (['isolated-installer', 'isolated-monthly'].includes(selectedGroup)) {
  // A database name and loopback port alone do not prove that an instance is
  // disposable. Provisioners set this custom GUC on the test database only.
  const { Client } = createRequire(path.join(web, 'package.json'))('pg');
  const client = new Client({ host: process.env.POSTGRES_HOST, port: Number(process.env.POSTGRES_PORT),
    database: process.env.POSTGRES_DB, user: process.env.POSTGRES_USER,
    password: process.env.POSTGRES_PASSWORD, connectionTimeoutMillis: 5000, ssl: false });
  try {
    await client.connect();
    const { rows } = await client.query("SELECT current_database() AS db, current_setting('bms.browser_disposable', true) AS marker");
    assert.equal(rows[0]?.db, process.env.POSTGRES_DB, 'Unexpected connected database');
    assert.equal(rows[0]?.marker, process.env.POSTGRES_DB,
      'Disposable database marker missing; provision ALTER DATABASE ... SET bms.browser_disposable first');
  } finally {
    await client.end().catch(() => {});
  }
}

async function runProcess(command, commandArgs, options = {}) {
  const { env = process.env, cwd = root, timeout = 300_000, logFile } = options;
  let child;
  const chunks = [];
  let timedOut = false;
  const result = await new Promise((resolve, reject) => {
    child = spawn(command, commandArgs, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeout);
    const collect = chunk => chunks.push(chunk);
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => { clearTimeout(timer); resolve(timedOut ? 124 : code); });
  });
  const log = Buffer.concat(chunks).toString('utf8') + (timedOut ? `\nTimed out after ${timeout}ms\n` : '');
  if (logFile) await writeFile(logFile, log);
  return { code: result, log, child };
}

async function assertPortFree(port, host) {
  await new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(port, host, () => probe.close(resolve));
  });
}
async function startWeb(port, env = process.env, host = '127.0.0.1') {
  await assertPortFree(port, host);
  const logFile = path.join(output, `server-${port}.log`);
  const stream = (await import('node:fs')).createWriteStream(logFile);
  const child = spawn(process.execPath, [nextCli, 'start', '-H', host, '-p', String(port)],
    { cwd: web, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.pipe(stream, { end: false });
  child.stderr.pipe(stream, { end: false });
  const origin = `http://${host}:${port}`;
  for (let attempt = 0; attempt < 120; attempt++) {
    if (child.exitCode !== null) throw new Error(`Web server exited; see ${logFile}`);
    try {
      const response = await fetch(`${origin}/learn/kiosk`, { signal: AbortSignal.timeout(2500) });
      if (response.status < 500) return { child, stream, origin };
    } catch { /* Wait for Next to bind and load. */ }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  child.kill();
  throw new Error(`Web server not ready after 120s; see ${logFile}`);
}
async function stopWeb(server) {
  if (!server) return;
  server.child.kill();
  await new Promise(resolve => {
    if (server.child.exitCode !== null) return resolve();
    server.child.once('close', resolve);
    setTimeout(resolve, 5000);
  });
  server.stream.end();
}

const servers = [];
let checkoutFixture;
try {
  if (selectedGroup === 'isolated-checkout') {
    const { startCheckoutFixture } = await import('./testing/checkout-browser-fixture.mjs');
    checkoutFixture = await startCheckoutFixture();
    if (!skipBuild) {
      const result = await runProcess(process.execPath, [nextCli, 'build', '--webpack'], { cwd: web,
        env: checkoutFixture.env, logFile: path.join(output, 'isolated-checkout-build.log'), timeout: 1_200_000 });
      if (result.code) throw new Error('Synthetic checkout Web build failed');
    } else if (!existsSync(path.join(web, '.next/BUILD_ID'))) {
      throw new Error('--skip-build requires an existing production build');
    }
    servers.push(await startWeb(3218, checkoutFixture.env, 'localhost'));
  } else if (isPr && selected.some(entry => entry.server === 'web-next')) {
    if (!skipBuild) {
      console.log('Building Web for fixture browser smokes...');
      const result = await runProcess(process.execPath, [nextCli, 'build', '--webpack'], { cwd: web,
        logFile: path.join(output, 'build.log'), timeout: 1_200_000 });
      if (result.code) throw new Error(`Web build failed (${result.code}); see .test-output/browser-smokes/build.log`);
    } else if (!existsSync(path.join(web, '.next/BUILD_ID'))) throw new Error('--skip-build requires an existing production build');
    const port = Number(process.env.BMS_BROWSER_PORT || 3217);
    assert.ok(Number.isInteger(port) && port > 1024 && port < 65536);
    servers.push(await startWeb(port, { ...process.env, POSTGRES_HOST: '127.0.0.1', POSTGRES_PORT: '1',
      POSTGRES_DB: 'bms_browser_fixture_only', REDIS_URL: 'redis://127.0.0.1:1',
      PUBLIC_GA4_MEASUREMENT_ID: 'G-BMSSEOQA', BMS_TAX_REQUESTS_ENABLED: 'true',
      BMS_PUBLIC_ORIGIN: 'https://browser-fixture.example.invalid',
      BMS_TAX_REQUEST_SECRET: 'browser-fixture-signing-key-never-deployed' }, 'localhost'));
  } else if (selectedGroup === 'isolated-retail') {
    const { localState, localEnv, output: retailOutput } = await import('./testing/retail-local-commercial-local.mjs');
    const state = await localState();
    const env = localEnv(state);
    if (!skipBuild) {
      const result = await runProcess(process.execPath, [nextCli, 'build', '--webpack'], { cwd: web, env,
        logFile: path.join(output, 'isolated-retail-build.log'), timeout: 1_200_000 });
      if (result.code) throw new Error('Isolated Retail Local Web build failed');
    }
    servers.push(await startWeb(3011, env, 'localhost'));
    if (selected.some(entry => entry.file.includes('retail-local-guide'))) {
      servers.push(await startWeb(3012, { ...env, BMS_DEPLOYMENT_MODE: 'retail-local',
        NEXT_PUBLIC_BASE_URL: 'http://localhost:3012',
        BMS_LOCAL_LICENSE_UI_DIR: path.join(retailOutput, 'guide-host-unavailable') }, 'localhost'));
    }
  } else if (['isolated-installer', 'isolated-monthly'].includes(selectedGroup)) {
    const port = selectedGroup === 'isolated-installer' ? 3107 : 3007;
    const env = { ...process.env, JWT_SECRET: selectedGroup === 'isolated-installer'
      ? 'installer-reports-isolated-dev-only' : process.env.BMS_SMOKE_JWT_SECRET,
      ...(selectedGroup === 'isolated-monthly' ? { BMS_ALLOW_FAKE_SEED: '1' } : { BMS_INSTALLER_REPORTS_ENABLED: 'true' }) };
    if (!skipBuild) {
      const result = await runProcess(process.execPath, [nextCli, 'build', '--webpack'], { cwd: web, env,
        logFile: path.join(output, `${selectedGroup}-build.log`), timeout: 1_200_000 });
      if (result.code) throw new Error(`${selectedGroup} Web build failed`);
    }
    servers.push(await startWeb(port, env, 'localhost'));
  }

  let failed = 0;
  for (const entry of selected) {
    const label = path.basename(entry.file, '.mjs');
    const directory = path.join(output, label);
    await mkdir(directory, { recursive: true });
    const startedAt = new Date().toISOString();
    const attempt = path.join(directory, 'attempts', `${startedAt.replace(/[:.]/g, '-')}-${process.pid}`);
    await mkdir(attempt, { recursive: true });
    const logFile = path.join(attempt, 'run.log');
    const base = servers[0]?.origin || process.env.BMS_SMOKE_URL;
    const env = { ...(checkoutFixture?.env || process.env), BMS_PLAYWRIGHT_MODULE: pathToFileURL(wrapper).href,
      BMS_PLAYWRIGHT_PACKAGE: wrapper, ...(chromePath ? { BMS_CHROME_PATH: chromePath } : {}),
      BMS_BROWSER_BUNDLED: '1',
      BMS_BROWSER_ARTIFACT_DIR: path.join(attempt, 'captures'),
      ...(isPr || selectedGroup === 'isolated-checkout'
        ? { BMS_SMOKE_URL: base, BMS_ADMIN_SMOKE_ORIGIN: base, BMS_POS_SMOKE_ORIGIN: base } : {}),
      ...(entry.file.endsWith('retail-local-commercial-browser-smoke.mjs')
        ? { BMS_SMOKE_URL: `${base}/retail-local` } : {}) };
    let outcome;
    try {
      outcome = await runProcess(process.execPath, [path.join(root, entry.file)], {
        env, logFile, timeout: entry.timeoutMs || (isPr ? 300_000 : 600_000) });
      if (outcome.code) failed++;
    } catch (error) {
      failed++;
      outcome = { code: 1, log: error.message };
      await writeFile(logFile, `${error.message}\n`);
    }
    const result = JSON.stringify({ file: entry.file, group: entry.group,
      startedAt, completedAt: new Date().toISOString(), exitCode: outcome.code,
      attempt: path.relative(root, attempt).replaceAll(path.sep, '/') }, null, 2) + '\n';
    await writeFile(path.join(attempt, 'result.json'), result);
    await writeFile(path.join(directory, 'result.json'), result);
    await cp(logFile, path.join(directory, 'run.log'));
    if (outcome.code === 0) {
      const captures = path.resolve(attempt, 'captures');
      assert.ok(captures.startsWith(path.resolve(output) + path.sep), 'Capture cleanup escaped test output');
      await rm(captures, { recursive: true, force: true });
      console.log(`PASS ${entry.file}`);
    } else {
      console.error(`FAIL ${entry.file} (exit ${outcome.code})`);
      if (isPr && entry.browser === 'raw-chrome') {
        const source = entry.file.includes('android-kiosk')
          ? path.join(root, 'apps/kiosk-android/build/manual-browser')
          : path.join(root, '.test-output/retail-kiosk-browser');
        if (existsSync(source)) await cp(source, path.join(attempt, 'captures'), { recursive: true });
      }
      if (isPr) console.error(outcome.log.split('\n').slice(-25).join('\n'));
      console.error(isPr ? `Evidence: ${attempt}` : `Private evidence: ${attempt}; do not upload live-DB artifacts.`);
    }
  }
  console.log(`Browser smokes: ${selected.length - failed}/${selected.length} passed`);
  if (failed) process.exitCode = 1;
} finally {
  for (const server of servers.reverse()) await stopWeb(server);
  if (checkoutFixture) {
    const { stopCheckoutFixture } = await import('./testing/checkout-browser-fixture.mjs');
    await stopCheckoutFixture();
  }
}
