#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { sourceRevision } from '../testing/source-revision.mjs';

const [filter, flag, outputArg] = process.argv.slice(2);
if (!filter || flag !== '--output' || !outputArg) throw new Error('Use: run-check TEST_NAME --output RESULT.json');
assert.match(filter, /^[a-z0-9][a-z0-9-]{2,100}$/i, 'unsafe test filter');
const root = path.resolve(import.meta.dirname, '../..');
const revision = sourceRevision(root);
const startedAt = new Date().toISOString();
const run = spawnSync(process.execPath, [path.join(root, 'scripts', 'run-contract-tests.mjs'), 'pure', filter], {
  cwd: root, encoding: 'utf8', timeout: 120_000, maxBuffer: 16 * 1024 * 1024,
});
const unchanged = sourceRevision(root) === revision;
const result = {
  kind: 'bms-pure-contract', filter, sourceRevision: revision, startedAt,
  finishedAt: new Date().toISOString(), exitCode: unchanged ? (run.status ?? 1) : 1,
  signal: run.signal ?? null,
  output: (run.stdout ?? '') + (run.stderr ?? '') + (unchanged ? '' : '\nWorktree changed during contract run\n'),
};
const output = path.resolve(outputArg);
await mkdir(path.dirname(output), { recursive: true });
await writeFile(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
console.log(`${filter}: exit ${result.exitCode} → ${output}`);
if (result.exitCode !== 0) process.exitCode = 1;
