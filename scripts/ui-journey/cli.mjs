#!/usr/bin/env node
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { cp, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateJourney } from './schema.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const [command, source, ...rest] = process.argv.slice(2);
const option = name => {
  const index = rest.indexOf(name);
  return index < 0 ? null : rest[index + 1];
};

function usage() {
  throw new Error('Use: ui-journey <validate spec.json | build spec.json --output DIRECTORY | preview DIRECTORY [--port PORT]>');
}

if (!['validate', 'build', 'preview'].includes(command) || !source) usage();

if (command === 'preview') {
  const directory = path.resolve(source);
  const directoryReal = await realpath(directory);
  const port = Number(option('--port') ?? 43192);
  assert.ok(Number.isInteger(port) && port > 1024 && port < 65536, 'invalid port');
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.txt': 'text/plain; charset=utf-8' };
  createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      const pathname = decodeURIComponent(url.pathname);
      assert.ok(!pathname.includes('\\') && !pathname.split('/').includes('..'), 'invalid path');
      const file = path.join(directory, pathname === '/' ? 'index.html' : pathname.slice(1));
      const resolved = path.resolve(file);
      assert.ok(resolved.startsWith(directory + path.sep), 'path escapes review');
      const fileReal = await realpath(resolved);
      assert.ok(fileReal.startsWith(directoryReal + path.sep), 'symlink escapes review');
      const bytes = await readFile(fileReal);
      response.writeHead(200, { 'Content-Type': types[path.extname(file)] ?? 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; font-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" });
      response.end(bytes);
    } catch {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Not found');
    }
  }).listen(port, '127.0.0.1', () => console.log(`UI Journey Review: http://127.0.0.1:${port}/`));
} else {
  const specPath = path.resolve(source);
  const base = path.dirname(specPath);
  const journey = JSON.parse(await readFile(specPath, 'utf8'));
  await validateJourney(journey, base);
  if (command === 'validate') {
    console.log(`Valid journey: ${journey.flowId} (${journey.nodes.length} nodes)`);
  } else {
    const destination = option('--output');
    if (!destination) usage();
    const output = path.resolve(destination);
    assert.ok(output !== base && !base.startsWith(output + path.sep), 'output cannot contain source');
    const existing = await readdir(output).catch(error => error.code === 'ENOENT' ? [] : Promise.reject(error));
    assert.equal(existing.length, 0, 'output directory must be empty');
    await mkdir(output, { recursive: true });
    const references = new Set([
      ...journey.nodes.map(node => node.image?.path).filter(Boolean),
      ...journey.nodes.flatMap(node => node.evidence.map(item => item.path)),
    ]);
    const baseReal = await realpath(base);
    for (const relative of references) {
      const target = path.join(output, ...relative.split('/'));
      await mkdir(path.dirname(target), { recursive: true });
      const sourceReal = await realpath(path.join(base, ...relative.split('/')));
      assert.ok(sourceReal.startsWith(baseReal + path.sep), `asset escapes review: ${relative}`);
      await writeFile(target, await readFile(sourceReal), { flag: 'wx' });
    }
    await Promise.all([
      cp(path.join(root, 'viewer.js'), path.join(output, 'viewer.js')),
      cp(path.join(root, 'viewer.css'), path.join(output, 'viewer.css')),
      writeFile(path.join(output, 'journey.json'), JSON.stringify(journey, null, 2) + '\n'),
      writeFile(path.join(output, 'index.html'), '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>UI Journey Review</title><link rel="stylesheet" href="viewer.css"></head><body><main id="app"></main><script type="module" src="viewer.js"></script></body></html>\n'),
    ]);
    console.log(`Built ${journey.flowId}: ${output}`);
  }
}
