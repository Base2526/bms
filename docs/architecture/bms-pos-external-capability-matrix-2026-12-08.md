# BMS POS+ external capability matrix — source review, 2026-12-08

This is a source capability register for the retail counter/chat sales story. It is not a tenant
connection test or provider certification. Status: `SOURCE` = implemented code path with setup
and live proof still needed; `CONDITIONAL` = contract/configuration dependent; `BLOCKED` = no
verified provider contract; `N/A` = that provider does not own the action. Payment confirmation is
always a BMS business event reviewed by an authorized person unless a separately verified gateway
contract says otherwise. Uploading a slip is `PENDING` evidence only.

| Channel/provider | Inbound | Outbound/customer reply | Payment confirmation | Carrier booking | Tracking | Source evidence / external gate |
| --- | --- | --- | --- | --- | --- | --- |
| Retail POS | Cashier sale via device+PIN (`SOURCE`) | Receipt and order status (`SOURCE`) | POS settlement records the tender; device hardware test is user-confirmed | N/A | Manual shipment if order uses delivery | `pos.ts`; hardware record details missing in repo |
| Public web cart/chat | Server-reviewed cart and signed checkout; web chat endpoint (`SOURCE`) | HTTP/web response (`SOURCE`); retail ready email is conditional on a configured sender and customer address | Slip remains `PENDING`; staff confirms (`SOURCE`) | Manual | Internal tracking (`SOURCE`) | `retailCart.ts`, `checkout.ts`, `payments.ts`, ready templates `10.161`; DB/browser/mail-provider pilot pending |
| LINE OA | Signed webhook and reply/push paths (`CONDITIONAL`) | API reply/push (`CONDITIONAL`) | BMS human confirmation after slip | Manual | BMS order status/tracking | `inbox.ts`, LINE integration docs; shop OA credentials and live webhook/reply test |
| Facebook / Instagram | Signed Meta webhook and durable intake (`CONDITIONAL`) | Meta delivery path (`CONDITIONAL`) | BMS human confirmation | Manual | BMS order status/tracking | `inbox.ts`; account permissions, token and Meta App Review where needed |
| TikTok | Webhook stores inbound for staff (`CONDITIONAL`) | **BLOCKED**; save-only, no provider send | No provider confirmation | N/A | No live provider tracking | TikTok webhook and `channelSupportsPush()`; official send contract, permission and sandbox needed |
| Shopee / Lazada | Beta webhook scaffold (`BLOCKED` for production) | No verified production outbound contract | Seller Center is authority; BMS must not claim it confirmed payment | Marketplace managed | Marketplace managed | Provider-specific official signature/event/tenant mapping contracts and sandbox needed |
| Flash / Kerry | N/A | N/A | N/A | **BLOCKED**; adapter returns `not_implemented` | Manual number/link; live API tracking **BLOCKED** | `carriers/`, `shipping.ts`; merchant contract, credentials and sandbox needed |
| Other carriers | N/A | N/A | N/A | Manual only | Manual tracking number/link | `shipping.ts`; provider integration would need a separate contract |
| Payment gateway | N/A | N/A | No verified gateway settlement contract in this review | N/A | N/A | Configured payment instructions and slips are not automatic confirmation |

## External closure register

| Gate | Owner | Needed input | Next test | Sales wording while waiting |
| --- | --- | --- | --- | --- |
| LINE/Meta live messaging | Channel owner | Shop account, verified webhook destination, token/scopes and test customer | Inbound duplicate, reply, timeout, provider acceptance and customer receipt | “รองรับการเชื่อมช่องทางที่ตั้งค่าและทดสอบกับบัญชีร้านแล้ว” |
| TikTok outbound | Integration owner + provider | Official send API, auth/signature, permission and sandbox | Send/reply, duplicate, timeout, rejection, no-AI fallback | “รับข้อความเข้า Inbox ให้พนักงานตรวจได้; ยังไม่ส่งตอบ TikTok อัตโนมัติ” |
| Shopee/Lazada production | Integration owner + provider | Official contract per marketplace, account mapping and sandbox | Signature, duplicate events, order/payment/status reconciliation | “Marketplace อยู่ในขั้นเบต้า; รายการจ่าย/ส่งยืนยันใน Seller Center” |
| Flash/Kerry live booking | Logistics owner + carrier | Subscriber/merchant package, credentials and sandbox | Book/retry/label/track/cancel against sandbox, then merchant pilot | “บันทึกพัสดุและเลขติดตามใน BMS ได้; การจองกับขนส่งยังไม่เปิดใช้” |
| Target tenant qualification | Release owner | Target tenant, read-only schema/flags access and isolated restored DB | Full DB and browser flow plus target read-only preflight | “การใช้งานกับร้านเป้าหมายรอผลตรวจ schema, ค่าตั้ง และ flow จริง” |
| Payment device / receipt printer evidence record | Release/operator | Existing model, environment, result and date | Attach earlier record to exact release; no repeated hardware test | “อุปกรณ์ผ่านการทดสอบตามที่เจ้าของระบบยืนยัน; กำลังรวบรวมรายละเอียดผลทดสอบ” |

**ผู้ใช้ยืนยันว่าทดสอบแล้ว แต่ยังไม่พบหลักฐานใน repo** for the named payment device and
receipt-printer model/environment/result/date. This is an evidence-record gap, not an assertion
that the hardware has not been tested. See the [closure ledger](bms-pos-story-closure-2026-12-08.md).
