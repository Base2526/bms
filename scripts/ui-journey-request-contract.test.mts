import assert from 'node:assert/strict';
import test from 'node:test';
import { isUiJourneySameOrigin, readUiJourneyJson } from '../apps/web/lib/bms/uiJourneyRequest.ts';

test('review writes require matching origin and bounded JSON, including without Content-Length', async () => {
  const target = 'https://bms.example/api/admin/ui-journeys';
  const headers = { origin: 'https://bms.example', host: 'bms.example', 'content-type': 'application/json' };
  assert.equal(isUiJourneySameOrigin(new Request(target, { method: 'POST', headers, body: '{}' })), true);
  assert.equal(isUiJourneySameOrigin(new Request(target, { method: 'POST', headers: { ...headers, origin: 'https://evil.example' }, body: '{}' })), false);
  assert.equal(isUiJourneySameOrigin(new Request(target, { method: 'POST', headers: { host: 'bms.example', 'content-type': 'application/json' }, body: '{}' })), false);
  const body = new ReadableStream<Uint8Array>({ start(controller) {
    controller.enqueue(new TextEncoder().encode('{"confirm":'));
    controller.enqueue(new TextEncoder().encode('true}'));
    controller.close();
  } });
  const request = new Request(target, { method: 'POST', headers, body, duplex: 'half' } as RequestInit);
  assert.deepEqual(await readUiJourneyJson(request, 20), { confirm: true });
  await assert.rejects(readUiJourneyJson(new Request(target, { method: 'POST', headers, body: 'x'.repeat(30) }), 20), /too large/);
  await assert.rejects(readUiJourneyJson(new Request(target, { method: 'POST', headers: { ...headers, 'content-type': 'text/plain' }, body: '{}' }), 20), /content type/);
});
