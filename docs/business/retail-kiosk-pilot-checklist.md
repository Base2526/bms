# Food/beverage counter pickup Kiosk: assisted pilot gate

Status: **No-Go / PENDING HARDWARE**, 30 Nov 2026. This is a checklist, not
evidence that a test passed. No production deployment, published APK, or live
customer use is approved by source completion.

## Source evidence (30 Nov 2026; not field acceptance)

- `cd apps/web && npm run gate` exited 0: 4,068 pure tests, 4,062 passed,
  6 skipped, 0 failed; typecheck and production build passed. The synthetic
  Thai/English guest/admin/POS browser fixture ran at desktop and mobile sizes
  (16 screenshots). These checks do not exercise a restored BMS database or a
  real payment/receipt workflow.
- `apps/kiosk-desktop`: lint and 11/11 Node unit tests passed; renderer smoke
  produced 10 desktop/mobile Thai/English screenshots and all six Windows
  Electron native-main integration fixtures passed. Both URL workflows now
  hold guest entry after cold start, reload or crash until human POS review
  acknowledgement and a fresh server-verified maintenance PIN. Concurrent
  review attempts open one guest only. macOS/Linux and target kiosk hardware
  were not tested.
- `apps/kiosk-android`: 21/21 JVM tests, `lintDebug`, `assembleDebug` and
  `assembleDebugAndroidTest` passed. `adb devices` found no device; connected
  instrumentation, DPC/lock task and reboot/process-death tests on hardware
  were not run. A built test APK is not an executed device test.

The combined Android source on 1 Dec 2026 passed 32/32 JVM tests, lint and
debug build, including the maintenance-only LAN printer setup. The retail guest
still uses the restricted WebView; the combined app and printer were not tested
on a physical device.

The 7 Dec 2026 full recheck ([ledger](../architecture/kiosk-recheck-2026-12-07.md)) fixed
same-key replay, the phantom price-change prompt, sale-step confirmation persistence, an
ACCEPTED cancel path, a pending cap, DB-clock expiry and idle reset, and added
`retail-kiosk-db-contract` (5/5 on a throwaway fixture DB). It is still source evidence only.

The [connection and printer recheck](../architecture/kiosk-backend-printer-recheck-2026-12-07.md)
validates guest JSON/status before display and masks an uncertain request after two idle minutes
while retaining its frozen retry. Desktop/Android distinguish protocol failures from proven URL
rotation or PIN denial. Browser fixtures, local disposable restored-DB suites and JVM/Electron
checks are source/fixture evidence; target DB sign-off, target screen, POS receipt and any
physical printer remain **Pending / No-Go**.

The gates below remain **Pending** despite these source results.

## Contract to verify

- One `food_beverage` branch, TAKEAWAY only. A different archetype, branch,
  unapproved SKU, revoked/rotated URL, revoked device or closed branch fails
  closed. `RETAIL_POS` visibility alone does not expose an item.
  Serial, weighted, modifier-selection and BUY_A_GET_B items stay in POS.
- Guest sees the server estimate and a request code. PENDING, ACCEPTED,
  REJECTED, EXPIRED and SOLD have truthful wording. After ACCEPTED, keep the
  screen open and verify it later shows the POS sale's SOLD result. A request never opens a
  restaurant check, kitchen round, order, stock movement, drawer, payment or
  receipt. No guest payment controls or guest receipt printing.
- `pos.sell` plus a fresh cashier PIN and open device shift gate accept,
  rejection and sale. Maintenance PIN grants local screen setup only. Staff
  see changed price/items or unavailable stock before deciding with the guest.
  Change the quote a second time between the warning and confirmation; POS must
  ask staff to review the new quote again.
- POS uses `recordPosSale()` and exact proposal/order line attribution.
  Duplicate submit, lost response, simultaneous requests, retry on another
  register/shift and duplicate sale produce at most one proposal and one paid
  order. Refund/void follows normal POS evidence, not guest state.
- Rehearse a mismatched cash amount: the existing order stays PENDING with its
  stable key until the cashier corrects the tender. If the catalog changes
  during that reservation, POS refuses the stale sale; staff inspect the bill,
  use the authorized order cancellation workflow, and escalate the proposal.
  This pilot has no automated
  replacement bill for that exceptional case.

## Required evidence and owner sign-off

| Gate | Evidence to retain without secrets/PII | Owner | Result |
| --- | --- | --- | --- |
| Restored throwaway DB | Confirmed host/database, migration re-run, RLS/grants, tenant/branch isolation, unique idempotency, rollback and audit | DB owner | Pending |
| POS money/stock | Cash settlement, tax/promotion/stock changes, receipt/reprint, retry and one-order link on a disposable branch | POS owner | Pending |
| Web desktop/mobile | Actual Thai/English guest, admin and POS rendering, 400/409/410/429/503 states, no overflow | Web owner | Pending |
| Android hardware | Chosen model/build/WebView, managed dedicated mode/MDM, touch, boot, network outage, TLS, process death and recovery PIN | IT/MDM owner | Pending hardware |
| Desktop shell if used | Paired Windows/Linux/macOS target, secure store, crash/rotation/revoke recovery | IT owner | Pending |
| Shell review gate | Both URL workflows: pairing, cold start, guest discard, reload, renderer crash, minimize/restore; staff inspect POS and use server-verified maintenance PIN before guest entry | IT/POS owner | Pending physical proof |
| Operations | Branch SKU list, cashier training, code lookup, rejection/expiry messaging, receipt handoff and rollback drill | Pilot lead | Pending |

If any gate fails, close the URL, revoke devices as needed, retain proposal
and order evidence, and investigate in the branch POS. Do not change a real
shop's archetype to bypass migration `9.43`. The pilot lead records a signed
Go decision only after every required gate is passed on the selected hardware.
