import {
  buildPairingCodeQr,
  pairingPinFingerprint,
  parsePairingCodeQr,
  parsePairingQr,
} from '../../../packages/pos-client-core/src/pairingQr';
import {
  LAN_TRUST_UNSUPPORTED,
  parsePairingCodeInput,
  redeemPairingCode,
} from '../src/lib/pairingCode';

const code = `pcd_${'b'.repeat(32)}`;
const pin = `sha256/${'C'.repeat(43)}=`;
const token = `pos_${'t'.repeat(43)}`;

test('the one-time QR round trips with and without a shop-CA pin and never parses as a token QR', () => {
  const lan = buildPairingCodeQr({ serverUrl: 'https://192.168.1.10', code, caPin: pin })!;
  const cloud = buildPairingCodeQr({ serverUrl: 'https://shop.example.test', code, caPin: null })!;
  expect(lan).toContain('v=2');
  expect(parsePairingCodeQr(lan)).toEqual({ serverUrl: 'https://192.168.1.10', code, caPin: pin });
  expect(parsePairingCodeQr(cloud)).toEqual({ serverUrl: 'https://shop.example.test', code, caPin: null });
  expect(parsePairingQr(lan)).toBeNull();
  expect(buildPairingCodeQr({ serverUrl: 'http://192.168.1.10', code, caPin: null })).toBeNull();
  expect(buildPairingCodeQr({ serverUrl: 'https://127.0.0.1', code, caPin: null })).toBeNull();
  expect(buildPairingCodeQr({ serverUrl: 'https://192.168.1.10', code: 'pcd_short', caPin: null })).toBeNull();
  expect(buildPairingCodeQr({ serverUrl: 'https://192.168.1.10', code, caPin: 'sha256/x' })).toBeNull();
  expect(parsePairingCodeQr(`${lan}&t=${token}`)).toBeNull();
  expect(parsePairingCodeQr(lan.replace('v=2', 'v=3'))).toBeNull();
  expect(pairingPinFingerprint(pin)).toBe('CCCC CCCC CCCC');
  expect(pairingPinFingerprint('nope')).toBe('');
});

test('a typed code needs an HTTPS server; QR text carries its own; other input is not a code', () => {
  expect(parsePairingCodeInput(code, 'shop.example.test')).toEqual({
    ok: true,
    target: { serverUrl: 'https://shop.example.test', code, caPin: null },
  });
  expect(parsePairingCodeInput(code, '')?.ok).toBe(false);
  expect(parsePairingCodeInput(code, 'http://localhost:3000')?.ok).toBe(false);
  const qr = buildPairingCodeQr({ serverUrl: 'https://192.168.1.10', code, caPin: pin })!;
  expect(parsePairingCodeInput(qr, 'ignored.example.test')).toEqual({
    ok: true,
    target: { serverUrl: 'https://192.168.1.10', code, caPin: pin },
  });
  expect(parsePairingCodeInput(`${qr}&x=1`, '')).toEqual({ ok: false, error: expect.any(String) });
  expect(parsePairingCodeInput(token, 'shop.example.test')).toBeNull();
  expect(parsePairingCodeInput(`bmspos://pair?t=${token}`, '')).toBeNull();
});

function response(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

test('redeem posts only the code, returns only a device token, and refuses a pinned LAN QR without a request', async () => {
  const calls: Array<[string, RequestInit | undefined]> = [];
  const ok = jest.fn(async (url: string, init?: RequestInit) => {
    calls.push([url, init]);
    return response(200, { token, device: { id: 'device-1' } });
  });
  await expect(
    redeemPairingCode({ serverUrl: 'https://shop.example.test', code, caPin: null }, ok as unknown as typeof fetch),
  ).resolves.toEqual({ token, deviceId: 'device-1' });
  expect(calls[0][0]).toBe('https://shop.example.test/api/bms/pos-pairing/redeem');
  expect(calls[0][0]).not.toContain(code);
  expect(calls[0][1]?.method).toBe('POST');
  expect(calls[0][1]?.body).toBe(JSON.stringify({ code }));

  const never = jest.fn();
  await expect(
    redeemPairingCode({ serverUrl: 'https://192.168.1.10', code, caPin: pin }, never as unknown as typeof fetch),
  ).rejects.toThrow(LAN_TRUST_UNSUPPORTED());
  expect(never).not.toHaveBeenCalled();

  const target = { serverUrl: 'https://shop.example.test', code, caPin: null };
  for (const [status, body] of [[400, { error: 'PAIRING_CODE_INVALID' }], [404, {}], [429, {}], [503, {}], [200, { token: 'pos_short', device: { id: 'd' } }]] as const) {
    const error = await redeemPairingCode(target, (async () => response(status, body)) as unknown as typeof fetch)
      .then(() => null, (e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error!.message).not.toContain(code);
  }
  const offline = await redeemPairingCode(target, (async () => { throw new TypeError('Network request failed'); }) as unknown as typeof fetch)
    .then(() => null, (e: Error) => e);
  expect(offline?.message).not.toContain(code);
});
