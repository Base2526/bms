import React from 'react';
import { Alert, Modal, TextInput } from 'react-native';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import SaleDetailScreen from '../src/screens/sell/SaleDetailScreen';
import { Button } from '../src/components/Button';
import { QtyStepper } from '../src/components/QtyStepper';
import { ThemeProvider } from '../src/theme/ThemeProvider';

const mockReturn = jest.fn();
const mockVoid = jest.fn();
const mockRefresh = jest.fn();
const mockReplace = jest.fn();
const mockResolve = jest.fn();
let mockPendingAction: any = null;
const mockSale = {
  id: 'sale', receiptNo: 'TEST-1', createdAt: '2026-11-02T00:00:00Z', total: 100,
  returnEligible: true, voided: false, returns: [],
  payments: [{ id: 'payment', method: 'cash', amount: 100 }],
  lines: [{ orderItemId: '1', sku: 'SKU', name: 'Product', qty: 2, unitPrice: 50,
    refundablePackQty: 2, size: 'BASE', packCode: 'BASE', baseQty: 1, unitName: 'piece' }],
};
jest.mock('@apollo/client', () => ({
  useMutation: (document: any) => [document.definitions[0].name.value === 'MobilePosVoid' ? mockVoid : mockReturn],
  useLazyQuery: () => [jest.fn()],
  useQuery: () => ({ data: { bmsPosSession: { approvers: [{ id: 'manager', name: 'Manager', hasPin: true, approvals: ['pos.void'] }] } } }),
}));
jest.mock('../src/state/SalesContext', () => ({ useSales: () => ({ findSale: () => mockSale, refresh: mockRefresh, loading: false }) }));
jest.mock('../src/state/CartContext', () => ({ useCart: () => ({ lines: [], openItems: [], extraLines: [], replaceForExchange: mockReplace }) }));
jest.mock('../src/state/CatalogContext', () => ({ useCatalog: () => ({ resolveVariant: mockResolve }) }));
jest.mock('../src/state/SessionContext', () => ({ useSession: () => ({ session: {
  deviceId: 'device', branch: { id: 'branch' }, cashier: { id: 'cashier' },
  credentials: { cashierUserId: 'cashier', pin: '1234' },
} }) }));
jest.mock('../src/state/DeviceContext', () => ({ useDevice: () => ({ target: { serverUrl: 'https://fake.example' } }) }));
jest.mock('../src/lib/pendingSaleAction', () => ({
  pendingSaleActionScope: () => 'scope',
  loadPendingSaleAction: jest.fn(async () => mockPendingAction),
  savePendingSaleAction: jest.fn(async (_scope, action) => { mockPendingAction = action; }),
  clearPendingSaleAction: jest.fn(async () => { mockPendingAction = null; }),
}));
jest.mock('../src/components/ReceiptDelivery', () => ({ ReceiptDelivery: () => null }));

let renderer: ReactTestRenderer.ReactTestRenderer;
const navigation = { goBack: jest.fn(), navigate: jest.fn(), popToTop: jest.fn() };
const button = (label: string) => renderer.root.findAllByType(Button).find(node => node.props.label === label)!;
const input = (placeholder: string) => renderer.root.findAllByType(TextInput).find(node => node.props.placeholder === placeholder)!;

beforeEach(async () => {
  jest.clearAllMocks();
  mockPendingAction = null;
  mockRefresh.mockResolvedValue(undefined);
  mockResolve.mockRejectedValue(new Error('offline catalog'));
  jest.spyOn(Alert, 'alert').mockImplementation((_title, _body, buttons) => {
    buttons?.find(item => item.text === 'ยืนยัน')?.onPress?.();
  });
  await act(async () => {
    renderer = ReactTestRenderer.create(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}>
        <ThemeProvider><SaleDetailScreen route={{ params: { saleId: 'sale' } } as any} navigation={navigation as any} /></ThemeProvider>
      </SafeAreaProvider>,
    );
  });
});
afterEach(async () => { await act(() => renderer.unmount()); jest.restoreAllMocks(); });

async function openAction(label: string) {
  await act(() => button(label).props.onPress());
  await act(() => input('เหตุผล').props.onChangeText('Stock check'));
  if (label === 'คืนบางรายการ' || label === 'เปลี่ยนสินค้า') {
    await act(() => renderer.root.findByType(QtyStepper).props.onIncrement());
  }
}

test('two taps before rendering send only one return request', async () => {
  let finish!: (value: unknown) => void;
  mockReturn.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  await openAction('คืนบางรายการ');
  const press = button('ยืนยัน').props.onPress;
  let first!: Promise<void>;
  let second!: Promise<void>;
  await act(async () => { first = press(); second = press(); });
  expect(mockReturn).toHaveBeenCalledTimes(1);
  await act(async () => {
    finish({ data: { bmsPosReturn: { status: 'PARTIAL_RETURNED', refundAmount: 50 } } });
    await Promise.all([first, second]);
  });
});

test.each([
  ['คืนทั้งบิล', 'FULL', 'RETURNED'],
  ['คืนบางรายการ', 'PARTIAL', 'PARTIAL_RETURNED'],
  ['เปลี่ยนสินค้า', 'PARTIAL', 'PARTIAL_RETURNED'],
])('%s accepts the server success status and refreshes once', async (label, mode, status) => {
  mockReturn.mockResolvedValue({ data: { bmsPosReturn: { status, refundAmount: 50,
    returnedItems: [{ orderItemId: '1', packQty: 1, refundAmount: 50 }] } } });
  await openAction(label);
  await act(async () => { await button(label === 'เปลี่ยนสินค้า' ? 'รับคืนและเปิดบิลใหม่' : 'ยืนยัน').props.onPress(); });
  expect(mockReturn).toHaveBeenCalledTimes(1);
  expect(mockReturn.mock.calls[0][0].variables.input.mode).toBe(mode);
  expect(mockRefresh).toHaveBeenCalledTimes(1);
  expect(renderer.root.findByType(Modal).props.visible).toBe(false);
  if (label === 'เปลี่ยนสินค้า') {
    expect(mockReplace).toHaveBeenCalledWith([expect.objectContaining({ sku: 'SKU', qty: 1 })], null);
    expect(navigation.popToTop).toHaveBeenCalledTimes(1);
  } else expect(Alert.alert).toHaveBeenCalledWith('คืนสินค้าสำเร็จ', expect.any(String));
});

test('VOIDED closes the void action after an approved mutation', async () => {
  mockVoid.mockResolvedValue({ data: { bmsPosVoid: { status: 'VOIDED', refundAmount: 100 } } });
  await openAction('Void ทั้งบิล');
  await act(() => button('Manager').props.onPress());
  await act(() => input('PIN ผู้อนุมัติ').props.onChangeText('5678'));
  await act(async () => { await button('ยืนยัน').props.onPress(); });
  expect(mockVoid).toHaveBeenCalledTimes(1);
  expect(mockRefresh).toHaveBeenCalledTimes(1);
  expect(Alert.alert).toHaveBeenCalledWith('Void สำเร็จ', expect.any(String));
  expect(renderer.root.findByType(Modal).props.visible).toBe(false);
});

test('a void with money still owed says so instead of reporting a finished refund', async () => {
  mockVoid.mockResolvedValue({ data: { bmsPosVoid: { status: 'VOIDED', refundAmount: 100, settlementStatus: 'PENDING' } } });
  await openAction('Void ทั้งบิล');
  await act(() => button('Manager').props.onPress());
  await act(() => input('PIN ผู้อนุมัติ').props.onChangeText('5678'));
  await act(async () => { await button('ยืนยัน').props.onPress(); });
  expect(Alert.alert).toHaveBeenCalledWith('Void สำเร็จ', expect.stringContaining('ต้องคืนเงินจริงให้ลูกค้า'));
});

test('an open item cannot start an exchange return before a replacement SKU exists', async () => {
  const originalId = mockSale.lines[0].orderItemId;
  mockSale.lines[0].orderItemId = '-1';
  try {
    await openAction('เปลี่ยนสินค้า');
    await act(async () => { await button('รับคืนและเปิดบิลใหม่').props.onPress(); });
    expect(mockReturn).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledWith('เปลี่ยนสินค้าไม่ได้', expect.stringContaining('สินค้าชั่วคราว'));
  } finally {
    mockSale.lines[0].orderItemId = originalId;
  }
});

test('stock rejection keeps the return form open and displays the server reason', async () => {
  mockReturn.mockResolvedValue({ data: { bmsPosReturn: { status: 'STOCK_REVIEW_REQUIRED', reason: 'Reconcile lot quantities' } } });
  await openAction('คืนบางรายการ');
  await act(async () => { await button('ยืนยัน').props.onPress(); });
  expect(Alert.alert).toHaveBeenCalledWith('คืนสินค้าไม่สำเร็จ', 'Reconcile lot quantities');
  expect(mockRefresh).not.toHaveBeenCalled();
  expect(mockReplace).not.toHaveBeenCalled();
  expect(renderer.root.findByType(Modal).props.visible).toBe(true);
});

test('a failed refresh cannot turn a committed partial return into a retryable failure', async () => {
  mockReturn.mockResolvedValue({ data: { bmsPosReturn: { status: 'PARTIAL_RETURNED', refundAmount: 50 } } });
  mockRefresh.mockRejectedValue(new Error('read network failure'));
  await openAction('คืนบางรายการ');
  await act(async () => { await button('ยืนยัน').props.onPress(); });
  expect(mockReturn).toHaveBeenCalledTimes(1);
  expect(renderer.root.findByType(Modal).props.visible).toBe(false);
  expect(Alert.alert).not.toHaveBeenCalledWith('คืนสินค้าไม่สำเร็จ', expect.anything());
});

test('an exchange return with no replacement lines stays committed and closes the retry form', async () => {
  mockReturn.mockResolvedValue({ data: { bmsPosReturn: { status: 'PARTIAL_RETURNED', refundAmount: 50, returnedItems: [] } } });
  await openAction('เปลี่ยนสินค้า');
  await act(async () => { await button('รับคืนและเปิดบิลใหม่').props.onPress(); });
  expect(mockReturn).toHaveBeenCalledTimes(1);
  expect(mockRefresh).toHaveBeenCalledTimes(1);
  expect(renderer.root.findByType(Modal).props.visible).toBe(false);
  expect(Alert.alert).toHaveBeenCalledWith('คืนสินค้าสำเร็จ', expect.stringContaining('เริ่มบิลขายใหม่'));
});

test.each(['CONFLICT', 'FORBIDDEN', 'INTERNAL_SERVER_ERROR', 'NETWORK'])(
  'return retry rotates a decided %s key but preserves an unknown result', async code => {
    const error = code === 'NETWORK' ? new Error('connection lost') : {
      graphQLErrors: [{ extensions: { code } }],
    };
    mockReturn.mockRejectedValue(error);
    await openAction('คืนบางรายการ');
    await act(async () => { await button('ยืนยัน').props.onPress(); });
    await act(async () => { await button('ยืนยัน').props.onPress(); });
    const keys = mockReturn.mock.calls.map(([args]) => args.variables.input.idempotencyKey);
    expect(keys).toHaveLength(2);
    if (code === 'CONFLICT' || code === 'FORBIDDEN') expect(keys[1]).not.toBe(keys[0]);
    else expect(keys[1]).toBe(keys[0]);
  },
);

test.each(['คืนบางรายการ', 'Void ทั้งบิล'])('%s retains its key when the response has no business result', async label => {
  const mutation = label === 'Void ทั้งบิล' ? mockVoid : mockReturn;
  mutation.mockResolvedValue({ data: {} });
  await openAction(label);
  if (label === 'Void ทั้งบิล') {
    await act(() => button('Manager').props.onPress());
    await act(() => input('PIN ผู้อนุมัติ').props.onChangeText('5678'));
  }
  await act(async () => { await button('ยืนยัน').props.onPress(); });
  await act(async () => { await button('ยืนยัน').props.onPress(); });
  const keys = mutation.mock.calls.map(([args]) => args.variables.input.idempotencyKey);
  expect(keys).toHaveLength(2);
  expect(keys[1]).toBe(keys[0]);
  expect(mockRefresh).not.toHaveBeenCalled();
});

test('an uncertain partial return retries the original quantity and reason under its original key', async () => {
  mockReturn.mockResolvedValue({ data: {} });
  await openAction('คืนบางรายการ');
  await act(async () => { await button('ยืนยัน').props.onPress(); });
  await act(() => renderer.root.findByType(QtyStepper).props.onIncrement());
  await act(() => input('เหตุผล').props.onChangeText('Changed after timeout'));
  await act(async () => { await button('ยืนยัน').props.onPress(); });
  expect(mockReturn).toHaveBeenCalledTimes(2);
  expect(mockReturn.mock.calls[1][0].variables.input).toEqual(mockReturn.mock.calls[0][0].variables.input);
  expect(mockReturn.mock.calls[1][0].variables.input.lines[0].packQty).toBe(1);
  expect(Alert.alert).toHaveBeenCalledWith('ตรวจผลรายการคืนเดิม', expect.stringContaining('คีย์เดิม'), expect.any(Array), expect.any(Object));
});

test('an uncertain void retries its original approval and reason despite later edits', async () => {
  mockVoid.mockResolvedValue({ data: {} });
  await openAction('Void ทั้งบิล');
  await act(() => button('Manager').props.onPress());
  await act(() => input('PIN ผู้อนุมัติ').props.onChangeText('5678'));
  await act(async () => { await button('ยืนยัน').props.onPress(); });
  await act(() => input('เหตุผล').props.onChangeText('Changed after timeout'));
  await act(async () => { await button('ยืนยัน').props.onPress(); });
  expect(mockVoid).toHaveBeenCalledTimes(2);
  expect(mockVoid.mock.calls[1][0].variables.input).toEqual(mockVoid.mock.calls[0][0].variables.input);
  expect(Alert.alert).toHaveBeenCalledWith('ตรวจผล Void เดิม', expect.stringContaining('คีย์เดิม'), expect.any(Array), expect.any(Object));
});

test('an uncertain return blocks switching to void before the original result is recovered', async () => {
  mockReturn.mockResolvedValue({ data: {} });
  await openAction('คืนบางรายการ');
  await act(async () => { await button('ยืนยัน').props.onPress(); });
  await act(() => button('ยกเลิก').props.onPress());
  await openAction('Void ทั้งบิล');
  await act(() => button('Manager').props.onPress());
  await act(() => input('PIN ผู้อนุมัติ').props.onChangeText('5678'));
  await act(async () => { await button('ยืนยัน').props.onPress(); });
  expect(mockReturn).toHaveBeenCalledTimes(1);
  expect(mockVoid).not.toHaveBeenCalled();
  expect(Alert.alert).toHaveBeenCalledWith('ผลรายการเดิมยังไม่ชัดเจน', expect.any(String));
});

test('after app restart an uncertain return reuses the saved body and key with a new session PIN', async () => {
  mockReturn.mockResolvedValueOnce({ data: {} }).mockResolvedValueOnce({
    data: { bmsPosReturn: { status: 'PARTIAL_RETURNED', refundAmount: 50 } },
  });
  await openAction('คืนบางรายการ');
  await act(async () => { await button('ยืนยัน').props.onPress(); });
  const first = mockReturn.mock.calls[0][0].variables.input;
  expect(mockPendingAction).toEqual(expect.objectContaining({
    idempotencyKey: first.idempotencyKey,
    request: expect.objectContaining({ lines: first.lines }),
  }));
  expect(JSON.stringify(mockPendingAction)).not.toMatch(/pin|1234/i);
  await act(() => renderer.unmount());
  await act(async () => {
    renderer = ReactTestRenderer.create(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}>
        <ThemeProvider><SaleDetailScreen route={{ params: { saleId: 'sale' } } as any} navigation={navigation as any} /></ThemeProvider>
      </SafeAreaProvider>,
    );
  });
  await act(async () => { await button('ยืนยัน').props.onPress(); });
  expect(mockReturn).toHaveBeenCalledTimes(2);
  expect(mockReturn.mock.calls[1][0].variables.input).toEqual(first);
  expect(mockPendingAction).toBeNull();
});

test.each(['คืนบางรายการ', 'Void ทั้งบิล'])('%s: a refused retry never drops a request whose first result is unknown', async label => {
  const isVoid = label === 'Void ทั้งบิล';
  const mutation = isVoid ? mockVoid : mockReturn;
  mutation.mockRejectedValueOnce(new Error('connection lost'))
    .mockRejectedValueOnce({ graphQLErrors: [{ extensions: { code: 'FORBIDDEN' } }] })
    .mockResolvedValueOnce({ data: isVoid ? { bmsPosVoid: { status: 'VOIDED', refundAmount: 100 } }
      : { bmsPosReturn: { status: 'PARTIAL_RETURNED', refundAmount: 50 } } });
  await openAction(label);
  if (isVoid) await act(() => button('Manager').props.onPress());
  for (const pin of ['5678', '0000', '8765']) {
    if (isVoid) await act(() => input('PIN ผู้อนุมัติ').props.onChangeText(pin));
    await act(async () => { await button('ยืนยัน').props.onPress(); });
  }
  const sent = mutation.mock.calls.map(([args]) => args.variables.input);
  expect(sent).toHaveLength(3);
  expect(new Set(sent.map(item => item.idempotencyKey)).size).toBe(1);
  if (isVoid) expect(sent.map(item => item.approverPin)).toEqual(['5678', '0000', '8765']);
  expect(mockPendingAction).toBeNull();
});

test('a key that already belongs to a saved return is released only after the bill is reloaded', async () => {
  mockReturn.mockRejectedValueOnce(new Error('connection lost'))
    .mockResolvedValue({ data: { bmsPosReturn: { status: 'IDEMPOTENCY_CONFLICT' } } });
  mockRefresh.mockRejectedValueOnce(new Error('offline'));
  await openAction('คืนบางรายการ');
  await act(async () => { await button('ยืนยัน').props.onPress(); });
  await act(async () => { await button('ยืนยัน').props.onPress(); });
  expect(mockPendingAction).not.toBeNull();
  await act(async () => { await button('ยืนยัน').props.onPress(); });
  expect(mockPendingAction).toBeNull();
  expect(new Set(mockReturn.mock.calls.map(([args]) => args.variables.input.idempotencyKey)).size).toBe(1);
  expect(Alert.alert).toHaveBeenLastCalledWith('คืนสินค้าไม่สำเร็จ', expect.stringContaining('ห้ามคืนเงินซ้ำ'));
});
