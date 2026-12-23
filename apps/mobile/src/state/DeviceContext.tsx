import { posText, usePosLanguage } from '../i18n/language';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { print } from 'graphql';
import { AppState } from 'react-native';
import { clearPairing, loadPairing, savePairing } from '../lib/deviceStore';
import { loadOfflineSales } from '../lib/offlineSales';
import {
  PosBootstrapDocument,
  type PosBootstrapQuery,
} from '../graphql/generated';
import { redactDeviceToken, type PairingTarget } from '../lib/pairing';
import { graphqlHttpUrl } from '../lib/realtime';
import { recordPosDiagnosticEvent } from '../lib/supportDiagnostics';
import { applyShopTrust } from '../lib/shopTrust';
import { setCrashTarget } from '../lib/crashReport';
import { runWithOperationTimeout } from '../lib/operation';
import { describePosConnectionFailure, isPosBusinessError, newPosAttemptId } from '../../../../packages/pos-client-core/src/connectionFailure';

// "เครื่องนี้เป็นของร้านไหน" — state ระดับแอป
//
// หลักการที่ยกมาจากฝั่งเว็บทั้งดุ้น: **แอปไม่ได้ประกาศว่าตัวเองเป็นของร้านไหน**
// มันถือแค่ token แล้ว server เป็นคนตอบว่า token นี้เป็นของร้านไหน/สาขาไหน ทุกคำขอ
// (`authenticatePosDevice` ใน apps/web/lib/bms/pos.ts) — ไม่มี route ไหนรับ tenant จาก client

/** ผลของการถาม server ว่า "เครื่องนี้คือใคร" — แต่ละแบบพาไปทำคนละอย่าง */
export type VerifyState =
  | { kind: 'IDLE' }
  | { kind: 'CHECKING' }
  | { kind: 'OK'; info: DeviceIdentity }
  /** 401 — token ถูกยกเลิกหรือมีการออก token ใหม่ให้เครื่องนี้ ต้องไปจับคู่ใหม่ */
  | { kind: 'REJECTED'; message: string }
  /** เซิร์ฟเวอร์ตอบ แต่ตอบว่าพัง (5xx / เจอหน้า HTML แทน JSON เพราะ URL ผิด) */
  | { kind: 'SERVER_ERROR'; message: string; cause: string }
  /** ต่อไม่ถึงเลย — **ห้ามอ่านว่า token ผิด** (บทเรียนของเว็บ: เน็ตร้านสะดุดทีเดียว
   *  แล้วไล่พนักงานไปจับคู่ใหม่กลางกะ คือทางที่ทำให้ร้านเลิกเชื่อหน้าจอ) */
  | { kind: 'OFFLINE'; message: string; cause: string };

/**
 * `cause` = คำตอบดิบสั้น ๆ ที่ต้องเอาไปแปะบนแถบแคบ ๆ ได้ (`HTTP 502`, `Network request failed`,
 * `TIMEOUT 10s`) ส่วน `message` เป็นประโยคอธิบายเต็มสำหรับหน้าตั้งค่าที่มีที่ให้อ่าน
 *
 * แยกกันเพราะแถบบนหน้าล็อกอินตัดเหลือสองบรรทัด — ยัดประโยคยาวลงไปแล้วส่วนที่ถูกตัดทิ้ง
 * คือส่วนที่บอกว่าพังเพราะอะไร เหลือแต่ "ยังตรวจกับเซิร์ฟเวอร์ไม่ได้" ซึ่งทำอะไรต่อไม่ได้
 */

export interface DeviceIdentity {
  deviceId: string;
  deviceCode: string;
  deviceName: string | null;
  branchName: string | null;
  branchCode: string | null;
  /** retail | restaurant — ฝั่ง server ตัดสินจาก business_archetype ของร้าน */
  surface: string | null;
  /** ค่าเต็มจาก server เช่น pharmacy; โหมด preview ใน Settings ไม่เขียนทับค่านี้ */
  businessArchetype: string | null;
  shiftOpen: boolean;
  cashierCount: number;
}

export type PairingStatus = 'LOADING' | 'UNPAIRED' | 'PAIRED' | 'UNAVAILABLE';

interface DeviceContextValue {
  status: PairingStatus;
  target: PairingTarget | null;
  /** เหตุผลที่อ่านค่าจาก Keychain ไม่ได้ — ต่างจาก "ยังไม่เคยจับคู่" */
  storeError: string | null;
  verify: VerifyState;
  /**
   * เวลาที่ "คำตอบรอบล่าสุด" กลับมาถึงเครื่อง (epoch ms) — `null` คือยังไม่เคยได้คำตอบเลย
   *
   * ต้องมีเพราะการ์ดผลตรวจที่ผ่านแล้วหน้าตาเหมือนกันทุกตัวอักษรไม่ว่าจะถามเมื่อกี้หรือ
   * เมื่อเปิดแอปตอนเช้า · ไม่มีเวลากำกับ = กด "ทดสอบการเชื่อมต่อ" แล้วอ่านไม่ออกว่าปุ่มทำงานไหม
   * และคำตอบเก่าค้างจอก็อ่านว่าเป็นคำตอบสด
   */
  lastCheckedAt: number | null;
  /**
   * `redeemed` = the server has just issued this token for that register in exchange for a one-time
   * code. The code is spent and the register's old token is dead, so an unanswered check afterwards
   * keeps the token instead of losing the only one that works.
   */
  pair: (target: PairingTarget, redeemed?: { deviceId: string }) => Promise<void>;
  unpair: () => Promise<void>;
  runVerify: () => Promise<void>;
  markAuthenticationRejected: () => void;
}

const DeviceContext = createContext<DeviceContextValue | null>(null);

/** fetch ไม่มี timeout ในตัว — คำขอที่ค้างครึ่งทาง (เน็ตร้านหลุดกลางคัน) จะทำให้ปุ่ม
 *  "ทดสอบการเชื่อมต่อ" หมุนค้างตลอดกาลโดยไม่มีอะไรบอก */
const VERIFY_TIMEOUT_MS = 10_000;
const rejectedTokenMessage = () =>
  posText("เซิร์ฟเวอร์ไม่รับ token ของเครื่องนี้ — มักเกิดจากมีคนกด “ออก token” ใหม่ให้เครื่องนี้ ตัวเก่าจะใช้ไม่ได้ทันที");

export function DeviceProvider({ children }: { children: React.ReactNode }) {
  usePosLanguage();
  const [status, setStatus] = useState<PairingStatus>('LOADING');
  const [target, setTarget] = useState<PairingTarget | null>(null);
  useEffect(() => { setCrashTarget(target); }, [target]);
  const [storeError, setStoreError] = useState<string | null>(null);
  const [verify, setVerify] = useState<VerifyState>({ kind: 'IDLE' });
  const [lastCheckedAt, setLastCheckedAt] = useState<number | null>(null);
  // กันผลของรอบเก่ามาเขียนทับรอบใหม่ (กดทดสอบรัว ๆ ตอนเน็ตช้า)
  const verifySeq = useRef(0);
  // แยกจาก status เพราะการเปลี่ยน token ขณะที่ status ยังเป็น PAIRED
  // ก็ต้องตรวจ token ใหม่ โดยไม่รอ effect นี้ยิงซ้ำ
  const verifiedOnce = useRef(false);
  const pairingRevision = useRef(0);
  const pairingChangeInFlight = useRef(false);
  const changePairing = useCallback(async (change: () => Promise<void>) => {
    if (pairingChangeInFlight.current) {
      throw new Error(posText("กำลังเปลี่ยนข้อมูลจับคู่ กรุณารอให้เสร็จก่อนลองใหม่"));
    }
    pairingChangeInFlight.current = true;
    try {
      await change();
    } finally {
      pairingChangeInFlight.current = false;
    }
  }, []);

  useEffect(() => {
    let alive = true;
    const revision = pairingRevision.current;
    let unavailable = false;
    let restoring = false;
    async function restorePairing() {
      if (restoring || revision !== pairingRevision.current) return;
      restoring = true;
      const res = await loadPairing();
      restoring = false;
      if (!alive || revision !== pairingRevision.current) return;
      unavailable = res.status === 'UNAVAILABLE';
      if (res.status === 'PAIRED') {
        // A Local POS Server is trusted only through its shop CA: pin it before the first request.
        try {
          await applyShopTrust([res.target]);
        } catch (e: any) {
          if (!alive || revision !== pairingRevision.current) return;
          unavailable = true;
          setStoreError(String(e?.message ?? e));
          setStatus('UNAVAILABLE');
          return;
        }
        if (!alive || revision !== pairingRevision.current) return;
        setStoreError(null);
        setTarget(res.target);
        setStatus('PAIRED');
      } else if (res.status === 'UNPAIRED') {
        setStoreError(null);
        setStatus('UNPAIRED');
      } else {
        setStoreError(res.error);
        setStatus('UNAVAILABLE');
      }
    }
    restorePairing().catch(() => undefined);
    // A locked Keychain/Keystore at launch is not a missing or expired device token.
    // Retry the same service after the operator unlocks it and returns to the app.
    const subscription = AppState.addEventListener('change', next => {
      if (next === 'active' && unavailable)
        restorePairing().catch(() => undefined);
    });
    return () => {
      alive = false;
      subscription.remove();
    };
  }, []);

  const unpair = useCallback(
    () =>
      changePairing(async () => {
        // Recheck at the mutation boundary: a confirmation dialog may have stayed open
        // while an accepted-cash row was added. A failed queue read must also block removal.
        if ((await loadOfflineSales()).length > 0) {
          throw new Error(
            posText("ยังมีรายการรับเงินออฟไลน์ค้าง กรุณาซิงก์หรือตรวจสอบให้เสร็จก่อนเลิกจับคู่"),
          );
        }
        await clearPairing();
        pairingRevision.current += 1;
        await applyShopTrust([]).catch(() => undefined);
        // ถ้ามีคำขอ verify ค้างอยู่ ผลของมันต้องหมดสิทธิ์ทันทีที่เลิกจับคู่
        verifySeq.current += 1;
        setTarget(null);
        setStatus('UNPAIRED');
        setStoreError(null);
        setVerify({ kind: 'IDLE' });
        setLastCheckedAt(null);
      }),
    [changePairing],
  );

  const markAuthenticationRejected = useCallback(() => {
    // GraphQL/WS already received an authoritative 401. Verifying the same
    // token again would flip REJECTED -> CHECKING and remount Login forever.
    verifySeq.current += 1;
    setVerify(current =>
      current.kind === 'REJECTED'
        ? current
        : { kind: 'REJECTED', message: rejectedTokenMessage() },
    );
  }, []);

  const verifyTarget = useCallback(
    async (
      candidate: PairingTarget,
      options: { publish: boolean } = { publish: true },
    ): Promise<VerifyState> => {
      const seq = ++verifySeq.current;
      const attemptId = newPosAttemptId();
      let serverResponded = false;
      if (options.publish) setVerify({ kind: 'CHECKING' });
      // ทุกทางออกที่ "ได้คำตอบแล้ว" ต้องประทับเวลา ไม่ใช่เฉพาะทางที่ผ่าน — คำตอบที่ล้มซ้ำ
      // ด้วยข้อความเดิมก็อ่านไม่ออกเหมือนกันว่าเพิ่งถามไปหรือค้างมาจากรอบก่อน
      const settle = (next: VerifyState): VerifyState => {
        if (seq !== verifySeq.current) return { kind: 'IDLE' };
        if ('message' in next) {
          next = { ...next, message: redactDeviceToken(next.message, candidate.token) };
        }
        if ('cause' in next) {
          next = { ...next, cause: redactDeviceToken(next.cause, candidate.token) };
        }
        if (options.publish) {
          setVerify(next);
          setLastCheckedAt(Date.now());
        }
        return next;
      };

      try {
        const startedAt = Date.now();
        const { res, body } = await runWithOperationTimeout(async signal => {
          const response = await fetch(graphqlHttpUrl(candidate.serverUrl), {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${candidate.token}`,
            'x-pos-device-token': candidate.token,
            'x-scope': 'pos',
            'x-pos-attempt-id': attemptId,
          },
          body: JSON.stringify({ query: print(PosBootstrapDocument) }),
          signal,
        });
          serverResponded = response.headers?.get?.('x-pos-attempt-id') === attemptId;
          const payload = response.ok ? await response.json().catch(() => null) : null;
          return { res: response, body: payload as {
            data?: PosBootstrapQuery;
            errors?: Array<{ message?: string; extensions?: { code?: string } }>;
          } | null };
        }, VERIFY_TIMEOUT_MS);
        if (seq !== verifySeq.current) return { kind: 'IDLE' };

        if (res.status === 401) {
          recordPosDiagnosticEvent(candidate, {
            category: 'pos',
            action: 'pos.device.verify',
            correlationId: attemptId,
            status: 'error',
            message: rejectedTokenMessage(),
            context: {
              route: '/api/graphql',
              serverResponded,
              httpStatus: 401,
              durationMs: Date.now() - startedAt,
              errorCode: 'UNAUTHENTICATED',
            },
          });
          return settle({
            kind: 'REJECTED',
            message: rejectedTokenMessage(),
          });
        }
        if (!res.ok) {
          recordPosDiagnosticEvent(candidate, {
            category: 'pos',
            action: 'pos.device.verify',
            correlationId: attemptId,
            status: 'error',
            message: describePosConnectionFailure({ httpStatus: res.status }, false, posText).message,
            context: {
              route: '/api/graphql',
              serverResponded,
              httpStatus: res.status,
              durationMs: Date.now() - startedAt,
            },
          });
          return settle({
            kind: 'SERVER_ERROR',
            message: describePosConnectionFailure({ httpStatus: res.status }, false, posText).message,
            cause: `HTTP ${res.status}`,
          });
        }

        // URL ที่ชี้ผิดโดเมนมักตอบ 200 พร้อมหน้า HTML — ถ้าไม่ดักตรงนี้จะได้ error ของ JSON parser
        // ที่อ่านไม่รู้เรื่อง ทั้งที่ปัญหาจริงคือ "ใส่เซิร์ฟเวอร์ผิด"
        // Headers can arrive before a newer verification, unpair, or authoritative
        // auth rejection. The JSON body is another asynchronous boundary.
        if (seq !== verifySeq.current) return { kind: 'IDLE' };
        if (body?.errors != null && !Array.isArray(body.errors)) {
          recordPosDiagnosticEvent(candidate, { category: 'pos', action: 'pos.device.verify',
            correlationId: attemptId, status: 'error',
            context: { route: '/api/graphql', errorCode: 'INVALID_GRAPHQL_RESPONSE',
              httpStatus: 200, durationMs: Date.now() - startedAt, serverResponded,
              outcome: 'read_failed' } });
          return settle({ kind: 'SERVER_ERROR', message: posText("เซิร์ฟเวอร์ตอบข้อมูลผิดรูปแบบ กรุณาให้ผู้ดูแลตรวจสอบ"), cause: 'INVALID_GRAPHQL_RESPONSE' });
        }
        if (
          body?.errors?.some(
            error => error?.extensions?.code === 'UNAUTHENTICATED',
          )
        ) {
          recordPosDiagnosticEvent(candidate, {
            category: 'pos',
            action: 'pos.device.verify',
            correlationId: attemptId,
            status: 'error',
            message: rejectedTokenMessage(),
            context: {
              route: '/api/graphql',
              serverResponded,
              durationMs: Date.now() - startedAt,
              errorCode: 'UNAUTHENTICATED',
            },
          });
          return settle({
            kind: 'REJECTED',
            message: rejectedTokenMessage(),
          });
        }
        if (body?.errors?.length) {
          const failure = describePosConnectionFailure({ ...body.errors[0], httpStatus: 200 }, false, posText);
          const business = isPosBusinessError(body.errors[0]?.extensions?.code);
          const errorMessage = business && typeof body.errors[0]?.message === 'string'
            ? body.errors[0].message : failure.message;
          const errorCode = business ? body.errors[0].extensions!.code! : failure.code;
          recordPosDiagnosticEvent(candidate, {
            category: 'pos',
            action: 'pos.device.verify',
            correlationId: attemptId,
            status: 'error',
            message: errorMessage,
            context: {
              route: '/api/graphql',
              serverResponded,
              durationMs: Date.now() - startedAt,
              errorCode,
            },
          });
          return settle({
            kind: 'SERVER_ERROR',
            message: errorMessage,
            cause: errorCode,
          });
        }
        const session = body?.data?.bmsPosSession;
        if (
          !session?.device ||
          typeof session.device.id !== 'string' ||
          !session.device.id.trim() ||
          !Array.isArray(session.cashiers)
        ) {
          recordPosDiagnosticEvent(candidate, {
            category: 'pos',
            action: 'pos.device.verify',
            correlationId: attemptId,
            status: 'error',
            message:
              posText("ที่อยู่นี้ตอบกลับมาไม่ใช่ข้อมูลของเครื่องขาย — ตรวจว่าใส่เซิร์ฟเวอร์ถูกตัวหรือยัง"),
            context: {
              route: '/api/graphql',
              serverResponded,
              durationMs: Date.now() - startedAt,
              errorCode: 'INVALID_POS_BOOTSTRAP',
            },
          });
          return settle({
            kind: 'SERVER_ERROR',
            message:
              posText("ที่อยู่นี้ตอบกลับมาไม่ใช่ข้อมูลของเครื่องขาย — ตรวจว่าใส่เซิร์ฟเวอร์ถูกตัวหรือยัง"),
            cause: posText("ไม่ใช่ข้อมูลเครื่องขาย"),
          });
        }

        recordPosDiagnosticEvent(candidate, {
          category: 'pos',
          action: 'pos.device.verify',
            correlationId: attemptId,
          status: 'success',
          message: posText("ตรวจเครื่อง POS กับเซิร์ฟเวอร์สำเร็จ"),
          context: {
            route: '/api/graphql',
              serverResponded,
            durationMs: Date.now() - startedAt,
          },
        });
        return settle({
          kind: 'OK',
          info: {
            deviceId: String(session.device.id),
            deviceCode: String(session.device.code ?? '—'),
            deviceName: session.device.name ?? null,
            branchName: session.location?.name ?? null,
            branchCode: session.location?.branchCode ?? null,
            surface: session.surface ?? null,
            businessArchetype: session.businessArchetype ?? null,
            shiftOpen: Boolean(session.shift),
            cashierCount: session.cashiers.length,
          },
        });
      } catch (e: any) {
        if (seq !== verifySeq.current) return { kind: 'IDLE' };
        const aborted = e?.name === 'AbortError' || e?.code === 'POS_TIMEOUT';
        const failure = describePosConnectionFailure(e, false, posText);
        recordPosDiagnosticEvent(candidate, {
          category: 'pos',
          action: 'pos.device.verify',
            correlationId: attemptId,
          status: 'error',
          message: aborted
            ? posText("ไม่ได้คำตอบภายใน {v0} วินาที", { v0: VERIFY_TIMEOUT_MS / 1000 })
            : failure.message,
          context: {
            route: '/api/graphql',
              serverResponded,
            errorName: aborted ? 'AbortError' : String(e?.name ?? 'Error'),
              errorCode: failure.code,
          },
        });
        return settle({
          kind: 'OFFLINE',
          message: aborted
            ? posText("ไม่ได้คำตอบภายใน {v0} วินาที — เน็ตช้าหรือเซิร์ฟเวอร์ไม่ตอบ", { v0: VERIFY_TIMEOUT_MS / 1000 })
            : failure.message,
          cause: aborted
            ? `TIMEOUT ${VERIFY_TIMEOUT_MS / 1000}s`
            : failure.code,
        });
      }
    },
    [],
  );

  const runVerify = useCallback(async () => {
    if (!target) return;
    await verifyTarget(target);
  }, [target, verifyTarget]);

  const pair = useCallback(
    (next: PairingTarget, redeemed?: { deviceId: string }) =>
      changePairing(async () => {
        const assertCompatibleQueue = (
          queued: Awaited<ReturnType<typeof loadOfflineSales>>,
          deviceId?: string,
        ) => {
          if (queued.some(record => record.serverUrl !== next.serverUrl)) {
            throw new Error(
              posText("ยังมีเงินสดออฟไลน์ค้างจากเซิร์ฟเวอร์เดิม ห้ามเปลี่ยนเซิร์ฟเวอร์จนกว่าจะซิงก์หรือตรวจสอบเสร็จ"),
            );
          }
          if (
            queued.some(record => !record.deviceId) &&
            (!target ||
              target.serverUrl !== next.serverUrl ||
              target.token !== next.token)
          ) {
            throw new Error(
              posText("คิวออฟไลน์รุ่นเก่ายังไม่ผูกกับรหัสเครื่อง ห้ามเปลี่ยน token จนกว่าจะซิงก์หรือตรวจสอบโดยผู้ดูแลเสร็จ"),
            );
          }
          if (
            deviceId &&
            queued.some(
              record => record.deviceId && record.deviceId !== deviceId,
            )
          ) {
            throw new Error(
              posText("token นี้เป็นคนละเครื่องกับคิวเงินสดออฟไลน์เดิม กรุณาใช้ token ใหม่ของเครื่องเดิม"),
            );
          }
        };
        assertCompatibleQueue(await loadOfflineSales());
        // Pin a LAN server's shop CA for this attempt while the current pairing keeps its own.
        await applyShopTrust([next, target]);
        let saved = false;
        try {
          const checked = await verifyTarget(next, { publish: target == null });
          const unanswered = Boolean(redeemed) &&
            (checked.kind === 'OFFLINE' || checked.kind === 'SERVER_ERROR');
          if (checked.kind !== 'OK' && !unanswered) {
            const reason =
              checked.kind === 'IDLE'
                ? posText("การตรวจ token ถูกยกเลิก กรุณาลองใหม่")
                : checked.kind === 'CHECKING'
                ? posText("ยังตรวจ token ไม่เสร็จ")
                : checked.message;
            throw new Error(reason);
          }
          // Verification can take seconds; accepted cash may have appeared while it was in flight.
          const checkedSequence = verifySeq.current;
          assertCompatibleQueue(
            await loadOfflineSales(),
            checked.kind === 'OK' ? checked.info.deviceId : redeemed?.deviceId,
          );
          if (checkedSequence !== verifySeq.current) {
            throw new Error(posText("การตรวจ token ถูกยกเลิก กรุณาลองใหม่"));
          }
          await savePairing(next);
          saved = true;
          pairingRevision.current += 1;
          // Set this before React can flush the PAIRED render; otherwise the startup effect can race
          // pair() and send the same bootstrap verification twice.
          verifiedOnce.current = true;
          setTarget(next);
          setStatus('PAIRED');
          setStoreError(null);
          if (checkedSequence === verifySeq.current) {
            setVerify(checked);
            setLastCheckedAt(Date.now());
          } else {
            // Storage is asynchronous too. Keep the saved credential but do not overwrite
            // a newer rejection with the pre-write success; check the persisted target again.
            const latest = await verifyTarget(next);
            if (latest.kind !== 'OK') {
              throw new Error(
                latest.kind === 'REJECTED' ||
                latest.kind === 'SERVER_ERROR' ||
                latest.kind === 'OFFLINE'
                  ? latest.message
                  : posText("บันทึกข้อมูลจับคู่แล้ว แต่ยังตรวจ token ไม่สำเร็จ กรุณาลองใหม่"),
              );
            }
          }
        } catch (error) {
          await applyShopTrust([saved ? next : target]).catch(() => undefined);
          throw error;
        }
        await applyShopTrust([next]).catch(() => undefined);
      }),
    [changePairing, target, verifyTarget],
  );

  // ถามเซิร์ฟเวอร์หนึ่งครั้งตอนเปิดแอปถ้าเครื่องจับคู่ไว้แล้ว — หน้า Login จะได้บอกได้ว่า
  // "เครื่องนี้เป็นของสาขาไหน" ตั้งแต่ก่อนใครกดอะไรผ่าน bmsPosSession
  // เครื่องที่ยังไม่จับคู่ไม่ยิงอะไรเลยสักคำขอ
  useEffect(() => {
    if (status !== 'PAIRED' || verifiedOnce.current) return;
    verifiedOnce.current = true;
    runVerify().catch(() => undefined);
  }, [status, runVerify]);

  const value = useMemo<DeviceContextValue>(
    () => ({
      status,
      target,
      storeError,
      verify,
      lastCheckedAt,
      pair,
      unpair,
      runVerify,
      markAuthenticationRejected,
    }),
    [status,
      target,
      storeError,
      verify,
      lastCheckedAt,
      pair,
      unpair,
      runVerify,
      markAuthenticationRejected,
    ],
  );

  return (
    <DeviceContext.Provider value={value}>{children}</DeviceContext.Provider>
  );
}

export function useDevice(): DeviceContextValue {
  const ctx = useContext(DeviceContext);
  if (!ctx) throw new Error('useDevice ต้องถูกเรียกใต้ <DeviceProvider>');
  return ctx;
}
