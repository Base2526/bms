import { posText, usePosLanguage } from '../i18n/language';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import Svg, { Path, Rect } from 'react-native-svg';
import { useTheme } from '../theme/ThemeProvider';
import {
  displayHost,
  redactDeviceToken,
  type PairingTarget,
} from '../lib/pairing';
import { parsePairingQr } from '../../../../packages/pos-client-core/src/pairingQr';
import {
  LAN_TRUST_UNSUPPORTED,
  parsePairingCodeInput,
  redeemPairingCode,
} from '../lib/pairingCode';
import { loadOfflineSales } from '../lib/offlineSales';
import { shopTrustSupported } from '../lib/shopTrust';

interface Props {
  target: PairingTarget | null;
  disabled?: boolean;
  pair: (target: PairingTarget, redeemed?: { deviceId: string }) => Promise<void>;
  onPaired: () => void;
  onBusyChange: (busy: boolean) => void;
}

function sameTarget(a: PairingTarget | null, b: PairingTarget | null) {
  return a?.serverUrl === b?.serverUrl && a?.token === b?.token;
}

/** Separate from product scanning: credentials must never enter SKU lookup or scan history. */
export function PairingScannerButton(props: Props) {
  usePosLanguage();
  const { colors, radius, minTouchTarget } = useTheme();
  const latest = useRef(props);
  const pairingVersion = useRef(0);
  // Compare every observed change, not just the final value: A -> B -> A invalidates old scans too.
  if (
    !sameTarget(latest.current.target, props.target) ||
    latest.current.disabled !== props.disabled
  ) {
    pairingVersion.current += 1;
  }
  latest.current = props;
  const mounted = useRef(true);
  const focused = useRef(false);
  const generation = useRef(0);
  const locked = useRef(false);
  const cancelConfirmation = useRef<(() => void) | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // Settings may stay mounted while its phone/tablet layout replaces this child.
      // Release our busy state now; the old asynchronous finally must not touch a new scanner.
      if (locked.current) latest.current.onBusyChange(false);
    };
  }, []);

  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      return () => {
        focused.current = false;
        generation.current += 1;
        // iOS does not guarantee an Alert onDismiss callback when its presenting screen leaves.
        cancelConfirmation.current?.();
      };
    }, []),
  );

  async function scan() {
    if (locked.current || latest.current.disabled || !focused.current) return;
    locked.current = true;
    setBusy(true);
    latest.current.onBusyChange(true);
    const attempt = generation.current;
    const version = pairingVersion.current;
    const previous = latest.current.target;
    const active = () => focused.current && generation.current === attempt;
    const unchanged = () =>
      active() &&
      version === pairingVersion.current &&
      !latest.current.disabled &&
      sameTarget(previous, latest.current.target);
    let candidate: PairingTarget | null = null;
    let redeemedDevice: { deviceId: string } | undefined;
    let redeeming = false;
    const confirmReplacement = (nextServerUrl: string) =>
      new Promise<boolean>(resolve => {
        const cancel = () => finish(false);
        const finish = (accepted: boolean) => {
          // A late callback from an older native alert must not clear a newer confirmation.
          if (cancelConfirmation.current === cancel)
            cancelConfirmation.current = null;
          resolve(accepted);
        };
        cancelConfirmation.current = cancel;
        Alert.alert(
          posText("เปลี่ยนการจับคู่เครื่อง?"),
          posText("เดิม: {v0}\nใหม่: {v1}\nจะตรวจและใช้ token จาก QR แทนตัวเดิม", { v0: displayHost(previous!.serverUrl), v1: displayHost(
            nextServerUrl,
          ) }),
          [
            {
              text: posText("ยกเลิก"),
              style: 'cancel',
              onPress: cancel,
            },
            { text: posText("เปลี่ยนการจับคู่"), onPress: () => finish(true) },
          ],
          { cancelable: true, onDismiss: cancel },
        );
      });
    try {
      // Lazy loading also leaves manual pairing usable on binaries without the native scanner.
      const { DataScanner } =
        require('react-native-data-scanner') as typeof import('react-native-data-scanner');
      if (!unchanged()) return;
      const result = await DataScanner.scanBarcode({
        targetFormats: ['qr'],
        qualityLevel: 'balanced',
        enableAutoZoom: true,
      });
      if (!result?.value || !unchanged()) return;
      const code = parsePairingCodeInput(result.value, '');
      if (code) {
        // One-time code (v2 QR): everything that can refuse runs before the code is spent,
        // because redeeming it replaces that register's token on the server.
        if (!code.ok) {
          Alert.alert(posText("QR จับคู่ไม่ถูกต้อง"), code.error);
          return;
        }
        if (code.target.caPin && !shopTrustSupported()) {
          Alert.alert(posText("ยังเชื่อมต่อเซิร์ฟเวอร์ในร้านไม่ได้"), LAN_TRUST_UNSUPPORTED());
          return;
        }
        if (previous && !(await confirmReplacement(code.target.serverUrl))) return;
        if (!unchanged()) return;
        // From here a failure is a pairing failure, not a camera failure.
        redeeming = true;
        const pending = await loadOfflineSales();
        if (pending.some(record => record.serverUrl !== code.target.serverUrl)) {
          Alert.alert(
            posText("จับคู่ไม่สำเร็จ"),
            posText("ยังมีเงินสดออฟไลน์ค้างจากเซิร์ฟเวอร์เดิม ห้ามเปลี่ยนเซิร์ฟเวอร์จนกว่าจะซิงก์หรือตรวจสอบเสร็จ"),
          );
          return;
        }
        const redeemed = await redeemPairingCode(code.target);
        redeemedDevice = { deviceId: redeemed.deviceId };
        candidate = {
          serverUrl: code.target.serverUrl,
          token: redeemed.token,
          ...(code.target.caPin ? { caPin: code.target.caPin } : {}),
        };
      } else {
        candidate = parsePairingQr(result.value);
        if (!candidate) {
          Alert.alert(
            posText("QR จับคู่ไม่ถูกต้อง"),
            posText("ใช้ QR จากหน้าเครื่องขายในระบบหลังบ้านที่เปิดผ่าน HTTPS ต้องมีทั้งเซิร์ฟเวอร์และ token ครบถ้วน"),
          );
          return;
        }
        if (previous && !sameTarget(previous, candidate)) {
          const confirmed = await confirmReplacement(candidate.serverUrl);
          if (!confirmed || !unchanged()) return;
        }
      }
      // Existing provider verifies with the server, checks pending cash, then writes the keystore.
      await (redeemedDevice ? latest.current.pair(candidate, redeemedDevice) : latest.current.pair(candidate));
      if (!active()) return;
      latest.current.onPaired();
      Alert.alert(
        posText("จับคู่สำเร็จ"),
        posText("บันทึก token แล้ว กลับหน้าเข้าสู่ระบบและใช้ PIN พนักงานเพื่อเริ่มขาย"),
      );
    } catch (error) {
      if (!active()) return;
      const message = error instanceof Error ? error.message : '';
      if (!candidate && !redeeming && /cancell?ed/i.test(message)) return;
      Alert.alert(
        candidate || redeeming ? posText("จับคู่ไม่สำเร็จ") : posText("เปิดกล้องสแกนไม่ได้"),
        candidate || redeeming
          ? redactDeviceToken(message, candidate?.token) ||
              posText("ตรวจ token หรือบันทึกไม่สำเร็จ กรุณาลองใหม่")
          : posText("ตรวจสิทธิ์กล้องและความพร้อมของเครื่อง หากยังสแกนไม่ได้ให้คัดลอกลิงก์จับคู่จากหลังบ้านมาวาง"),
      );
    } finally {
      locked.current = false;
      // This component can remain mounted on a blurred native-stack screen.
      if (mounted.current) {
        setBusy(false);
        latest.current.onBusyChange(false);
      }
    }
  }

  const isDisabled = props.disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={posText("สแกน QR เพื่อจับคู่")}
      accessibilityState={{ disabled: isDisabled, busy }}
      onPress={() => {
        scan();
      }}
      disabled={isDisabled}
      style={({ pressed }) => ({
        width: minTouchTarget,
        height: minTouchTarget,
        borderRadius: radius.md,
        backgroundColor: colors.primary,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: isDisabled ? 0.5 : pressed ? 0.85 : 1,
      })}
    >
      {busy ? (
        <ActivityIndicator color={colors.primaryText} />
      ) : (
        <Svg width={24} height={24} viewBox="0 0 24 24" fill="none">
          <Path
            d="M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m13-5v3a2 2 0 0 1-2 2h-3"
            stroke={colors.primaryText}
            strokeWidth={2}
            strokeLinecap="round"
          />
          <Rect x={7} y={7} width={4} height={4} fill={colors.primaryText} />
          <Rect x={13} y={7} width={4} height={4} fill={colors.primaryText} />
          <Rect x={7} y={13} width={4} height={4} fill={colors.primaryText} />
          <Rect x={13} y={13} width={2} height={2} fill={colors.primaryText} />
          <Rect x={16} y={16} width={2} height={2} fill={colors.primaryText} />
        </Svg>
      )}
    </Pressable>
  );
}
