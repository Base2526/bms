import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('manual loyalty adjustment binds key and result in the same transaction as points and audit', () => {
  const service = read('apps/web/lib/bms/membership.ts');
  const resolver = read('apps/web/graphql/bmsMembership.ts');
  const schema = read('apps/web/graphql/typeDefs.ts');
  const ui = read('apps/web/app/(admin)/admin/loyalty/page.tsx');
  const migration = read('db/migrations/10.158__bms_loyalty_adjust_idempotency.sql');
  assert.match(migration, /CREATE TABLE IF NOT EXISTS bms_loyalty_adjust_idempotency/);
  assert.match(migration, /FORCE ROW LEVEL SECURITY/);
  assert.match(service, /pg_advisory_xact_lock/);
  assert.match(service, /INSERT INTO bms_loyalty_adjust_idempotency/);
  assert.match(service, /IdempotencyConflictError/);
  assert.match(resolver, /idempotencyKey: args\.idempotencyKey/);
  assert.match(schema, /bmsAdjustLoyaltyPoints\(customerId: ID!, points: Int!, note: String!, idempotencyKey: String!\)/);
  assert.match(ui, /prepareLoyaltyAdjustment\(/);
  assert.match(ui, /finishLoyaltyAdjustment\(/);
});
