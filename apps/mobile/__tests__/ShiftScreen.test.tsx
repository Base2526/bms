import React from 'react';
import { Modal, TextInput } from 'react-native';
import Renderer, { act } from 'react-test-renderer';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import ShiftScreen from '../src/screens/shift/ShiftScreen';
import { ThemeProvider } from '../src/theme/ThemeProvider';
import { Button } from '../src/components/Button';

const mockMovement = jest.fn(),
  mockOpen = jest.fn(),
  mockRefreshKiosk = jest.fn();
let mockIsOpen = true;
let mockMode = 'general';
jest.mock('@apollo/client', () => ({ useQuery: () => ({ data: undefined }) }));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({}) }));
jest.mock('../src/navigation/RootNavigationActions', () => ({
  useRootNavigationActions: () => ({}),
}));
jest.mock('../src/state/SessionContext', () => ({
  useSession: () => ({
    session: { branch: { name: 'Test' }, cashier: { id: 'staff' } },
  }),
}));
jest.mock('../src/state/StoreModeContext', () => ({
  useStoreMode: () => ({ mode: mockMode }),
}));
jest.mock('../src/state/RestaurantOperationsContext', () => ({
  useRestaurantOperations: () => ({
    refreshKiosk: mockRefreshKiosk,
  }),
}));
jest.mock('../src/state/ShiftContext', () => ({
  useShift: () => ({
    isOpen: mockIsOpen,
    movements: [],
    openedAt: '2026-11-12T00:00:00Z',
    openedByName: 'Staff',
    openingFloat: 0,
    expectedCash: 0,
    cashSales: 0,
    cashRefunds: 0,
    movementIn: 0,
    movementOut: 0,
    roundingTotal: 0,
    addMovement: mockMovement,
    reopenShift: mockOpen,
  }),
}));
let tree: Renderer.ReactTestRenderer;
const button = (label: string) =>
  tree.root
    .findAllByType(Button)
    .find(n => n.props.accessibilityLabel === label)!;
beforeEach(async () => {
  jest.clearAllMocks();
  mockIsOpen = true;
  mockMode = 'general';
  mockRefreshKiosk.mockResolvedValue(null);
  await act(async () => {
    tree = Renderer.create(
      <SafeAreaProvider
        initialMetrics={{
          frame: { x: 0, y: 0, width: 390, height: 844 },
          insets: { top: 0, right: 0, bottom: 0, left: 0 },
        }}
      >
        <ThemeProvider>
          <ShiftScreen />
        </ThemeProvider>
      </SafeAreaProvider>,
    );
  });
  await act(async () => {
    const tab = tree.root.findAll(n =>
      ['เงินเข้าออก', 'เงินเข้า/ออก'].includes(n.props.label),
    )[0];
    tab.props.onPress();
  });
  await act(async () => button('บันทึกเงินเข้าลิ้นชัก').props.onPress());
  await act(async () => {
    tree.root
      .findAllByType(TextInput)
      .find(n => n.props.accessibilityLabel === 'จำนวนเงิน')!
      .props.onChangeText('50');
    tree.root
      .findAllByType(TextInput)
      .find(n => n.props.accessibilityLabel === 'เหตุผล')!
      .props.onChangeText('Change');
  });
});

test('shift close shows the authoritative kiosk handoff and keeps failed reads unknown', async () => {
  await act(async () => tree.root.findAllByType(Modal)[0].props.onRequestClose());
  mockMode = 'restaurant';
  mockRefreshKiosk.mockResolvedValueOnce({ pendingCount: 4, openShiftCount: 1 });
  await act(async () =>
    tree.root.findAll(n => ['ภาพรวม', 'ภาพรวมกะ'].includes(n.props.label))[0].props.onPress(),
  );
  await act(async () => button('ปิดกะและนับเงินในลิ้นชัก').props.onPress());
  expect(mockRefreshKiosk).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(tree.toJSON())).toContain('4 รายการ');
  expect(JSON.stringify(tree.toJSON())).toContain('กะสุดท้าย');

  await act(async () =>
    tree.root.findAllByType(Modal).find(modal => modal.props.visible)!.props.onRequestClose(),
  );
  mockRefreshKiosk.mockRejectedValueOnce(new Error('connection failed'));
  await act(async () => button('ปิดกะและนับเงินในลิ้นชัก').props.onPress());
  expect(JSON.stringify(tree.toJSON())).toContain('ตรวจจำนวนคำขอ');
  expect(JSON.stringify(tree.toJSON())).not.toContain('4 รายการ');

  await act(async () =>
    tree.root.findAllByType(Modal).find(modal => modal.props.visible)!.props.onRequestClose(),
  );
  await act(async () => button('ปิดกะและนับเงินในลิ้นชัก').props.onPress());
  expect(JSON.stringify(tree.toJSON())).toContain('ตรวจจำนวนคำขอ');
  expect(JSON.stringify(tree.toJSON())).not.toContain('0 รายการ');
});

test('opening float requires a typed value and preserves explicit zero', async () => {
  await act(async () =>
    tree.root.findAllByType(Modal)[0].props.onRequestClose(),
  );
  mockIsOpen = false;
  // Trigger a render after the server snapshot changes.
  await act(async () =>
    tree.root
      .findAll(n => ['ภาพรวม', 'ภาพรวมกะ'].includes(n.props.label))[0]
      .props.onPress(),
  );
  await act(async () => button('เปิดกะใหม่').props.onPress());
  const input = () =>
    tree.root
      .findAllByType(TextInput)
      .find(n => n.props.accessibilityLabel === 'เงินทอนตั้งต้น')!;
  const submit = () =>
    tree.root
      .findAllByType(Button)
      .find(n => n.props.label === 'ยืนยันเปิดกะ')!
      .props.onPress();
  await act(async () => input().props.onChangeText('  '));
  await act(async () => submit());
  expect(mockOpen).not.toHaveBeenCalled();
  // The field is prefilled with the last count; typing after it must not become ฿0.01.
  expect(input().props.selectTextOnFocus).toBe(true);
  await act(async () => input().props.onChangeText('0.00500'));
  await act(async () => submit());
  expect(mockOpen).not.toHaveBeenCalled();
  expect(JSON.stringify(tree.toJSON())).toContain('ทศนิยมไม่เกิน 2 ตำแหน่ง');
  mockOpen.mockResolvedValue(null);
  await act(async () => input().props.onChangeText('0'));
  await act(async () => submit());
  expect(mockOpen).toHaveBeenCalledWith(0);
  await act(async () => button('เปิดกะใหม่').props.onPress());
  await act(async () => input().props.onChangeText('500.5'));
  await act(async () => submit());
  expect(mockOpen).toHaveBeenLastCalledWith(500.5);
});
afterEach(async () => {
  await act(async () => tree.unmount());
});

test.each([null, 'Unknown result'])(
  'pending cash movement cannot be dismissed or submitted twice: %s',
  async result => {
    let finish!: (value: string | null) => void;
    mockMovement.mockImplementation(
      () =>
        new Promise(resolve => {
          finish = resolve;
        }),
    );
    const submit = button('บันทึกรายการเงินเข้า/ออก').props.onPress;
    let first: Promise<unknown>;
    await act(async () => {
      first = submit();
      await submit();
    });
    await act(async () =>
      tree.root.findAllByType(Modal)[0].props.onRequestClose(),
    );
    expect(tree.root.findAllByType(Modal)[0].props.visible).toBe(true);
    expect(mockMovement).toHaveBeenCalledTimes(1);
    expect(
      tree.root
        .findAllByType(TextInput)
        .find(n => n.props.accessibilityLabel === 'จำนวนเงิน')!.props.editable,
    ).toBe(false);
    await act(async () => {
      finish(result);
      await first;
    });
    expect(tree.root.findAllByType(Modal)[0].props.visible).toBe(
      Boolean(result),
    );
    if (result) {
      mockMovement.mockResolvedValue(null);
      await act(async () => button('บันทึกรายการเงินเข้า/ออก').props.onPress());
      expect(mockMovement.mock.calls[1]).toEqual(mockMovement.mock.calls[0]);
    }
  },
);
