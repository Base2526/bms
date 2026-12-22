import { posText } from '../i18n/catalog';
import * as Keychain from 'react-native-keychain';
import type { PairingTarget } from './pairing';

// ที่เก็บ "เครื่องนี้เป็นของร้านไหน" — **iOS Keychain / Android Keystore ไม่ใช่ AsyncStorage**
//
// เหตุผลที่ต้องเป็น secure storage ไม่ใช่ที่เก็บธรรมดา:
//   • device token ไม่มีวันหมดอายุ (ตั้งใจ — เครื่องหน้าร้านเปิดค้างทั้งวัน ไม่มี session ของคน)
//     ผู้ถือ token อ่านข้อมูลที่เครื่องมีสิทธิ์ได้; การขาย/เปิดลิ้นชักยังต้องตรวจ PIN + permission ฝั่ง server
//   • ไอแพดพกออกนอกร้านได้ ต่างจากแท็บเล็ตติดผนังที่เว็บ POS ออกแบบไว้ตอนแรก
//   • AsyncStorage เขียนไฟล์ธรรมดาใน sandbox ของแอป — backup/เครื่อง jailbreak อ่านได้
//
// ⚠️ Keychain ของ iOS **อยู่ต่อหลังลบแอป** โดยดีไซน์ของ Apple — เราจึงลบทิ้งเองตอน "เลิกจับคู่"
// เท่านั้น ถ้าวันหนึ่งอยากให้ลบแอป = เลิกจับคู่ ต้องเพิ่ม first-run marker เอง (ยังไม่ได้ทำ)

const SERVICE = 'com.bms.pos.device';

// A Local POS Server's shop CA pin is stored in the same item as the token, after one space
// (`<token> <pin>`), so the two are always written and removed together. Neither a token
// (`pos_<base64url>`) nor a pin (`sha256/<base64>`) contains a space; an item from an older
// build holds the token alone.
const CA_PIN = /^sha256\/[A-Za-z0-9+/]{43}=$/;

// THIS_DEVICE_ONLY: the token never travels in an iCloud/iTunes backup to another device.
// Background reads after the first unlock keep working exactly as before. Loading never writes
// (DeviceContext relies on that), so an item saved by an older build keeps its class until the
// device is paired again.
const ACCESSIBLE = Keychain.ACCESSIBLE.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY;

/** ค่าที่อ่านไม่ได้ (Keychain ล้ม/ยังไม่ปลดล็อกเครื่อง) ต่างจาก "ยังไม่เคยจับคู่" — ผู้เรียกต้องแยกสองอย่างนี้ */
export type LoadResult =
  | { status: 'PAIRED'; target: PairingTarget }
  | { status: 'UNPAIRED' }
  | { status: 'UNAVAILABLE'; error: string };

export async function loadPairing(): Promise<LoadResult> {
  try {
    const creds = await Keychain.getGenericPassword({ service: SERVICE });
    if (!creds) return { status: 'UNPAIRED' };
    // username = serverUrl · password = token (Keychain เก็บได้แค่คู่นี้ ไม่ใช่ JSON ก้อนใหญ่)
    const serverUrl = creds.username ?? '';
    const [token = '', caPin, ...extra] = (creds.password ?? '').split(' ');
    if (!serverUrl || !token || extra.length > 0 || (caPin !== undefined && !CA_PIN.test(caPin))) {
      return { status: 'UNAVAILABLE', error: posText("พบข้อมูลจับคู่เดิมแต่ข้อมูลไม่ครบ กรุณาตรวจที่เก็บข้อมูลปลอดภัย ข้อมูลเดิมยังไม่ถูกลบ") };
    }
    return {
      status: 'PAIRED',
      target: caPin ? { serverUrl, token, caPin } : { serverUrl, token },
    };
  } catch (e: any) {
    return { status: 'UNAVAILABLE', error: String(e?.message ?? e) };
  }
}

export async function savePairing(target: PairingTarget): Promise<void> {
  if (/\s/.test(target.token) || (target.caPin && !CA_PIN.test(target.caPin)))
    throw new Error(posText("บันทึกข้อมูลจับคู่ลงที่เก็บข้อมูลปลอดภัยไม่สำเร็จ"));
  const stored = await Keychain.setGenericPassword(
    target.serverUrl,
    target.caPin ? `${target.token} ${target.caPin}` : target.token,
    {
      service: SERVICE,
      // หลังบูตต้องปลดล็อกเครื่องครั้งแรกก่อน จากนั้นอ่านได้แม้หน้าจอล็อกอีกครั้ง
      // หากเปิดก่อนปลดล็อก DeviceProvider จะลองอ่านซ้ำเมื่อแอปกลับมา foreground
      accessible: ACCESSIBLE,
    },
  );
  if (!stored)
    throw new Error(posText("บันทึกข้อมูลจับคู่ลงที่เก็บข้อมูลปลอดภัยไม่สำเร็จ"));
}

export async function clearPairing(): Promise<void> {
  const cleared = await Keychain.resetGenericPassword({ service: SERVICE });
  if (!cleared)
    throw new Error(posText("ลบข้อมูลจับคู่จากที่เก็บข้อมูลปลอดภัยไม่สำเร็จ"));
}
