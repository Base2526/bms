import { posText, usePosLanguage } from '../../i18n/language';
import React, { useEffect, useRef, useState } from 'react';
import { Alert, Text, TextInput, View } from 'react-native';
import { useMutation } from '@apollo/client';
import { Button } from '../../components/Button';
import {
  MobilePosReceivePurchaseDocument,
  type MobilePosPurchaseOrdersQuery,
} from '../../graphql/generated';
import { createIdempotencyKey } from '../../lib/operation';
import {
  clearPendingPurchaseReceipt,
  loadPendingPurchaseReceipt,
  purchaseReceiptScope,
  savePendingPurchaseReceipt,
  type PendingPurchaseReceipt,
} from '../../lib/pendingPurchaseReceipt';
import { useDevice } from '../../state/DeviceContext';
import type { PosSession } from '../../state/SessionContext';
import { useTheme } from '../../theme/ThemeProvider';

type Order =
  MobilePosPurchaseOrdersQuery['bmsPosPurchaseOrders']['orders'][number];
type Draft = Record<string, { qty: string; supplierQty: string; lotNo: string; expiryDate: string }>;
const lineKey = (sku: string, size: string) => JSON.stringify([sku, size]);
const rejections = new Set([
  'PO_NOT_FOUND',
  'LOCATION_NOT_FOUND',
  'INVALID_INPUT',
  'INVALID_STATE',
  'LINE_NOT_FOUND',
  'OVER_RECEIVE',
  'EMPTY',
]);

export function PurchaseReceiving({
  session,
  orders,
  refresh,
  loading,
  error,
}: {
  session: PosSession;
  orders: Order[];
  refresh: () => Promise<unknown>;
  loading: boolean;
  error?: unknown;
}) {
  usePosLanguage();
  const { target } = useDevice();
  const { colors, spacing, typography, radius } = useTheme();
  const scope = target
    ? purchaseReceiptScope(target.serverUrl, session.deviceId)
    : '';
  const [receive] = useMutation(MobilePosReceivePurchaseDocument);
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState<PendingPurchaseReceipt | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [busy, setBusy] = useState(false);
  const [readBlocked, setReadBlocked] = useState(false);
  const [notice, setNotice] = useState('');
  const inFlight = useRef(false);
  const mounted = useRef(false);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  useEffect(() => {
    let active = true;
    mounted.current = true;
    setReady(false);
    setPending(null);
    setDrafts({});
    setNotice('');
    if (scope)
      loadPendingPurchaseReceipt(scope)
        .then(saved => {
          if (!active) return;
          setPending(saved);
          setReady(true);
          if (saved)
            setNotice(
              posText("มีรายการรับที่ยังไม่ยืนยันผล กรุณาตรวจรายการเดิมก่อนรับครั้งใหม่"),
            );
        })
        .catch(() => {
          if (active)
            setNotice(
              posText("อ่านรายการรับที่เก็บไว้ไม่ได้ กรุณาเปิดหน้ารับสินค้าอีกครั้งหรือติดต่อผู้ดูแล"),
            );
        });
    return () => {
      active = false;
      mounted.current = false;
    };
  }, [scope]);

  async function reload(committed = false) {
    try {
      await refresh();
      setReadBlocked(false);
      setDrafts({});
      setNotice(
        committed
          ? posText("บันทึกรับสินค้าแล้ว และโหลดข้อมูลล่าสุดแล้ว")
          : posText("โหลดใบสั่งซื้อค้างรับล่าสุดแล้ว"),
      );
    } catch {
      setReadBlocked(true);
      setNotice(
        committed
          ? posText("บันทึกรับสินค้าแล้ว แต่โหลดข้อมูลล่าสุดไม่ได้ กรุณาโหลดใบสั่งซื้อใหม่ก่อนรับครั้งถัดไป")
          : posText("โหลดใบสั่งซื้อไม่ได้ กรุณาลองใหม่"),
      );
    }
  }

  async function submit(order?: Order) {
    if (
      !ready ||
      !scope ||
      inFlight.current ||
      (!pending && (loading || error || readBlocked))
    )
      return;
    if (
      pending &&
      (pending.cashierUserId !== session.credentials.cashierUserId ||
        pending.branchId !== session.branch.id)
    ) {
      setNotice(
        posText("รายการค้างเป็นของผู้รับหรือสาขาเดิม กรุณาเข้าใช้งานด้วยผู้รับและสาขาเดิมเพื่อตรวจผล"),
      );
      return;
    }
    let request = pending;
    if (!request && order) {
      const items = order.items.flatMap(item => {
        const draft = drafts[order.id]?.[lineKey(item.sku, item.size)];
        const qty = Number(draft?.qty ?? item.qtyOrdered - item.qtyReceived);
        const supplierQty = item.baseQtyPerSupplierUnit
          ? Number(draft?.supplierQty ?? (item.qtyOrdered - item.qtyReceived) / item.baseQtyPerSupplierUnit)
          : undefined;
        return qty === 0
          ? []
          : [
              {
                sku: item.sku,
                size: item.size,
                qty,
                ...(supplierQty === undefined ? {} : { supplierQty }),
                lotNo: draft?.lotNo.trim() || null,
                expiryDate: draft?.expiryDate.trim() || null,
              },
            ];
      });
      if (
        !items.length ||
        items.some(
          i => !Number.isInteger(i.qty) || i.qty <= 0 || i.qty > 2147483647
            || (i.supplierQty !== undefined && (!Number.isInteger(i.supplierQty) || i.supplierQty <= 0)),
        )
      ) {
        setNotice(posText("กรุณาระบุจำนวนรับเป็นจำนวนเต็มมากกว่าศูนย์"));
        return;
      }
      const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10); // Asia/Bangkok, like the server
      const expired = items.filter(i => i.expiryDate && i.expiryDate < today);
      if (expired.length) {
        inFlight.current = true;
        const accepted = await new Promise<boolean>(resolve => Alert.alert(
          posText("มีสินค้าที่หมดอายุแล้ว"),
          posText("{v0} หมดอายุไปแล้ว ตรวจวันบนฉลากอีกครั้ง ต้องการรับเข้าสต็อกต่อไหม", {
            v0: expired.map(i => `${i.sku}/${i.size} (${i.expiryDate})`).join(', '),
          }),
          [
            { text: posText("ยกเลิก"), style: 'cancel', onPress: () => resolve(false) },
            { text: posText("ยืนยัน"), onPress: () => resolve(true) },
          ],
          { cancelable: true, onDismiss: () => resolve(false) },
        ));
        inFlight.current = false;
        if (!accepted || !mounted.current || currentScope.current !== scope) return;
      }
      request = {
        poId: order.id,
        branchId: session.branch.id,
        cashierUserId: session.credentials.cashierUserId,
        idempotencyKey: createIdempotencyKey('po-receive'),
        items,
      };
    }
    if (!request) return;
    inFlight.current = true;
    setBusy(true);
    const receipt = request;
    let saved = false;
    try {
      await savePendingPurchaseReceipt(scope, receipt);
      saved = true;
      setPending(receipt);
      if (!mounted.current || currentScope.current !== scope) return;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 20000);
      let response;
      try {
        response = await receive({
          variables: {
            input: {
              poId: receipt.poId,
              items: receipt.items.map(item => ({ ...item, supplierQty: item.supplierQty ?? null })),
              idempotencyKey: receipt.idempotencyKey,
              ...session.credentials,
            },
          },
          context: { fetchOptions: { signal: controller.signal } },
        });
      } finally {
        clearTimeout(timeout);
      }
      if (currentScope.current !== scope) return;
      const result = response.data?.bmsPosReceivePurchase;
      if (result?.status === 'RECEIVED' || result?.status === 'PARTIAL') {
        // This result may be a replay. Only the fresh read describes current PO progress.
        setNotice(posText("บันทึกรับสินค้าแล้ว"));
        try {
          await clearPendingPurchaseReceipt(scope, receipt.idempotencyKey);
        } catch {
          setNotice(
            posText("บันทึกรับสินค้าแล้ว แต่ยังล้างรายการค้างไม่ได้ กรุณาตรวจรายการเดิมอีกครั้ง"),
          );
          return;
        }
        setPending(null);
        setReadBlocked(true);
        setDrafts({});
        await reload(true);
      } else if (result && rejections.has(result.status)) {
        await clearPendingPurchaseReceipt(scope, receipt.idempotencyKey);
        setPending(null);
        setReadBlocked(true);
        setNotice(
          posText("{v0} · โหลดใบสั่งซื้อใหม่ก่อนแก้ไข", { v0: result.message || posText("รับสินค้าไม่สำเร็จ กรุณาตรวจรายการ") }),
        );
      } else {
        setNotice(
          posText("ยังยืนยันผลรับสินค้าไม่ได้ กรุณาตรวจรายการเดิมอีกครั้ง ระบบจะไม่เพิ่มสต็อกซ้ำ"),
        );
      }
    } catch {
      if (currentScope.current !== scope) return;
      if (saved || pending)
        setNotice(
          posText("ยังยืนยันผลรับสินค้าไม่ได้ ตรวจการเชื่อมต่อและสิทธิ์ผู้รับ แล้วกดตรวจรายการเดิมอีกครั้ง"),
        );
      else {
        setReady(false);
        setNotice(
          posText("เก็บรายการป้องกันรับซ้ำไม่ได้ กรุณาเปิดหน้ารับสินค้าอีกครั้งก่อนลองใหม่"),
        );
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const disabled =
    busy || !ready || !!pending || loading || !!error || readBlocked;
  const inputStyle = {
    color: colors.text,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.md,
  };
  return (
    <View style={{ gap: spacing.md }}>
      <Text style={[typography.title, { color: colors.text }]}>
        {posText("รับสินค้า PO") + " "}</Text>
      {!!notice && (
        <Text accessibilityRole="alert" style={{ color: colors.text }}>
          {notice}
        </Text>
      )}
      {!!error && (
        <Text style={{ color: colors.danger }}>
          {posText("โหลดใบสั่งซื้อไม่สำเร็จ กรุณาโหลดใหม่") + " "}</Text>
      )}
      {pending ? (
        <View style={{ gap: spacing.sm }}>
          <Text style={{ color: colors.text }}>
            {posText("รายการรอตรวจผล ·") + " "}{pending.poId.slice(0, 8)}
          </Text>
          {pending.items.map((i, index) => (
            <Text key={index} style={{ color: colors.text }}>{posText("{v0}/{v1} · {v2} หน่วย{v3}{v4}", { v0: i.sku, v1: i.size, v2: i.qty, v3: i.lotNo ? posText(" · ล็อต {v0}", { v0: i.lotNo }) : '', v4: i.expiryDate ? posText(" · หมดอายุ {v0}", { v0: i.expiryDate }) : '' })}</Text>
          ))}
          <Button
            label={posText("ตรวจรายการเดิมอีกครั้ง")}
            loading={busy}
            disabled={!ready}
            onPress={() => submit()}
          />
        </View>
      ) : (
        <Button
          label={posText("โหลดใบสั่งซื้อค้างรับใหม่")}
          disabled={busy || !ready || loading}
          onPress={() => reload()}
        />
      )}
      {!pending && !loading && !error && orders.length === 0 && (
        <Text style={{ color: colors.text }}>{posText("ไม่มีใบสั่งซื้อค้างรับ")}</Text>
      )}
      {orders.map(order => (
        <View
          key={order.id}
          style={{
            gap: spacing.sm,
            borderTopWidth: 1,
            borderColor: colors.border,
            paddingTop: spacing.md,
          }}
        >
          <Text style={[typography.bodyStrong, { color: colors.text }]}>
            {order.supplier?.name || posText("ไม่ระบุผู้ขาย")} ·{' '}
            {order.status === 'PARTIAL'
              ? posText("รับบางส่วน")
              : order.status === 'OPEN'
              ? posText("รอรับของ")
              : posText("รับเพิ่มไม่ได้")}
          </Text>
          <Text
            style={{ color: colors.text }}
          >{posText("รับแล้ว {v0} จาก {v1} หน่วย", { v0: order.qtyReceived, v1: order.qtyOrdered })}</Text>
          {order.items
            .filter(i => i.qtyOrdered > i.qtyReceived)
            .map(item => {
              const key = lineKey(item.sku, item.size),
                draft = drafts[order.id]?.[key] ?? {
                  qty: String(item.qtyOrdered - item.qtyReceived),
                  supplierQty: item.baseQtyPerSupplierUnit
                    ? String((item.qtyOrdered - item.qtyReceived) / item.baseQtyPerSupplierUnit) : '',
                  lotNo: '',
                  expiryDate: '',
                };
              const patch = (values: Partial<typeof draft>) =>
                setDrafts(old => ({
                  ...old,
                  [order.id]: {
                    ...old[order.id],
                    [key]: { ...draft, ...values },
                  },
                }));
              return (
                <View key={key} style={{ gap: spacing.sm }}>
                  <Text style={{ color: colors.text }}>{posText("{v0}/{v1} · ค้างรับ {v2}", { v0: item.sku, v1: item.size, v2: item.qtyOrdered - item.qtyReceived })}</Text>
                  <TextInput
                    accessibilityLabel={posText("จำนวนรับ {v0} {v1}", { v0: item.sku, v1: item.size })}
                    value={draft.qty}
                    keyboardType="number-pad"
                    editable={!disabled && !item.baseQtyPerSupplierUnit}
                    onChangeText={qty => patch({ qty })}
                    style={inputStyle}
                  />
                  {item.baseQtyPerSupplierUnit ? <>
                    <Text style={{ color: colors.text }}>{posText("รับเป็นหน่วยผู้ขาย {v0}: 1 หน่วย = {v1} หน่วยฐาน", {
                      v0: item.supplierUnitName ?? '', v1: item.baseQtyPerSupplierUnit,
                    })}</Text>
                    <TextInput
                      accessibilityLabel={posText("จำนวนหน่วยผู้ขายที่รับ {v0} {v1}", { v0: item.sku, v1: item.size })}
                      value={draft.supplierQty}
                      keyboardType="number-pad"
                      editable={!disabled}
                      onChangeText={supplierQty => patch({ supplierQty,
                        qty: String(Number(supplierQty) * item.baseQtyPerSupplierUnit!) })}
                      style={inputStyle}
                    />
                  </> : null}
                  <TextInput
                    accessibilityLabel={posText("เลขล็อต {v0} {v1}", { v0: item.sku, v1: item.size })}
                    placeholder={posText("เลขล็อตตามฉลาก (สินค้าติดตามล็อตต้องกรอก)")}
                    placeholderTextColor={colors.textMuted}
                    value={draft.lotNo}
                    editable={!disabled}
                    maxLength={100}
                    onChangeText={lotNo => patch({ lotNo })}
                    style={inputStyle}
                  />
                  <TextInput
                    accessibilityLabel={posText("วันหมดอายุ {v0} {v1}", { v0: item.sku, v1: item.size })}
                    placeholder={posText("วันหมดอายุ YYYY-MM-DD (ถ้าติดตามวันหมดอายุ)")}
                    placeholderTextColor={colors.textMuted}
                    value={draft.expiryDate}
                    editable={!disabled}
                    maxLength={10}
                    onChangeText={expiryDate => patch({ expiryDate })}
                    style={inputStyle}
                  />
                </View>
              );
            })}
          <Button
            label={posText("ยืนยันรับสินค้าตามจำนวนที่ระบุ")}
            disabled={disabled || !['OPEN', 'PARTIAL'].includes(order.status)}
            loading={busy && pending?.poId === order.id}
            onPress={() => submit(order)}
          />
        </View>
      ))}
    </View>
  );
}
