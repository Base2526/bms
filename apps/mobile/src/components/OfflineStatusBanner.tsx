import { posText, usePosLanguage } from '../i18n/language';
import React, { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { privateIpv4Host } from '../lib/shopTrust';
import { useDevice } from '../state/DeviceContext';
import { useOfflineSales } from '../state/OfflineSalesContext';
import { useRealtime } from '../state/RealtimeContext';
import { useServerHealth } from '../state/ServerHealthContext';
import { useTheme } from '../theme/ThemeProvider';
import { OfflineSyncCenter } from './OfflineSyncCenter';

export function OfflineStatusBanner() {
  usePosLanguage();
  const [syncCenterOpen, setSyncCenterOpen] = useState(false);
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { visible, offline, checking, degraded, shopServer, queue } =
    useOfflineStatusBannerState();
  if (!visible) return null;
  const danger = queue.reviewCount > 0 || Boolean(queue.storageError);
  const backgroundColor = danger
    ? colors.dangerBg
    : offline || degraded || checking
    ? colors.warningBg
    : colors.surface2;
  const color = danger
    ? colors.danger
    : offline || degraded || checking
    ? colors.warning
    : colors.text;
  const parts = [
    connectionLabel({ offline, checking, degraded }, shopServer),
    queue.pendingCount > 0 ? posText("รอซิงก์ {v0} รายการ", { v0: queue.pendingCount }) : null,
    queue.reviewCount > 0 ? posText("ต้องตรวจสอบ {v0} รายการ", { v0: queue.reviewCount }) : null,
    queue.storageError ? posText("คิวออฟไลน์ผิดพลาด") : null,
  ].filter(Boolean);
  return (
    <>
      <View
        style={[
          styles.floating,
          {
            top: insets.top + 8,
          },
        ]}
        pointerEvents="box-none"
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={posText("เปิดศูนย์ซิงก์รายการออฟไลน์")}
          onPress={() => setSyncCenterOpen(true)}
          style={[styles.row, { backgroundColor, borderColor: color }]}
        >
          {queue.syncing ? (
            <ActivityIndicator size="small" color={color} />
          ) : (
            <View style={[styles.dot, { backgroundColor: color }]} />
          )}
          <Text style={[styles.text, { color }]} numberOfLines={2}>
            {parts.join(' · ')}
          </Text>
        </Pressable>
      </View>
      <OfflineSyncCenter
        visible={syncCenterOpen}
        onClose={() => setSyncCenterOpen(false)}
      />
    </>
  );
}

/** True for a register paired with a Local POS Server on the shop network (M0 split, M6). */
export function isShopServerTarget(
  target: { serverUrl: string; caPin?: string | null } | null | undefined,
): boolean {
  return Boolean(target && (target.caPin || privateIpv4Host(target.serverUrl)));
}

/**
 * The connection part of the banner. A register on a shop server talks to that server, not to
 * the internet, so it names the server instead of saying "offline"/"online".
 */
export function connectionLabel(
  state: { offline: boolean; checking: boolean; degraded: boolean },
  shopServer: boolean,
): string {
  if (state.offline) {
    return shopServer ? posText("ยังเชื่อมต่อเซิร์ฟเวอร์ในร้านไม่ได้") : posText("ออฟไลน์");
  }
  if (state.checking) return posText("กำลังตรวจการเชื่อมต่อ");
  if (state.degraded) return posText("ข้อมูลสดขัดข้อง");
  return shopServer ? posText("เชื่อมต่อเซิร์ฟเวอร์ในร้านแล้ว") : posText("ออนไลน์");
}

export function useOfflineStatusBannerState() {
  const health = useServerHealth();
  const { target } = useDevice();
  const shopServer = isShopServerTarget(target);
  const realtime = useRealtime();
  const queue = useOfflineSales();
  const offline = health.status === 'offline';
  const checking = health.status === 'checking';
  const degraded =
    health.status === 'online' && realtime.status !== 'connected';
  const visible =
    offline ||
    degraded ||
    queue.pendingCount > 0 ||
    queue.reviewCount > 0 ||
    Boolean(queue.storageError);

  return { visible, offline, checking, degraded, shopServer, queue };
}

const styles = StyleSheet.create({
  floating: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 100,
    elevation: 100,
  },
  row: {
    minHeight: 40,
    maxWidth: '86%',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.24,
    shadowRadius: 5,
    elevation: 6,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  text: {
    flexShrink: 1,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '700',
    textAlign: 'center',
  },
});
