import { useCallback, useEffect, useRef } from 'react';
import { Alert } from 'react-native';
import { useLazyQuery } from '@apollo/client';
import { MobilePosSaleRecoveryDocument } from '../graphql/generated';
import { posText } from '../i18n/catalog';
import { runWithOperationTimeout } from '../lib/operation';
import {
  forgetUnfinishedSale,
  loadUnfinishedSale,
  type UnfinishedSale,
} from '../lib/unfinishedSale';
import { useDevice } from '../state/DeviceContext';
import { useSession } from '../state/SessionContext';

/**
 * The app closed while a QR/card/transfer bill was being saved. After the next sign-in, ask the
 * server what happened to that bill and tell the cashier. It never sends the sale again.
 */
export function UnfinishedSaleWatcher() {
  const { target } = useDevice();
  const { session } = useSession();
  const [recover] = useLazyQuery(MobilePosSaleRecoveryDocument, {
    fetchPolicy: 'network-only',
  });
  const alive = useRef(true);
  const started = useRef(false);

  const check = useCallback(
    async (sale: UnfinishedSale) => {
      if (!session) return;
      const amount = sale.total.toFixed(2);
      const again = { text: posText('ตรวจอีกครั้ง'), onPress: () => { check(sale).catch(() => undefined); } };
      let found: { status: string; receiptNo?: string | null; billNo?: string | null; orderId?: string | null } | undefined;
      try {
        const response = await runWithOperationTimeout(signal =>
          recover({
            context: { fetchOptions: { signal } },
            variables: {
              input: {
                cashierUserId: session.credentials.cashierUserId,
                pin: session.credentials.pin,
                idempotencyKey: sale.key,
              },
            },
          }),
        );
        found = response.data?.bmsPosSaleRecovery;
      } catch {
        found = undefined;
      }
      if (!alive.current) return;
      if (found?.status === 'SOLD' || found?.status === 'DEPOSIT_TAKEN') {
        await forgetUnfinishedSale(sale.key).catch(() => undefined);
        const number =
          found.receiptNo ?? found.billNo ?? String(found.orderId ?? '').slice(0, 8).toUpperCase();
        Alert.alert(
          posText('บิลก่อนปิดแอปบันทึกแล้ว'),
          posText('บิลก่อนหน้า {v0} ยอด ฿{v1} บันทึกแล้ว ไม่ต้องเก็บเงินซ้ำ', { v0: number, v1: amount }),
        );
        return;
      }
      if (found?.status === 'EMPTY') {
        Alert.alert(
          posText('บิลก่อนปิดแอปยังไม่ถูกบันทึก'),
          posText('ไม่พบบิลยอด ฿{v0} บนเซิร์ฟเวอร์ ถ้าลูกค้าจ่ายแล้วให้ทำบิลใหม่และตรวจยอดเงินเข้า อย่าเก็บเงินซ้ำ', { v0: amount }),
          [
            again,
            {
              text: posText('รับทราบ'),
              onPress: () => { forgetUnfinishedSale(sale.key).catch(() => undefined); },
            },
          ],
          { cancelable: false },
        );
        return;
      }
      // No answer, or the order exists without a finished payment: keep it for the next check.
      Alert.alert(
        posText('ยังตรวจผลบิลก่อนปิดแอปไม่ได้'),
        posText('บิลยอด ฿{v0} ยังไม่ทราบผล ห้ามเก็บเงินซ้ำจนกว่าจะตรวจเสร็จ', { v0: amount }),
        [again, { text: posText('ไว้ภายหลัง'), style: 'cancel' }],
      );
    },
    [recover, session],
  );

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  useEffect(() => {
    // Once per sign-in: a bill sent after this belongs to the open payment screen.
    if (started.current || !session || !target) return;
    started.current = true;
    loadUnfinishedSale()
      .then(sale => {
        if (sale && sale.serverUrl === target.serverUrl && sale.deviceId === session.deviceId)
          return check(sale);
      })
      .catch(() => undefined);
  }, [check, session, target]);

  return null;
}
