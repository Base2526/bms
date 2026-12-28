import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = fileURLToPath(new URL('../../', import.meta.url));
const require = createRequire(path.join(root, 'apps/web/package.json'));
const { Client } = require('pg');
const name = 'bms-checkout-browser-test';
const purpose = 'checkout-browser-disposable';
const database = 'bms_checkout_browser_test';
const port = 55443;

function docker(args, input) {
  const result = spawnSync('docker', args, { cwd: root, input, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(`docker ${args[0]} failed: ${result.stderr || result.error?.message}`);
  return result.stdout.trim();
}

function inspect() {
  const result = spawnSync('docker', ['inspect', name], { encoding: 'utf8', windowsHide: true });
  return result.status === 0 ? JSON.parse(result.stdout)[0] : null;
}

function verifyContainer() {
  const item = inspect();
  assert.ok(item && item.Config.Labels?.['bms.purpose'] === purpose, 'Checkout fixture Docker label missing');
  assert.ok(item.State.Running, 'Checkout fixture container is not running');
  const binding = item.NetworkSettings.Ports['5432/tcp'];
  assert.equal(binding?.length, 1);
  assert.equal(binding[0].HostIp, '127.0.0.1');
  assert.equal(binding[0].HostPort, String(port));
}

export async function startCheckoutFixture() {
  assert.ok(!inspect(), `Container ${name} already exists; inspect it manually`);
  const password = randomBytes(32).toString('hex');
  const secret = randomBytes(48).toString('hex');
  docker(['run', '-d', '--rm', '--name', name, '--label', `bms.purpose=${purpose}`,
    '-p', `127.0.0.1:${port}:5432`, '--tmpfs', '/var/lib/postgresql/data:rw,noexec,nosuid,size=256m',
    '-e', `POSTGRES_DB=${database}`, '-e', 'POSTGRES_USER=app',
    '-e', `POSTGRES_PASSWORD=${password}`, 'postgres:16-alpine']);
  try {
    let ready = false;
    for (let attempt = 0; attempt < 60; attempt++) {
      verifyContainer();
      // The image starts a socket-only server during initdb, then restarts PostgreSQL.
      // Wait for the final TCP listener before loading the fixture.
      const probe = spawnSync('docker', ['exec', name, 'pg_isready', '-h', '127.0.0.1', '-U', 'app', '-d', database],
        { windowsHide: true, stdio: 'ignore' });
      if (probe.status === 0) { ready = true; break; }
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    assert.ok(ready, 'Synthetic checkout PostgreSQL did not become ready');
    const sql = await readFile(new URL('./checkout-browser-fixture.sql', import.meta.url), 'utf8');
    docker(['exec', '-i', name, 'psql', '-X', '-v', 'ON_ERROR_STOP=1', '-U', 'app', '-d', database],
      `${sql}\nALTER DATABASE ${database} SET bms.browser_disposable = '${database}';\n`);
    const client = new Client({ host: '127.0.0.1', port, database, user: 'app', password, ssl: false });
    await client.connect();
    try {
      const { rows } = await client.query(`SELECT current_database() AS db,
        current_setting('bms.browser_disposable', true) AS marker,
        (SELECT COUNT(*)::int FROM bms_tenants) AS tenants,
        (SELECT COUNT(*)::int FROM bms_orders) AS orders,
        (SELECT COUNT(*)::int FROM bms_payments) AS payments`);
      assert.deepEqual(rows[0], { db: database, marker: database, tenants: 2, orders: 1, payments: 0 });
    } finally { await client.end(); }
    console.log('Synthetic checkout fixture verified: Docker label, loopback port, DB marker, app role, no payments');
    return { env: { ...process.env, POSTGRES_HOST: '127.0.0.1', POSTGRES_PORT: String(port),
      POSTGRES_DB: database, POSTGRES_USER: 'app', POSTGRES_PASSWORD: password,
      BMS_CHECKOUT_SECRET: secret, JWT_SECRET: secret, REDIS_URL: 'redis://127.0.0.1:1',
      NEXT_PUBLIC_BASE_URL: 'http://localhost:3218' } };
  } catch (error) {
    await stopCheckoutFixture();
    throw error;
  }
}

export async function stopCheckoutFixture() {
  if (!inspect()) return;
  verifyContainer();
  docker(['stop', name]);
}
