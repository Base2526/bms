import * as Keychain from 'react-native-keychain';

// One bill sent for payment by QR, card or transfer whose answer has not arrived. Cash bills have
// their own queue (offlineSales.ts). Holds the sale's key and total only: no PIN, token or items.
const SERVICE = 'com.bms.pos.unfinished-sale';
const USERNAME = 'unfinished-sale';

export type UnfinishedSale = {
  serverUrl: string;
  deviceId: string;
  key: string;
  total: number;
  sentAt: string;
};

export async function rememberUnfinishedSale(sale: UnfinishedSale): Promise<void> {
  await Keychain.setGenericPassword(USERNAME, JSON.stringify(sale), {
    service: SERVICE,
    accessible: Keychain.ACCESSIBLE.AFTER_FIRST_UNLOCK,
  });
}

export async function loadUnfinishedSale(): Promise<UnfinishedSale | null> {
  const saved = await Keychain.getGenericPassword({ service: SERVICE });
  if (!saved) return null;
  try {
    const sale = JSON.parse(saved.password) as UnfinishedSale;
    return [sale.serverUrl, sale.deviceId, sale.key, sale.sentAt].every(
      value => typeof value === 'string' && value,
    ) && Number.isFinite(sale.total)
      ? sale
      : null;
  } catch {
    return null;
  }
}

/** Clears only the named sale, so a late answer never removes a newer bill. */
export async function forgetUnfinishedSale(key: string): Promise<void> {
  if ((await loadUnfinishedSale())?.key === key)
    await Keychain.resetGenericPassword({ service: SERVICE });
}
