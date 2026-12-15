import * as Keychain from 'react-native-keychain';
import { posText } from '../i18n/catalog';

export type PendingSaleAction = {
  orderId: string;
  branchId: string;
  cashierUserId: string;
  action: 'RETURN' | 'RETURN_FULL' | 'EXCHANGE' | 'VOID';
  idempotencyKey: string;
  request: {
    mode?: 'FULL' | 'PARTIAL';
    note?: string;
    reason?: string;
    preferredRefundMethod?: string | null;
    approvalUserId?: string | null;
    approverUserId?: string;
    lines?: Array<{ orderItemId: string; packQty: number }>;
  };
};

/** One unresolved money/stock action per paired register. No PIN or device token is stored. */
export function pendingSaleActionScope(serverUrl: string, deviceId: string): string {
  return `com.bms.pos.sale-action.${encodeURIComponent(serverUrl.replace(/\/$/, ''))}.${deviceId}`;
}

function checked(value: unknown): PendingSaleAction {
  const item = value as PendingSaleAction | null;
  const validLineId = (id: unknown): boolean => {
    if (typeof id === 'number') return Number.isSafeInteger(id) && id !== 0;
    if (typeof id !== 'string' || !/^-?[1-9]\d{0,18}$/.test(id)) return false;
    const absolute = id.startsWith('-') ? id.slice(1) : id;
    return absolute.length < 19 || absolute <= '9223372036854775807';
  };
  if (!item || !['RETURN', 'RETURN_FULL', 'EXCHANGE', 'VOID'].includes(item.action)
    || ![item.orderId, item.branchId, item.cashierUserId, item.idempotencyKey]
      .every(v => typeof v === 'string' && v.length > 0)
    || !item.request || typeof item.request !== 'object'
    || (item.action === 'VOID'
      ? typeof item.request.reason !== 'string' || !item.request.reason.trim()
        || typeof item.request.approverUserId !== 'string' || !item.request.approverUserId
      : !['FULL', 'PARTIAL'].includes(item.request.mode ?? '')
        || typeof item.request.note !== 'string' || !item.request.note.trim()
        || !Array.isArray(item.request.lines)
        || item.request.lines.length > 200
        || item.request.lines.some(line => !validLineId(line.orderItemId)
          || !Number.isInteger(line.packQty) || line.packQty <= 0))) {
    throw new Error(posText('อ่านรายการคืน/Void ที่ค้างไว้ไม่ได้ กรุณาตรวจประวัติบิลกับผู้ดูแล'));
  }
  // Reject any unexpected persisted field, especially a credential from a future caller.
  if (Object.keys(item).some(key => !['orderId', 'branchId', 'cashierUserId', 'action', 'idempotencyKey', 'request'].includes(key))
    || Object.keys(item.request).some(key => !['mode', 'note', 'reason', 'preferredRefundMethod',
      'approvalUserId', 'approverUserId', 'lines'].includes(key))) {
    throw new Error(posText('รายการคืน/Void ที่ค้างไว้มีข้อมูลที่ไม่รองรับ กรุณาตรวจประวัติบิลกับผู้ดูแล'));
  }
  return { ...item, request: { ...item.request,
    lines: item.request.lines?.map(line => ({ ...line, orderItemId: String(line.orderItemId) })) } };
}

export async function loadPendingSaleAction(scope: string): Promise<PendingSaleAction | null> {
  const saved = await Keychain.getGenericPassword({ service: scope });
  return saved ? checked(JSON.parse(saved.password)) : null;
}

let writes: Promise<unknown> = Promise.resolve();
function locked<T>(action: () => Promise<T>): Promise<T> {
  const next = writes.then(action, action);
  writes = next.catch(() => undefined);
  return next;
}

export function savePendingSaleAction(scope: string, action: PendingSaleAction): Promise<void> {
  return locked(async () => {
    const safe = checked(action);
    const current = await loadPendingSaleAction(scope);
    if (current && JSON.stringify(current) !== JSON.stringify(safe))
      throw new Error(posText('มีรายการคืน/Void เดิมรอตรวจผล กรุณากลับไปทำรายการเดิม'));
    const body = JSON.stringify(safe);
    if (body.length > 32000) throw new Error(posText('รายการคืน/Void ใหญ่เกินพื้นที่จัดเก็บ'));
    if (!(await Keychain.setGenericPassword('sale-action', body, {
      service: scope, accessible: Keychain.ACCESSIBLE.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
    }))) throw new Error(posText('บันทึกคำขอป้องกันรายการซ้ำไม่ได้ กรุณาลองใหม่'));
  });
}

export function clearPendingSaleAction(scope: string, key: string): Promise<void> {
  return locked(async () => {
    const current = await loadPendingSaleAction(scope);
    if (!current) return;
    if (current.idempotencyKey !== key) throw new Error(posText('คำขอคืน/Void ที่เก็บไว้เปลี่ยนไป'));
    if (!(await Keychain.resetGenericPassword({ service: scope })))
      throw new Error(posText('ล้างรายการคืน/Void ที่บันทึกแล้วไม่ได้ กรุณาตรวจประวัติบิล'));
  });
}
