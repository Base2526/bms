import { posText, usePosLanguage, posLocale } from '../../i18n/language';
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import DateTimePicker, {
  type DateTimePickerEvent,
} from '@react-native-community/datetimepicker';
import QRCode from 'react-native-qrcode-svg';
import { useMutation, useQuery } from '@apollo/client';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import type {
  NativeStackNavigationProp,
  NativeStackScreenProps,
} from '@react-navigation/native-stack';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { ScreenContainer } from '../../components/ScreenContainer';
import { ScreenHeader } from '../../components/ScreenHeader';
import {
  TABLET_SIDEBAR_WIDTH,
  TabletMainNavigation,
  type TabletMainTab,
} from '../../components/TabletMainNavigation';
import {
  MobilePosAddBoardGameParticipantDocument,
  MobilePosAddBoardGameReservationDocument,
  MobilePosAddBoardGameWaitlistEntryDocument,
  MobilePosAcknowledgeBoardGameServiceCallDocument,
  MobilePosAddBoardGameTabItemDocument,
  MobilePosAdjustBoardGameTimingDocument,
  MobilePosBoardGameSessionDocument,
  MobilePosBoardGameWorkspaceDocument,
  MobilePosCancelBoardGameSessionDocument,
  MobilePosCallBoardGameWaitlistEntryDocument,
  MobilePosCheckInBoardGameReservationDocument,
  MobilePosCheckoutBoardGameCopyDocument,
  MobilePosCloseBoardGameBillingGroupDocument,
  MobilePosCloseBoardGameSessionDocument,
  MobilePosCompleteBoardGameServiceCallDocument,
  MobilePosCloseBoardGameWaitlistEntryDocument,
  MobilePosIssueBoardGameGuestAccessDocument,
  MobilePosLeaveBoardGameParticipantDocument,
  MobilePosMergeBoardGameBillingGroupsDocument,
  MobilePosMergeBoardGameSeatingDocument,
  MobilePosMembersDocument,
  MobilePosOpenBoardGameSessionDocument,
  MobilePosSeatBoardGameWaitlistEntryDocument,
  MobilePosMoveBoardGameSeatingDocument,
  MobilePosDetachBoardGameBillingGroupDocument,
  MobilePosRemoveBoardGameTabItemDocument,
  MobilePosReleaseBoardGameIdentityHoldDocument,
  MobilePosReviewBoardGameReservationDocument,
  MobilePosReturnBoardGameCopyDocument,
  MobilePosTakeBoardGameIdentityHoldDocument,
  MobilePosUpdateBoardGameReservationDocument,
  type MobilePosMembersQuery,
  type MobilePosBoardGameWorkspaceQuery,
} from '../../graphql/generated';
import {
  createIdempotencyKey,
  isDecidedRejection,
  isReservationConflict,
  isStaleOperationConflict,
} from '../../lib/operation';
import type {
  AppStackParamList,
  BoardGameStackParamList,
} from '../../navigation/types';
import { getAppNavigation } from '../../navigation/parentNavigation';
import { useSession } from '../../state/SessionContext';
import { useDevice } from '../../state/DeviceContext';
import { useBoardGameService } from '../../state/BoardGameServiceContext';
import { useShift } from '../../state/ShiftContext';
import { useTheme } from '../../theme/ThemeProvider';
import { supportsTabletLayout } from '../../theme/useResponsive';

type FloorProps = NativeStackScreenProps<BoardGameStackParamList, 'BoardGame'>;
type OpenProps = NativeStackScreenProps<AppStackParamList, 'BoardGameOpen'>;
type DetailProps = NativeStackScreenProps<AppStackParamList, 'BoardGameDetail'>;
type BoardGameView =
  | { kind: 'floor' }
  | { kind: 'open'; tableId: string; queueEntryId?: string }
  | { kind: 'detail'; sessionId: string };
type WorkspaceProps = {
  navigation: NativeStackNavigationProp<AppStackParamList>;
  view: BoardGameView;
};
type Table =
  MobilePosBoardGameWorkspaceQuery['bmsPosBoardGameWorkspace']['floor']['tables'][number];
type WorkspaceData =
  MobilePosBoardGameWorkspaceQuery['bmsPosBoardGameWorkspace'];
type FloorStatus = 'available' | 'playing' | 'ending' | 'overdue' | 'blocked';
type ParticipantDraft = {
  key: string;
  customerId: string | null;
  memberNo: string | null;
  displayName: string;
  rateId: string;
  participantType: string;
  billingGroupNo: number;
  timeMode: 'ACTUAL' | 'SESSION_END' | 'DURATION';
  purchasedDurationMinutes: number | null;
};
type Member = MobilePosMembersQuery['bmsPosMemberSearch']['members'][number];
type ReservationPickerTarget = 'start-date' | 'start-time' | 'filter-date';

const DURATION_PRESETS = [60, 90, 120, 180] as const;
const ALERT_PRESETS = [5, 10, 15, 30] as const;

function durationLabel(minutes: number) {
  if (minutes === 60) return posText("1 ชม.");
  if (minutes === 90) return posText("1.5 ชม.");
  if (minutes % 60 === 0) return posText("{v0} ชม.", { v0: minutes / 60 });
  return posText("{v0} นาที", { v0: minutes });
}

function bahtLabel(amount: number) {
  return Number.isInteger(amount)
    ? amount.toLocaleString(posLocale())
    : amount.toLocaleString(posLocale(), { maximumFractionDigits: 2 });
}

function rateLabel(name: string, pricePerHour: number) {
  // ร้านเก่าบางแห่งบันทึกราคาไว้ในชื่ออัตราแล้ว อย่าต่อราคาให้ซ้ำบนปุ่ม
  return /(?:฿|บาท)/.test(name)
    ? name
    : posText("{v0} ฿{v1} / ชม.", { v0: name, v1: bahtLabel(pricePerHour) });
}

function localDateTimeInput(value: string | null | undefined) {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

function christianYear(year: number) {
  return year >= 2400 ? year - 543 : year;
}

function parseReservationDateInput(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return null;

  let year: number;
  let month: number;
  let day: number;
  const separated = trimmed.match(
    /^(\d{1,4})[/.-](\d{1,2})[/.-](\d{2,4})$/,
  );
  const compact = trimmed.replace(/\D/g, '');

  if (separated) {
    const first = Number(separated[1]);
    const second = Number(separated[2]);
    const thirdRaw = separated[3];
    const third = Number(thirdRaw);
    if (separated[1].length === 4 || first > 31) {
      year = first;
      month = second;
      day = third;
    } else {
      day = first;
      month = second;
      year = thirdRaw.length === 2 ? 2000 + third : third;
    }
  } else if (/^\d{8}$/.test(compact)) {
    const firstFour = Number(compact.slice(0, 4));
    if (firstFour >= 1900 && firstFour <= 2600) {
      year = firstFour;
      month = Number(compact.slice(4, 6));
      day = Number(compact.slice(6, 8));
    } else {
      day = Number(compact.slice(0, 2));
      month = Number(compact.slice(2, 4));
      year = Number(compact.slice(4, 8));
    }
  } else {
    return null;
  }

  year = christianYear(year);
  const parsed = new Date(year, month - 1, day);
  if (
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

function parseReservationTimeInput(value: string) {
  const match = value.trim().match(/^(\d{1,2})(?::|\.)(\d{2})$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return { hours, minutes };
}

function parseReservationInstant(dateValue: string, timeValue: string) {
  const date = parseReservationDateInput(dateValue);
  const time = parseReservationTimeInput(timeValue);
  if (!date || !time) return null;
  const instant = new Date(
    date.year,
    date.month - 1,
    date.day,
    time.hours,
    time.minutes,
  );
  return Number.isFinite(instant.getTime()) ? instant : null;
}

function reservationDateValue(value: string) {
  const parsed = parseReservationDateInput(value);
  return parsed
    ? new Date(parsed.year, parsed.month - 1, parsed.day, 12)
    : new Date();
}

function reservationDateStorageValue(value: Date) {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(
    2,
    '0',
  )}-${String(value.getDate()).padStart(2, '0')}`;
}

function reservationDateDisplayValue(value: string) {
  const parsed = parseReservationDateInput(value);
  if (!parsed) return '';
  return `${String(parsed.day).padStart(2, '0')}/${String(
    parsed.month,
  ).padStart(2, '0')}/${parsed.year + 543}`;
}

function reservationTimeValue(dateValue: string, timeValue: string) {
  const parsedDate = parseReservationDateInput(dateValue);
  const parsedTime = parseReservationTimeInput(timeValue);
  const now = new Date();
  return new Date(
    parsedDate?.year ?? now.getFullYear(),
    (parsedDate?.month ?? now.getMonth() + 1) - 1,
    parsedDate?.day ?? now.getDate(),
    parsedTime?.hours ?? now.getHours(),
    parsedTime?.minutes ?? now.getMinutes(),
  );
}

function reservationTimeStorageValue(value: Date) {
  return `${String(value.getHours()).padStart(2, '0')}:${String(
    value.getMinutes(),
  ).padStart(2, '0')}`;
}

/**
 * ป้ายชนิดเอกสาร (`9.93`) — ลิสต์เดียวกับ `BOARD_GAME_IDENTITY_KINDS` ของ service ·
 * ชนิดที่จอไม่รู้จักแสดงเป็นรหัสดิบแทนการซ่อน เพราะบัตรที่ไม่มีป้ายคือบัตรที่หาไม่เจอในลิ้นชัก
 */
const IDENTITY_KIND_ORDER = [
  'NATIONAL_ID',
  'STUDENT_ID',
  'DRIVER_LICENSE',
  'PASSPORT',
  'OTHER',
];
const IDENTITY_KIND_LABEL: Record<string, string> = {
  get NATIONAL_ID() { return posText("บัตรประชาชน"); },
  get STUDENT_ID() { return posText("บัตรนักเรียน/นักศึกษา"); },
  get DRIVER_LICENSE() { return posText("ใบขับขี่"); },
  get PASSPORT() { return posText("พาสปอร์ต"); },
  get OTHER() { return posText("อื่น ๆ"); },
};

function elapsedLabel(startedAt: string | null | undefined, now: number) {
  if (!startedAt) return '-';
  const minutes = Math.max(
    0,
    Math.floor((now - new Date(startedAt).getTime()) / 60000),
  );
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? posText("{v0} ชม. {v1} นาที", { v0: hours, v1: minutes % 60 }) : posText("{v0} นาที", { v0: minutes });
}

function elapsedClockLabel(startedAt: string | null | undefined, now: number) {
  if (!startedAt) return '--:--';
  const minutes = Math.max(
    0,
    Math.floor((now - new Date(startedAt).getTime()) / 60000),
  );
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(
    minutes % 60,
  ).padStart(2, '0')}`;
}

function tableTitle(table: Table) {
  const trailingNumber = table.code.match(/(?:^|[-_\s])(\d{1,3})$/)?.[1];
  return trailingNumber
    ? posText("โต๊ะ {v0}", { v0: trailingNumber.padStart(2, '0') })
    : table.code;
}

function branchDisplayLabel(branchName: string) {
  return branchName.replace(/^BOOM\s+/, 'BOOM · ');
}

function areaDisplayLabel(areaName: string) {
  return areaName
    .replace(/^FAKE\s+/, '')
    .replace(/\s+[A-Z0-9]{8}$/, '')
    .trim();
}

function floorStatus(table: Table): FloorStatus {
  if (table.blocked) return 'blocked';
  if (!table.openSession) return 'available';
  if (table.openSession.alertStatus === 'OVERDUE') return 'overdue';
  if (table.openSession.alertStatus === 'ENDING_SOON') return 'ending';
  return 'playing';
}

function alertLabel(status: string | null | undefined) {
  if (status === 'OVERDUE') return posText("เกินเวลา");
  if (status === 'ENDING_SOON') return posText("ใกล้หมดเวลา");
  if (status === 'CLOSING') return posText("รอชำระ");
  return posText("กำลังเล่น");
}

function attentionLabel(
  session: NonNullable<Table['openSession']>,
  now: number,
) {
  if (!session.nextAlertAt) return alertLabel(session.alertStatus);
  const remainingMs = new Date(session.nextAlertAt).getTime() - now;
  if (!Number.isFinite(remainingMs)) return alertLabel(session.alertStatus);
  return remainingMs <= 0
    ? posText("เกิน {v0} นาที", { v0: Math.max(1, Math.ceil(Math.abs(remainingMs) / 60000)) })
    : posText("เหลือ {v0} นาที", { v0: Math.ceil(remainingMs / 60000) });
}

export default function BoardGameScreen({ navigation }: FloorProps) {
  const appNavigation = getAppNavigation(navigation);
  return (
    <BoardGameWorkspace navigation={appNavigation} view={{ kind: 'floor' }} />
  );
}

export function BoardGameOpenScreen({ navigation, route }: OpenProps) {
  return (
    <BoardGameWorkspace
      navigation={navigation}
      view={{
        kind: 'open',
        tableId: route.params.tableId,
        queueEntryId: route.params.queueEntryId,
      }}
    />
  );
}

export function BoardGameDetailScreen({ navigation, route }: DetailProps) {
  return (
    <BoardGameWorkspace
      navigation={navigation}
      view={{ kind: 'detail', sessionId: route.params.sessionId }}
    />
  );
}

type BoardGameFloorProps = {
  data?: WorkspaceData;
  loading: boolean;
  errorMessage?: string;
  branchName: string;
  now: number;
  onRetry: () => void;
  onOpen: (table: Table, queueEntryId?: string) => void;
  onOpenSession: (sessionId: string) => void;
  onNavigateTab: (tab: TabletMainTab) => void;
};

function BoardGameFloor({
  data,
  loading,
  errorMessage,
  branchName,
  now,
  onRetry,
  onOpen,
  onOpenSession,
  onNavigateTab,
}: BoardGameFloorProps) {
  usePosLanguage();
  const { colors, scheme, spacing, typography } = useTheme();
  const { session } = useSession();
  const { calls, pendingCount, refresh: refreshCalls } = useBoardGameService();
  const [callsOpen, setCallsOpen] = useState(false);
  const [workingCallId, setWorkingCallId] = useState('');
  const callInFlight = useRef(false);
  const [queuePartySize, setQueuePartySize] = useState('2');
  const [queueGuestName, setQueueGuestName] = useState('');
  const [reservationPartySize, setReservationPartySize] = useState('2');
  const [reservationGuestName, setReservationGuestName] = useState('');
  const [reservationGuestPhone, setReservationGuestPhone] = useState('');
  const [reservationStartDate, setReservationStartDate] = useState('');
  const [reservationStartTime, setReservationStartTime] = useState('');
  const [reservationDuration, setReservationDuration] = useState('120');
  const [reservationTableId, setReservationTableId] = useState('');
  const [reservationEditingId, setReservationEditingId] = useState('');
  const [reservationSearch, setReservationSearch] = useState('');
  const [reservationDate, setReservationDate] = useState('');
  const [reservationPickerTarget, setReservationPickerTarget] =
    useState<ReservationPickerTarget | null>(null);
  const [reviewTableByEntry, setReviewTableByEntry] = useState<
    Record<string, string>
  >({});
  const [workingQueueId, setWorkingQueueId] = useState('');
  const queueInFlight = useRef(false);
  const callOperationKeys = useRef<Record<string, string>>({});
  const [acknowledgeCall] = useMutation(
    MobilePosAcknowledgeBoardGameServiceCallDocument,
  );
  const [completeCall] = useMutation(
    MobilePosCompleteBoardGameServiceCallDocument,
  );
  const [addWaitlistEntry] = useMutation(
    MobilePosAddBoardGameWaitlistEntryDocument,
  );
  const [callWaitlistEntry] = useMutation(
    MobilePosCallBoardGameWaitlistEntryDocument,
  );
  const [closeWaitlistEntry] = useMutation(
    MobilePosCloseBoardGameWaitlistEntryDocument,
  );
  const [addReservation] = useMutation(
    MobilePosAddBoardGameReservationDocument,
  );
  const [checkInReservation] = useMutation(
    MobilePosCheckInBoardGameReservationDocument,
  );
  const [updateReservation] = useMutation(
    MobilePosUpdateBoardGameReservationDocument,
  );
  const [reviewReservation] = useMutation(
    MobilePosReviewBoardGameReservationDocument,
  );
  const { width, height } = useWindowDimensions();
  const isTablet = supportsTabletLayout(width, height, 760);
  const [selectedAreaId, setSelectedAreaId] = useState<string>('all');
  const areas = data?.floor.areas ?? [];
  const tables = data?.floor.tables ?? [];
  const areaNameById = new Map(
    areas.map(area => [area.id, areaDisplayLabel(area.name)] as const),
  );
  const areaOrder = new Map(areas.map((area, index) => [area.id, index]));
  const visibleTables = (
    selectedAreaId === 'all'
      ? [...tables]
      : tables.filter(table => table.areaId === selectedAreaId)
  ).sort(
    (left, right) =>
      (areaOrder.get(left.areaId) ?? Number.MAX_SAFE_INTEGER) -
        (areaOrder.get(right.areaId) ?? Number.MAX_SAFE_INTEGER) ||
      left.code.localeCompare(right.code, 'th'),
  );
  const counts = tables.reduce(
    (summary, table) => {
      const status = floorStatus(table);
      if (status !== 'blocked') summary[status] += 1;
      return summary;
    },
    { available: 0, playing: 0, ending: 0, overdue: 0 },
  );
  const attentionTables = tables
    .filter(table =>
      ['ENDING_SOON', 'OVERDUE'].includes(
        table.openSession?.alertStatus ?? '',
      ),
    )
    .sort((left, right) => {
      const leftStatus = left.openSession?.alertStatus === 'OVERDUE' ? 0 : 1;
      const rightStatus = right.openSession?.alertStatus === 'OVERDUE' ? 0 : 1;
      if (leftStatus !== rightStatus) return leftStatus - rightStatus;
      return (
        new Date(left.openSession?.nextAlertAt ?? 0).getTime() -
        new Date(right.openSession?.nextAlertAt ?? 0).getTime()
      );
    });
  const primaryTint =
    scheme === 'dark' ? 'rgba(22, 119, 255, 0.18)' : '#eff6ff';
  const primaryTintStrong =
    scheme === 'dark' ? 'rgba(22, 119, 255, 0.28)' : '#dbeafe';
  const credentials = session?.credentials;
  const openQueue = (data?.waitlist.entries ?? []).filter(
    entry => entry.status === 'WAITING' || entry.status === 'CALLED',
  );
  const allReservations = (data?.waitlist.entries ?? []).filter(
    entry =>
      entry.kind === 'RESERVATION' &&
      (entry.status === 'REQUESTED' || entry.status === 'CONFIRMED'),
  );
  const reservationNeedle = reservationSearch.trim().toLocaleLowerCase(posLocale());
  const reservations = allReservations.filter(entry => {
    const matchesDate =
      !reservationDate || entry.serviceDate === reservationDate;
    const haystack = `${entry.guestName ?? ''} ${entry.guestPhone ?? ''} ${
      entry.guestEmail ?? ''
    } ${entry.reservedTableCode ?? ''}`.toLocaleLowerCase(posLocale());
    return (
      matchesDate &&
      (!reservationNeedle || haystack.includes(reservationNeedle))
    );
  });
  const resetReservationForm = () => {
    setReservationEditingId('');
    setReservationPartySize('2');
    setReservationGuestName('');
    setReservationGuestPhone('');
    setReservationStartDate('');
    setReservationStartTime('');
    setReservationDuration('120');
    setReservationTableId('');
  };
  const reservationPickerMode =
    reservationPickerTarget === 'start-time' ? 'time' : 'date';
  const reservationPickerValue =
    reservationPickerTarget === 'start-time'
      ? reservationTimeValue(reservationStartDate, reservationStartTime)
      : reservationDateValue(
          reservationPickerTarget === 'filter-date'
            ? reservationDate
            : reservationStartDate,
        );
  const handleReservationPickerChange = (
    event: DateTimePickerEvent,
    selectedValue?: Date,
  ) => {
    const target = reservationPickerTarget;
    if (Platform.OS === 'android') setReservationPickerTarget(null);
    if (event.type === 'dismissed' || !selectedValue || !target) return;
    if (target === 'start-time') {
      setReservationStartTime(reservationTimeStorageValue(selectedValue));
    } else if (target === 'filter-date') {
      setReservationDate(reservationDateStorageValue(selectedValue));
    } else {
      setReservationStartDate(reservationDateStorageValue(selectedValue));
    }
  };
  const runQueueAction = async (
    operationName: string,
    action: (idempotencyKey: string) => Promise<unknown>,
  ) => {
    if (!credentials || queueInFlight.current) return;
    queueInFlight.current = true;
    const idempotencyKey = (callOperationKeys.current[operationName] ??=
      createIdempotencyKey(`board-queue-${operationName}`));
    setWorkingQueueId(operationName);
    try {
      await action(idempotencyKey);
      delete callOperationKeys.current[operationName];
      await onRetry();
      return true;
    } catch (cause) {
      if (isDecidedRejection(cause))
        delete callOperationKeys.current[operationName];
      Alert.alert(
        posText("อัปเดตคิวไม่สำเร็จ"),
        cause instanceof Error ? cause.message : posText("กรุณาลองใหม่"),
      );
      return false;
    } finally {
      queueInFlight.current = false;
      setWorkingQueueId('');
    }
  };
  const callLabel = (code: string) =>
    ({
      GAME_HELP: posText("ช่วยสอนเกม"),
      GAME_ISSUE: posText("ชิ้นส่วนขาด / เกมชำรุด"),
      FOOD_DRINK: posText("อาหารหรือเครื่องดื่ม"),
      BILL: posText("ขอคิดเงิน"),
      EXTEND_TIME: posText("ขอต่อเวลา"),
      CLEANUP: posText("น้ำหก / ทำความสะอาด"),
      OTHER: posText("อื่น ๆ"),
    }[code] ?? code);
  const handleCall = async (callId: string, status: string) => {
    if (!credentials || callInFlight.current) return;
    callInFlight.current = true;
    const action = status === 'PENDING' ? 'acknowledge' : 'complete';
    const operationName = `${action}-${callId}`;
    const idempotencyKey = (callOperationKeys.current[operationName] ??=
      createIdempotencyKey(`board-call-${operationName}`));
    setWorkingCallId(callId);
    try {
      if (status === 'PENDING') {
        await acknowledgeCall({
          variables: { input: { ...credentials, callId, idempotencyKey } },
        });
      } else {
        await completeCall({
          variables: { input: { ...credentials, callId, idempotencyKey } },
        });
      }
      delete callOperationKeys.current[operationName];
      await refreshCalls().catch(() => undefined);
    } catch (cause) {
      if (isDecidedRejection(cause))
        delete callOperationKeys.current[operationName];
      Alert.alert(
        posText("อัปเดตคำขอไม่สำเร็จ"),
        cause instanceof Error ? cause.message : posText("กรุณาลองใหม่"),
      );
    } finally {
      callInFlight.current = false;
      setWorkingCallId('');
    }
  };
  const callBell = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={posText("คำเรียกจากโต๊ะ {v0} รายการ", { v0: pendingCount })}
      onPress={() => setCallsOpen(true)}
      style={({ pressed }) => [
        styles.callBell,
        {
          backgroundColor: pendingCount ? colors.dangerBg : colors.surface2,
          opacity: pressed ? 0.75 : 1,
        },
      ]}
    >
      <Text style={styles.callBellGlyph}>🔔</Text>
      {pendingCount > 0 ? (
        <View style={[styles.callBadge, { backgroundColor: colors.danger }]}>
          <Text style={styles.callBadgeText}>{pendingCount}</Text>
        </View>
      ) : null}
    </Pressable>
  );
  const callsModal = (
    <Modal
      transparent
      visible={callsOpen}
      animationType="fade"
      onRequestClose={() => setCallsOpen(false)}
    >
      <View style={[styles.callOverlay, { backgroundColor: colors.overlay }]}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={() => setCallsOpen(false)}
        />
        <View
          style={[
            styles.callPanel,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <View style={styles.between}>
            <View>
              <Text style={[typography.title, { color: colors.text }]}>
                {posText("คำเรียกจากโต๊ะ") + " "}</Text>
              <Text style={[typography.caption, { color: colors.textMuted }]}>
                {posText("รับทราบก่อน แล้วปิดงานเมื่อดูแลเสร็จ") + " "}</Text>
            </View>
            <Button
              label={posText("ปิด")}
              variant="ghost"
              onPress={() => setCallsOpen(false)}
            />
          </View>
          <ScrollView contentContainerStyle={{ gap: spacing.sm }}>
            {calls.length === 0 ? (
              <Text style={[typography.body, { color: colors.textMuted }]}>
                {posText("ไม่มีโต๊ะรอพนักงาน") + " "}</Text>
            ) : (
              calls.map(call => (
                <Card key={call.id} style={{ gap: spacing.sm }}>
                  <View style={styles.between}>
                    <View style={styles.flex}>
                      <Text
                        style={[typography.subtitle, { color: colors.text }]}
                      >
                        {call.tableCode} · {callLabel(call.requestCode)}
                      </Text>
                      <Text
                        style={[
                          typography.caption,
                          { color: colors.textMuted },
                        ]}
                      >
                        {call.requestNote ??
                          (call.status === 'PENDING'
                            ? posText("ยังไม่มีพนักงานรับ")
                            : posText("พนักงานรับทราบแล้ว"))}
                      </Text>
                    </View>
                    <Text
                      style={[
                        typography.captionStrong,
                        {
                          color:
                            call.status === 'PENDING'
                              ? colors.danger
                              : colors.success,
                        },
                      ]}
                    >
                      {call.status === 'PENDING' ? posText("รอรับ") : posText("กำลังดูแล")}
                    </Text>
                  </View>
                  <View style={styles.wrap}>
                    <Button
                      label={posText("เปิดโต๊ะ")}
                      variant="secondary"
                      onPress={() => {
                        setCallsOpen(false);
                        onOpenSession(call.sessionId);
                      }}
                    />
                    <Button
                      label={
                        call.status === 'PENDING' ? posText("รับทราบ") : posText("เสร็จแล้ว")
                      }
                      loading={workingCallId === call.id}
                      onPress={() =>
                        handleCall(call.id, call.status).catch(() => undefined)
                      }
                    />
                  </View>
                </Card>
              ))
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
  const statusVisual = (status: FloorStatus) => {
    switch (status) {
      case 'available':
        return {
          label: posText("ว่าง"),
          color: colors.success,
          backgroundColor: colors.successBg,
          badgeBackground: scheme === 'dark' ? colors.successBg : '#d1fae5',
          glyph: '●',
        };
      case 'ending':
        return {
          label: posText("ใกล้ครบ"),
          color: colors.warning,
          backgroundColor: colors.warningBg,
          badgeBackground: scheme === 'dark' ? colors.warningBg : '#fef3c7',
          glyph: '!',
        };
      case 'overdue':
        return {
          label: posText("เกินเวลา"),
          color: colors.danger,
          backgroundColor: colors.dangerBg,
          badgeBackground: scheme === 'dark' ? colors.dangerBg : '#fee2e2',
          glyph: '◷',
        };
      case 'blocked':
        return {
          label: posText("ปิดใช้"),
          color: colors.textMuted,
          backgroundColor: colors.surface2,
          badgeBackground: colors.surface3,
          glyph: '–',
        };
      default:
        return {
          label: posText("กำลังเล่น"),
          color: colors.primary,
          backgroundColor: primaryTint,
          badgeBackground: primaryTintStrong,
          glyph: '▶',
        };
    }
  };
  const summaryItems: Array<{
    key: Exclude<FloorStatus, 'blocked'>;
    label: string;
    count: number;
  }> = [
    { key: 'available', label: posText("ว่าง"), count: counts.available },
    { key: 'playing', label: posText("กำลังเล่น"), count: counts.playing },
    { key: 'ending', label: posText("ใกล้ครบ"), count: counts.ending },
    { key: 'overdue', label: posText("เกินเวลา"), count: counts.overdue },
  ];

  const zoneButton = (id: string, label: string) => {
    const selected = selectedAreaId === id;
    return (
      <Pressable
        key={id}
        accessibilityRole="button"
        accessibilityState={{ selected }}
        accessibilityLabel={posText("แสดงโซน {v0}", { v0: label })}
        onPress={() => setSelectedAreaId(id)}
        style={({ pressed }) => [
          isTablet ? styles.tabletZoneButton : styles.phoneZoneButton,
          {
            backgroundColor: selected
              ? isTablet
                ? primaryTintStrong
                : colors.primary
              : isTablet
              ? 'transparent'
              : colors.surface2,
            opacity: pressed ? 0.8 : 1,
          },
        ]}
      >
        {isTablet ? (
          <View
            style={[
              styles.zoneBullet,
              {
                backgroundColor: selected ? colors.primary : colors.textSoft,
              },
            ]}
          />
        ) : null}
        <Text
          numberOfLines={1}
          style={[
            isTablet ? typography.bodyStrong : typography.captionStrong,
            {
              color: selected
                ? isTablet
                  ? colors.primary
                  : colors.primaryText
                : colors.textSecondary,
            },
          ]}
        >
          {label}
        </Text>
      </Pressable>
    );
  };

  const summary = (
    <View style={styles.floorSummaryRow}>
      {summaryItems.map(item => {
        const visual = statusVisual(item.key);
        return (
          <View
            key={item.key}
            style={[
              styles.floorSummaryCard,
              {
                backgroundColor: visual.backgroundColor,
                padding: isTablet ? spacing.lg : spacing.sm,
              },
            ]}
          >
            <View style={styles.floorSummaryLabel}>
              <View
                style={[styles.statusGlyph, { backgroundColor: visual.color }]}
              >
                <Text style={styles.statusGlyphText}>{visual.glyph}</Text>
              </View>
              <Text
                numberOfLines={1}
                style={[
                  isTablet ? typography.bodyStrong : styles.summaryLabelPhone,
                  { color: visual.color },
                ]}
              >
                {item.label}
              </Text>
            </View>
            <Text
              style={[
                isTablet ? typography.numeric : styles.summaryCountPhone,
                { color: visual.color },
              ]}
            >
              {item.count}
            </Text>
          </View>
        );
      })}
    </View>
  );

  const attentionBoard =
    attentionTables.length > 0 ? (
      <Card
        style={{
          gap: 10,
          borderWidth: StyleSheet.hairlineWidth,
          backgroundColor:
            counts.overdue > 0 ? colors.dangerBg : colors.warningBg,
          borderColor: counts.overdue > 0 ? colors.danger : colors.warning,
        }}
      >
        <View style={styles.between}>
          <View style={styles.flex}>
            <Text style={[typography.bodyStrong, { color: colors.text }]}>
              {posText("โต๊ะที่ต้องดูตอนนี้") + " "}</Text>
            <Text style={[typography.caption, { color: colors.textMuted }]}>
              {posText("เกินเวลา") + " "}{counts.overdue} {" " + posText("· ใกล้หมดเวลา") + " "}{counts.ending}
            </Text>
          </View>
          <Button label={posText("รีเฟรช")} variant="secondary" onPress={onRetry} />
        </View>
        <View style={styles.attentionList}>
          {attentionTables.map(table => {
            const sessionSummary = table.openSession!;
            const sessionId = sessionSummary.id;
            if (!sessionId) return null;
            const overdue = sessionSummary.alertStatus === 'OVERDUE';
            return (
              <Pressable
                key={`${sessionId}-${sessionSummary.alertStatus}`}
                accessibilityRole="button"
                accessibilityLabel={`${table.code} ${table.name} ${attentionLabel(
                  sessionSummary,
                  now,
                )}`}
                onPress={() =>
                  onOpenSession(sessionId)
                }
                style={({ pressed }) => [
                  styles.attentionItem,
                  {
                    backgroundColor: colors.surface,
                    borderColor: overdue ? colors.danger : colors.warning,
                    opacity: pressed ? 0.82 : 1,
                  },
                ]}
              >
                <View style={styles.flex}>
                  <Text
                    numberOfLines={1}
                    style={[typography.bodyStrong, { color: colors.text }]}
                  >
                    {table.code} · {table.name}
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={[
                      typography.caption,
                      { color: colors.textMuted },
                    ]}
                  >
                    {sessionSummary.guestCount} {" " + posText("คน · ครบเวลา")}{' '}
                    {sessionSummary.expectedEndAt
                      ? new Date(
                          sessionSummary.expectedEndAt,
                        ).toLocaleTimeString(posLocale(), {
                          hour: '2-digit',
                          minute: '2-digit',
                        })
                      : '-'}
                  </Text>
                </View>
                <Text
                  style={[
                    typography.bodyStrong,
                    { color: overdue ? colors.danger : colors.warning },
                  ]}
                >
                  {attentionLabel(sessionSummary, now)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </Card>
    ) : null;

  const floorBody = (
    <>
      {loading && !data ? (
        <Card>
          <Text style={[typography.body, { color: colors.textMuted }]}>
            {posText("กำลังโหลดผังโต๊ะ...") + " "}</Text>
        </Card>
      ) : null}
      {errorMessage && !data ? (
        <Card style={{ gap: spacing.sm }}>
          <Text style={[typography.bodyStrong, { color: colors.danger }]}>
            {posText("โหลดข้อมูล Board Game ไม่สำเร็จ") + " "}</Text>
          <Text style={[typography.caption, { color: colors.textMuted }]}>
            {errorMessage}
          </Text>
          <Button label={posText("ลองใหม่")} variant="secondary" onPress={onRetry} />
        </Card>
      ) : null}
      {data && tables.length === 0 ? (
        <Card>
          <Text style={[typography.body, { color: colors.textMuted }]}>
            {posText("ยังไม่มีโต๊ะ Board Game ในสาขานี้ กรุณาตั้งค่าผังจาก Admin") + " "}</Text>
        </Card>
      ) : null}
      {data && tables.length > 0 && visibleTables.length === 0 ? (
        <Card>
          <Text style={[typography.body, { color: colors.textMuted }]}>
            {posText("โซนนี้ยังไม่มีโต๊ะ") + " "}</Text>
        </Card>
      ) : null}
      {data ? (
        <Card style={styles.reservationCard}>
          <View style={styles.between}>
            <View style={styles.flex}>
              <Text style={[typography.subtitle, { color: colors.text }]}>
                {posText("การจองล่วงหน้า") + " "}</Text>
              <Text style={[typography.caption, { color: colors.textMuted }]}>
                {posText("ยืนยันอยู่") + " "}{data.waitlist.confirmedReservationCount} {" " + posText("รายการ · รอพิจารณา") + " "}{data.waitlist.requestedReservationCount} {" " + posText("รายการ") + " "}</Text>
            </View>
            {reservationEditingId ? (
              <View
                style={[
                  styles.reservationEditBadge,
                  { backgroundColor: primaryTintStrong },
                ]}
              >
                <Text
                  style={[typography.captionStrong, { color: colors.primary }]}
                >
                  {posText("กำลังแก้ไข") + " "}</Text>
              </View>
            ) : null}
          </View>

          <View style={styles.reservationForm}>
            <View style={styles.reservationFieldRow}>
              <View style={styles.reservationField}>
                <Text
                  style={[
                    typography.captionStrong,
                    { color: colors.textMuted },
                  ]}
                >
                  {posText("ชื่อลูกค้า") + " "}</Text>
                <TextInput
                  accessibilityLabel={posText("ชื่อลูกค้าที่จอง")}
                  value={reservationGuestName}
                  onChangeText={setReservationGuestName}
                  placeholder={posText("ชื่อผู้จอง")}
                  placeholderTextColor={colors.textSoft}
                  style={[
                    styles.input,
                    {
                      borderColor: colors.border,
                      color: colors.text,
                      backgroundColor: colors.surface,
                    },
                  ]}
                />
              </View>
              <View style={styles.reservationField}>
                <Text
                  style={[
                    typography.captionStrong,
                    { color: colors.textMuted },
                  ]}
                >
                  {posText("เบอร์โทร") + " "}</Text>
                <TextInput
                  accessibilityLabel={posText("เบอร์โทรลูกค้าที่จอง")}
                  keyboardType="phone-pad"
                  value={reservationGuestPhone}
                  onChangeText={setReservationGuestPhone}
                  placeholder={posText("เบอร์โทร")}
                  placeholderTextColor={colors.textSoft}
                  style={[
                    styles.input,
                    {
                      borderColor: colors.border,
                      color: colors.text,
                      backgroundColor: colors.surface,
                    },
                  ]}
                />
              </View>
            </View>

            <View style={styles.reservationFieldRow}>
              <View style={styles.reservationField}>
                <Text
                  style={[
                    typography.captionStrong,
                    { color: colors.textMuted },
                  ]}
                >
                  {posText("วันที่") + " "}</Text>
                <Pressable
                  accessibilityLabel={posText("วันที่จอง")}
                  accessibilityHint={posText("แตะเพื่อเปิดปฏิทิน")}
                  accessibilityRole="button"
                  onPress={() => setReservationPickerTarget('start-date')}
                  style={({ pressed }) => [
                    styles.input,
                    styles.reservationPickerTrigger,
                    {
                      borderColor: colors.border,
                      backgroundColor: colors.surface,
                      opacity: pressed ? 0.75 : 1,
                    },
                  ]}
                >
                  <Text
                    style={[
                      typography.body,
                      {
                        color: reservationStartDate
                          ? colors.text
                          : colors.textSoft,
                      },
                    ]}
                  >
                    {reservationDateDisplayValue(reservationStartDate) ||
                      posText("เลือกวันที่")}
                  </Text>
                  <Text style={styles.reservationPickerGlyph}>📅</Text>
                </Pressable>
              </View>
              <View style={styles.reservationTimeField}>
                <Text
                  style={[
                    typography.captionStrong,
                    { color: colors.textMuted },
                  ]}
                >
                  {posText("เวลา") + " "}</Text>
                <Pressable
                  accessibilityLabel={posText("เวลาจอง")}
                  accessibilityHint={posText("แตะเพื่อเปิดตัวเลือกเวลา")}
                  accessibilityRole="button"
                  onPress={() => setReservationPickerTarget('start-time')}
                  style={({ pressed }) => [
                    styles.input,
                    styles.reservationPickerTrigger,
                    {
                      borderColor: colors.border,
                      backgroundColor: colors.surface,
                      opacity: pressed ? 0.75 : 1,
                    },
                  ]}
                >
                  <Text
                    style={[
                      typography.body,
                      {
                        color: reservationStartTime
                          ? colors.text
                          : colors.textSoft,
                      },
                    ]}
                  >
                    {reservationStartTime || posText("เลือกเวลา")}
                  </Text>
                  <Text style={styles.reservationPickerGlyph}>🕒</Text>
                </Pressable>
              </View>
            </View>

            <View style={styles.reservationOptionsRow}>
              <View style={styles.reservationDurationBlock}>
                <Text
                  style={[
                    typography.captionStrong,
                    { color: colors.textMuted },
                  ]}
                >
                  {posText("ระยะเวลา (นาที)") + " "}</Text>
                <View style={styles.reservationDurationRow}>
                  {DURATION_PRESETS.map(minutes => {
                    const selected = reservationDuration === String(minutes);
                    return (
                      <Pressable
                        key={minutes}
                        accessibilityRole="button"
                        accessibilityLabel={posText("ระยะเวลา {v0}", { v0: durationLabel(
                          minutes,
                        ) })}
                        accessibilityState={{ selected }}
                        onPress={() => setReservationDuration(String(minutes))}
                        style={({ pressed }) => [
                          styles.reservationDurationChip,
                          {
                            backgroundColor: selected
                              ? colors.primary
                              : colors.surface2,
                            borderColor: selected
                              ? colors.primary
                              : colors.border,
                            opacity: pressed ? 0.82 : 1,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            typography.captionStrong,
                            {
                              color: selected
                                ? colors.primaryText
                                : colors.text,
                            },
                          ]}
                        >
                          {minutes}
                        </Text>
                      </Pressable>
                    );
                  })}
                  {!DURATION_PRESETS.some(
                    minutes => reservationDuration === String(minutes),
                  ) ? (
                    <TextInput
                      accessibilityLabel={posText("ระยะเวลาจองเป็นนาที")}
                      keyboardType="number-pad"
                      value={reservationDuration}
                      onChangeText={setReservationDuration}
                      placeholder={posText("นาที")}
                      placeholderTextColor={colors.textSoft}
                      style={[
                        styles.reservationDurationInput,
                        {
                          borderColor: colors.border,
                          color: colors.text,
                          backgroundColor: colors.surface,
                        },
                      ]}
                    />
                  ) : null}
                </View>
              </View>
              <View style={styles.reservationPartyBlock}>
                <Text
                  style={[
                    typography.captionStrong,
                    { color: colors.textMuted },
                  ]}
                >
                  {posText("จำนวนคน") + " "}</Text>
                <View
                  style={[
                    styles.reservationStepper,
                    {
                      borderColor: colors.border,
                      backgroundColor: colors.surface2,
                    },
                  ]}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={posText("ลดจำนวนคน")}
                    onPress={() =>
                      setReservationPartySize(
                        String(
                          Math.max(1, (Number(reservationPartySize) || 1) - 1),
                        ),
                      )
                    }
                    style={({ pressed }) => [
                      styles.reservationStepperButton,
                      { opacity: pressed ? 0.55 : 1 },
                    ]}
                  >
                    <Text style={[typography.subtitle, { color: colors.text }]}>
                      −
                    </Text>
                  </Pressable>
                  <TextInput
                    accessibilityLabel={posText("จำนวนคนที่จอง")}
                    keyboardType="number-pad"
                    value={reservationPartySize}
                    onChangeText={setReservationPartySize}
                    style={[
                      styles.reservationPartyInput,
                      typography.bodyStrong,
                      { color: colors.text },
                    ]}
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={posText("เพิ่มจำนวนคน")}
                    onPress={() =>
                      setReservationPartySize(
                        String(
                          Math.min(
                            500,
                            (Number(reservationPartySize) || 0) + 1,
                          ),
                        ),
                      )
                    }
                    style={({ pressed }) => [
                      styles.reservationStepperButton,
                      { opacity: pressed ? 0.55 : 1 },
                    ]}
                  >
                    <Text style={[typography.subtitle, { color: colors.text }]}>
                      +
                    </Text>
                  </Pressable>
                </View>
              </View>
            </View>
          </View>

          <Text style={[typography.captionStrong, { color: colors.text }]}>
            {posText("เลือกโต๊ะ") + " "}</Text>
          <View style={styles.reservationTableGrid}>
            {tables
              .filter(table => !table.blocked)
              .map(table => {
                const selected = reservationTableId === table.id;
                const partySize = Number(reservationPartySize);
                const disabled =
                  Number.isInteger(partySize) && partySize > table.seats;
                return (
                  <Pressable
                    key={table.id}
                    accessibilityRole="button"
                    accessibilityLabel={posText("{v0} รองรับ {v1} คน", { v0: tableTitle(table), v1: table.seats })}
                    accessibilityState={{ selected, disabled }}
                    disabled={disabled}
                    onPress={() => setReservationTableId(table.id)}
                    style={({ pressed }) => [
                      styles.reservationTableTile,
                      isTablet && styles.reservationTableTileTablet,
                      {
                        backgroundColor: selected
                          ? primaryTintStrong
                          : colors.surface2,
                        borderColor: selected ? colors.primary : colors.border,
                        opacity: disabled ? 0.42 : pressed ? 0.82 : 1,
                      },
                    ]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[
                        typography.bodyStrong,
                        { color: selected ? colors.primary : colors.text },
                      ]}
                    >
                      {tableTitle(table)}
                    </Text>
                    <Text
                      style={[typography.caption, { color: colors.textMuted }]}
                    >
                      {table.seats} {" " + posText("ที่นั่ง") + " "}</Text>
                  </Pressable>
                );
              })}
          </View>
          <Button
            label={reservationEditingId ? posText("บันทึกการแก้ไข") : posText("ยืนยันจอง")}
            fullWidth
            loading={
              workingQueueId === 'reservation-add' ||
              workingQueueId === 'reservation-update'
            }
            onPress={() => {
              const partySize = Number(reservationPartySize);
              const durationMinutes = Number(reservationDuration);
              const parsedDate = parseReservationDateInput(
                reservationStartDate,
              );
              const parsedTime = parseReservationTimeInput(
                reservationStartTime,
              );
              if (!parsedDate) {
                Alert.alert(
                  posText("วันที่จองไม่ถูกต้อง"),
                  posText("ใช้รูปแบบ 2026-09-18, 18/09/2569 หรือ 18092569"),
                );
                return;
              }
              if (!parsedTime) {
                Alert.alert(
                  posText("เวลาจองไม่ถูกต้อง"),
                  posText("ใช้รูปแบบ 18:00 หรือ 18.00"),
                );
                return;
              }
              const instant = parseReservationInstant(
                reservationStartDate,
                reservationStartTime,
              );
              const selectedTable = tables.find(
                table => table.id === reservationTableId,
              );
              if (
                !reservationTableId ||
                !reservationGuestName.trim() ||
                !reservationGuestPhone.trim() ||
                !Number.isInteger(partySize) ||
                partySize < 1 ||
                partySize > 500 ||
                !Number.isInteger(durationMinutes) ||
                durationMinutes < 30 ||
                !instant ||
                !selectedTable ||
                selectedTable.blocked ||
                selectedTable.seats < partySize
              ) {
                Alert.alert(
                  posText("ข้อมูลจองไม่ครบ"),
                  posText("ระบุเวลา โต๊ะ ชื่อ เบอร์โทร จำนวนคน และระยะเวลาอย่างน้อย 30 นาที"),
                );
                return;
              }
              const updating = Boolean(reservationEditingId);
              const reservationInput = {
                ...credentials!,
                tableId: reservationTableId,
                reservedFor: instant.toISOString(),
                durationMinutes,
                partySize,
                guestName: reservationGuestName.trim(),
                guestPhone: reservationGuestPhone.trim(),
                note: null,
              };
              runQueueAction(
                updating ? 'reservation-update' : 'reservation-add',
                idempotencyKey => {
                  if (updating) {
                    return updateReservation({
                      variables: {
                        input: {
                          ...reservationInput,
                          idempotencyKey,
                          entryId: reservationEditingId,
                        },
                      },
                    });
                  }
                  return addReservation({
                    variables: {
                      input: { ...reservationInput, idempotencyKey },
                    },
                  });
                },
              )
                .then(success => {
                  if (success) {
                    resetReservationForm();
                  }
                })
                .catch(() => undefined);
            }}
          />
          {reservationEditingId ? (
            <Button
              label={posText("เลิกแก้ไข")}
              variant="ghost"
              fullWidth
              onPress={resetReservationForm}
            />
          ) : null}

          <View
            style={[
              styles.reservationListHeader,
              { borderTopColor: colors.border },
            ]}
          >
            <Text style={[typography.captionStrong, { color: colors.text }]}>
              {posText("รายการจอง") + " "}</Text>
            <View style={styles.reservationFilterRow}>
              <TextInput
                accessibilityLabel={posText("ค้นหารายการจอง")}
                value={reservationSearch}
                onChangeText={setReservationSearch}
                placeholder={posText("ค้นหาชื่อ เบอร์ หรือโต๊ะ")}
                placeholderTextColor={colors.textSoft}
                style={[
                  styles.input,
                  styles.reservationSearchInput,
                  {
                    borderColor: colors.border,
                    color: colors.text,
                    backgroundColor: colors.surface,
                  },
                ]}
              />
              <View style={styles.reservationFilterDateWrap}>
                <Pressable
                  accessibilityLabel={posText("กรองวันที่จอง")}
                  accessibilityHint={posText("แตะเพื่อเปิดปฏิทิน")}
                  accessibilityRole="button"
                  onPress={() => setReservationPickerTarget('filter-date')}
                  style={({ pressed }) => [
                    styles.input,
                    styles.reservationDateInput,
                    styles.reservationPickerTrigger,
                    {
                      borderColor: colors.border,
                      backgroundColor: colors.surface,
                      opacity: pressed ? 0.75 : 1,
                    },
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      typography.caption,
                      {
                        color: reservationDate ? colors.text : colors.textSoft,
                      },
                    ]}
                  >
                    {reservationDateDisplayValue(reservationDate) || posText("วันที่")}
                  </Text>
                  {!reservationDate ? (
                    <Text style={styles.reservationPickerGlyph}>📅</Text>
                  ) : null}
                </Pressable>
                {reservationDate ? (
                  <Pressable
                    accessibilityLabel={posText("ล้างตัวกรองวันที่")}
                    accessibilityRole="button"
                    hitSlop={8}
                    onPress={() => setReservationDate('')}
                    style={({ pressed }) => [
                      styles.reservationDateClear,
                      {
                        backgroundColor: colors.surface2,
                        opacity: pressed ? 0.65 : 1,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        typography.bodyStrong,
                        { color: colors.textMuted },
                      ]}
                    >
                      ×
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          </View>
          {allReservations.length > 0 && reservations.length === 0 ? (
            <Text style={[typography.caption, { color: colors.textMuted }]}>
              {posText("ไม่พบรายการที่ตรงกับตัวกรอง") + " "}</Text>
          ) : null}
          {reservations.map(entry => {
            const reviewTableId = reviewTableByEntry[entry.id] ?? '';
            const table = tables.find(
              item => item.id === entry.reservedTableId,
            );
            const reservedAt = entry.reservedFor
              ? Date.parse(entry.reservedFor)
              : Number.NaN;
            const currentTime = Date.now();
            const canArrive =
              Number.isFinite(reservedAt) &&
              currentTime >= reservedAt - 2 * 60 * 60_000 &&
              currentTime <= reservedAt + 6 * 60 * 60_000;
            const depositReady =
              entry.depositStatus === 'NOT_REQUIRED' ||
              entry.depositStatus === 'PAID';
            const canMarkNoShow =
              Number.isFinite(reservedAt) && currentTime >= reservedAt;
            return (
              <View key={entry.id} style={{ gap: spacing.xs }}>
                <Text style={[typography.bodyStrong, { color: colors.text }]}>
                  {entry.source === 'CHAT' ? posText("แชท / Chat · ") : entry.status === 'REQUESTED' ? posText("คำขอออนไลน์ · ") : ''}
                  {entry.guestName || posText("ไม่ระบุชื่อ")} · {entry.partySize} {" " + posText("คน ·")}{' '}
                  {entry.reservedTableCode || posText("รอจัดโต๊ะ")}
                </Text>
                <Text style={[typography.caption, { color: colors.textMuted }]}>
                  {entry.reservedFor
                    ? new Date(entry.reservedFor).toLocaleString(posLocale())
                    : '-'}{' '}
                  · {entry.reservedDurationMinutes ?? 0} {" " + posText("นาที") + " "}{entry.guestEmail ? ` · ${entry.guestEmail}` : ''}
                  {entry.source === 'CHAT' ? posText(" · {v0} · กรุณาโทรแจ้งผล / Call customer; no automatic notification", { v0: entry.guestPhone ?? '—' }) : ''}
                </Text>
                {entry.depositAmount > 0 ? (
                  <Text
                    style={[typography.caption, { color: colors.textMuted }]}
                  >
                    {posText("มัดจำ ฿")}{Number(entry.depositAmount).toFixed(2)} ·{' '}
                    {entry.depositStatus} {" " + posText("· แจ้งผล")}{' '}
                    {entry.decisionNotificationStatus}
                  </Text>
                ) : null}
                {entry.status === 'REQUESTED' ? (
                  <>
                    <View style={styles.wrap}>
                      {tables
                        .filter(
                          item =>
                            !item.blocked && item.seats >= entry.partySize,
                        )
                        .map(item => (
                          <Button
                            key={item.id}
                            label={`${item.code} (${item.seats})`}
                            variant={
                              reviewTableId === item.id
                                ? 'primary'
                                : 'secondary'
                            }
                            onPress={() =>
                              setReviewTableByEntry(current => ({
                                ...current,
                                [entry.id]: item.id,
                              }))
                            }
                          />
                        ))}
                    </View>
                    <View style={styles.wrap}>
                      <Button
                        label={posText("ยืนยันคำขอ")}
                        disabled={!reviewTableId}
                        loading={
                          workingQueueId === `reservation-confirm-${entry.id}`
                        }
                        onPress={() =>
                          runQueueAction(
                            `reservation-confirm-${entry.id}`,
                            idempotencyKey =>
                              reviewReservation({
                                variables: {
                                  input: {
                                    ...credentials!,
                                    idempotencyKey,
                                    entryId: entry.id,
                                    decision: 'CONFIRM',
                                    tableId: reviewTableId,
                                    reason: null,
                                  },
                                },
                              }),
                          )
                            .then(success => {
                              if (success)
                                setReviewTableByEntry(current => ({
                                  ...current,
                                  [entry.id]: '',
                                }));
                            })
                            .catch(() => undefined)
                        }
                      />
                      <Button
                        label={posText("ปฏิเสธ")}
                        variant="ghost"
                        loading={
                          workingQueueId === `reservation-reject-${entry.id}`
                        }
                        onPress={() =>
                          runQueueAction(
                            `reservation-reject-${entry.id}`,
                            idempotencyKey =>
                              reviewReservation({
                                variables: {
                                  input: {
                                    ...credentials!,
                                    idempotencyKey,
                                    entryId: entry.id,
                                    decision: 'REJECT',
                                    tableId: null,
                                    reason: posText("ร้านไม่สามารถรับคำขอนี้ได้"),
                                  },
                                },
                              }),
                          ).catch(() => undefined)
                        }
                      />
                    </View>
                  </>
                ) : (
                  <View style={styles.wrap}>
                    <Button
                      label={posText("แก้ไข/เลื่อน")}
                      variant="secondary"
                      onPress={() => {
                        setReservationEditingId(entry.id);
                        setReservationPartySize(String(entry.partySize));
                        setReservationGuestName(entry.guestName ?? '');
                        setReservationGuestPhone(entry.guestPhone ?? '');
                        const localStart = localDateTimeInput(
                          entry.reservedFor,
                        );
                        setReservationStartDate(localStart.slice(0, 10));
                        setReservationStartTime(localStart.slice(11, 16));
                        setReservationDuration(
                          String(entry.reservedDurationMinutes ?? 120),
                        );
                        setReservationTableId(entry.reservedTableId ?? '');
                      }}
                    />
                    <Button
                      label={posText("เช็กอิน")}
                      variant="secondary"
                      disabled={!canArrive || !depositReady}
                      loading={
                        workingQueueId === `reservation-checkin-${entry.id}`
                      }
                      onPress={() =>
                        runQueueAction(
                          `reservation-checkin-${entry.id}`,
                          idempotencyKey =>
                            checkInReservation({
                              variables: {
                                input: {
                                  ...credentials!,
                                  idempotencyKey,
                                  entryId: entry.id,
                                },
                              },
                            }),
                        ).catch(() => undefined)
                      }
                    />
                    {canArrive &&
                    table &&
                    !table.blocked &&
                    !table.openSession &&
                    table.seats >= entry.partySize ? (
                      <Button
                        label={posText("นั่งโต๊ะ")}
                        onPress={() => onOpen(table, entry.id)}
                      />
                    ) : null}
                    <Button
                      label={posText("ยกเลิก")}
                      variant="ghost"
                      loading={
                        workingQueueId === `reservation-cancel-${entry.id}`
                      }
                      onPress={() =>
                        runQueueAction(
                          `reservation-cancel-${entry.id}`,
                          idempotencyKey =>
                            closeWaitlistEntry({
                              variables: {
                                input: {
                                  ...credentials!,
                                  idempotencyKey,
                                  entryId: entry.id,
                                  status: 'CANCELLED',
                                  reason: null,
                                },
                              },
                            }),
                        ).catch(() => undefined)
                      }
                    />
                    {canMarkNoShow ? (
                      <Button
                        label={posText("ไม่มา")}
                        variant="ghost"
                        loading={
                          workingQueueId === `reservation-noshow-${entry.id}`
                        }
                        onPress={() =>
                          runQueueAction(
                            `reservation-noshow-${entry.id}`,
                            idempotencyKey =>
                              closeWaitlistEntry({
                                variables: {
                                  input: {
                                    ...credentials!,
                                    idempotencyKey,
                                    entryId: entry.id,
                                    status: 'NO_SHOW',
                                    reason: null,
                                  },
                                },
                              }),
                          ).catch(() => undefined)
                        }
                      />
                    ) : null}
                  </View>
                )}
              </View>
            );
          })}
        </Card>
      ) : null}
      {data ? (
        <Card style={{ gap: spacing.sm }}>
          <View style={styles.between}>
            <View style={styles.flex}>
              <Text style={[typography.subtitle, { color: colors.text }]}>
                {posText("คิวรอโต๊ะ") + " "}</Text>
              <Text style={[typography.caption, { color: colors.textMuted }]}>
                {posText("รอ") + " "}{data.waitlist.waitingCount} {" " + posText("กลุ่ม ·")}{' '}
                {data.waitlist.waitingGuests} {" " + posText("คน · นานสุด")}{' '}
                {data.waitlist.longestWaitMinutes} {" " + posText("นาที") + " "}</Text>
            </View>
          </View>
          <View style={styles.wrap}>
            <TextInput
              accessibilityLabel={posText("จำนวนคนในคิว")}
              keyboardType="number-pad"
              value={queuePartySize}
              onChangeText={setQueuePartySize}
              placeholder={posText("จำนวนคน")}
              placeholderTextColor={colors.textSoft}
              style={[
                styles.input,
                {
                  minWidth: 96,
                  borderColor: colors.border,
                  color: colors.text,
                  backgroundColor: colors.surface,
                },
              ]}
            />
            <TextInput
              accessibilityLabel={posText("ชื่อเรียกคิว")}
              value={queueGuestName}
              onChangeText={setQueueGuestName}
              placeholder={posText("ชื่อเรียก")}
              placeholderTextColor={colors.textSoft}
              style={[
                styles.input,
                {
                  flex: 1,
                  minWidth: 140,
                  borderColor: colors.border,
                  color: colors.text,
                  backgroundColor: colors.surface,
                },
              ]}
            />
            <Button
              label={posText("รับคิว")}
              loading={workingQueueId === 'add'}
              onPress={() => {
                const partySize = Number(queuePartySize);
                if (
                  !Number.isInteger(partySize) ||
                  partySize < 1 ||
                  partySize > 500
                ) {
                  Alert.alert(posText("จำนวนคนไม่ถูกต้อง"), posText("ระบุจำนวนคนระหว่าง 1–500"));
                  return;
                }
                runQueueAction('add', key =>
                  addWaitlistEntry({
                    variables: {
                      input: {
                        ...credentials!,
                        idempotencyKey: key,
                        partySize,
                        guestName: queueGuestName.trim() || null,
                        guestPhone: null,
                        note: null,
                        preferredAreaId: null,
                      },
                    },
                  }),
                )
                  .then(success => {
                    if (success) {
                      setQueuePartySize('2');
                      setQueueGuestName('');
                    }
                  })
                  .catch(() => undefined);
              }}
            />
          </View>
          {openQueue.length === 0 ? (
            <Text style={[typography.body, { color: colors.textMuted }]}>
              {posText("ยังไม่มีคนรอ") + " "}</Text>
          ) : (
            openQueue.map(entry => {
              const fitting = tables.filter(
                table =>
                  !table.blocked &&
                  !table.openSession &&
                  table.seats >= entry.partySize,
              );
              return (
                <View key={entry.id} style={{ gap: spacing.xs }}>
                  <Text style={[typography.bodyStrong, { color: colors.text }]}>
                    {posText("คิว") + " "}{entry.queueNo} · {entry.guestName || posText("ไม่ระบุชื่อ")} ·{' '}
                    {entry.partySize} {" " + posText("คน") + " "}</Text>
                  <Text
                    style={[typography.caption, { color: colors.textMuted }]}
                  >
                    {posText("รอ") + " "}{elapsedLabel(entry.createdAt, now)}
                    {entry.status === 'CALLED' ? posText(" · เรียกแล้ว") : ''}
                  </Text>
                  <View style={styles.wrap}>
                    {fitting.slice(0, 4).map(table => (
                      <Button
                        key={table.id}
                        label={posText("นั่ง {v0}", { v0: table.code })}
                        variant="secondary"
                        onPress={() => onOpen(table, entry.id)}
                      />
                    ))}
                    {entry.status === 'WAITING' ? (
                      <Button
                        label={posText("เรียก")}
                        variant="secondary"
                        loading={workingQueueId === `call-${entry.id}`}
                        onPress={() =>
                          runQueueAction(`call-${entry.id}`, key =>
                            callWaitlistEntry({
                              variables: {
                                input: {
                                  ...credentials!,
                                  idempotencyKey: key,
                                  entryId: entry.id,
                                },
                              },
                            }),
                          ).catch(() => undefined)
                        }
                      />
                    ) : null}
                    <Button
                      label={entry.status === 'CALLED' ? posText("ไม่มา") : posText("ยกเลิก")}
                      variant="ghost"
                      loading={workingQueueId === `close-${entry.id}`}
                      onPress={() =>
                        runQueueAction(`close-${entry.id}`, key =>
                          closeWaitlistEntry({
                            variables: {
                              input: {
                                ...credentials!,
                                idempotencyKey: key,
                                entryId: entry.id,
                                status:
                                  entry.status === 'CALLED'
                                    ? 'NO_SHOW'
                                    : 'CANCELLED',
                                reason: null,
                              },
                            },
                          }),
                        ).catch(() => undefined)
                      }
                    />
                  </View>
                </View>
              );
            })
          )}
        </Card>
      ) : null}
      <View style={styles.floorTableGrid}>
        {visibleTables.map(table => {
          const status = floorStatus(table);
          const visual = statusVisual(status);
          const areaName = areaNameById.get(table.areaId);
          const statusLabel =
            table.openSession?.alertStatus === 'CLOSING'
              ? posText("รอชำระ")
              : visual.label;
          const timer = table.openSession
            ? elapsedClockLabel(table.openSession.startedAt, now)
            : posText("พร้อมใช้งาน");
          const tableCallCount = calls.filter(call =>
            table.openSession?.sessionIds?.includes(call.sessionId),
          ).length;
          return (
            <View
              key={table.id}
              style={[
                styles.floorTableCard,
                isTablet ? styles.floorTableCardTablet : null,
                {
                  backgroundColor: visual.backgroundColor,
                  borderColor: visual.badgeBackground,
                  width: isTablet ? '31.8%' : '100%',
                },
              ]}
            >
              <View style={styles.floorCardHeading}>
                <Text
                  numberOfLines={1}
                  style={[
                    isTablet ? typography.title : typography.subtitle,
                    styles.flex,
                    { color: colors.text },
                  ]}
                >
                  {tableTitle(table)}
                </Text>
                <View
                  style={[
                    styles.floorStatusBadge,
                    { backgroundColor: visual.badgeBackground },
                  ]}
                >
                  <Text
                    style={[styles.floorStatusDot, { color: visual.color }]}
                  >
                    {visual.glyph}
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={[typography.captionStrong, { color: visual.color }]}
                  >
                    {statusLabel}
                  </Text>
                </View>
                {tableCallCount > 0 ? (
                  <View
                    style={[
                      styles.tableCallBadge,
                      { backgroundColor: colors.danger },
                    ]}
                  >
                    <Text style={styles.tableCallBadgeText}>
                      🔔 {tableCallCount}
                    </Text>
                  </View>
                ) : null}
              </View>
              <Text
                numberOfLines={1}
                style={[typography.caption, { color: colors.textMuted }]}
              >
                {areaName ? `${areaName} · ` : ''}
                {table.seats} {" " + posText("ที่นั่ง") + " "}</Text>
              {isTablet && table.openSession?.startedAt ? (
                <Text style={[typography.caption, { color: colors.textSoft }]}>
                  {posText("เริ่มเล่น")}{' '}
                  {new Date(table.openSession.startedAt).toLocaleTimeString(
                    posLocale(),
                    { hour: '2-digit', minute: '2-digit' },
                  )}{' '}
                  {posText("น.") + " "}</Text>
              ) : null}
              {table.openSession &&
              ['ENDING_SOON', 'OVERDUE'].includes(
                table.openSession.alertStatus ?? '',
              ) ? (
                <Text
                  style={[
                    typography.captionStrong,
                    {
                      color:
                        table.openSession.alertStatus === 'OVERDUE'
                          ? colors.danger
                          : colors.warning,
                    },
                  ]}
                >
                  {attentionLabel(table.openSession, now)}
                </Text>
              ) : null}
              <View
                style={[
                  styles.floorCardFooter,
                  isTablet ? styles.floorCardFooterTablet : null,
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    table.openSession
                      ? typography.numeric
                      : typography.bodyStrong,
                    { color: visual.color },
                  ]}
                >
                  {status === 'blocked' ? posText("ไม่พร้อมใช้งาน") : timer}
                </Text>
                <Button
                  label={table.openSession ? posText("ดูโต๊ะ") : posText("เปิดโต๊ะ")}
                  variant={table.openSession ? 'secondary' : 'primary'}
                  disabled={table.blocked}
                  onPress={() => onOpen(table)}
                  fullWidth={isTablet}
                  style={isTablet ? undefined : styles.floorPhoneAction}
                />
              </View>
            </View>
          );
        })}
      </View>
    </>
  );

  const reservationPicker = (
    <>
      {reservationPickerTarget && Platform.OS === 'android' ? (
        <DateTimePicker
          value={reservationPickerValue}
          mode={reservationPickerMode}
          display={reservationPickerMode === 'date' ? 'calendar' : 'clock'}
          positiveButton={{ label: posText("ตกลง") }}
          negativeButton={{ label: posText("ยกเลิก") }}
          is24Hour
          onChange={handleReservationPickerChange}
        />
      ) : null}
      <Modal
        transparent
        visible={Boolean(reservationPickerTarget) && Platform.OS === 'ios'}
        animationType="fade"
        onRequestClose={() => setReservationPickerTarget(null)}
      >
        <View style={[styles.callOverlay, { backgroundColor: colors.overlay }]}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setReservationPickerTarget(null)}
          />
          <View
            style={[
              styles.reservationPickerPanel,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <Text style={[typography.title, { color: colors.text }]}>
              {reservationPickerMode === 'date' ? posText("เลือกวันที่") : posText("เลือกเวลา")}
            </Text>
            {reservationPickerTarget ? (
              <DateTimePicker
                value={reservationPickerValue}
                mode={reservationPickerMode}
                display={
                  reservationPickerMode === 'date' ? 'inline' : 'spinner'
                }
                is24Hour
                locale={posLocale()}
                themeVariant={scheme}
                onChange={handleReservationPickerChange}
              />
            ) : null}
            <Button
              label={posText("เสร็จสิ้น")}
              fullWidth
              onPress={() => setReservationPickerTarget(null)}
            />
          </View>
        </View>
      </Modal>
    </>
  );

  if (!isTablet) {
    return (
      <ScreenContainer>
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{
            gap: spacing.md,
            paddingBottom: spacing.xxl,
          }}
        >
          <View>
            <View style={styles.between}>
              <Text style={[typography.title, { color: colors.text }]}>
                {posText("โต๊ะและเวลา") + " "}</Text>
              {callBell}
            </View>
            <Text style={[typography.caption, { color: colors.textMuted }]}>
              {branchDisplayLabel(branchName)}
            </Text>
          </View>
          {summary}
          {attentionBoard}
          <ScrollView
            horizontal
            style={{ flexGrow: 0 }}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.phoneZoneRow}
          >
            {zoneButton('all', posText("ทั้งหมด"))}
            {areas.map(area =>
              zoneButton(area.id, areaDisplayLabel(area.name)),
            )}
          </ScrollView>
          {floorBody}
        </ScrollView>
        {callsModal}
        {reservationPicker}
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer padded={false}>
      <View style={styles.floorTabletShell}>
        <View
          style={[
            styles.floorSidebar,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <View style={styles.floorSidebarContent}>
            <Text style={[typography.title, { color: colors.text }]}>
              {posText("บอร์ดเกม")}
            </Text>
            <Text style={[typography.caption, { color: colors.textMuted }]}>
              {branchDisplayLabel(branchName)}
            </Text>
            <View style={styles.floorSidebarZones}>
              {zoneButton('all', posText("ทุกโซน"))}
              {areas.map(area =>
                zoneButton(area.id, areaDisplayLabel(area.name)),
              )}
            </View>
            <View
              style={[
                styles.sidebarDivider,
                { backgroundColor: colors.border },
              ]}
            />
            <View style={styles.floorLegend}>
              {summaryItems.map(item => {
                const visual = statusVisual(item.key);
                return (
                  <View key={item.key} style={styles.floorLegendRow}>
                    <View
                      style={[
                        styles.legendDot,
                        { backgroundColor: visual.color },
                      ]}
                    />
                    <Text
                      style={[
                        typography.body,
                        styles.flex,
                        { color: colors.textSecondary },
                      ]}
                    >
                      {item.label}
                    </Text>
                    <Text
                      style={[typography.bodyStrong, { color: colors.text }]}
                    >
                      {item.count}
                    </Text>
                  </View>
                );
              })}
            </View>
          </View>
          <TabletMainNavigation
            activeTab="BoardGameTab"
            onNavigate={onNavigateTab}
          />
        </View>
        <ScrollView
          style={styles.floorTabletMain}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{
            gap: spacing.lg,
            padding: spacing.xl,
            paddingBottom: spacing.xxl,
          }}
        >
          <View style={styles.floorTabletHeader}>
            <View style={styles.flex}>
              <Text style={[typography.title, { color: colors.text }]}>
                {posText("โต๊ะและเวลา") + " "}</Text>
              <Text style={[typography.caption, { color: colors.textMuted }]}>
                {new Date(now).toLocaleDateString(posLocale(), {
                  weekday: 'long',
                  day: 'numeric',
                  month: 'short',
                  year: 'numeric',
                })}{' '}
                {posText("เวลา")}{' '}
                {new Date(now).toLocaleTimeString(posLocale(), {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </Text>
            </View>
            {callBell}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={posText("รีเฟรชผังโต๊ะ")}
              onPress={onRetry}
              style={({ pressed }) => [
                styles.floorRefresh,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                  opacity: pressed ? 0.8 : 1,
                },
              ]}
            >
              <Text style={[typography.bodyStrong, { color: colors.primary }]}>
                {posText("↻ รีเฟรช") + " "}</Text>
            </Pressable>
          </View>
          {summary}
          {attentionBoard}
          {floorBody}
        </ScrollView>
        {callsModal}
        {reservationPicker}
      </View>
    </ScreenContainer>
  );
}

function BoardGameWorkspace({ navigation, view }: WorkspaceProps) {
  usePosLanguage();
  const { colors, spacing, typography } = useTheme();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const { target: deviceTarget } = useDevice();
  const { session } = useSession();
  const shift = useShift();
  const isFocused = useIsFocused();
  const credentials = session?.credentials;
  const inputCredentials = credentials ?? { cashierUserId: '', pin: '' };
  const [now, setNow] = useState(Date.now());
  const selectedSessionId = view.kind === 'detail' ? view.sessionId : '';
  const [billingMode, setBillingMode] = useState<
    'OPEN_ENDED' | 'FIXED_DURATION'
  >('OPEN_ENDED');
  const [durationMinutes, setDurationMinutes] = useState('120');
  const [alertBeforeMinutes, setAlertBeforeMinutes] = useState('15');
  const [sessionNote, setSessionNote] = useState('');
  const [participantName, setParticipantName] = useState('');
  const [participantRateId, setParticipantRateId] = useState('');
  const [participantGroup, setParticipantGroup] = useState('1');
  const [participantTimeMode, setParticipantTimeMode] = useState<
    'ACTUAL' | 'SESSION_END' | 'DURATION'
  >('ACTUAL');
  const [participantDurationMinutes, setParticipantDurationMinutes] =
    useState('60');
  const [participantCount, setParticipantCount] = useState(1);
  const [memberSearch, setMemberSearch] = useState('');
  const [selectedMember, setSelectedMember] = useState<Member | null>(null);
  const [participants, setParticipants] = useState<ParticipantDraft[]>([]);
  const [returnNote, setReturnNote] = useState('');
  const [guestAccess, setGuestAccess] = useState<{
    token: string;
    tableCode: string;
    tableName: string;
  } | null>(null);
  const [holderName, setHolderName] = useState('');
  const [documentNumber, setDocumentNumber] = useState('');
  const [documentKind, setDocumentKind] = useState('NATIONAL_ID');
  const [cancelReason, setCancelReason] = useState('');
  const [tabDrafts, setTabDrafts] = useState<
    Record<string, { sku: string; qty: string }>
  >({});
  const [detachLoanIds, setDetachLoanIds] = useState<string[]>([]);
  const [detachHoldIds, setDetachHoldIds] = useState<string[]>([]);
  const [working, setWorking] = useState('');
  const notified = useRef(new Set<string>());
  const operationKeys = useRef<Record<string, string>>({});
  const operationInFlight = useRef(false);

  const workspace = useQuery(MobilePosBoardGameWorkspaceDocument, {
    variables: { credentials: inputCredentials },
    skip: !credentials,
    pollInterval: 5000,
  });
  const sessionQuery = useQuery(MobilePosBoardGameSessionDocument, {
    variables: { credentials: inputCredentials, id: selectedSessionId },
    skip: !credentials || !selectedSessionId,
    pollInterval: 5000,
  });
  const members = useQuery(MobilePosMembersDocument, {
    variables: { q: memberSearch.trim(), amount: null },
    skip: !credentials || memberSearch.trim().length < 3,
  });
  const [openSession] = useMutation(MobilePosOpenBoardGameSessionDocument);
  const [seatWaitlistEntry] = useMutation(
    MobilePosSeatBoardGameWaitlistEntryDocument,
  );
  const [addParticipant] = useMutation(
    MobilePosAddBoardGameParticipantDocument,
  );
  const [addTabItem] = useMutation(MobilePosAddBoardGameTabItemDocument);
  const [leaveParticipant] = useMutation(
    MobilePosLeaveBoardGameParticipantDocument,
  );
  const [adjustTiming] = useMutation(MobilePosAdjustBoardGameTimingDocument);
  const [closeBillingGroup] = useMutation(
    MobilePosCloseBoardGameBillingGroupDocument,
  );
  const [mergeBillingGroups] = useMutation(
    MobilePosMergeBoardGameBillingGroupsDocument,
  );
  const [detachBillingGroup] = useMutation(
    MobilePosDetachBoardGameBillingGroupDocument,
  );
  const [closeSession] = useMutation(MobilePosCloseBoardGameSessionDocument);
  const [moveSeating] = useMutation(MobilePosMoveBoardGameSeatingDocument);
  const [mergeSeating] = useMutation(MobilePosMergeBoardGameSeatingDocument);
  const [removeTabItem] = useMutation(MobilePosRemoveBoardGameTabItemDocument);
  const [cancelSession] = useMutation(MobilePosCancelBoardGameSessionDocument);
  const [checkoutCopy] = useMutation(MobilePosCheckoutBoardGameCopyDocument);
  const [returnCopy] = useMutation(MobilePosReturnBoardGameCopyDocument);
  const [takeIdentityHold] = useMutation(
    MobilePosTakeBoardGameIdentityHoldDocument,
  );
  const [releaseIdentityHold] = useMutation(
    MobilePosReleaseBoardGameIdentityHoldDocument,
  );
  const [issueGuestAccess, { loading: issuingGuestAccess }] = useMutation(
    MobilePosIssueBoardGameGuestAccessDocument,
  );

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (!credentials) return;
      workspace.refetch().catch(() => undefined);
      if (selectedSessionId) sessionQuery.refetch().catch(() => undefined);
    }, [credentials, selectedSessionId, sessionQuery, workspace]),
  );

  const data = workspace.data?.bmsPosBoardGameWorkspace;
  const openingTable =
    view.kind === 'open'
      ? data?.floor.tables.find(table => table.id === view.tableId) ?? null
      : null;
  const seatingQueueEntry =
    view.kind === 'open' && view.queueEntryId
      ? data?.waitlist.entries.find(entry => entry.id === view.queueEntryId) ??
        null
      : null;
  const activeRates = useMemo(
    () => (data?.rates ?? []).filter(rate => rate.active),
    [data?.rates],
  );

  useEffect(() => {
    if (!participantRateId && activeRates[0]) {
      setParticipantRateId(activeRates[0].id);
    }
  }, [activeRates, participantRateId]);
  const selectedSession = sessionQuery.data?.bmsPosBoardGameSession;
  useEffect(() => {
    setDetachLoanIds([]);
    setDetachHoldIds([]);
  }, [selectedSessionId]);
  const selectedSessionBillingMode = selectedSession?.billingMode;
  const selectedSessionDetailId = selectedSession?.id;
  useEffect(() => {
    if (!selectedSessionBillingMode) return;
    setParticipantTimeMode(
      selectedSessionBillingMode === 'FIXED_DURATION'
        ? 'SESSION_END'
        : 'ACTUAL',
    );
  }, [selectedSessionBillingMode, selectedSessionDetailId]);
  const selectedTable = data?.floor.tables.find(
    table => table.id === selectedSession?.tableId,
  );
  const seatingSessionIds =
    selectedTable?.openSession?.sessionIds ??
    (selectedSession ? [selectedSession.id] : []);
  // `9.91`: โต๊ะที่ถูกรวมไว้มีหลายชุดนั่งร่วมกัน — ย้ายไปโต๊ะว่างจะแยกเฉพาะชุดที่กำลังดูอยู่
  // ปุ่มเดียวจึงมีสองความหมาย และจอต้องบอกก่อนกด ไม่ใช่ให้รู้ตอนอีกชุดหายไปจากโต๊ะ
  const sharedSeating = (selectedTable?.openSession?.sessionCount ?? 1) > 1;
  const relocateTargets = (data?.floor.tables ?? []).filter(
    table => !table.blocked && table.id !== selectedSession?.tableId,
  );
  const openBillingGroups =
    selectedSession?.billingGroups.filter(group => group.status === 'OPEN') ??
    [];
  const freeDetachTargets = relocateTargets.filter(
    table => !table.openSession,
  );
  const availableCopies = useMemo(
    () =>
      (data?.library ?? []).flatMap(title =>
        title.copies
          .filter(copy => copy.status === 'AVAILABLE')
          .map(copy => ({ ...copy, title: title.title })),
      ),
    [data?.library],
  );

  // Session ที่อีกเครื่องชำระ/ยกเลิกจบแล้วไม่ควรค้างเป็นจอ "กำลังเล่น" ที่กดทุกคำสั่งแล้วถูกปฏิเสธ
  // ข้อมูล authoritative ยังมาจาก server; เมื่อกลายเป็น terminal ให้กลับผังซึ่งสะท้อน seating ล่าสุด
  //
  // ครอบเฉพาะ "session ยังอยู่แต่จบแล้ว" · เคส "หา session ไม่เจอ" ไม่ต้องมีด่านที่นี่ เพราะ
  // `sessionAtScope()` โยน NOT_FOUND ไม่ได้คืน null และ Apollo ของแอปใช้ errorPolicy ปริยาย
  // (`none`) → `data` เป็น undefined ไม่ใช่ `{ bmsPosBoardGameSession: null }` · การ์ด
  // "เปิดรายละเอียดโต๊ะไม่สำเร็จ" พร้อมปุ่มย้อนกลับมาตรฐานบนหัวจอรับเคสนั้นอยู่แล้ว
  // และการเด้งกลับเองจะกลืนข้อความที่บอกว่าทำไมเปิดไม่ได้
  useEffect(() => {
    if (
      selectedSession &&
      !['OPEN', 'CLOSING'].includes(selectedSession.status)
    ) {
      navigation.popToTop();
      workspace.refetch().catch(() => undefined);
    }
  }, [navigation, selectedSession, workspace]);

  useEffect(() => {
    // route เปิด/รายละเอียดมี workspace ของตัวเองเพื่อให้ transition เป็น native stack จริง
    // แต่ alert เวลาเป็นหน้าที่ของผังเท่านั้น ไม่เช่นนั้นการ push หน้าจะเตือนชุดเดิมซ้ำทันที
    if (view.kind !== 'floor' || !isFocused) return;
    const pending: Array<{
      table: Table;
      sessionId: string;
      status: string;
    }> = [];
    const active = new Set<string>();
    for (const table of data?.floor.tables ?? []) {
      const current = table.openSession;
      if (
        !current?.id ||
        !['ENDING_SOON', 'OVERDUE'].includes(current.alertStatus ?? '')
      )
        continue;
      const key = `${current.id}:${current.alertStatus}`;
      active.add(key);
      if (notified.current.has(key)) continue;
      pending.push({
        table,
        sessionId: current.id,
        status: current.alertStatus ?? '',
      });
    }
    notified.current = active;

    if (pending.length === 0) return;

    const message = pending
      .map(
        item =>
          `${item.table.code} ${item.table.name} · ${alertLabel(item.status)}`,
      )
      .join('\n');
    if (pending.length === 1) {
      const item = pending[0];
      Alert.alert(
        item.status === 'OVERDUE' ? posText("โต๊ะเกินเวลาแล้ว") : posText("โต๊ะใกล้หมดเวลา"),
        message,
        [
          { text: posText("รับทราบ") },
          {
            text: posText("เปิดโต๊ะ"),
            onPress: () =>
              navigation.push('BoardGameDetail', {
                sessionId: item.sessionId,
              }),
          },
        ],
      );
      return;
    }

    const overdueCount = pending.filter(
      item => item.status === 'OVERDUE',
    ).length;
    const endingSoonCount = pending.length - overdueCount;
    const summary = [
      overdueCount > 0 ? posText("เกินเวลา {v0}", { v0: overdueCount }) : '',
      endingSoonCount > 0 ? posText("ใกล้หมดเวลา {v0}", { v0: endingSoonCount }) : '',
    ]
      .filter(Boolean)
      .join(' · ');
    Alert.alert(
      posText("แจ้งเตือนเวลา {v0} โต๊ะ", { v0: pending.length }),
      `${summary}\n\n${message}`,
      [
        { text: posText("รับทราบ") },
        {
          text: posText("ดูผังโต๊ะ"),
          onPress: () => navigation.popToTop(),
        },
      ],
    );
  }, [data?.floor.tables, isFocused, navigation, view.kind]);

  const run = async (
    key: string,
    action: (allowReservationConflict: boolean) => Promise<void>,
    allowReservationConflict = false,
  ) => {
    if (!credentials || operationInFlight.current) return;
    operationInFlight.current = true;
    setWorking(key);
    try {
      await action(allowReservationConflict);
      delete operationKeys.current[key];
      await Promise.all([
        workspace.refetch(),
        selectedSessionId ? sessionQuery.refetch() : Promise.resolve(),
      ]).catch(() => undefined);
    } catch (cause) {
      // เก็บคีย์ไว้เฉพาะตอนยังไม่รู้ผล (เน็ตล้ม/500) เพื่อให้กดซ้ำแล้ว replay คำตอบเดิม
      // · คำขอที่เซิร์ฟเวอร์ตัดสินแล้วต้องออกคีย์ใหม่ ไม่งั้นแก้ตามที่ error บอกแล้วกดใหม่
      //   จะไปชนคีย์เดิมด้วยข้อมูลคนละชุด แล้วล้มซ้ำแบบที่หน้าจอพาออกไม่ได้
      const stale = isStaleOperationConflict(cause);
      if (isDecidedRejection(cause)) {
        delete operationKeys.current[key];
      }
      if (isReservationConflict(cause) && !allowReservationConflict) {
        Alert.alert(
          posText("โต๊ะนี้มีการจอง"),
          posText("โต๊ะนี้มีการจองที่เวลาอาจทับกัน ยืนยันใช้โต๊ะนี้หรือไม่? ระบบจะบันทึกว่าคุณเป็นผู้ยืนยัน"),
          [
            { text: posText("กลับ") },
            { text: posText("ยืนยัน"), onPress: () => { run(key, action, true).catch(() => undefined); } },
          ],
        );
        return;
      }
      if (stale) {
        await Promise.all([
          workspace.refetch(),
          selectedSessionId ? sessionQuery.refetch() : Promise.resolve(),
        ]).catch(() => undefined);
      }
      Alert.alert(
        stale ? posText("ข้อมูลเปลี่ยนไปแล้ว") : posText("ทำรายการไม่สำเร็จ"),
        cause instanceof Error ? cause.message : posText("กรุณาลองใหม่"),
      );
    } finally {
      operationInFlight.current = false;
      setWorking('');
    }
  };
  const retryKey = (key: string) =>
    (operationKeys.current[key] ??= createIdempotencyKey(`board-${key}`));

  const addDraftParticipant = () => {
    const rate = activeRates.find(item => item.id === participantRateId);
    const group = Number(participantGroup);
    const personalDuration = Number(participantDurationMinutes);
    if (!rate || !Number.isInteger(group) || group < 1 || group > 20) {
      Alert.alert(posText("ข้อมูลผู้เล่นไม่ครบ"), posText("เลือกอัตราและระบุกลุ่มบิล 1-20"));
      return;
    }
    if (
      participantTimeMode === 'DURATION' &&
      (!Number.isInteger(personalDuration) ||
        personalDuration < 1 ||
        personalDuration > 1440)
    ) {
      Alert.alert(posText("เวลาของผู้เล่นไม่ถูกต้อง"), posText("ระบุเวลา 1–1,440 นาที"));
      return;
    }
    const count = selectedMember ? 1 : participantCount;
    setParticipants(previous => {
      const startedAt = Date.now();
      const additions = Array.from({ length: count }, (_, index) => ({
        key: `${startedAt}-${previous.length + index}`,
        customerId: index === 0 ? selectedMember?.customerId ?? null : null,
        memberNo: index === 0 ? selectedMember?.memberNo ?? null : null,
        displayName: index === 0 ? participantName.trim() : '',
        rateId: rate.id,
        participantType: rate.customerType,
        billingGroupNo: group,
        timeMode: participantTimeMode,
        purchasedDurationMinutes:
          participantTimeMode === 'DURATION' ? personalDuration : null,
      }));
      return [...previous, ...additions];
    });
    setParticipantName('');
    setParticipantCount(1);
    setMemberSearch('');
    setSelectedMember(null);
  };

  const chooseMember = (member: Member) => {
    setSelectedMember(member);
    setParticipantCount(1);
    setParticipantName(member.name);
    setMemberSearch(member.memberNo ?? member.name);
    const memberRate = activeRates.find(rate => rate.customerType === 'MEMBER');
    if (memberRate) setParticipantRateId(memberRate.id);
  };

  const beginOpen = (table: Table, queueEntryId?: string) => {
    if (table.blocked) return;
    if (table.openSession?.id) {
      navigation.push('BoardGameDetail', {
        sessionId: table.openSession.id,
      });
      return;
    }
    navigation.push('BoardGameOpen', { tableId: table.id, queueEntryId });
  };

  const openBillingGroupCheckout = (billingGroupId: string) => {
    navigation.navigate('Checkout', {
      source: 'board_game',
      boardGameBillingGroupId: billingGroupId,
    });
  };

  const inputStyle = [
    styles.input,
    {
      borderColor: colors.border,
      color: colors.text,
      backgroundColor: colors.surface,
    },
  ];

  const durationValue = Number(durationMinutes);
  const alertValue = Number(alertBeforeMinutes);
  const fixedDurationValid =
    durationMinutes.trim() !== '' &&
    Number.isInteger(durationValue) &&
    durationValue >= 1 &&
    durationValue <= 1440;
  const alertValid =
    alertBeforeMinutes.trim() !== '' &&
    Number.isInteger(alertValue) &&
    alertValue >= 0 &&
    alertValue <= 120;
  const selectedBillingGroup = Number(participantGroup);
  const draftBillingGroups = useMemo(() => {
    const counts = new Map<number, number>();
    for (const participant of participants) {
      counts.set(
        participant.billingGroupNo,
        (counts.get(participant.billingGroupNo) ?? 0) + 1,
      );
    }
    if (
      Number.isInteger(selectedBillingGroup) &&
      selectedBillingGroup >= 1 &&
      selectedBillingGroup <= 20 &&
      !counts.has(selectedBillingGroup)
    ) {
      counts.set(selectedBillingGroup, 0);
    }
    return [...counts.entries()].sort(([left], [right]) => left - right);
  }, [participants, selectedBillingGroup]);
  const nextBillingGroup =
    Math.max(0, ...draftBillingGroups.map(([group]) => group)) + 1;
  const hourlyTotal = participants.reduce((sum, participant) => {
    const rate = activeRates.find(item => item.id === participant.rateId);
    return sum + Number(rate?.pricePerHour ?? 0);
  }, 0);
  const expectedEndAt =
    billingMode === 'FIXED_DURATION' && fixedDurationValid
      ? new Date(now + durationValue * 60000)
      : null;
  const expectedEndLabel = expectedEndAt
    ? `${
        expectedEndAt.toDateString() === new Date(now).toDateString()
          ? ''
          : posText("พรุ่งนี้ ")
      }${expectedEndAt.toLocaleTimeString(posLocale(), {
        hour: '2-digit',
        minute: '2-digit',
      })}`
    : null;
  const estimatedTotal =
    billingMode === 'FIXED_DURATION' && fixedDurationValid
      ? hourlyTotal * (durationValue / 60)
      : null;
  const openBlockReason = shift.loading
    ? posText("กำลังตรวจสอบสถานะกะ...")
    : shift.error
    ? posText("ตรวจสอบสถานะกะไม่สำเร็จ กรุณาลองใหม่")
    : !shift.isOpen
    ? posText("ยังไม่ได้เปิดกะ กรุณาเปิดกะก่อนเริ่มจับเวลา")
    : activeRates.length === 0
    ? posText("ยังไม่มีอัตราค่าเล่นที่เปิดใช้ กรุณาตั้งค่าจาก Admin ก่อน")
    : participants.length === 0
    ? posText("เพิ่มผู้เล่นอย่างน้อย 1 คนก่อนเริ่มจับเวลา")
    : billingMode === 'FIXED_DURATION' && !fixedDurationValid
    ? posText("ระบุเวลาที่ซื้อระหว่าง 1–1,440 นาที")
    : billingMode === 'FIXED_DURATION' && !alertValid
    ? posText("ระบุเวลาแจ้งเตือนระหว่าง 0–120 นาที")
    : null;
  const wideOpenPanel = supportsTabletLayout(windowWidth, windowHeight, 760);

  const performOpenSession = (allowOverCapacity: boolean) => {
    if (!openingTable || openBlockReason) return;
    const operationName = seatingQueueEntry
      ? `waitlist-seat-${seatingQueueEntry.id}`
      : `open-${openingTable.id}`;
    run(operationName, async allowReservationConflict => {
      const variables = {
        input: {
          ...inputCredentials,
          idempotencyKey: retryKey(operationName),
          tableId: openingTable.id,
          billingMode,
          expectedDurationMinutes:
            billingMode === 'FIXED_DURATION' ? durationValue : null,
          alertBeforeMinutes: alertValue,
          note: sessionNote.trim() || null,
          allowOverCapacity,
          allowReservationConflict,
          participants: participants.map(item => ({
            rateId: item.rateId,
            customerId: item.customerId,
            displayName: item.displayName || null,
            participantType: item.participantType,
            billingGroupNo: item.billingGroupNo,
            timeMode: item.timeMode,
            purchasedDurationMinutes: item.purchasedDurationMinutes,
          })),
        },
      };
      let id = '';
      if (seatingQueueEntry) {
        const response = await seatWaitlistEntry({
          variables: {
            input: { ...variables.input, entryId: seatingQueueEntry.id },
          },
        });
        const result = response.data?.bmsPosSeatBoardGameWaitlistEntry.session;
        id = result?.id ?? result?.sessionId ?? '';
      } else {
        const response = await openSession({ variables });
        const result = response.data?.bmsPosOpenBoardGameSession;
        id = result?.id ?? result?.sessionId ?? '';
      }
      if (!id) throw new Error(posText("เปิดโต๊ะไม่สำเร็จ"));
      navigation.replace('BoardGameDetail', { sessionId: id });
    }).catch(() => undefined);
  };

  const submitOpenSession = () => {
    if (!openingTable || openBlockReason) return;
    if (participants.length <= openingTable.seats) {
      performOpenSession(false);
      return;
    }
    Alert.alert(
      posText("จำนวนคนเกินความจุโต๊ะ"),
      posText("{v0} มี {v1} ที่นั่ง แต่กำลังเปิดให้ {v2} คน", { v0: openingTable.code, v1: openingTable.seats, v2: participants.length }),
      [
        { text: posText("กลับ") },
        {
          text: posText("ยืนยันเปิดโต๊ะ"),
          onPress: () => performOpenSession(true),
        },
      ],
    );
  };

  const submitAdditionalParticipant = (allowOverCapacity = false) => {
    if (!selectedSession) return;
    const rate = activeRates.find(item => item.id === participantRateId);
    if (!rate) {
      Alert.alert(posText("ข้อมูลผู้เล่นไม่ครบ"), posText("เลือกอัตราค่าบริการ"));
      return;
    }
    const personalDuration = Number(participantDurationMinutes);
    if (
      participantTimeMode === 'DURATION' &&
      (!Number.isInteger(personalDuration) ||
        personalDuration < 1 ||
        personalDuration > 1440)
    ) {
      Alert.alert(posText("เวลาของผู้เล่นไม่ถูกต้อง"), posText("ระบุเวลา 1–1,440 นาที"));
      return;
    }
    const operationName = `add-participant-${selectedSession.id}`;
    const add = () =>
      run(operationName, async () => {
        await addParticipant({
          variables: {
            input: {
              ...inputCredentials,
              idempotencyKey: retryKey(operationName),
              sessionId: selectedSession.id,
              rateId: rate.id,
              customerId: selectedMember?.customerId ?? null,
              displayName: participantName.trim() || null,
              participantType: rate.customerType,
              billingGroupNo: Number(participantGroup),
              timeMode: participantTimeMode,
              purchasedDurationMinutes:
                participantTimeMode === 'DURATION' ? personalDuration : null,
              allowOverCapacity,
            },
          },
        });
        setParticipantName('');
        setMemberSearch('');
        setSelectedMember(null);
      });
    const nextGuestCount =
      (selectedTable?.openSession?.guestCount ?? selectedSession.guestCount) + 1;
    if (
      !allowOverCapacity &&
      selectedTable &&
      nextGuestCount > selectedTable.seats
    ) {
      Alert.alert(
        posText("จำนวนคนเกินความจุโต๊ะ"),
        posText("{v0} มี {v1} ที่นั่ง แต่จะมี {v2} คน", { v0: selectedTable.code, v1: selectedTable.seats, v2: nextGuestCount }),
        [
          { text: posText("กลับ") },
          {
            text: posText("ยืนยันเพิ่มผู้เล่น"),
            onPress: () => submitAdditionalParticipant(true),
          },
        ],
      );
      return;
    }
    add().catch(() => undefined);
  };

  if (view.kind === 'floor') {
    return (
      <BoardGameFloor
        data={data}
        loading={workspace.loading}
        errorMessage={workspace.error?.message}
        branchName={session?.branch.name ?? '-'}
        now={now}
        onRetry={() => {
          workspace.refetch().catch(() => undefined);
        }}
        onOpen={beginOpen}
        onOpenSession={sessionId =>
          navigation.push('BoardGameDetail', { sessionId })
        }
        onNavigateTab={tab => navigation.navigate('Tabs', { screen: tab })}
      />
    );
  }

  return (
    <ScreenContainer>
      <ScreenHeader
        title={
          view.kind === 'open'
            ? openingTable
              ? seatingQueueEntry
                ? posText("พาคิว {v0} ไปโต๊ะ {v1}", { v0: seatingQueueEntry.queueNo, v1: openingTable.code })
                : posText("เปิดโต๊ะ {v0}", { v0: openingTable.code })
              : posText("เปิดโต๊ะ")
            : posText("รายละเอียดโต๊ะ")
        }
        subtitle={posText("{v0} · โต๊ะ เวลา ผู้เล่น และเกม", { v0: session?.branch.name ?? '-' })}
        onBack={() => navigation.goBack()}
      />
      <ScrollView
        contentContainerStyle={{ gap: spacing.md, paddingBottom: spacing.xxl }}
      >
        {workspace.loading && !data ? (
          <Card>
            <Text style={[typography.body, { color: colors.textMuted }]}>
              {posText("กำลังโหลดผังโต๊ะ...") + " "}</Text>
          </Card>
        ) : null}
        {workspace.error && !data ? (
          <Card style={{ gap: spacing.sm }}>
            <Text style={[typography.bodyStrong, { color: colors.danger }]}>
              {posText("โหลดข้อมูล Board Game ไม่สำเร็จ") + " "}</Text>
            <Button
              label={posText("ลองใหม่")}
              variant="secondary"
              onPress={() => workspace.refetch()}
            />
          </Card>
        ) : null}
        {selectedSessionId && !selectedSession && sessionQuery.loading ? (
          <Card>
            <Text style={[typography.body, { color: colors.textMuted }]}>
              {posText("กำลังโหลดรายละเอียดโต๊ะ...") + " "}</Text>
          </Card>
        ) : null}
        {selectedSessionId && !selectedSession && sessionQuery.error ? (
          <Card style={{ gap: spacing.sm }}>
            <Text style={[typography.bodyStrong, { color: colors.danger }]}>
              {posText("เปิดรายละเอียดโต๊ะไม่สำเร็จ") + " "}</Text>
            <Text style={[typography.caption, { color: colors.textMuted }]}>
              {sessionQuery.error.message}
            </Text>
            <Button
              label={posText("ลองใหม่")}
              variant="primary"
              onPress={() => sessionQuery.refetch()}
            />
          </Card>
        ) : null}
        {openingTable ? (
          <Card style={{ gap: spacing.md }}>
            <View style={styles.between}>
              <View style={styles.flex}>
                <Text style={[typography.subtitle, { color: colors.text }]}>
                  {posText("เปิดโต๊ะ") + " "}{openingTable.code} · {openingTable.name}
                </Text>
                <Text style={[typography.caption, { color: colors.textSoft }]}>
                  {openingTable.seats} {" " + posText("ที่นั่ง · ตั้งเวลา เพิ่มผู้เล่น และตรวจสรุปก่อนเริ่ม") + " "}</Text>
              </View>
            </View>
            <View
              style={[
                styles.openPanel,
                wideOpenPanel ? styles.openPanelWide : null,
              ]}
            >
              <View style={styles.openForm}>
                <View style={styles.sectionHeading}>
                  <View
                    style={[
                      styles.stepBadge,
                      { backgroundColor: colors.primary },
                    ]}
                  >
                    <Text
                      style={[
                        typography.captionStrong,
                        { color: colors.primaryText },
                      ]}
                    >
                      1
                    </Text>
                  </View>
                  <View style={styles.flex}>
                    <Text
                      style={[typography.bodyStrong, { color: colors.text }]}
                    >
                      {posText("เวลา") + " "}</Text>
                    <Text
                      style={[typography.caption, { color: colors.textSoft }]}
                    >
                      {posText("เลือกว่าจะคิดค่าเล่นของโต๊ะนี้แบบไหน") + " "}</Text>
                  </View>
                </View>

                <View style={styles.wrap}>
                  <Button
                    label={posText("คิดตามเวลาจริง")}
                    accessibilityLabel={posText("คิดตามเวลาจริง เริ่มจับเวลาเลยและคิดเงินตอนปิดโต๊ะ")}
                    variant={
                      billingMode === 'OPEN_ENDED' ? 'primary' : 'secondary'
                    }
                    onPress={() => {
                      setBillingMode('OPEN_ENDED');
                      setParticipantTimeMode('ACTUAL');
                    }}
                  />
                  <Button
                    label={posText("ซื้อเวลาไว้ก่อน")}
                    accessibilityLabel={posText("ซื้อเวลาไว้ก่อน ระบบเตือนก่อนหมดเวลา")}
                    variant={
                      billingMode === 'FIXED_DURATION' ? 'primary' : 'secondary'
                    }
                    onPress={() => {
                      setBillingMode('FIXED_DURATION');
                      setParticipantTimeMode('SESSION_END');
                    }}
                  />
                </View>
                <Text style={[typography.caption, { color: colors.textMuted }]}>
                  {billingMode === 'OPEN_ENDED'
                    ? posText("เริ่มจับเวลาเลย แล้วคิดเงินตามเวลาจริงตอนปิดบิล")
                    : posText("กำหนดเวลาที่ซื้อไว้ ระบบจะแจ้งเตือนพนักงานก่อนหมดเวลา")}
                </Text>

                {billingMode === 'FIXED_DURATION' ? (
                  <>
                    <View style={styles.fieldBlock}>
                      <Text
                        style={[typography.bodyStrong, { color: colors.text }]}
                      >
                        {posText("เวลาที่ซื้อ") + " "}</Text>
                      <View style={styles.wrap}>
                        {DURATION_PRESETS.map(minutes => (
                          <Button
                            key={minutes}
                            label={durationLabel(minutes)}
                            variant={
                              durationValue === minutes
                                ? 'primary'
                                : 'secondary'
                            }
                            onPress={() => setDurationMinutes(String(minutes))}
                          />
                        ))}
                        <Button
                          label={posText("กำหนดเอง")}
                          variant={
                            DURATION_PRESETS.includes(
                              durationValue as (typeof DURATION_PRESETS)[number],
                            )
                              ? 'secondary'
                              : 'primary'
                          }
                          onPress={() => {
                            if (
                              DURATION_PRESETS.includes(
                                durationValue as (typeof DURATION_PRESETS)[number],
                              )
                            )
                              setDurationMinutes('');
                          }}
                        />
                      </View>
                      {!DURATION_PRESETS.includes(
                        durationValue as (typeof DURATION_PRESETS)[number],
                      ) ? (
                        <View style={styles.fieldBlock}>
                          <Text
                            style={[
                              typography.captionStrong,
                              { color: colors.text },
                            ]}
                          >
                            {posText("จำนวนนาที") + " "}</Text>
                          <TextInput
                            accessibilityLabel={posText("จำนวนนาทีที่ซื้อ")}
                            value={durationMinutes}
                            onChangeText={setDurationMinutes}
                            placeholder={posText("เช่น 150")}
                            placeholderTextColor={colors.textSoft}
                            keyboardType="number-pad"
                            style={inputStyle}
                          />
                        </View>
                      ) : null}
                      {expectedEndLabel ? (
                        <Text
                          style={[
                            typography.captionStrong,
                            { color: colors.success },
                          ]}
                        >
                          {posText("เริ่มตอนนี้ → หมดเวลาประมาณ") + " "}{expectedEndLabel} {" " + posText("น.") + " "}</Text>
                      ) : null}
                    </View>

                    <View style={styles.fieldBlock}>
                      <Text
                        style={[typography.bodyStrong, { color: colors.text }]}
                      >
                        {posText("เตือนก่อนหมดเวลา") + " "}</Text>
                      <Text
                        style={[typography.caption, { color: colors.textSoft }]}
                      >
                        {posText("ผังโต๊ะจะแจ้งเตือนพนักงานตามเวลาที่เลือก") + " "}</Text>
                      <View style={styles.wrap}>
                        {ALERT_PRESETS.map(minutes => (
                          <Button
                            key={minutes}
                            label={posText("{v0} นาที", { v0: minutes })}
                            variant={
                              alertValue === minutes ? 'primary' : 'secondary'
                            }
                            onPress={() =>
                              setAlertBeforeMinutes(String(minutes))
                            }
                          />
                        ))}
                        <Button
                          label={posText("กำหนดเอง")}
                          variant={
                            ALERT_PRESETS.includes(
                              alertValue as (typeof ALERT_PRESETS)[number],
                            )
                              ? 'secondary'
                              : 'primary'
                          }
                          onPress={() => {
                            if (
                              ALERT_PRESETS.includes(
                                alertValue as (typeof ALERT_PRESETS)[number],
                              )
                            )
                              setAlertBeforeMinutes('');
                          }}
                        />
                      </View>
                      {!ALERT_PRESETS.includes(
                        alertValue as (typeof ALERT_PRESETS)[number],
                      ) ? (
                        <TextInput
                          accessibilityLabel={posText("แจ้งเตือนล่วงหน้ากี่นาที")}
                          value={alertBeforeMinutes}
                          onChangeText={setAlertBeforeMinutes}
                          placeholder={posText("0–120 นาที")}
                          placeholderTextColor={colors.textSoft}
                          keyboardType="number-pad"
                          style={inputStyle}
                        />
                      ) : null}
                    </View>
                  </>
                ) : null}

                <View style={styles.divider} />
                <View style={styles.sectionHeading}>
                  <View
                    style={[
                      styles.stepBadge,
                      { backgroundColor: colors.primary },
                    ]}
                  >
                    <Text
                      style={[
                        typography.captionStrong,
                        { color: colors.primaryText },
                      ]}
                    >
                      2
                    </Text>
                  </View>
                  <View style={styles.flex}>
                    <Text
                      style={[typography.bodyStrong, { color: colors.text }]}
                    >
                      {posText("ใครเล่นบ้าง") + " "}</Text>
                    <Text
                      style={[typography.caption, { color: colors.textSoft }]}
                    >
                      {posText("ค่าเล่นคิดเป็นรายคน เลือกอัตราแล้วเพิ่มลงโต๊ะ") + " "}</Text>
                  </View>
                </View>

                <View style={styles.fieldBlock}>
                  <Text
                    style={[typography.captionStrong, { color: colors.text }]}
                  >
                    {posText("อัตราค่าเล่น") + " "}</Text>
                  <View style={styles.wrap}>
                    {activeRates.map(rate => (
                      <Button
                        key={rate.id}
                        label={rateLabel(rate.name, rate.pricePerHour)}
                        variant={
                          participantRateId === rate.id
                            ? 'primary'
                            : 'secondary'
                        }
                        onPress={() => setParticipantRateId(rate.id)}
                      />
                    ))}
                  </View>
                  {activeRates.length === 0 ? (
                    <Text
                      style={[
                        typography.captionStrong,
                        { color: colors.danger },
                      ]}
                    >
                      {posText("ยังไม่มีอัตราค่าบริการที่เปิดใช้ กรุณาตั้งค่าจาก Admin") + " "}</Text>
                  ) : null}
                </View>

                <View style={styles.fieldBlock}>
                  <Text
                    style={[typography.captionStrong, { color: colors.text }]}
                  >
                    {posText("ค้นสมาชิก (ไม่บังคับ)") + " "}</Text>
                  <Text
                    style={[typography.caption, { color: colors.textSoft }]}
                  >
                    {posText("พิมพ์อย่างน้อย 3 ตัว เลือกสมาชิกแล้วระบบจะใช้อัตราสมาชิกให้อัตโนมัติ") + " "}</Text>
                  <TextInput
                    accessibilityLabel={posText("ค้นหาสมาชิกด้วยชื่อ เลขสมาชิก หรือเบอร์โทร")}
                    value={memberSearch}
                    onChangeText={value => {
                      setMemberSearch(value);
                      setSelectedMember(null);
                    }}
                    placeholder={posText("ชื่อ เลขสมาชิก หรือเบอร์โทร")}
                    placeholderTextColor={colors.textSoft}
                    style={inputStyle}
                  />
                  {memberSearch.trim().length >= 3 && !selectedMember ? (
                    <View style={styles.wrap}>
                      {(members.data?.bmsPosMemberSearch.members ?? [])
                        .slice(0, 5)
                        .map(member => (
                          <Button
                            key={member.customerId}
                            label={`${member.name}${
                              member.memberNo ? ` · ${member.memberNo}` : ''
                            }`}
                            variant="secondary"
                            onPress={() => chooseMember(member)}
                          />
                        ))}
                    </View>
                  ) : null}
                  {selectedMember ? (
                    <Text
                      style={[
                        typography.captionStrong,
                        { color: colors.success },
                      ]}
                    >
                      {posText("เลือกแล้ว:") + " "}{selectedMember.name}
                      {selectedMember.memberNo
                        ? ` · ${selectedMember.memberNo}`
                        : ''}
                    </Text>
                  ) : null}
                </View>

                <View style={styles.fieldBlock}>
                  <Text
                    style={[typography.captionStrong, { color: colors.text }]}
                  >
                    {posText("ชื่อเรียก (ไม่บังคับ)") + " "}</Text>
                  <TextInput
                    accessibilityLabel={posText("ชื่อเรียกผู้เล่น")}
                    value={participantName}
                    onChangeText={setParticipantName}
                    placeholder={posText("เช่น พี่นก")}
                    placeholderTextColor={colors.textSoft}
                    style={inputStyle}
                  />
                </View>

                <View style={styles.fieldBlock}>
                  <Text
                    style={[typography.captionStrong, { color: colors.text }]}
                  >
                    {posText("จำนวนคน") + " "}</Text>
                  <Text
                    style={[typography.caption, { color: colors.textSoft }]}
                  >
                    {posText("เพิ่มหลายคนพร้อมกันได้เมื่อไม่ได้เลือกสมาชิก") + " "}</Text>
                  <View style={styles.quantityControl}>
                    <Button
                      label="−"
                      accessibilityLabel={posText("ลดจำนวนคน")}
                      variant="secondary"
                      disabled={
                        Boolean(selectedMember) || participantCount <= 1
                      }
                      onPress={() =>
                        setParticipantCount(count => Math.max(1, count - 1))
                      }
                    />
                    <Text
                      accessibilityLabel={posText("จำนวน {v0} คน", { v0: participantCount })}
                      style={[
                        typography.subtitle,
                        styles.quantityValue,
                        { color: colors.text },
                      ]}
                    >
                      {participantCount}
                    </Text>
                    <Button
                      label="+"
                      accessibilityLabel={posText("เพิ่มจำนวนคน")}
                      variant="secondary"
                      disabled={
                        Boolean(selectedMember) || participantCount >= 20
                      }
                      onPress={() =>
                        setParticipantCount(count => Math.min(20, count + 1))
                      }
                    />
                  </View>
                </View>

                <View style={styles.fieldBlock}>
                  <Text
                    style={[typography.captionStrong, { color: colors.text }]}
                  >
                    {posText("ใส่ไว้บิลไหน") + " "}</Text>
                  <Text
                    style={[typography.caption, { color: colors.textSoft }]}
                  >
                    {posText("คนที่จ่ายด้วยกันให้อยู่บิลเดียวกัน ถ้าแยกจ่ายให้เปิดบิลใหม่") + " "}</Text>
                  <View style={styles.wrap}>
                    {draftBillingGroups.map(([group, count]) => (
                      <Button
                        key={group}
                        label={posText("บิล {v0} · {v1} คน", { v0: group, v1: count })}
                        variant={
                          selectedBillingGroup === group
                            ? 'primary'
                            : 'secondary'
                        }
                        onPress={() => setParticipantGroup(String(group))}
                      />
                    ))}
                    {nextBillingGroup <= 20 && participants.length > 0 ? (
                      <Button
                        label={posText("เปิดบิลใหม่")}
                        variant="secondary"
                        onPress={() =>
                          setParticipantGroup(String(nextBillingGroup))
                        }
                      />
                    ) : null}
                  </View>
                </View>

                <View style={styles.fieldBlock}>
                  <Text
                    style={[typography.captionStrong, { color: colors.text }]}
                  >
                    {posText("เวลาของผู้เล่นชุดนี้") + " "}</Text>
                  <View style={styles.wrap}>
                    <Button
                      label={posText("ตามเวลาจริง")}
                      variant={
                        participantTimeMode === 'ACTUAL'
                          ? 'primary'
                          : 'secondary'
                      }
                      onPress={() => setParticipantTimeMode('ACTUAL')}
                    />
                    {billingMode === 'FIXED_DURATION' ? (
                      <Button
                        label={posText("ตามเวลาของโต๊ะ")}
                        variant={
                          participantTimeMode === 'SESSION_END'
                            ? 'primary'
                            : 'secondary'
                        }
                        onPress={() => setParticipantTimeMode('SESSION_END')}
                      />
                    ) : null}
                    <Button
                      label={posText("ซื้อเวลาแยกคน")}
                      variant={
                        participantTimeMode === 'DURATION'
                          ? 'primary'
                          : 'secondary'
                      }
                      onPress={() => setParticipantTimeMode('DURATION')}
                    />
                  </View>
                  {participantTimeMode === 'DURATION' ? (
                    <TextInput
                      accessibilityLabel={posText("จำนวนนาทีของผู้เล่นชุดนี้")}
                      value={participantDurationMinutes}
                      onChangeText={setParticipantDurationMinutes}
                      placeholder={posText("เช่น 60")}
                      placeholderTextColor={colors.textSoft}
                      keyboardType="number-pad"
                      style={inputStyle}
                    />
                  ) : null}
                </View>

                <Button
                  label={
                    participantCount > 1 && !selectedMember
                      ? posText("เพิ่ม {v0} คนลงโต๊ะ", { v0: participantCount })
                      : posText("เพิ่มลงโต๊ะ")
                  }
                  variant="secondary"
                  disabled={!participantRateId}
                  onPress={addDraftParticipant}
                />

                {participants.length > 0 ? (
                  <View style={styles.participantList}>
                    {participants.map((participant, index) => {
                      const rate = activeRates.find(
                        item => item.id === participant.rateId,
                      );
                      return (
                        <View
                          key={participant.key}
                          style={[
                            styles.participantRow,
                            { borderColor: colors.border },
                          ]}
                        >
                          <View style={styles.flex}>
                            <Text
                              style={[
                                typography.bodyStrong,
                                { color: colors.text },
                              ]}
                            >
                              {participant.displayName ||
                                posText("ผู้เล่น {v0}", { v0: index + 1 })}
                              {participant.memberNo
                                ? ` · ${participant.memberNo}`
                                : ''}
                            </Text>
                            <Text
                              style={[
                                typography.caption,
                                { color: colors.textMuted },
                              ]}
                            >
                              {rate
                                ? rateLabel(rate.name, rate.pricePerHour)
                                : '-'}{' '}
                              {posText("· บิล") + " "}{participant.billingGroupNo} ·{' '}
                              {participant.timeMode === 'DURATION'
                                ? posText("{v0} นาที", { v0: participant.purchasedDurationMinutes })
                                : participant.timeMode === 'SESSION_END'
                                ? posText("ตามเวลาของโต๊ะ")
                                : posText("ตามเวลาจริง")}
                            </Text>
                          </View>
                          <Button
                            label={posText("ลบ")}
                            variant="ghost"
                            onPress={() =>
                              setParticipants(rows =>
                                rows.filter(
                                  item => item.key !== participant.key,
                                ),
                              )
                            }
                          />
                        </View>
                      );
                    })}
                  </View>
                ) : null}

                <View style={styles.divider} />
                <View style={styles.sectionHeading}>
                  <View
                    style={[
                      styles.stepBadge,
                      { backgroundColor: colors.primary },
                    ]}
                  >
                    <Text
                      style={[
                        typography.captionStrong,
                        { color: colors.primaryText },
                      ]}
                    >
                      3
                    </Text>
                  </View>
                  <View style={styles.flex}>
                    <Text
                      style={[typography.bodyStrong, { color: colors.text }]}
                    >
                      {posText("หมายเหตุ") + " "}</Text>
                    <Text
                      style={[typography.caption, { color: colors.textSoft }]}
                    >
                      {posText("ไม่บังคับ ใช้บอกข้อมูลที่พนักงานคนอื่นควรรู้") + " "}</Text>
                  </View>
                </View>
                <TextInput
                  accessibilityLabel={posText("หมายเหตุโต๊ะ")}
                  value={sessionNote}
                  onChangeText={setSessionNote}
                  placeholder={posText("เช่น จองไว้ถึง 21:00 หรือขอโต๊ะเงียบ ๆ")}
                  placeholderTextColor={colors.textSoft}
                  style={inputStyle}
                />
              </View>

              <View
                style={[
                  styles.openSummary,
                  wideOpenPanel ? styles.openSummaryWide : null,
                  {
                    backgroundColor: colors.surface2,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Text style={[typography.subtitle, { color: colors.text }]}>
                  {posText("สรุปก่อนเริ่ม") + " "}</Text>
                <Text style={[typography.bodyStrong, { color: colors.text }]}>
                  {openingTable.code} · {openingTable.name}
                </Text>
                <View style={styles.summaryRows}>
                  <View style={styles.between}>
                    <Text
                      style={[typography.caption, { color: colors.textMuted }]}
                    >
                      {posText("เวลา") + " "}</Text>
                    <Text
                      style={[typography.captionStrong, { color: colors.text }]}
                    >
                      {billingMode === 'FIXED_DURATION' && fixedDurationValid
                        ? posText("ซื้อไว้ {v0}", { v0: durationLabel(durationValue) })
                        : billingMode === 'FIXED_DURATION'
                        ? posText("ยังไม่ได้ระบุเวลา")
                        : posText("คิดตามเวลาจริง")}
                    </Text>
                  </View>
                  {expectedEndLabel ? (
                    <View style={styles.between}>
                      <Text
                        style={[
                          typography.caption,
                          { color: colors.textMuted },
                        ]}
                      >
                        {posText("หมดเวลาประมาณ") + " "}</Text>
                      <Text
                        style={[
                          typography.captionStrong,
                          { color: colors.text },
                        ]}
                      >
                        {expectedEndLabel} {" " + posText("น.") + " "}</Text>
                    </View>
                  ) : null}
                  <View style={styles.between}>
                    <Text
                      style={[typography.caption, { color: colors.textMuted }]}
                    >
                      {posText("ผู้เล่น") + " "}</Text>
                    <Text
                      style={[typography.captionStrong, { color: colors.text }]}
                    >
                      {participants.length} {" " + posText("คน ·")}{' '}
                      {
                        draftBillingGroups.filter(([, count]) => count > 0)
                          .length
                      }{' '}
                      {posText("บิล") + " "}</Text>
                  </View>
                </View>

                {participants.length > 0 ? (
                  <View style={styles.summaryParticipants}>
                    {participants.map((participant, index) => {
                      const rate = activeRates.find(
                        item => item.id === participant.rateId,
                      );
                      return (
                        <Text
                          key={participant.key}
                          style={[
                            typography.caption,
                            { color: colors.textSecondary },
                          ]}
                        >
                          {participant.displayName || posText("ผู้เล่น {v0}", { v0: index + 1 })} ·{' '}
                          {rate?.name ?? '-'} {" " + posText("· บิล") + " "}{participant.billingGroupNo}
                        </Text>
                      );
                    })}
                  </View>
                ) : (
                  <Text
                    style={[typography.caption, { color: colors.textMuted }]}
                  >
                    {posText("ยังไม่มีผู้เล่นในโต๊ะนี้") + " "}</Text>
                )}

                <View
                  style={[styles.summaryTotal, { borderColor: colors.border }]}
                >
                  <Text
                    style={[typography.caption, { color: colors.textMuted }]}
                  >
                    {posText("ค่าเล่นรวม") + " "}</Text>
                  <Text style={[typography.title, { color: colors.text }]}>
                    {posText("฿")}{bahtLabel(hourlyTotal)} {" " + posText("/ ชม.") + " "}</Text>
                  {estimatedTotal != null && participants.length > 0 ? (
                    <Text
                      style={[typography.caption, { color: colors.textMuted }]}
                    >
                      {durationLabel(durationValue)} {" " + posText("≈ ฿") + " "}{bahtLabel(estimatedTotal)} {" " + posText("· ยังไม่รวมของที่สั่งเข้าโต๊ะ") + " "}</Text>
                  ) : null}
                </View>

                <View
                  style={[
                    styles.readinessBox,
                    {
                      backgroundColor: openBlockReason
                        ? colors.warningBg
                        : colors.successBg,
                    },
                  ]}
                >
                  <Text
                    style={[
                      typography.captionStrong,
                      {
                        color: openBlockReason
                          ? colors.warning
                          : colors.success,
                      },
                    ]}
                  >
                    {openBlockReason ?? posText("ครบแล้ว พร้อมเริ่มจับเวลา")}
                  </Text>
                </View>
                <Button
                  label={posText("เริ่มจับเวลา")}
                  accessibilityLabel={
                    openBlockReason
                      ? posText("ยังเริ่มจับเวลาไม่ได้: {v0}", { v0: openBlockReason })
                      : posText("เริ่มจับเวลา นาฬิกาจะเริ่มเดินทันที")
                  }
                  fullWidth
                  loading={working === `open-${openingTable.id}`}
                  disabled={Boolean(openBlockReason)}
                  onPress={submitOpenSession}
                />
                {!shift.loading && !shift.error && !shift.isOpen ? (
                  <Button
                    label={posText("ไปเปิดกะ")}
                    variant="secondary"
                    fullWidth
                    onPress={() =>
                      navigation.navigate('Tabs', { screen: 'ShiftTab' })
                    }
                  />
                ) : null}
                <Text style={[typography.caption, { color: colors.textSoft }]}>
                  {posText("กดแล้วนาฬิกาจะเริ่มเดินทันที") + " "}</Text>
              </View>
            </View>
          </Card>
        ) : null}

        {selectedSession ? (
          <Card style={{ gap: spacing.md }}>
            <View style={styles.between}>
              <View style={styles.flex}>
                <Text style={[typography.subtitle, { color: colors.text }]}>
                  {selectedTable?.code ?? ''} ·{' '}
                  {selectedTable?.name ?? posText("โต๊ะบอร์ดเกม")}
                </Text>
                <Text
                  style={[
                    typography.captionStrong,
                    {
                      color: ['OVERDUE', 'ENDING_SOON'].includes(
                        selectedSession.alertStatus,
                      )
                        ? colors.warning
                        : colors.success,
                    },
                  ]}
                >
                  {alertLabel(
                    selectedSession.status === 'CLOSING'
                      ? 'CLOSING'
                      : selectedSession.alertStatus,
                  )}{' '}
                  · {elapsedLabel(selectedSession.startedAt, now)}
                </Text>
              </View>
              {selectedSession.status === 'OPEN' ? (
                <Button
                  label={posText("QR เรียกพนักงาน")}
                  variant="secondary"
                  loading={issuingGuestAccess}
                  onPress={() => {
                    if (!credentials) return;
                    issueGuestAccess({
                      variables: {
                        input: {
                          ...credentials,
                          idempotencyKey: retryKey(
                            `guest-access-${selectedSession.id}`,
                          ),
                          sessionId: selectedSession.id,
                        },
                      },
                    })
                      .then(response => {
                        const access =
                          response.data?.bmsPosIssueBoardGameGuestAccess;
                        if (!access) throw new Error(posText("สร้าง QR ไม่สำเร็จ"));
                        setGuestAccess(access);
                      })
                      .catch(cause =>
                        Alert.alert(
                          posText("สร้าง QR ไม่สำเร็จ"),
                          cause instanceof Error
                            ? cause.message
                            : posText("กรุณาลองใหม่"),
                        ),
                      );
                  }}
                />
              ) : null}
            </View>
            {selectedSession.nextAlertAt ? (
              <Text style={[typography.body, { color: colors.text }]}>
                {posText("รอบเวลาถัดไป")}{' '}
                {new Date(selectedSession.nextAlertAt).toLocaleTimeString(
                  posLocale(),
                  { hour: '2-digit', minute: '2-digit' },
                )}{' '}
                {posText("· เตือนก่อน") + " "}{selectedSession.alertBeforeMinutes} {" " + posText("นาที") + " "}</Text>
            ) : null}
            {seatingSessionIds.length > 1 ? (
              <>
                <Text style={[typography.bodyStrong, { color: colors.text }]}>
                  {posText("ชุดลูกค้าที่นั่งร่วมโต๊ะนี้") + " "}</Text>
                <Text style={[typography.caption, { color: colors.textSoft }]}>
                  {posText("แต่ละชุดมีเวลา ผู้เล่น เกม และบิลของตัวเอง เลือกชุดก่อนทำรายการ") + " "}</Text>
                <ScrollView
                  horizontal
                  style={{ flexGrow: 0 }}
                  contentContainerStyle={styles.horizontalList}
                >
                  {seatingSessionIds.map((id, index) => (
                    <Button
                      key={id}
                      label={posText("ชุด {v0}{v1}", { v0: index + 1, v1: id === selectedSession.id ? posText(" · กำลังดู") : '' })}
                      variant={
                        id === selectedSession.id ? 'primary' : 'secondary'
                      }
                      onPress={() =>
                        navigation.replace('BoardGameDetail', {
                          sessionId: id,
                        })
                      }
                    />
                  ))}
                </ScrollView>
              </>
            ) : null}
            <Text style={[typography.bodyStrong, { color: colors.text }]}>
              {posText("ย้าย / รวมโต๊ะ") + " "}</Text>
            <Text style={[typography.caption, { color: colors.textSoft }]}>
              {sharedSeating
                ? posText("โต๊ะนี้มีหลายชุดนั่งร่วมกัน — ย้ายไปโต๊ะว่างจะแยกเฉพาะชุดนี้ออกไป ส่วนรวมโต๊ะจะพาไปทั้งโต๊ะ")
                : posText("เวลา บิล ของบน tab และเกมที่ยืมยังเป็นของเดิมทุกใบ เปลี่ยนแค่ว่านั่งโต๊ะไหน")}
            </Text>
            <ScrollView
              horizontal
              // ค่าปริยายของ RN คือ flexGrow: 1 — แถบชิปต้องประกาศเอง ไม่ใช่รอดเพราะพ่อบังเอิญไม่มีความสูงแน่นอน
              style={{ flexGrow: 0 }}
              contentContainerStyle={styles.horizontalList}
            >
              {relocateTargets.map(target => {
                const merging = Boolean(target.openSession);
                const busyKey = `seating-${target.id}`;
                const movingGuestCount = merging
                  ? Number(
                      selectedTable?.openSession?.guestCount ??
                        selectedSession.guestCount,
                    )
                  : selectedSession.guestCount;
                const targetGuestCount = merging
                  ? Number(target.openSession?.guestCount ?? 0) +
                    movingGuestCount
                  : movingGuestCount;
                const overCapacity = targetGuestCount > target.seats;
                const relocate = (allowOverCapacity: boolean) => {
                  const operation = merging ? mergeSeating : moveSeating;
                  run(busyKey, async allowReservationConflict => {
                    await operation({
                      variables: {
                        input: {
                          ...inputCredentials,
                          idempotencyKey: retryKey(busyKey),
                          sessionId: selectedSession.id,
                          targetTableId: target.id,
                          allowOverCapacity,
                          allowReservationConflict,
                        },
                      },
                    });
                  }).catch(() => undefined);
                };
                return (
                  <Button
                    key={target.id}
                    label={`${target.code} · ${
                      merging
                        ? posText("รวมโต๊ะ")
                        : sharedSeating
                        ? posText("แยกมาที่นี่")
                        : posText("ย้ายมาที่นี่")
                    }`}
                    variant="secondary"
                    loading={working === busyKey}
                    onPress={() =>
                      Alert.alert(
                        merging
                          ? posText("รวมกับโต๊ะ {v0}", { v0: target.code })
                          : posText("ย้ายไปโต๊ะ {v0}", { v0: target.code }),
                        merging
                          ? posText("ทุกชุดที่โต๊ะนี้จะไปนั่งรวมกับโต๊ะปลายทาง โดยบิลและเวลาของแต่ละชุดยังแยกเดิม")
                          : sharedSeating
                          ? posText("เฉพาะชุดที่กำลังดูอยู่จะย้ายไปโต๊ะนั้น ชุดอื่นยังอยู่โต๊ะเดิม")
                          : posText("ทั้งโต๊ะจะย้ายไปโต๊ะนั้น โดยบิลและเวลายังเป็นของเดิม"),
                        [
                          { text: posText("กลับ") },
                          {
                            text: posText("ยืนยัน"),
                            onPress: () => {
                              if (overCapacity) {
                                Alert.alert(
                                  posText("จำนวนคนเกินความจุโต๊ะ"),
                                  posText("{v0} มี {v1} ที่นั่ง แต่จะมี {v2} คน", { v0: target.code, v1: target.seats, v2: targetGuestCount }),
                                  [
                                    { text: posText("กลับ") },
                                    {
                                      text: posText("ยืนยันอีกครั้ง"),
                                      onPress: () => relocate(true),
                                    },
                                  ],
                                );
                                return;
                              }
                              relocate(false);
                            },
                          },
                        ],
                      )
                    }
                  />
                );
              })}
            </ScrollView>
            {relocateTargets.length === 0 ? (
              <Text style={[typography.caption, { color: colors.textSoft }]}>
                {posText("สาขานี้ไม่มีโต๊ะอื่นให้ย้ายไป") + " "}</Text>
            ) : null}
            {selectedSession.status === 'CLOSING' ? (
              <>
                <Text style={[typography.numeric, { color: colors.text }]}>
                  {posText("฿")}{selectedSession.amountDue.toFixed(2)}
                </Text>
                {selectedSession.billingGroups
                  .filter(group => group.status === 'CLOSING')
                  .map(group => (
                    <Button
                      key={group.id}
                      label={posText("ไปชำระกลุ่ม {v0} · ฿{v1}", { v0: group.groupNo, v1: (
                        group.amountDue + group.tabAmount
                      ).toFixed(2) })}
                      fullWidth
                      onPress={() => openBillingGroupCheckout(group.id)}
                    />
                  ))}
              </>
            ) : (
              <>
                {selectedSession.billingGroups.length > 1 ? (
                  <>
                    <Text
                      style={[typography.bodyStrong, { color: colors.text }]}
                    >
                      {posText("กลุ่มบิล") + " "}</Text>
                    {openBillingGroups.length > 1 ? (
                      <View style={{ gap: spacing.sm }}>
                        <Text
                          style={[
                            typography.caption,
                            { color: colors.textSoft },
                          ]}
                        >
                          {posText("รวมกลุ่มก่อนปิดเพื่อชำระครั้งเดียว หรือแยกกลุ่มไปโต๊ะว่าง") + " "}</Text>
                        {openBillingGroups.slice(1).map(sourceGroup => {
                          const targetGroup = openBillingGroups[0];
                          const mergeKey = `merge-group-${sourceGroup.id}-${targetGroup.id}`;
                          return (
                            <Button
                              key={mergeKey}
                              label={posText("รวมกลุ่ม {v0} เข้ากลุ่ม {v1}", { v0: sourceGroup.groupNo, v1: targetGroup.groupNo })}
                              variant="secondary"
                              loading={working === mergeKey}
                              onPress={() =>
                                Alert.alert(
                                  posText("รวมเป็นบิลเดียว"),
                                  posText("ผู้เล่นและของบนบิลกลุ่ม {v0} จะย้ายเข้ากลุ่ม {v1}", { v0: sourceGroup.groupNo, v1: targetGroup.groupNo }),
                                  [
                                    { text: posText("กลับ") },
                                    {
                                      text: posText("ยืนยันรวมบิล"),
                                      onPress: () =>
                                        run(mergeKey, async () => {
                                          await mergeBillingGroups({
                                            variables: {
                                              input: {
                                                ...inputCredentials,
                                                idempotencyKey:
                                                  retryKey(mergeKey),
                                                sourceBillingGroupId:
                                                  sourceGroup.id,
                                                targetBillingGroupId:
                                                  targetGroup.id,
                                              },
                                            },
                                          });
                                        }),
                                    },
                                  ],
                                )
                              }
                            />
                          );
                        })}
                        {selectedSession.games.some(
                          loan => loan.status === 'CHECKED_OUT',
                        ) ||
                        selectedSession.identityHolds.some(
                          hold => hold.status === 'HELD',
                        ) ? (
                          <View style={{ gap: spacing.xs }}>
                            <Text
                              style={[
                                typography.captionStrong,
                                { color: colors.text },
                              ]}
                            >
                              {posText("เกมและบัตรที่จะย้ายตามกลุ่ม") + " "}</Text>
                            <Text
                              style={[
                                typography.caption,
                                { color: colors.textSoft },
                              ]}
                            >
                              {posText("ไม่เลือก = ทรัพย์สินยังอยู่โต๊ะเดิม · บัตรที่ผูกกับเกมจะเลือกเกมให้อัตโนมัติ") + " "}</Text>
                            <View style={styles.wrap}>
                              {selectedSession.games
                                .filter(loan => loan.status === 'CHECKED_OUT')
                                .map(loan => {
                                  const selected = detachLoanIds.includes(
                                    loan.id,
                                  );
                                  return (
                                    <Pressable
                                      key={`detach-loan-${loan.id}`}
                                      accessibilityRole="checkbox"
                                      accessibilityState={{ checked: selected }}
                                      onPress={() => {
                                        setDetachLoanIds(ids =>
                                          selected
                                            ? ids.filter(id => id !== loan.id)
                                            : [...new Set([...ids, loan.id])],
                                        );
                                        if (selected) {
                                          setDetachHoldIds(ids =>
                                            ids.filter(
                                              id =>
                                                selectedSession.identityHolds.find(
                                                  hold => hold.id === id,
                                                )?.loanId !== loan.id,
                                            ),
                                          );
                                        }
                                      }}
                                      style={[
                                        styles.detachAssetChip,
                                        {
                                          backgroundColor: selected
                                            ? colors.primary
                                            : colors.surface2,
                                          borderColor: selected
                                            ? colors.primary
                                            : colors.border,
                                        },
                                      ]}
                                    >
                                      <Text
                                        style={[
                                          typography.captionStrong,
                                          {
                                            color: selected
                                              ? colors.primaryText
                                              : colors.text,
                                          },
                                        ]}
                                      >
                                        {posText("เกม ·") + " "}{loan.title ?? loan.copyCode ?? posText("ไม่ระบุชื่อ")}
                                      </Text>
                                    </Pressable>
                                  );
                                })}
                              {selectedSession.identityHolds
                                .filter(hold => hold.status === 'HELD')
                                .map(hold => {
                                  const selected = detachHoldIds.includes(
                                    hold.id,
                                  );
                                  return (
                                    <Pressable
                                      key={`detach-hold-${hold.id}`}
                                      accessibilityRole="checkbox"
                                      accessibilityState={{ checked: selected }}
                                      onPress={() => {
                                        setDetachHoldIds(ids =>
                                          selected
                                            ? ids.filter(id => id !== hold.id)
                                            : [...new Set([...ids, hold.id])],
                                        );
                                        if (!selected && hold.loanId) {
                                          setDetachLoanIds(ids => [
                                            ...new Set([...ids, hold.loanId!]),
                                          ]);
                                        }
                                      }}
                                      style={[
                                        styles.detachAssetChip,
                                        {
                                          backgroundColor: selected
                                            ? colors.primary
                                            : colors.surface2,
                                          borderColor: selected
                                            ? colors.primary
                                            : colors.border,
                                        },
                                      ]}
                                    >
                                      <Text
                                        style={[
                                          typography.captionStrong,
                                          {
                                            color: selected
                                              ? colors.primaryText
                                              : colors.text,
                                          },
                                        ]}
                                      >
                                        {posText("บัตร ·") + " "}{hold.holderName ?? hold.documentKind}
                                      </Text>
                                    </Pressable>
                                  );
                                })}
                            </View>
                          </View>
                        ) : null}
                        {freeDetachTargets.length > 0 ? (
                          <ScrollView
                            horizontal
                            style={{ flexGrow: 0 }}
                            contentContainerStyle={styles.horizontalList}
                          >
                            {openBillingGroups.flatMap(group =>
                              freeDetachTargets.map(target => {
                                const detachKey = `detach-group-${group.id}-${target.id}`;
                                const groupGuests = selectedSession.participants.filter(
                                  participant =>
                                    participant.billingGroupId === group.id &&
                                    !participant.leftAt,
                                ).length;
                                const executeDetach = (
                                  allowOverCapacity: boolean,
                                ) =>
                                  run(detachKey, async allowReservationConflict => {
                                    const response = await detachBillingGroup({
                                      variables: {
                                        input: {
                                          ...inputCredentials,
                                          idempotencyKey:
                                            retryKey(detachKey),
                                          billingGroupId: group.id,
                                          targetTableId: target.id,
                                          loanIds: detachLoanIds,
                                          identityHoldIds: detachHoldIds,
                                          allowOverCapacity,
                                          allowReservationConflict,
                                        },
                                      },
                                    });
                                    const nextSessionId =
                                      response.data
                                        ?.bmsPosDetachBoardGameBillingGroup
                                        .sessionId;
                                    if (!nextSessionId)
                                      throw new Error(posText("แยกกลุ่มไม่สำเร็จ"));
                                    setDetachLoanIds([]);
                                    setDetachHoldIds([]);
                                    navigation.replace('BoardGameDetail', {
                                      sessionId: nextSessionId,
                                    });
                                  });
                                return (
                                  <Button
                                    key={detachKey}
                                    label={posText("กลุ่ม {v0} → {v1}", { v0: group.groupNo, v1: target.code })}
                                    variant="secondary"
                                    loading={working === detachKey}
                                    onPress={() => {
                                      const overCapacity =
                                        groupGuests > target.seats;
                                      Alert.alert(
                                        posText("แยกกลุ่ม {v0} ไป {v1}", { v0: group.groupNo, v1: target.code }),
                                        posText("ย้ายผู้เล่น {v0} คน ของบนบิล เกม {v1} รายการ และบัตร {v2} รายการไปโต๊ะใหม่", { v0: groupGuests, v1: detachLoanIds.length, v2: detachHoldIds.length }),
                                        [
                                          { text: posText("กลับ") },
                                          {
                                            text: posText("ยืนยัน"),
                                            onPress: () => {
                                              if (overCapacity) {
                                                Alert.alert(
                                                  posText("จำนวนคนเกินความจุโต๊ะ"),
                                                  posText("{v0} มี {v1} ที่นั่ง แต่กลุ่มนี้มี {v2} คน", { v0: target.code, v1: target.seats, v2: groupGuests }),
                                                  [
                                                    { text: posText("กลับ") },
                                                    {
                                                      text: posText("ยืนยันอีกครั้ง"),
                                                      onPress: () =>
                                                        executeDetach(true),
                                                    },
                                                  ],
                                                );
                                                return;
                                              }
                                              executeDetach(false);
                                            },
                                          },
                                        ],
                                      );
                                    }}
                                  />
                                );
                              }),
                            )}
                          </ScrollView>
                        ) : null}
                      </View>
                    ) : null}
                    {selectedSession.billingGroups.map(group => (
                      <View key={group.id} style={styles.between}>
                        <Text
                          style={[
                            typography.body,
                            { color: colors.text, flex: 1 },
                          ]}
                        >
                          {posText("กลุ่ม") + " "}{group.groupNo} ·{' '}
                          {group.status === 'OPEN'
                            ? posText("กำลังเล่น")
                            : group.status === 'CLOSING'
                            ? posText("รอชำระ")
                            : posText("ชำระแล้ว")}
                          {' · '}{posText("฿") + " "}{(group.amountDue + group.tabAmount).toFixed(2)}
                        </Text>
                        {group.status === 'OPEN' ? (
                          <Button
                            label={posText("ปิดบิล/เก็บเงิน")}
                            variant="secondary"
                            loading={working === `close-group-${group.id}`}
                            onPress={() =>
                              Alert.alert(
                                posText("ปิดบิลกลุ่ม {v0}", { v0: group.groupNo }),
                                posText("ค่าเวลาของกลุ่มนี้จะหยุดตรงนี้ ส่วนกลุ่มอื่นยังเล่นต่อ"),
                                [
                                  { text: posText("กลับ") },
                                  {
                                    text: posText("ยืนยัน"),
                                    onPress: () => {
                                      run(
                                        `close-group-${group.id}`,
                                        async () => {
                                          const response =
                                            await closeBillingGroup({
                                              variables: {
                                                input: {
                                                  ...inputCredentials,
                                                  idempotencyKey: retryKey(
                                                    `close-group-${group.id}`,
                                                  ),
                                                  billingGroupId: group.id,
                                                },
                                              },
                                            });
                                          const closed =
                                            response.data
                                              ?.bmsPosCloseBoardGameBillingGroup
                                              .groups[0];
                                          if (!closed?.id)
                                            throw new Error(posText("ปิดบิลไม่สำเร็จ"));
                                          openBillingGroupCheckout(closed.id);
                                        },
                                      );
                                    },
                                  },
                                ],
                              )
                            }
                          />
                        ) : group.status === 'CLOSING' ? (
                          <Button
                            label={posText("ไปชำระ")}
                            onPress={() => openBillingGroupCheckout(group.id)}
                          />
                        ) : null}
                      </View>
                    ))}
                  </>
                ) : null}
                <Text style={[typography.bodyStrong, { color: colors.text }]}>
                  {posText("ของที่สั่งเข้าบิล") + " "}</Text>
                <Text style={[typography.caption, { color: colors.textSoft }]}>
                  {posText("ของที่ส่งให้ลูกค้าแล้วจะถูกจองสต็อกทันที และรวมกับค่าเวลาเมื่อชำระ") + " "}</Text>
                {selectedSession.billingGroups.map(group => {
                  const draft = tabDrafts[group.id] ?? { sku: '', qty: '1' };
                  return (
                    <View key={`tab-${group.id}`} style={{ gap: spacing.sm }}>
                      {selectedSession.billingGroups.length > 1 ? (
                        <Text
                          style={[
                            typography.captionStrong,
                            { color: colors.text },
                          ]}
                        >
                          {posText("กลุ่ม") + " "}{group.groupNo} {" " + posText("· ของบนบิล ฿") + " "}{group.tabAmount.toFixed(2)}
                        </Text>
                      ) : null}
                      {group.tabItems.length === 0 ? (
                        <Text
                          style={[
                            typography.caption,
                            { color: colors.textMuted },
                          ]}
                        >
                          {posText("ยังไม่มีสินค้าในบิลนี้") + " "}</Text>
                      ) : null}
                      {group.tabItems.map(item => (
                        <View key={item.id} style={styles.between}>
                          <Text
                            style={[
                              typography.body,
                              { color: colors.text, flex: 1 },
                            ]}
                          >
                            {item.productName} × {item.packQty}
                            {item.unitName ? ` ${item.unitName}` : ''}
                            {item.modifierNames.length
                              ? ` · ${item.modifierNames.join(', ')}`
                              : ''}
                          </Text>
                          {group.status === 'OPEN' ? (
                            <Button
                              label={posText("เอาออก")}
                              variant="danger"
                              loading={working === `tab-remove-${item.id}`}
                              onPress={() =>
                                run(`tab-remove-${item.id}`, async () => {
                                  await removeTabItem({
                                    variables: {
                                      input: {
                                        ...inputCredentials,
                                        idempotencyKey: retryKey(
                                          `tab-remove-${item.id}`,
                                        ),
                                        billingGroupId: group.id,
                                        itemId: item.id,
                                        reason: null,
                                      },
                                    },
                                  });
                                })
                              }
                            />
                          ) : null}
                        </View>
                      ))}
                      {group.status === 'OPEN' ? (
                        <View style={styles.row}>
                          <TextInput
                            value={draft.sku}
                            onChangeText={sku =>
                              setTabDrafts(previous => ({
                                ...previous,
                                [group.id]: { ...draft, sku },
                              }))
                            }
                            placeholder={posText("บาร์โค้ด / SKU")}
                            placeholderTextColor={colors.textSoft}
                            autoCapitalize="characters"
                            style={[inputStyle, styles.flex]}
                          />
                          <TextInput
                            value={draft.qty}
                            onChangeText={qty =>
                              setTabDrafts(previous => ({
                                ...previous,
                                [group.id]: { ...draft, qty },
                              }))
                            }
                            placeholder={posText("จำนวน")}
                            placeholderTextColor={colors.textSoft}
                            keyboardType="number-pad"
                            style={[inputStyle, styles.groupInput]}
                          />
                          <Button
                            label={posText("เพิ่มเข้าบิล")}
                            disabled={!draft.sku.trim()}
                            loading={working === `tab-add-${group.id}`}
                            onPress={() => {
                              const qty = Number(draft.qty);
                              if (
                                !Number.isInteger(qty) ||
                                qty < 1 ||
                                qty > 9999
                              ) {
                                Alert.alert(
                                  posText("จำนวนไม่ถูกต้อง"),
                                  posText("ระบุจำนวนเต็มตั้งแต่ 1 ถึง 9,999"),
                                );
                                return;
                              }
                              run(`tab-add-${group.id}`, async () => {
                                await addTabItem({
                                  variables: {
                                    input: {
                                      ...inputCredentials,
                                      idempotencyKey: retryKey(
                                        `tab-add-${group.id}`,
                                      ),
                                      billingGroupId: group.id,
                                      sku: draft.sku.trim(),
                                      size: null,
                                      packCode: null,
                                      packQty: qty,
                                      modifierCodes: [],
                                      note: null,
                                    },
                                  },
                                });
                                setTabDrafts(previous => ({
                                  ...previous,
                                  [group.id]: { sku: '', qty: '1' },
                                }));
                              });
                            }}
                          />
                        </View>
                      ) : null}
                    </View>
                  );
                })}
                <Text style={[typography.bodyStrong, { color: colors.text }]}>
                  {posText("ผู้เล่น") + " "}</Text>
                {selectedSession.participants.map((participant, index) => (
                  <View key={participant.id} style={styles.between}>
                    <Text
                      style={[
                        typography.body,
                        {
                          color: participant.leftAt
                            ? colors.textMuted
                            : colors.text,
                          flex: 1,
                        },
                      ]}
                    >
                      {participant.displayName || posText("ผู้เล่น {v0}", { v0: index + 1 })} ·{' '}
                      {participant.participantType ?? '-'} {" " + posText("· ฿") + " "}{(participant.hourlyRate ?? 0).toFixed(2)}{posText("/ชม. · บิล")}{' '}
                      {participant.billingGroupNo ?? 1}
                      {participant.timeMode === 'DURATION' &&
                      participant.plannedEndAt
                        ? posText(" · ถึง {v0}", { v0: new Date(
                            participant.plannedEndAt,
                          ).toLocaleTimeString(posLocale(), {
                            hour: '2-digit',
                            minute: '2-digit',
                          }) })
                        : participant.timeMode === 'SESSION_END'
                        ? posText(" · ตามเวลาของโต๊ะ")
                        : posText(" · ตามเวลาจริง")}
                      {participant.leftAt ? posText(" · ออกแล้ว") : ''}
                    </Text>
                    {!participant.leftAt &&
                    participant.billingGroupStatus === 'OPEN' ? (
                      <Button
                        label={posText("ออก")}
                        variant="ghost"
                        loading={working === `leave-${participant.id}`}
                        onPress={() =>
                          run(`leave-${participant.id}`, async () => {
                            await leaveParticipant({
                              variables: {
                                input: {
                                  ...inputCredentials,
                                  idempotencyKey: retryKey(
                                    `leave-${participant.id}`,
                                  ),
                                  sessionId: selectedSession.id,
                                  participantId: participant.id,
                                },
                              },
                            });
                          })
                        }
                      />
                    ) : null}
                  </View>
                ))}
                <View style={styles.wrap}>
                  {activeRates.map(rate => (
                    <Button
                      key={rate.id}
                      label={rate.name}
                      variant={
                        participantRateId === rate.id ? 'primary' : 'secondary'
                      }
                      onPress={() => setParticipantRateId(rate.id)}
                    />
                  ))}
                </View>
                <TextInput
                  value={memberSearch}
                  onChangeText={value => {
                    setMemberSearch(value);
                    setSelectedMember(null);
                  }}
                  placeholder={posText("ค้นหาสมาชิกด้วยชื่อ เลขสมาชิก หรือเบอร์โทร")}
                  placeholderTextColor={colors.textSoft}
                  style={inputStyle}
                />
                {memberSearch.trim().length >= 3 && !selectedMember ? (
                  <View style={styles.wrap}>
                    {(members.data?.bmsPosMemberSearch.members ?? [])
                      .slice(0, 5)
                      .map(member => (
                        <Button
                          key={member.customerId}
                          label={`${member.name}${
                            member.memberNo ? ` · ${member.memberNo}` : ''
                          }`}
                          variant="secondary"
                          onPress={() => chooseMember(member)}
                        />
                      ))}
                  </View>
                ) : null}
                {selectedMember ? (
                  <Text
                    style={[
                      typography.captionStrong,
                      { color: colors.success },
                    ]}
                  >
                    {posText("สมาชิกที่เลือก:") + " "}{selectedMember.name}
                    {selectedMember.memberNo
                      ? ` · ${selectedMember.memberNo}`
                      : ''}
                  </Text>
                ) : null}
                <Text
                  style={[typography.captionStrong, { color: colors.text }]}
                >
                  {posText("เวลาของผู้เล่นใหม่") + " "}</Text>
                <View style={styles.wrap}>
                  <Button
                    label={posText("ตามเวลาจริง")}
                    variant={
                      participantTimeMode === 'ACTUAL'
                        ? 'primary'
                        : 'secondary'
                    }
                    onPress={() => setParticipantTimeMode('ACTUAL')}
                  />
                  {selectedSession.billingMode === 'FIXED_DURATION' ? (
                    <Button
                      label={posText("ตามเวลาของโต๊ะ")}
                      variant={
                        participantTimeMode === 'SESSION_END'
                          ? 'primary'
                          : 'secondary'
                      }
                      onPress={() => setParticipantTimeMode('SESSION_END')}
                    />
                  ) : null}
                  <Button
                    label={posText("ซื้อเวลาแยกคน")}
                    variant={
                      participantTimeMode === 'DURATION'
                        ? 'primary'
                        : 'secondary'
                    }
                    onPress={() => setParticipantTimeMode('DURATION')}
                  />
                </View>
                {participantTimeMode === 'DURATION' ? (
                  <TextInput
                    value={participantDurationMinutes}
                    onChangeText={setParticipantDurationMinutes}
                    placeholder={posText("จำนวนนาที เช่น 60")}
                    placeholderTextColor={colors.textSoft}
                    keyboardType="number-pad"
                    style={inputStyle}
                  />
                ) : null}
                <View style={styles.row}>
                  <TextInput
                    value={participantName}
                    onChangeText={setParticipantName}
                    placeholder={posText("ชื่อผู้เล่นเพิ่ม")}
                    placeholderTextColor={colors.textSoft}
                    style={[inputStyle, styles.flex]}
                  />
                  <TextInput
                    value={participantGroup}
                    onChangeText={setParticipantGroup}
                    placeholder={posText("กลุ่ม")}
                    placeholderTextColor={colors.textSoft}
                    keyboardType="number-pad"
                    style={[inputStyle, styles.groupInput]}
                  />
                  <Button
                    label={posText("เพิ่ม")}
                    disabled={!participantRateId}
                    loading={
                      working === `add-participant-${selectedSession.id}`
                    }
                    onPress={() => submitAdditionalParticipant()}
                  />
                </View>

                <Text style={[typography.bodyStrong, { color: colors.text }]}>
                  {posText("เกมที่ยืม") + " "}</Text>
                {selectedSession.games
                  .filter(game => game.status === 'CHECKED_OUT')
                  .map(game => (
                    <View key={game.id} style={styles.between}>
                      <Text
                        style={[
                          typography.body,
                          { color: colors.text, flex: 1 },
                        ]}
                      >
                        {game.title} · {game.copyCode}
                      </Text>
                      <View style={styles.wrap}>
                        <Button
                          label={posText("คืนปกติ")}
                          variant="secondary"
                          loading={working === `return-${game.id}`}
                          onPress={() =>
                            run(`return-${game.id}`, async () => {
                              await returnCopy({
                                variables: {
                                  input: {
                                    ...inputCredentials,
                                    idempotencyKey: retryKey(
                                      `return-${game.id}`,
                                    ),
                                    loanId: game.id,
                                    status: 'RETURNED',
                                    copyStatus: 'AVAILABLE',
                                    returnNote: returnNote.trim() || null,
                                  },
                                },
                              });
                              setReturnNote('');
                            })
                          }
                        />
                        <Button
                          label={posText("มีปัญหา")}
                          variant="danger"
                          onPress={() =>
                            run(`issue-${game.id}`, async () => {
                              await returnCopy({
                                variables: {
                                  input: {
                                    ...inputCredentials,
                                    idempotencyKey: retryKey(
                                      `issue-${game.id}`,
                                    ),
                                    loanId: game.id,
                                    status: 'ISSUE',
                                    copyStatus: 'NEEDS_CHECK',
                                    returnNote:
                                      returnNote.trim() ||
                                      posText("พนักงานระบุว่าต้องตรวจกล่อง"),
                                  },
                                },
                              });
                              setReturnNote('');
                            })
                          }
                        />
                      </View>
                    </View>
                  ))}
                <TextInput
                  value={returnNote}
                  onChangeText={setReturnNote}
                  placeholder={posText("หมายเหตุสภาพเกมตอนคืน")}
                  placeholderTextColor={colors.textSoft}
                  style={inputStyle}
                />
                <ScrollView
                  horizontal
                  // ค่าปริยายของ RN คือ flexGrow: 1 — วันนี้อยู่ใน ScrollView แนวตั้งจึงไม่มีที่ให้ขยาย
                  // แต่ประกาศไว้ให้ตรงกับเจตนา ไม่ใช่รอดเพราะบังเอิญ
                  style={{ flexGrow: 0 }}
                  contentContainerStyle={styles.horizontalList}
                >
                  {availableCopies.map(copy => (
                    <Button
                      key={copy.id}
                      label={`${copy.title} · ${copy.copyCode}`}
                      variant="secondary"
                      loading={working === `loan-${copy.id}`}
                      onPress={() =>
                        run(`loan-${copy.id}`, async () => {
                          await checkoutCopy({
                            variables: {
                              input: {
                                ...inputCredentials,
                                idempotencyKey: retryKey(`loan-${copy.id}`),
                                sessionId: selectedSession.id,
                                copyId: copy.id,
                              },
                            },
                          });
                        })
                      }
                    />
                  ))}
                </ScrollView>
                {availableCopies.length === 0 ? (
                  <Text
                    style={[typography.caption, { color: colors.textMuted }]}
                  >
                    {posText("ไม่มีกล่องเกมที่พร้อมยืมในสาขานี้") + " "}</Text>
                ) : null}

                {/* บัตรที่รับไว้ค้ำกล่องเกม (`9.93`)
                    อยู่ติดกับกล่องเกมเพราะเป็นการกระทำเดียวกันที่เคาน์เตอร์: ยื่นกล่อง รับบัตร ·
                    **จอนี้ไม่มีทางอ่านเลขเต็ม** — เครื่องขายเป็นจอที่แชร์กันและหันออกทางลูกค้า
                    การอ่านเลขอยู่หลังบ้านอย่างเดียว (board_game.identity.reveal) */}
                <Text style={[typography.bodyStrong, { color: colors.text }]}>
                  {posText("บัตรที่รับไว้") + " "}</Text>
                {selectedSession.identityHolds.filter(
                  hold => hold.status === 'HELD',
                ).length === 0 ? (
                  <Text
                    style={[typography.caption, { color: colors.textMuted }]}
                  >
                    {posText("ไม่ได้ถือบัตรของโต๊ะนี้ไว้") + " "}</Text>
                ) : null}
                {selectedSession.identityHolds
                  .filter(hold => hold.status === 'HELD')
                  .map(hold => (
                    <View key={hold.id} style={styles.between}>
                      <Text
                        style={[
                          typography.body,
                          { color: colors.text, flex: 1 },
                        ]}
                      >
                        {hold.holderName ?? '-'} ·{' '}
                        {IDENTITY_KIND_LABEL[hold.documentKind] ??
                          hold.documentKind}
                        {hold.documentNumberTail
                          ? posText(" · ลงท้าย {v0}", { v0: hold.documentNumberTail })
                          : posText(" · ไม่ได้บันทึกเลข")}
                      </Text>
                      <Button
                        label={posText("คืนบัตร")}
                        variant="secondary"
                        loading={working === `id-release-${hold.id}`}
                        onPress={() =>
                          run(`id-release-${hold.id}`, async () => {
                            await releaseIdentityHold({
                              variables: {
                                input: {
                                  ...inputCredentials,
                                  idempotencyKey: retryKey(
                                    `id-release-${hold.id}`,
                                  ),
                                  holdId: hold.id,
                                  note: null,
                                },
                              },
                            });
                          })
                        }
                      />
                    </View>
                  ))}
                <ScrollView
                  horizontal
                  style={{ flexGrow: 0 }}
                  contentContainerStyle={styles.horizontalList}
                >
                  {IDENTITY_KIND_ORDER.map(kind => (
                    <Button
                      key={kind}
                      label={IDENTITY_KIND_LABEL[kind]}
                      variant={documentKind === kind ? 'primary' : 'secondary'}
                      onPress={() => setDocumentKind(kind)}
                    />
                  ))}
                </ScrollView>
                <TextInput
                  value={holderName}
                  onChangeText={setHolderName}
                  placeholder={posText("ชื่อบนบัตร")}
                  placeholderTextColor={colors.textSoft}
                  style={inputStyle}
                />
                {/* เลขไม่บังคับ — ร้านที่เก็บแต่ตัวบัตรจริงก็ยังได้ด่านตอนปิดบิล */}
                <TextInput
                  value={documentNumber}
                  onChangeText={setDocumentNumber}
                  placeholder={posText("เลขบัตร (ไม่บังคับ)")}
                  placeholderTextColor={colors.textSoft}
                  style={inputStyle}
                />
                <Button
                  label={posText("รับบัตรไว้")}
                  variant="secondary"
                  disabled={!holderName.trim()}
                  loading={working === 'identity-hold'}
                  onPress={() =>
                    run('identity-hold', async () => {
                      await takeIdentityHold({
                        variables: {
                          input: {
                            ...inputCredentials,
                            idempotencyKey: retryKey('identity-hold'),
                            sessionId: selectedSession.id,
                            documentKind,
                            holderName: holderName.trim(),
                            documentNumber: documentNumber.trim() || null,
                            // ผูกกับกล่องเกมและสมาชิกทำที่หลังบ้าน — จอเครื่องขายเก็บแค่
                            // สิ่งที่คนหน้าเคาน์เตอร์เห็นอยู่ตรงหน้า
                            loanId: null,
                            customerId: null,
                            note: null,
                          },
                        },
                      });
                      setHolderName('');
                      setDocumentNumber('');
                    })
                  }
                />

                <TextInput
                  value={cancelReason}
                  onChangeText={setCancelReason}
                  placeholder={posText("เหตุผลยกเลิก session (กรอกเมื่อต้องยกเลิก)")}
                  placeholderTextColor={colors.textSoft}
                  style={inputStyle}
                />

                <View style={styles.wrap}>
                  {selectedSession.billingMode === 'FIXED_DURATION' ? (
                    <Button
                      label={posText("เพิ่มเวลา 30 นาที")}
                      variant="secondary"
                      loading={working === `extend-${selectedSession.id}`}
                      onPress={() =>
                        run(`extend-${selectedSession.id}`, async () => {
                          const start = new Date(
                            selectedSession.startedAt,
                          ).getTime();
                          const end = new Date(
                            selectedSession.expectedEndAt ??
                              selectedSession.startedAt,
                          ).getTime();
                          const currentMinutes = Math.max(
                            1,
                            Math.round((end - start) / 60000),
                          );
                          await adjustTiming({
                            variables: {
                              input: {
                                ...inputCredentials,
                                idempotencyKey: retryKey(
                                  `extend-${selectedSession.id}`,
                                ),
                                sessionId: selectedSession.id,
                                billingMode: 'FIXED_DURATION',
                                expectedDurationMinutes: currentMinutes + 30,
                                alertBeforeMinutes:
                                  selectedSession.alertBeforeMinutes,
                              },
                            },
                          });
                        })
                      }
                    />
                  ) : null}
                  <Button
                    label={
                      openBillingGroups.length > 1
                        ? posText("ปิดเวลาทุกกลุ่ม")
                        : posText("ปิดเวลา/คิดเงิน")
                    }
                    loading={working === `close-session-${selectedSession.id}`}
                    onPress={() =>
                      Alert.alert(
                        posText("ปิดเวลาและคิดเงิน"),
                        openBillingGroups.length > 1
                          ? posText("ระบบจะแช่ยอดเป็น {v0} บิลแยกกัน หากต้องการใบเสร็จเดียวให้กลับไปรวมกลุ่มก่อน", { v0: openBillingGroups.length })
                          : posText("ระบบจะ freeze ค่าเวลาตามผู้เล่นและอัตราปัจจุบัน หลังจากนี้แก้รายการไม่ได้"),
                        [
                          { text: posText("กลับ") },
                          {
                            text:
                              openBillingGroups.length > 1
                                ? posText("ปิดแยก {v0} บิล", { v0: openBillingGroups.length })
                                : posText("ยืนยัน"),
                            onPress: () => {
                              run(
                                `close-session-${selectedSession.id}`,
                                async () => {
                                  const response = await closeSession({
                                    variables: {
                                      input: {
                                        ...inputCredentials,
                                        idempotencyKey: retryKey(
                                          `close-session-${selectedSession.id}`,
                                        ),
                                        sessionId: selectedSession.id,
                                        reason: null,
                                      },
                                    },
                                  });
                                  const bill =
                                    response.data?.bmsPosCloseBoardGameSession;
                                  if (
                                    !bill?.sessionId ||
                                    bill.groups.length === 0
                                  )
                                    throw new Error(posText("ปิดเวลาไม่สำเร็จ"));
                                  if (bill.groups.length === 1) {
                                    openBillingGroupCheckout(bill.groups[0].id);
                                  } else {
                                    Alert.alert(
                                      posText("ปิดเวลาทุกกลุ่มแล้ว"),
                                      posText("มี {v0} บิลรอชำระ เลือกเก็บทีละกลุ่ม", { v0: bill.groups.length }),
                                    );
                                  }
                                },
                              );
                            },
                          },
                        ],
                      )
                    }
                  />
                  <Button
                    label={posText("ยกเลิก session")}
                    variant="danger"
                    disabled={!cancelReason.trim()}
                    onPress={() =>
                      Alert.alert(posText("ยกเลิก session"), cancelReason.trim(), [
                        { text: posText("กลับ") },
                        {
                          text: posText("ยืนยันยกเลิก"),
                          style: 'destructive',
                          onPress: () => {
                            run(
                              `cancel-session-${selectedSession.id}`,
                              async () => {
                                await cancelSession({
                                  variables: {
                                    input: {
                                      ...inputCredentials,
                                      idempotencyKey: retryKey(
                                        `cancel-session-${selectedSession.id}`,
                                      ),
                                      sessionId: selectedSession.id,
                                      reason: cancelReason.trim(),
                                    },
                                  },
                                });
                                setCancelReason('');
                                navigation.popToTop();
                              },
                            );
                          },
                        },
                      ])
                    }
                  />
                </View>
              </>
            )}
          </Card>
        ) : null}
      </ScrollView>
      <Modal
        transparent
        visible={Boolean(guestAccess)}
        animationType="fade"
        onRequestClose={() => setGuestAccess(null)}
      >
        <View style={[styles.callOverlay, { backgroundColor: colors.overlay }]}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setGuestAccess(null)}
          />
          {guestAccess && deviceTarget ? (
            <View
              style={[
                styles.qrPanel,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <Text style={[typography.title, { color: colors.text }]}>
                {posText("QR เรียกพนักงาน") + " "}</Text>
              <Text style={[typography.body, { color: colors.textMuted }]}>
                {posText("ให้ลูกค้าที่") + " "}{guestAccess.tableName || guestAccess.tableCode}{' '}
                {posText("สแกนจากเครื่องของตน") + " "}</Text>
              <View style={styles.qrCanvas}>
                <QRCode
                  value={new URL(
                    `/bg/${guestAccess.token}`,
                    deviceTarget.serverUrl,
                  ).toString()}
                  size={220}
                  backgroundColor="#ffffff"
                  color="#0f172a"
                />
              </View>
              <Button
                label={posText("แชร์ลิงก์")}
                fullWidth
                onPress={() => {
                  const url = new URL(
                    `/bg/${guestAccess.token}`,
                    deviceTarget.serverUrl,
                  ).toString();
                  Share.share({ message: url }).catch(() => undefined);
                }}
              />
              <Button
                label={posText("ปิด")}
                variant="ghost"
                fullWidth
                onPress={() => setGuestAccess(null)}
              />
            </View>
          ) : null}
        </View>
      </Modal>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  between: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  detachAssetChip: {
    minHeight: 40,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    justifyContent: 'center',
  },
  flex: { flex: 1, minWidth: 0 },
  reservationCard: { gap: 12 },
  reservationEditBadge: {
    minHeight: 30,
    borderRadius: 999,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reservationForm: { gap: 10 },
  reservationFieldRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  reservationField: { flex: 1, minWidth: 0, gap: 5 },
  reservationTimeField: { width: 112, flexShrink: 0, gap: 5 },
  reservationPickerTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  reservationPickerGlyph: { fontSize: 16 },
  reservationPickerPanel: {
    width: '100%',
    maxWidth: 420,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    padding: 16,
    gap: 12,
  },
  reservationOptionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-end',
    gap: 10,
  },
  reservationDurationBlock: { flex: 1, minWidth: 0, gap: 5 },
  reservationDurationRow: { flexDirection: 'row', gap: 4 },
  reservationDurationChip: {
    flex: 1,
    minHeight: 42,
    minWidth: 0,
    paddingHorizontal: 4,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reservationDurationInput: {
    width: 68,
    minHeight: 42,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 9,
    paddingHorizontal: 8,
    textAlign: 'center',
  },
  reservationPartyBlock: { width: 130, flexShrink: 0, gap: 5 },
  reservationStepper: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    overflow: 'hidden',
  },
  reservationStepperButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reservationPartyInput: {
    width: 42,
    height: 44,
    paddingHorizontal: 2,
    textAlign: 'center',
  },
  reservationTableGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'stretch',
    gap: 8,
  },
  reservationTableTile: {
    flexGrow: 1,
    flexBasis: '47%',
    minWidth: 132,
    minHeight: 52,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    justifyContent: 'center',
  },
  reservationTableTileTablet: { flexBasis: '23%' },
  reservationListHeader: {
    marginTop: 2,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  reservationFilterRow: { flexDirection: 'row', gap: 8 },
  reservationSearchInput: { flex: 1, minWidth: 0 },
  reservationFilterDateWrap: {
    width: 142,
    flexShrink: 0,
    position: 'relative',
  },
  reservationDateInput: { width: '100%', paddingRight: 34 },
  reservationDateClear: {
    position: 'absolute',
    right: 8,
    top: 8,
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  openPanel: { gap: 16 },
  openPanelWide: { flexDirection: 'row', alignItems: 'flex-start' },
  openForm: { flex: 1, minWidth: 0, gap: 12 },
  openSummary: {
    minWidth: 0,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
    padding: 16,
    gap: 12,
  },
  openSummaryWide: { width: 292, flexShrink: 0 },
  sectionHeading: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  stepBadge: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  fieldBlock: { gap: 6 },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: '#94a3b833' },
  quantityControl: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  quantityValue: { minWidth: 48, textAlign: 'center' },
  participantList: { gap: 6 },
  participantRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    paddingLeft: 12,
  },
  summaryRows: { gap: 6 },
  summaryParticipants: { gap: 4 },
  summaryTotal: {
    gap: 2,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 12,
  },
  readinessBox: { borderRadius: 10, padding: 12 },
  groupInput: { width: 76 },
  input: {
    minHeight: 44,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    paddingHorizontal: 12,
  },
  horizontalList: { gap: 8, paddingVertical: 4 },
  floorSummaryRow: { flexDirection: 'row', gap: 8 },
  floorSummaryCard: {
    flex: 1,
    minWidth: 0,
    borderRadius: 14,
    gap: 4,
  },
  floorSummaryLabel: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  summaryLabelPhone: { fontSize: 11, fontWeight: '700', lineHeight: 15 },
  summaryCountPhone: {
    fontSize: 25,
    fontWeight: '700',
    lineHeight: 29,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  statusGlyph: {
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusGlyphText: {
    color: '#ffffff',
    fontSize: 10,
    fontWeight: '800',
    lineHeight: 12,
  },
  attentionList: { gap: 8 },
  attentionItem: {
    minHeight: 58,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  phoneZoneRow: { gap: 8, paddingRight: 16 },
  phoneZoneButton: {
    minHeight: 40,
    paddingHorizontal: 18,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabletZoneButton: {
    minHeight: 48,
    borderRadius: 12,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  zoneBullet: { width: 8, height: 8, borderRadius: 4 },
  floorTableGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'stretch',
    gap: 12,
  },
  floorTableCard: {
    minWidth: 0,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    padding: 14,
    gap: 7,
  },
  floorTableCardTablet: { minHeight: 208, padding: 16 },
  floorCardHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  floorStatusBadge: {
    maxWidth: '48%',
    minHeight: 30,
    paddingHorizontal: 10,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  floorStatusDot: { fontSize: 12, fontWeight: '800', lineHeight: 16 },
  floorCardFooter: {
    marginTop: 4,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  floorCardFooterTablet: {
    marginTop: 'auto',
    flexDirection: 'column',
    alignItems: 'stretch',
  },
  floorPhoneAction: { minWidth: 96, paddingHorizontal: 14 },
  floorTabletShell: { flex: 1, flexDirection: 'row' },
  floorSidebar: {
    width: TABLET_SIDEBAR_WIDTH,
    flexShrink: 0,
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  floorSidebarContent: { padding: 16 },
  floorSidebarZones: { marginTop: 24, gap: 6 },
  sidebarDivider: { height: StyleSheet.hairlineWidth, marginVertical: 20 },
  floorLegend: { gap: 12 },
  floorLegendRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  legendDot: { width: 12, height: 12, borderRadius: 6 },
  floorTabletMain: { flex: 1 },
  floorTabletHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  floorRefresh: {
    minHeight: 44,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  callBell: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  callBellGlyph: { fontSize: 23 },
  callBadge: {
    position: 'absolute',
    top: -3,
    right: -3,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  callBadgeText: { color: '#ffffff', fontSize: 11, fontWeight: '800' },
  tableCallBadge: {
    minHeight: 28,
    borderRadius: 999,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tableCallBadgeText: { color: '#ffffff', fontSize: 11, fontWeight: '800' },
  callOverlay: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  callPanel: {
    width: '100%',
    maxWidth: 640,
    maxHeight: '82%',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    padding: 16,
    gap: 16,
  },
  qrPanel: {
    width: '100%',
    maxWidth: 420,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    padding: 20,
    gap: 14,
    alignItems: 'stretch',
  },
  qrCanvas: {
    alignSelf: 'center',
    backgroundColor: '#ffffff',
    padding: 14,
    borderRadius: 14,
  },
});
