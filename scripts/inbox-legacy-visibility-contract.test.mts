import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('generic file GET treats legacy Inbox filenames as private even if the row says public', () => {
  const route = read('apps/web/app/api/files/[id]/route.ts');
  assert.match(route, /sensitiveStoredName = isInboxStoredFilename\(row\.filename\) \|\| isPaymentSlipStoredFilename\(row\.filename\)/);
  assert.match(route, /String\(row\.visibility \?\? "private"\) !== "public" \|\| sensitiveStoredName/);
  assert.match(route, /"public" && !sensitiveStoredName/);
  assert.match(route, /authorizeAdminRoute\("inbox\.view"\)/);
  assert.match(route, /canAccessInboxConversation/);
});

test('data fix only reclassifies identified Inbox files and can be rerun', () => {
  const migration = read('db/migrations/10.159__private_legacy_inbox_files.sql');
  assert.match(migration, /visibility IS DISTINCT FROM 'private'/);
  assert.match(migration, /filename ~ '\^\(\[0-9\]\+-\)\?/);
  assert.doesNotMatch(migration, /UPDATE files SET visibility = 'public'/);
});
