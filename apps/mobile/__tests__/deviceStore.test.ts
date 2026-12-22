import * as Keychain from 'react-native-keychain';
import { clearPairing, loadPairing, savePairing } from '../src/lib/deviceStore';

jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: {
    AFTER_FIRST_UNLOCK: 'AfterFirstUnlock',
    AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'AccessibleAfterFirstUnlockThisDeviceOnly',
  },
  getGenericPassword: jest.fn(),
  setGenericPassword: jest.fn(),
  resetGenericPassword: jest.fn(),
}));

const target = {
  serverUrl: 'https://shop.example.com',
  token: `pos_${'a'.repeat(32)}`,
};

describe('device secure pairing store', () => {
  beforeEach(() => jest.clearAllMocks());

  test('restores the same version-independent service and token after a new launch', async () => {
    (Keychain.getGenericPassword as jest.Mock).mockResolvedValue({ username: target.serverUrl, password: target.token });
    await expect(loadPairing()).resolves.toEqual({ status: 'PAIRED', target });
    await expect(loadPairing()).resolves.toEqual({ status: 'PAIRED', target });
    expect(Keychain.getGenericPassword).toHaveBeenLastCalledWith({ service: 'com.bms.pos.device' });
    expect(Keychain.setGenericPassword).not.toHaveBeenCalled();
    expect(Keychain.resetGenericPassword).not.toHaveBeenCalled();
  });

  test('distinguishes absent credentials from locked/corrupt credentials without deleting either', async () => {
    (Keychain.getGenericPassword as jest.Mock).mockResolvedValueOnce(false);
    await expect(loadPairing()).resolves.toEqual({ status: 'UNPAIRED' });
    (Keychain.getGenericPassword as jest.Mock).mockRejectedValueOnce(new Error('Locked'));
    await expect(loadPairing()).resolves.toMatchObject({ status: 'UNAVAILABLE' });
    (Keychain.getGenericPassword as jest.Mock).mockResolvedValueOnce({ username: target.serverUrl, password: '' });
    await expect(loadPairing()).resolves.toMatchObject({ status: 'UNAVAILABLE' });
    expect(Keychain.resetGenericPassword).not.toHaveBeenCalled();
    expect(Keychain.setGenericPassword).not.toHaveBeenCalled();
  });

  test('keeps the device token out of backups (THIS_DEVICE_ONLY) and never writes on load', async () => {
    (Keychain.setGenericPassword as jest.Mock).mockResolvedValue(true);
    await savePairing(target);
    expect(Keychain.setGenericPassword).toHaveBeenLastCalledWith(target.serverUrl, target.token, {
      service: 'com.bms.pos.device',
      accessible: 'AccessibleAfterFirstUnlockThisDeviceOnly',
    });
    (Keychain.setGenericPassword as jest.Mock).mockClear();
    (Keychain.getGenericPassword as jest.Mock).mockResolvedValue({ username: target.serverUrl, password: target.token });
    await loadPairing();
    expect(Keychain.setGenericPassword).not.toHaveBeenCalled();
  });

  test('does not report pairing success when secure storage declines the write', async () => {
    (Keychain.setGenericPassword as jest.Mock).mockResolvedValue(false);

    await expect(savePairing(target)).rejects.toThrow(
      'บันทึกข้อมูลจับคู่ลงที่เก็บข้อมูลปลอดภัยไม่สำเร็จ',
    );
  });

  test("stores a LAN server's shop CA pin with its token in one item and refuses a malformed one", async () => {
    const lan = { serverUrl: 'https://192.168.1.10', token: `pos_${'b'.repeat(43)}`, caPin: `sha256/${'D'.repeat(43)}=` };
    (Keychain.setGenericPassword as jest.Mock).mockResolvedValue(true);
    await savePairing(lan);
    expect(Keychain.setGenericPassword).toHaveBeenCalledTimes(1);
    expect(Keychain.setGenericPassword).toHaveBeenLastCalledWith(lan.serverUrl, `${lan.token} ${lan.caPin}`, {
      service: 'com.bms.pos.device',
      accessible: 'AccessibleAfterFirstUnlockThisDeviceOnly',
    });
    (Keychain.getGenericPassword as jest.Mock).mockResolvedValueOnce({ username: lan.serverUrl, password: `${lan.token} ${lan.caPin}` });
    await expect(loadPairing()).resolves.toEqual({ status: 'PAIRED', target: lan });
    for (const password of [`${lan.token} sha256/short=`, `${lan.token} ${lan.caPin} extra`, ` ${lan.caPin}`]) {
      (Keychain.getGenericPassword as jest.Mock).mockResolvedValueOnce({ username: lan.serverUrl, password });
      await expect(loadPairing()).resolves.toMatchObject({ status: 'UNAVAILABLE' });
    }
    (Keychain.setGenericPassword as jest.Mock).mockClear();
    await expect(savePairing({ ...lan, caPin: 'sha256/short=' })).rejects.toThrow();
    expect(Keychain.setGenericPassword).not.toHaveBeenCalled();
  });

  test('does not report unpair success when secure storage declines removal', async () => {
    (Keychain.resetGenericPassword as jest.Mock).mockResolvedValue(false);

    await expect(clearPairing()).rejects.toThrow(
      'ลบข้อมูลจับคู่จากที่เก็บข้อมูลปลอดภัยไม่สำเร็จ',
    );
  });
});
