import React from 'react';
import { Alert } from 'react-native';
import Renderer, { act } from 'react-test-renderer';
import * as Keychain from 'react-native-keychain';
import { useLazyQuery } from '@apollo/client';
import { UnfinishedSaleWatcher } from '../src/components/UnfinishedSaleWatcher';
import { forgetUnfinishedSale, loadUnfinishedSale, rememberUnfinishedSale } from '../src/lib/unfinishedSale';

const mockStore = new Map<string, string>();
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { AFTER_FIRST_UNLOCK: 'AfterFirstUnlock' },
  getGenericPassword: jest.fn(async ({ service }) => mockStore.has(service) ? { password: mockStore.get(service) } : false),
  setGenericPassword: jest.fn(async (_user, body, { service }) => { mockStore.set(service, body); return true; }),
  resetGenericPassword: jest.fn(async ({ service }) => mockStore.delete(service)),
}));
jest.mock('@apollo/client', () => ({ useLazyQuery: jest.fn() }));
jest.mock('../src/graphql/generated', () => ({ MobilePosSaleRecoveryDocument: {} }));
const mockSession = { deviceId: 'device-1', credentials: { cashierUserId: 'cashier-1', pin: '4821' } };
jest.mock('../src/state/SessionContext', () => ({ useSession: () => ({ session: mockSession }) }));
const mockTarget = { serverUrl: 'https://shop.example.com', token: 'FAKE' };
jest.mock('../src/state/DeviceContext', () => ({ useDevice: () => ({ target: mockTarget }) }));

const sale = { serverUrl: 'https://shop.example.com', deviceId: 'device-1', key: 'sale-1', total: 125, sentAt: '2026-12-23T03:00:00.000Z' };
const recover = jest.fn();
let alert: jest.SpyInstance;
beforeEach(() => {
  mockStore.clear();
  recover.mockReset();
  (useLazyQuery as jest.Mock).mockReturnValue([recover]);
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => alert.mockRestore());

async function open() {
  let tree!: Renderer.ReactTestRenderer;
  await act(async () => { tree = Renderer.create(<UnfinishedSaleWatcher />); });
  await act(async () => { tree.update(<UnfinishedSaleWatcher />); });
  return () => act(async () => tree.unmount());
}
const press = (text: string) => act(async () => {
  alert.mock.calls.at(-1)![2].find((button: { text: string }) => button.text === text).onPress();
});

test('nothing is asked or shown when no bill was left behind, or it belongs to another register', async () => {
  let close = await open();
  await close();
  await rememberUnfinishedSale({ ...sale, deviceId: 'device-2' });
  close = await open();
  expect(recover).not.toHaveBeenCalled();
  expect(alert).not.toHaveBeenCalled();
  expect(await loadUnfinishedSale()).not.toBeNull();
  await close();
});

test('a saved bill is reported once with its number and then forgotten', async () => {
  await rememberUnfinishedSale(sale);
  recover.mockResolvedValue({ data: { bmsPosSaleRecovery: { status: 'SOLD', receiptNo: 'R-77' } } });
  const close = await open();
  expect(recover).toHaveBeenCalledTimes(1);
  expect(recover.mock.calls[0][0].variables.input).toEqual({ cashierUserId: 'cashier-1', pin: '4821', idempotencyKey: 'sale-1' });
  expect(alert).toHaveBeenCalledTimes(1);
  expect(alert.mock.calls[0][1]).toContain('R-77');
  expect(await loadUnfinishedSale()).toBeNull();
  await close();
});

test('an unsaved bill stays until the cashier acknowledges it, and an unanswered check keeps it', async () => {
  await rememberUnfinishedSale(sale);
  recover.mockRejectedValueOnce(new Error('Network request failed'))
    .mockResolvedValue({ data: { bmsPosSaleRecovery: { status: 'EMPTY' } } });
  const close = await open();
  expect(alert.mock.calls[0][1]).toContain('125.00');
  expect(await loadUnfinishedSale()).not.toBeNull();
  await press('ตรวจอีกครั้ง');
  expect(recover).toHaveBeenCalledTimes(2);
  expect(await loadUnfinishedSale()).not.toBeNull();
  await press('รับทราบ');
  expect(await loadUnfinishedSale()).toBeNull();
  await close();
});

test('the note holds no PIN or token, and a late answer never removes a newer bill', async () => {
  await rememberUnfinishedSale({ ...sale, key: 'sale-2' });
  await forgetUnfinishedSale('sale-1');
  expect((await loadUnfinishedSale())?.key).toBe('sale-2');
  expect(Object.keys(JSON.parse((Keychain.setGenericPassword as jest.Mock).mock.calls.at(-1)![1])).sort())
    .toEqual(['deviceId', 'key', 'sentAt', 'serverUrl', 'total']);
});
