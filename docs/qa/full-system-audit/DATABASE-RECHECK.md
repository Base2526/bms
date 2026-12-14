# DB regression วันที่ 13 ธันวาคม 2569

ตรวจครบ 137 ไฟล์ที่ค้นพบจาก runner บนฐานโค้ด `e552c62bf` รวม **1,307 กรณีผ่าน** เมื่อตัดซ้ำตามหมายเหตุ รวมการตรวจซอร์ส 7 กรณีและ subtest ของ Node แยกผลเดิมใน [DATABASE](DATABASE.md) ตัวเลขนี้วัดจำนวนกรณีในชุด DB ไม่ใช่จำนวนหน้าจอหรือธุรกรรมจริง

ใช้ PostgreSQL 16 บน tmpfs เฉพาะ loopback กับข้อมูลสมมติ เริ่มจาก Retail Local migration runner สองรอบ แล้วส่ง pg_dump ผ่าน pipe เข้า pg_restore ใน instance ชั่วคราว ตรวจ readiness และแยกสำเนาต่อชุด ฐานคลินิกใช้ fixture กับ 10.141–10.143 ที่ 5544 ชุด freemium ใช้สำเนาติด marker ที่ 55476 แยกชุดฐานว่างตาม [วิธีเตรียมเดิม](DATABASE.md) และ [การข้ามรุ่น](TRANSACTIONS.md) ไม่มีข้อมูลลูกค้าจริง การผ่านนี้ไม่ยืนยันการส่ง event สู่ลูกค้าหรือการย้ายฐานจริง

เรียก `node scripts/run-contract-tests.mjs db <ชื่อ>-db-contract.test.mts` ตาม guard ของแต่ละไฟล์ ตรวจ TAP แยกต่อรอบ หลักฐานสรุปภายในเครื่องอยู่ที่ `.test-output/qa-full-20261213/db-results.json` ใช้ผลที่ผ่านของแต่ละชุด ชุดที่ใช้ชื่อฟิลเตอร์ชนกันนับตามไฟล์ต้นทางครั้งเดียว

รอบแรกมีชุดหยุดที่ guard พอร์ต 5433 และข้อมูลไม่ครบ จัดเตรียม Administrator, ผู้ดูแลแพลตฟอร์ม, ร้านที่สอง, โปรไฟล์ร้านรายสาขาและใบสั่งซื้อ 6 ใบในสองร้าน แล้วทวนด้วยฐานแยก โปรไฟล์ร้านที่ขาดทำให้ปิดกะแบบไม่แสดงยอดและบันทึกความสามารถชั่งน้ำหนักไม่ครบ ทวน pos-shift-ops และ weighted-kg-pricing ผ่าน ชุด payment-slip-tenant ใช้ STORAGE_DIR ชั่วคราวแทนพาธใน container ชุด cross-sku ทวนแยก schema โดยคืนข้อจำกัด 8.7 เฉพาะฐาน legacy และคง migration ใน repo ทุกไฟล์ตามเดิม

| ชุดทดสอบ | ผ่านหลังตัดซ้ำ | หมายเหตุ |
|---|---:|---|
| [ai-budget](../../../scripts/ai-budget-db-contract.test.mts) | 14 | ผ่าน |
| [ai-entitlement-authority](../../../scripts/ai-entitlement-authority-db-contract.test.mts) | 5 | ผ่าน |
| [ai-limit-notices](../../../scripts/ai-limit-notices-db-contract.test.mts) | 7 | ผ่าน |
| [ai-request-history](../../../scripts/ai-request-history-db-contract.test.mts) | 1 | ผ่าน |
| [ai-usage](../../../scripts/ai-usage-db-contract.test.mts) | 11 | ผ่าน |
| [ar](../../../scripts/ar-db-contract.test.mts) | 26 | ตัด skip ของ clinic-pilot-calendar ที่ชื่อชนและตรวจแยก |
| [audit-traceability](../../../scripts/audit-traceability-db-contract.test.mts) | 3 | ผ่าน |
| [board-game-analytics](../../../scripts/board-game-analytics-db-contract.test.mts) | 1 | ผ่าน |
| [board-game-billing-group](../../../scripts/board-game-billing-group-db-contract.test.mts) | 32 | ผ่าน |
| [board-game-chat-actions](../../../scripts/board-game-chat-actions-db-contract.test.mts) | 7 | ผ่าน |
| [board-game-identity](../../../scripts/board-game-identity-db-contract.test.mts) | 9 | ผ่าน |
| [board-game-identity-status-matrix](../../../scripts/board-game-identity-status-matrix-db-contract.test.mts) | 7 | ผ่าน |
| [board-game-library-media](../../../scripts/board-game-library-media-db-contract.test.mts) | 1 | ผ่าน |
| [board-game-pass](../../../scripts/board-game-pass-db-contract.test.mts) | 15 | ผ่าน |
| [board-game-seating](../../../scripts/board-game-seating-db-contract.test.mts) | 13 | ผ่าน |
| [board-game-waitlist](../../../scripts/board-game-waitlist-db-contract.test.mts) | 10 | ผ่าน |
| [branch-requisitions](../../../scripts/branch-requisitions-db-contract.test.mts) | 22 | ผ่าน |
| [bundles](../../../scripts/bundles-db-contract.test.mts) | 7 | ผ่าน |
| [clinic-pilot-access](../../../scripts/clinic-pilot-access-db-contract.test.mts) | 1 | ผ่าน |
| [clinic-pilot-calendar](../../../scripts/clinic-pilot-calendar-db-contract.test.mts) | 1 | ผ่าน |
| [clinic-pilot](../../../scripts/clinic-pilot-db-contract.test.mts) | 2 | ผ่าน |
| [cloud-tax-request](../../../scripts/cloud-tax-request-db-contract.test.mts) | 19 | ผ่าน |
| [commission](../../../scripts/commission-db-contract.test.mts) | 11 | ผ่าน |
| [cross-sku-promotion](../../../scripts/cross-sku-promotion-db-contract.test.mts) | 12 | ปัจจุบัน 11 ก่อน 10.41 อีก 2 หัก setup ซ้ำ 1 |
| [customer-answer-evidence](../../../scripts/customer-answer-evidence-db-contract.test.mts) | 1 | ผ่าน |
| [dashboard-refund](../../../scripts/dashboard-refund-db-contract.test.mts) | 1 | ผ่าน |
| [data-integrity](../../../scripts/data-integrity-db-contract.test.mts) | 2 | ผ่าน |
| [db-role-grants](../../../scripts/db-role-grants-db-contract.test.mts) | 3 | ผ่าน |
| [delivery-platform-hardening](../../../scripts/delivery-platform-hardening-db-contract.test.mts) | 1 | ผ่าน |
| [deposits](../../../scripts/deposits-db-contract.test.mts) | 12 | ผ่าน |
| [emergency-facilities](../../../scripts/emergency-facilities-db-contract.test.mts) | 9 | ผ่าน |
| [expense-documents](../../../scripts/expense-documents-db-contract.test.mts) | 6 | ผ่าน |
| [fake-package](../../../scripts/fake-package-db-contract.test.mts) | 6 | ผ่าน |
| [fake-user-cleanup](../../../scripts/fake-user-cleanup-db-contract.test.mts) | 3 | ผ่าน |
| [fish-dock](../../../scripts/fish-dock-db-contract.test.mts) | 9 | ผ่าน |
| [freemium-capacity](../../../scripts/freemium-capacity-db-contract.test.mts) | 8 | ผ่าน |
| [freemium-feature](../../../scripts/freemium-feature-db-contract.test.mts) | 7 | ผ่าน |
| [freemium-plan](../../../scripts/freemium-plan-db-contract.test.mts) | 5 | ผ่าน |
| [freemium-restored](../../../scripts/freemium-restored-db-contract.test.mts) | 9 | ผ่าน |
| [freemium-review](../../../scripts/freemium-review-db-contract.test.mts) | 9 | ผ่าน |
| [generated-report-access](../../../scripts/generated-report-access-db-contract.test.mts) | 1 | ผ่าน |
| [generated-report-branch-scope](../../../scripts/generated-report-branch-scope-db-contract.test.mts) | 1 | ผ่าน |
| [inbox-inbound-claim](../../../scripts/inbox-inbound-claim-db-contract.test.mts) | 1 | ผ่าน |
| [inbox-read](../../../scripts/inbox-read-db-contract.test.mts) | 1 | ผ่าน |
| [installer-reports](../../../scripts/installer-reports-db-contract.test.mts) | 1 | ผ่าน |
| [inventory-intelligence-sql](../../../scripts/inventory-intelligence-sql-db-contract.test.mts) | 1 | ผ่าน |
| [inventory-multilocation](../../../scripts/inventory-multilocation-db-contract.test.mts) | 18 | ผ่าน |
| [kiosk-desktop-release](../../../scripts/kiosk-desktop-release-db-contract.test.mts) | 1 | ผ่าน |
| [kitchen-station](../../../scripts/kitchen-station-db-contract.test.mts) | 17 | ผ่าน |
| [loyalty](../../../scripts/loyalty-db-contract.test.mts) | 24 | หัก pos-loyalty 13 ที่ตัวกรองเรียกซ้ำ |
| [master-data-phase1](../../../scripts/master-data-phase1-db-contract.test.mts) | 3 | ผ่าน |
| [master-data-phase2](../../../scripts/master-data-phase2-db-contract.test.mts) | 2 | ผ่าน |
| [master-data-phase3](../../../scripts/master-data-phase3-db-contract.test.mts) | 3 | ผ่าน |
| [master-data-phase4](../../../scripts/master-data-phase4-db-contract.test.mts) | 3 | ผ่าน |
| [master-data-phase5](../../../scripts/master-data-phase5-db-contract.test.mts) | 2 | ผ่าน |
| [master-data-phase6](../../../scripts/master-data-phase6-db-contract.test.mts) | 3 | ผ่าน |
| [master-data-phase7](../../../scripts/master-data-phase7-db-contract.test.mts) | 4 | ผ่าน |
| [master-data-phase8](../../../scripts/master-data-phase8-db-contract.test.mts) | 7 | ผ่าน |
| [master-data-write](../../../scripts/master-data-write-db-contract.test.mts) | 2 | ผ่าน |
| [multi-store-stock](../../../scripts/multi-store-stock-db-contract.test.mts) | 18 | ผ่าน |
| [operation-checklists](../../../scripts/operation-checklists-db-contract.test.mts) | 32 | ผ่าน |
| [operation-improvement](../../../scripts/operation-improvement-db-contract.test.mts) | 18 | ผ่าน |
| [operation-material](../../../scripts/operation-material-db-contract.test.mts) | 22 | ผ่าน |
| [operation-production](../../../scripts/operation-production-db-contract.test.mts) | 38 | ผ่าน |
| [operation-quality](../../../scripts/operation-quality-db-contract.test.mts) | 17 | ผ่าน |
| [order-confirmation](../../../scripts/order-confirmation-db-contract.test.mts) | 5 | ผ่าน |
| [order-extra-lines](../../../scripts/order-extra-lines-db-contract.test.mts) | 9 | ผ่าน |
| [order-list-batch](../../../scripts/order-list-batch-db-contract.test.mts) | 1 | ผ่าน |
| [payment-confirm-replay](../../../scripts/payment-confirm-replay-db-contract.test.mts) | 1 | ผ่าน |
| [payment-slip-tenant](../../../scripts/payment-slip-tenant-db-contract.test.mts) | 1 | ผ่าน |
| [permission-catalog](../../../scripts/permission-catalog-db-contract.test.mts) | 177 | ผ่าน |
| [pharmacy-approval-reuse](../../../scripts/pharmacy-approval-reuse-db-contract.test.mts) | 9 | ผ่าน |
| [pharmacy-clinical-evidence](../../../scripts/pharmacy-clinical-evidence-db-contract.test.mts) | 10 | ผ่าน |
| [pharmacy-counter-authorization](../../../scripts/pharmacy-counter-authorization-db-contract.test.mts) | 17 | ผ่าน |
| [pharmacy-guidance](../../../scripts/pharmacy-guidance-db-contract.test.mts) | 15 | ผ่าน |
| [pos-approvals](../../../scripts/pos-approvals-db-contract.test.mts) | 5 | ผ่าน |
| [pos-blind-return](../../../scripts/pos-blind-return-db-contract.test.mts) | 9 | ผ่าน |
| [pos-cash-formula](../../../scripts/pos-cash-formula-db-contract.test.mts) | 6 | ผ่าน |
| [pos-cross-branch-return](../../../scripts/pos-cross-branch-return-db-contract.test.mts) | 4 | ผ่าน |
| [pos-loyalty](../../../scripts/pos-loyalty-db-contract.test.mts) | 13 | ผ่าน |
| [pos-offline-product](../../../scripts/pos-offline-product-db-contract.test.mts) | 3 | ผ่าน |
| [pos-open-item](../../../scripts/pos-open-item-db-contract.test.mts) | 11 | ผ่าน |
| [pos-scan-manager](../../../scripts/pos-scan-manager-db-contract.test.mts) | 7 | ตรวจซอร์ส 7 กรณี |
| [pos-serial](../../../scripts/pos-serial-db-contract.test.mts) | 12 | ผ่าน |
| [pos-shift-ops](../../../scripts/pos-shift-ops-db-contract.test.mts) | 26 | ผ่าน |
| [price-tiers](../../../scripts/price-tiers-db-contract.test.mts) | 18 | ผ่าน |
| [product-barcode](../../../scripts/product-barcode-db-contract.test.mts) | 9 | ผ่าน |
| [product-food-array](../../../scripts/product-food-array-db-contract.test.mts) | 5 | ผ่าน |
| [product-technical-specs](../../../scripts/product-technical-specs-db-contract.test.mts) | 6 | ผ่าน |
| [product-vat-category](../../../scripts/product-vat-category-db-contract.test.mts) | 8 | ผ่าน |
| [promotions](../../../scripts/promotions-db-contract.test.mts) | 17 | ผ่าน |
| [purchase-supplier-units](../../../scripts/purchase-supplier-units-db-contract.test.mts) | 1 | ผ่าน |
| [realtime-domain](../../../scripts/realtime-domain-db-contract.test.mts) | 1 | ผ่าน |
| [realtime-outbox](../../../scripts/realtime-outbox-db-contract.test.mts) | 1 | ผ่าน |
| [receipt-delivery](../../../scripts/receipt-delivery-db-contract.test.mts) | 7 | ผ่าน |
| [recipe-versioning](../../../scripts/recipe-versioning-db-contract.test.mts) | 5 | ผ่าน |
| [report-email-attempt](../../../scripts/report-email-attempt-db-contract.test.mts) | 1 | ผ่าน |
| [reserve-stock](../../../scripts/reserve-stock-db-contract.test.mts) | 9 | ผ่าน |
| [restaurant-actual-costs](../../../scripts/restaurant-actual-costs-db-contract.test.mts) | 21 | ผ่าน |
| [restaurant-completion](../../../scripts/restaurant-completion-db-contract.test.mts) | 10 | ผ่าน |
| [restaurant-costing](../../../scripts/restaurant-costing-db-contract.test.mts) | 25 | ผ่าน |
| [restaurant-costing-migrations](../../../scripts/restaurant-costing-migrations-db-contract.test.mts) | 3 | ผ่าน |
| [restaurant-floor-admin](../../../scripts/restaurant-floor-admin-db-contract.test.mts) | 9 | ผ่าน |
| [restaurant-kiosk-attribution](../../../scripts/restaurant-kiosk-attribution-db-contract.test.mts) | 1 | ผ่าน |
| [restaurant-kiosk](../../../scripts/restaurant-kiosk-db-contract.test.mts) | 1 | ผ่าน |
| [restaurant-kiosk-device](../../../scripts/restaurant-kiosk-device-db-contract.test.mts) | 3 | ผ่าน |
| [restaurant-pickup](../../../scripts/restaurant-pickup-db-contract.test.mts) | 8 | ผ่าน |
| [restaurant-pos](../../../scripts/restaurant-pos-db-contract.test.mts) | 53 | ผ่าน |
| [restaurant-request](../../../scripts/restaurant-request-db-contract.test.mts) | 1 | ผ่าน |
| [retail-cart](../../../scripts/retail-cart-db-contract.test.mts) | 5 | ผ่าน |
| [retail-kiosk](../../../scripts/retail-kiosk-db-contract.test.mts) | 6 | ผ่าน |
| [retail-local-ai](../../../scripts/retail-local-ai-db-contract.test.mts) | 7 | ผ่าน |
| [retail-local-lead](../../../scripts/retail-local-lead-db-contract.test.mts) | 5 | ผ่าน |
| [retail-local-license](../../../scripts/retail-local-license-db-contract.test.mts) | 3 | ผ่าน |
| [retail-local-onboarding-all-archetypes](../../../scripts/retail-local-onboarding-all-archetypes-db-contract.test.mts) | 15 | ผ่าน |
| [retail-local-release-flow](../../../scripts/retail-local-release-flow-db-contract.test.mts) | 1 | ผ่าน |
| [retail-local-release-identity-migration](../../../scripts/retail-local-release-identity-migration-db-contract.test.mts) | 1 | ผ่าน |
| [retail-local-release-purge](../../../scripts/retail-local-release-purge-db-contract.test.mts) | 1 | ผ่าน |
| [retail-local-sample-data](../../../scripts/retail-local-sample-data-db-contract.test.mts) | 5 | ผ่าน |
| [retail-transaction-trace](../../../scripts/retail-transaction-trace-db-contract.test.mts) | 3 | ผ่าน |
| [sales-quotations](../../../scripts/sales-quotations-db-contract.test.mts) | 8 | ผ่าน |
| [shipment-lot](../../../scripts/shipment-lot-db-contract.test.mts) | 1 | ผ่าน |
| [shop-archetype](../../../scripts/shop-archetype-db-contract.test.mts) | 10 | ผ่าน |
| [shop-signup-owner](../../../scripts/shop-signup-owner-db-contract.test.mts) | 2 | ผ่าน |
| [staff-stock-transfer-route](../../../scripts/staff-stock-transfer-route-db-contract.test.mts) | 2 | ผ่าน |
| [stock-integrity](../../../scripts/stock-integrity-db-contract.test.mts) | 17 | ผ่าน |
| [stock-ledger](../../../scripts/stock-ledger-db-contract.test.mts) | 9 | ผ่าน |
| [store-credit](../../../scripts/store-credit-db-contract.test.mts) | 13 | ผ่าน |
| [tax-backoffice-guards](../../../scripts/tax-backoffice-guards-db-contract.test.mts) | 6 | ผ่าน |
| [tax-document-numbering](../../../scripts/tax-document-numbering-db-contract.test.mts) | 10 | ผ่าน |
| [tax-report-persistence](../../../scripts/tax-report-persistence-db-contract.test.mts) | 1 | ผ่าน |
| [tax-sales-report](../../../scripts/tax-sales-report-db-contract.test.mts) | 21 | ผ่าน |
| [team-assistant-access](../../../scripts/team-assistant-access-db-contract.test.mts) | 1 | ผ่าน |
| [test-shop-lifecycle](../../../scripts/test-shop-lifecycle-db-contract.test.mts) | 1 | ผ่าน |
| [user-admin-audit](../../../scripts/user-admin-audit-db-contract.test.mts) | 2 | ผ่าน |
| [variant-reservations](../../../scripts/variant-reservations-db-contract.test.mts) | 13 | ผ่าน |
| [weighted-kg-pricing](../../../scripts/weighted-kg-pricing-db-contract.test.mts) | 6 | ทวนบนสำเนาใหม่ 2 รอบ |
