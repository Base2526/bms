import React from 'react';
import { Text } from 'react-native';
import ReactTestRenderer, { act } from 'react-test-renderer';
import * as Keychain from 'react-native-keychain';

jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { AFTER_FIRST_UNLOCK: 'AfterFirstUnlock' },
  getGenericPassword: jest.fn(), setGenericPassword: jest.fn(), resetGenericPassword: jest.fn(),
}));

const first = { serverUrl: 'https://shop.example.test', token: `pos_${'a'.repeat(43)}` };
const second = { serverUrl: 'https://other.example.test', token: `pos_${'b'.repeat(43)}` };
let disk: Map<string, { username: string; password: string }>;
let writes: string[];

beforeEach(() => {
  jest.clearAllMocks();
  disk = new Map();
  writes = [];
  jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
  jest.mocked(Keychain.getGenericPassword).mockImplementation(async options =>
    (disk.get(String(options?.service)) as never) ?? false);
  jest.mocked(Keychain.setGenericPassword).mockImplementation(async (username, password, options) => {
    writes.push(String(options?.service));
    disk.set(String(options?.service), { username, password });
    return true as never;
  });
  jest.mocked(Keychain.resetGenericPassword).mockImplementation(async options => {
    disk.delete(String(options?.service));
    return true;
  });
});
afterEach(() => { jest.restoreAllMocks(); });

/** A new app start: module state is gone, secure storage is not. */
function start() {
  let crash!: typeof import('../src/lib/crashReport');
  let support!: typeof import('../src/lib/supportDiagnostics');
  jest.isolateModules(() => {
    support = require('../src/lib/supportDiagnostics');
    crash = require('../src/lib/crashReport');
  });
  const previous = jest.fn();
  let handler: (error: unknown, isFatal?: boolean) => void = previous;
  crash.installCrashHandler({ getGlobalHandler: () => previous, setGlobalHandler: next => { handler = next; } });
  return { crash, support, previous, raise: (error: unknown, fatal: boolean) => handler(error, fatal) };
}
const settle = () => new Promise<void>(resolve => setImmediate(() => resolve()));
const privateError = () => {
  const error = new TypeError('customer 0812345678 PIN 1234');
  error.stack = `TypeError: ${error.message}\n    at pay (index.android.bundle:1:98765)`;
  return error;
};

test('a fatal error is written before the original handler ends the app, and sent at the next start', async () => {
  const app = start();
  await settle();
  app.crash.setCrashTarget(first);
  const error = privateError();
  app.raise(error, true);
  expect(app.previous).not.toHaveBeenCalled();
  await settle();
  expect(app.previous).toHaveBeenCalledTimes(1);
  expect(app.previous).toHaveBeenCalledWith(error, true);
  expect(writes).toEqual(['com.bms.pos.crash']);
  const saved = JSON.stringify([...disk.values()]);
  expect(saved).toContain('index.android.bundle:1:98765');
  expect(saved).not.toMatch(/0812345678|1234"|PIN|pos_a/);

  // The next start uses another pairing: the crash stays with the shop it happened in.
  const next = start();
  await next.support.getPosDiagnosticSummary(first);
  expect((await next.support.getPosDiagnosticSummary(first)).last?.context.errorCode).toBe('POS_APP_CRASHED');
  expect((await next.support.getPosDiagnosticSummary(second)).pending).toBe(0);
  expect(disk.has('com.bms.pos.crash')).toBe(false);
});

test('the original handler runs once even when secure storage never answers', async () => {
  const app = start();
  await settle();
  app.crash.setCrashTarget(first);
  jest.mocked(Keychain.setGenericPassword).mockReturnValue(new Promise(() => {}) as never);
  jest.useFakeTimers();
  try {
    app.raise(new Error('x'), true);
    jest.advanceTimersByTime(499);
    expect(app.previous).not.toHaveBeenCalled();
    jest.advanceTimersByTime(5_000);
    expect(app.previous).toHaveBeenCalledTimes(1);
  } finally { jest.useRealTimers(); }
});

test('a non-fatal error goes on at once and a repeat is one event', async () => {
  const app = start();
  app.crash.setCrashTarget(first);
  const error = privateError();
  app.raise(error, false);
  app.raise(error, false);
  expect(app.previous).toHaveBeenCalledTimes(2);
  const summary = await app.support.getPosDiagnosticSummary(first);
  expect(summary.pending).toBe(1);
  expect(summary.last).toMatchObject({ action: 'pos.script.error', context: { errorCode: 'POS_SCRIPT_ERROR', errorName: 'TypeError' } });
});

test('a long outage does not push out a crash or a sale with an unknown result', async () => {
  const { support } = start();
  const network = () => support.recordPosDiagnosticEvent(first, { category: 'pos', action: 'health.failed',
    status: 'error', context: { errorCode: 'POS_NETWORK' } });
  network();
  support.recordPosDiagnosticEvent(first, { category: 'pos', action: 'network.MobilePosSale', status: 'error',
    context: { errorCode: 'POS_TIMEOUT', outcome: 'unknown' } });
  support.recordPosDiagnosticEvent(first, { category: 'pos', action: 'pos.screen.crash', status: 'error',
    context: { errorCode: 'POS_SCREEN_CRASHED' } });
  for (let index = 0; index < 40; index += 1) network();
  const summary = await support.getPosDiagnosticSummary(first);
  const saved = await support.exportPosDiagnostics();
  expect(saved).toContain('network.MobilePosSale');
  expect(saved).toContain('POS_SCREEN_CRASHED');
  expect(summary.gaps.reduce((sum, item) => sum + item.count, 0)).toBe(18);
  // Measured for the ledger: a full queue is far below what one Keychain item can hold.
  expect(disk.get('com.bms.pos.diagnostics')!.password.length).toBeLessThan(16_000);
});

test('a failed screen shows the payment warning, sells nothing and clears no saved sale', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  const { AppErrorBoundary } = require('../src/components/AppErrorBoundary');
  let broken = true;
  const Screen = () => { if (broken) throw privateError(); return <Text>sell</Text>; };
  let tree!: ReactTestRenderer.ReactTestRenderer;
  await act(async () => { tree = ReactTestRenderer.create(<AppErrorBoundary><Screen /></AppErrorBoundary>); });
  expect(JSON.stringify(tree.toJSON())).toContain('ห้ามรับเงินซ้ำ');
  expect(JSON.stringify(tree.toJSON())).not.toContain('0812345678');
  expect(Keychain.resetGenericPassword).not.toHaveBeenCalled();
  broken = false;
  await act(async () => { tree.root.findByProps({ accessibilityRole: 'button' }).props.onPress(); });
  expect(JSON.stringify(tree.toJSON())).toContain('sell');
  await act(async () => tree.unmount());
});
