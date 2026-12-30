import React from 'react';
import { Alert, TextInput } from 'react-native';
import Renderer, { act } from 'react-test-renderer';
import { PurchaseReceiving } from '../src/screens/operations/PurchaseReceiving';
import { Button } from '../src/components/Button';
import { ThemeProvider } from '../src/theme/ThemeProvider';

const mockReceive = jest.fn(),
  mockRefresh = jest.fn();
let mockSaved: any = null;
const mockSave = jest.fn(async (_scope: string, value: any) => {
  mockSaved = JSON.parse(JSON.stringify(value));
});
const mockClear = jest.fn(async () => {
  mockSaved = null;
});
jest.mock('@apollo/client', () => ({ useMutation: () => [mockReceive] }));
jest.mock('../src/state/DeviceContext', () => ({
  useDevice: () => ({ target: { serverUrl: 'https://shop.example' } }),
}));
jest.mock('../src/lib/pendingPurchaseReceipt', () => ({
  purchaseReceiptScope: (server: string, device: string) => server + device,
  loadPendingPurchaseReceipt: async () => mockSaved,
  savePendingPurchaseReceipt: (...args: any[]) =>
    mockSave(...(args as [string, any])),
  clearPendingPurchaseReceipt: () => mockClear(),
}));
const session: any = {
  deviceId: 'device',
  branch: { id: 'branch' },
  cashier: { id: 'cashier' },
  credentials: { cashierUserId: 'cashier', pin: '1234' },
};
const order: any = {
  id: 'po',
  status: 'OPEN',
  qtyReceived: 0,
  qtyOrdered: 3,
  supplier: { name: 'Supplier' },
  items: [{ sku: 'SKU', size: 'BASE', qtyOrdered: 3, qtyReceived: 0 }],
};
let tree: Renderer.ReactTestRenderer;
let props: any;
const render = () => (
  <ThemeProvider>
    <PurchaseReceiving {...props} />
  </ThemeProvider>
);
const button = (label: string) =>
  tree.root.findAllByType(Button).find(n => n.props.label === label)!;
const press = async (label: string) => {
  await act(async () => {
    await button(label).props.onPress();
  });
};
const text = () => JSON.stringify(tree.toJSON());
const confirm = 'ยืนยันรับสินค้าตามจำนวนที่ระบุ',
  retry = 'ตรวจรายการเดิมอีกครั้ง',
  reload = 'โหลดใบสั่งซื้อค้างรับใหม่';
beforeEach(async () => {
  jest.clearAllMocks();
  mockSaved = null;
  mockRefresh.mockResolvedValue({});
  props = { session, orders: [order], refresh: mockRefresh, loading: false };
  await act(async () => {
    tree = Renderer.create(render());
  });
});
afterEach(async () => {
  await act(async () => tree.unmount());
});
test('receipt forwards entered quantity and lot evidence and shows plain status', async () => {
  mockReceive.mockResolvedValue({
    data: { bmsPosReceivePurchase: { status: 'PARTIAL' } },
  });
  for (const [label, value] of [
    ['จำนวนรับ SKU BASE', '1'],
    ['เลขล็อต SKU BASE', 'LOT-A'],
    ['วันหมดอายุ SKU BASE', '2099-01-01'],
  ]) {
    await act(async () =>
      tree.root
        .findAllByType(TextInput)
        .find(n => n.props.accessibilityLabel === label)!
        .props.onChangeText(value),
    );
  }
  expect(text()).toContain('รอรับของ');
  expect(text()).not.toContain('· OPEN');
  await press(confirm);
  expect(mockReceive.mock.calls[0][0].variables.input.items).toEqual([
    {
      sku: 'SKU',
      size: 'BASE',
      qty: 1,
      supplierQty: null,
      lotNo: 'LOT-A',
      expiryDate: '2099-01-01',
    },
  ]);
  expect(mockSaved).toBeNull();
  expect(text()).toContain('บันทึกรับสินค้าแล้ว');
});
test('an expired lot asks first; going back sends and saves nothing', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  try {
    mockReceive.mockResolvedValue({ data: { bmsPosReceivePurchase: { status: 'PARTIAL' } } });
    await act(async () => tree.root.findAllByType(TextInput)
      .find(n => n.props.accessibilityLabel === 'วันหมดอายุ SKU BASE')!.props.onChangeText('2020-01-01'));
    const answer = async (index: number) => {
      let pending: any;
      await act(async () => { pending = button(confirm).props.onPress(); });
      expect(alert.mock.calls.at(-1)![1]).toContain('SKU/BASE (2020-01-01)');
      expect(mockReceive).not.toHaveBeenCalled();
      await act(async () => { alert.mock.calls.at(-1)![2]![index].onPress!(); await pending; });
    };
    await answer(0);
    expect(mockReceive).not.toHaveBeenCalled();
    expect(mockSave).not.toHaveBeenCalled();
    await answer(1);
    expect(mockReceive).toHaveBeenCalledTimes(1);
    expect(mockReceive.mock.calls[0][0].variables.input.items[0].expiryDate).toBe('2020-01-01');
  } finally {
    alert.mockRestore();
  }
});
test('supplier package receipt derives base stock quantity and freezes both quantities for retry', async () => {
  props.orders = [{ ...order, qtyOrdered: 80, items: [{
    sku: 'SKU', size: 'BASE', qtyOrdered: 80, qtyReceived: 0,
    supplierUnitName: 'pallet', baseQtyPerSupplierUnit: 40,
  }] }];
  await act(async () => tree.update(render()));
  const packageInput = tree.root.findAllByType(TextInput).find(n =>
    n.props.accessibilityLabel === 'จำนวนหน่วยผู้ขายที่รับ SKU BASE')!;
  await act(async () => packageInput.props.onChangeText('1'));
  expect(tree.root.findAllByType(TextInput).find(n =>
    n.props.accessibilityLabel === 'จำนวนรับ SKU BASE')!.props.value).toBe('40');
  mockReceive.mockRejectedValueOnce(new Error('network'));
  await press(confirm);
  const first = mockReceive.mock.calls[0][0].variables;
  expect(first.input.items).toEqual([{ sku: 'SKU', size: 'BASE', qty: 40, supplierQty: 1,
    lotNo: null, expiryDate: null }]);
  expect(mockSaved?.items).toEqual(first.input.items);
  mockReceive.mockResolvedValueOnce({ data: { bmsPosReceivePurchase: { status: 'PARTIAL' } } });
  await press(retry);
  expect(mockReceive.mock.calls[1][0].variables).toEqual(first);
});
test('lost response survives remount, changed PO and auth rejection with the original payload/key', async () => {
  mockReceive.mockRejectedValue(new Error('network'));
  await press(confirm);
  const original = mockReceive.mock.calls[0][0].variables;
  expect(mockSaved).not.toHaveProperty('pin');
  await act(async () => tree.unmount());
  props.orders = [];
  await act(async () => {
    tree = Renderer.create(render());
  });
  mockReceive.mockRejectedValue({
    graphQLErrors: [{ extensions: { code: 'FORBIDDEN' } }],
  });
  await press(retry);
  expect(mockClear).not.toHaveBeenCalled();
  mockReceive.mockResolvedValue({
    data: { bmsPosReceivePurchase: { status: 'PARTIAL' } },
  });
  mockRefresh.mockRejectedValueOnce(new Error('read failed'));
  await press(retry);
  expect(mockReceive.mock.calls.map(c => c[0].variables)).toEqual([
    original,
    original,
    original,
  ]);
  expect(text()).toContain('บันทึกรับสินค้าแล้ว แต่โหลดข้อมูลล่าสุดไม่ได้');
  await act(async () => {
    props.orders = [order];
    tree.update(render());
  });
  expect(button(confirm).props.disabled).toBe(true);
  await press(reload);
  expect(button(confirm).props.disabled).toBe(false);
});
test('two taps before rendering issue one request', async () => {
  let finish: any;
  mockReceive.mockImplementation(
    () =>
      new Promise(resolve => {
        finish = resolve;
      }),
  );
  const tap = button(confirm).props.onPress;
  let first: any, second: any;
  await act(async () => {
    first = tap();
    second = tap();
  });
  expect(mockReceive).toHaveBeenCalledTimes(1);
  await act(async () => {
    finish({ data: { bmsPosReceivePurchase: { status: 'RECEIVED' } } });
    await Promise.all([first, second]);
  });
});
test('storage failure cannot send stock mutation', async () => {
  mockSave.mockRejectedValueOnce(new Error('locked'));
  await press(confirm);
  expect(mockReceive).not.toHaveBeenCalled();
  expect(button(confirm).props.disabled).toBe(true);
});
test('rejected receipt explains backend reason and requires fresh progress before editing', async () => {
  mockReceive.mockResolvedValue({
    data: {
      bmsPosReceivePurchase: {
        status: 'INVALID_INPUT',
        message: 'ต้องระบุเลขล็อต',
      },
    },
  });
  await press(confirm);
  expect(mockSaved).toBeNull();
  expect(text()).toContain('ต้องระบุเลขล็อต');
  expect(button(confirm).props.disabled).toBe(true);
  await press(reload);
  expect(button(confirm).props.disabled).toBe(false);
});
test('an unresolved receipt stays bound to its original cashier', async () => {
  mockReceive.mockRejectedValue(new Error('offline'));
  await press(confirm);
  mockReceive.mockClear();
  await act(async () => {
    props.session = {
      ...session,
      credentials: { cashierUserId: 'other', pin: '2222' },
    };
    tree.update(render());
  });
  await press(retry);
  expect(mockReceive).not.toHaveBeenCalled();
  expect(mockSaved).not.toBeNull();
  expect(text()).toContain('ผู้รับและสาขาเดิม');
});
