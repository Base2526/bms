import * as Keychain from 'react-native-keychain';
import { clearPendingSaleAction, loadPendingSaleAction, pendingSaleActionScope,
  savePendingSaleAction, type PendingSaleAction } from '../src/lib/pendingSaleAction';

const mockStore = new Map<string, string>();
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'device-only' },
  getGenericPassword: jest.fn(async ({ service }) =>
    mockStore.has(service) ? { password: mockStore.get(service) } : false),
  setGenericPassword: jest.fn(async (_user, password, { service }) => {
    mockStore.set(service, password); return true;
  }),
  resetGenericPassword: jest.fn(async ({ service }) => {
    mockStore.delete(service); return true;
  }),
}));
const action: PendingSaleAction = {
  orderId: 'FAKE-order', branchId: 'FAKE-branch', cashierUserId: 'FAKE-cashier',
  action: 'RETURN', idempotencyKey: 'FAKE-key',
  request: { mode: 'PARTIAL', note: '[OTHER] FAKE reason', preferredRefundMethod: 'CASH',
    lines: [{ orderItemId: '1', packQty: 1 }] },
};
beforeEach(() => { mockStore.clear(); jest.clearAllMocks(); });

test('a process restart can recover the same request but never a PIN or device token', async () => {
  const scope = pendingSaleActionScope('https://fake.example/', 'FAKE-device');
  await expect(savePendingSaleAction(scope, { ...action, pin: 'SECRET' } as any)).rejects.toThrow();
  await savePendingSaleAction(scope, action);
  expect(await loadPendingSaleAction(scope)).toEqual(action);
  expect([...mockStore.values()].join()).not.toMatch(/SECRET|pin|token/i);
  expect(await loadPendingSaleAction(pendingSaleActionScope('https://other.example', 'FAKE-device'))).toBeNull();
});

test('two concurrent requests cannot replace an uncertain result', async () => {
  const results = await Promise.allSettled([
    savePendingSaleAction('scope', action),
    savePendingSaleAction('scope', { ...action, idempotencyKey: 'FAKE-other' }),
  ]);
  expect(results.map(result => result.status)).toEqual(['fulfilled', 'rejected']);
  await expect(clearPendingSaleAction('scope', 'FAKE-other')).rejects.toThrow();
  expect(await loadPendingSaleAction('scope')).toEqual(action);
  await clearPendingSaleAction('scope', 'FAKE-key');
  expect(await loadPendingSaleAction('scope')).toBeNull();
});

test('corrupt or unavailable secure storage blocks a new money action', async () => {
  mockStore.set('scope', '{');
  await expect(loadPendingSaleAction('scope')).rejects.toThrow();
  await expect(savePendingSaleAction('scope', action)).rejects.toThrow();
  expect(mockStore.get('scope')).toBe('{');
  jest.mocked(Keychain.getGenericPassword).mockRejectedValueOnce(new Error('locked'));
  await expect(loadPendingSaleAction('scope')).rejects.toThrow('locked');
});

test('pending return preserves large line IDs and normalizes legacy safe numeric journals', async () => {
  const large = { ...action, request: { ...action.request,
    lines: [{ orderItemId: '9007199254740993', packQty: 1 }] } };
  await savePendingSaleAction('large', large);
  expect((await loadPendingSaleAction('large'))?.request.lines?.[0].orderItemId)
    .toBe('9007199254740993');
  mockStore.set('legacy', JSON.stringify({ ...action, request: { ...action.request,
    lines: [{ orderItemId: 42, packQty: 1 }] } }));
  expect((await loadPendingSaleAction('legacy'))?.request.lines?.[0].orderItemId).toBe('42');
  mockStore.set('rounded', JSON.stringify({ ...action, request: { ...action.request,
    lines: [{ orderItemId: 9007199254740993, packQty: 1 }] } }));
  await expect(loadPendingSaleAction('rounded')).rejects.toThrow();
});
