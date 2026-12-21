import {
  connectionLabel,
  isShopServerTarget,
} from '../src/components/OfflineStatusBanner';

const PIN = `sha256/${'Q'.repeat(43)}=`;
const idle = { offline: false, checking: false, degraded: false };

test('a register on a shop server names that server instead of the internet', () => {
  const shop = isShopServerTarget({ serverUrl: 'https://192.168.1.20:8443', caPin: PIN });
  expect(shop).toBe(true);
  expect(connectionLabel({ ...idle, offline: true }, shop)).toBe('ยังเชื่อมต่อเซิร์ฟเวอร์ในร้านไม่ได้');
  expect(connectionLabel(idle, shop)).toBe('เชื่อมต่อเซิร์ฟเวอร์ในร้านแล้ว');
  expect(connectionLabel({ ...idle, checking: true }, shop)).toBe('กำลังตรวจการเชื่อมต่อ');
  expect(connectionLabel({ ...idle, degraded: true }, shop)).toBe('ข้อมูลสดขัดข้อง');
});

test('a Cloud register keeps the online/offline wording', () => {
  const cloud = isShopServerTarget({ serverUrl: 'https://bms.example.com', caPin: null });
  expect(cloud).toBe(false);
  expect(connectionLabel({ ...idle, offline: true }, cloud)).toBe('ออฟไลน์');
  expect(connectionLabel(idle, cloud)).toBe('ออนไลน์');
});

test('only a pinned or private-network server counts as a shop server', () => {
  expect(isShopServerTarget(null)).toBe(false);
  expect(isShopServerTarget({ serverUrl: 'https://10.0.0.5' })).toBe(true);
  expect(isShopServerTarget({ serverUrl: 'https://8.8.8.8' })).toBe(false);
  expect(isShopServerTarget({ serverUrl: 'https://172.32.0.1' })).toBe(false);
});
