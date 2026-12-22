# ทวน Browser วันที่ 13 ธันวาคม 2569

ผลล่าสุดรายโปรแกรมรวม 97 โปรแกรม ตรวจตาม catalog ด้วย production build แยกนอก working tree รวมผลรอบที่แก้และทวนเฉพาะโปรแกรมที่เคยไม่ผ่าน จึงไม่ใช่การผ่านทั้ง 97 โปรแกรมติดต่อกันในคำสั่งเดียว

- PR ใช้ fixture 83 โปรแกรมที่จำลอง API หรือแสดงหน้าต่างทดสอบตาม catalog ทวนด้วย `node scripts/run-browser-smokes.mjs --group pr --skip-build` บน build ที่อยู่ระหว่างงาน และ `--name` บนสำเนาแก้ไขตามกรณีที่พบปัญหา
- แยก 14 โปรแกรมตาม [คู่มือ](../../../scripts/README.md) ใช้ `BMS_BROWSER_DISPOSABLE=1` กับฐานชั่วคราวที่ระบุชื่อ พอร์ตและ marker ตาม runner และเก็บบัญชีสมมติในเครื่อง ทดสอบการเปลี่ยนสถานะผ่าน UI จริงเฉพาะเส้นทางที่สคริปต์ระบุ
- ฝั่ง Retail Local ใช้ฐานที่สร้างใหม่และต้องมี singleton การติดตั้งที่ผูกกับร้านจำลองและ POS ของร้านนั้น ทวนคู่มือ 8 กลุ่มเมื่อเตรียมข้อมูลครบ ระบบสุขภาพทวนหลังใช้ภาษาของบัญชีให้ตรงกับคุกกี้ และบัญชีชุมชนทวนหลังแก้จังหวะอ่านผลล็อกอิน
- ฝั่ง costing ใช้ Caddy HTTPS และ DNS ที่ชี้เข้า loopback สร้างร้านแยก 3 ร้าน ร้านละ 2 สาขา ยืนยันมูลค่าเปิดสินค้าที่ขายก่อนบันทึกการขาย 2 หน่วย เปิดหลักฐานวัตถุดิบแยกตามสาขาเฉพาะชุดที่ใช้มูลค่าจริง ทวนการค้นหา 1,007 รายการและการทบทวนราคาซ้ำหลังแก้จำนวน
- ผลรายชื่อและเวลาที่ runner บันทึกไว้ในเครื่องอยู่ใน `.test-output/qa-full-20261213/browser-results.json` ผลรอบก่อนที่ runner เขียนทับไม่ได้ใช้เพื่อนับจำนวนครั้งที่ลอง ลำดับการแก้ไขอยู่ใน [รายงาน](RECHECK-2026-12-13.md)

| โปรแกรม | กลุ่ม | เบราว์เซอร์ตาม catalog | ผลล่าสุด |
|---|---|---|---|
| [admin-knowledge-search-browser-smoke.mjs](../../../scripts/admin-knowledge-search-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [admin-language-browser-smoke.mjs](../../../scripts/admin-language-browser-smoke.mjs) | pr | chrome | ผ่านหลังทวน |
| [admin-login-message-browser-smoke.mjs](../../../scripts/admin-login-message-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [ai-usage-browser-smoke.mjs](../../../scripts/ai-usage-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [android-kiosk-manual-browser-smoke.mjs](../../../scripts/android-kiosk-manual-browser-smoke.mjs) | pr | raw-chrome | ผ่านหลังทวน |
| [answer-evidence-browser-smoke.mjs](../../../scripts/answer-evidence-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [audit-actor-flow-browser-smoke.mjs](../../../scripts/audit-actor-flow-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [bms-flow-browser-smoke.mjs](../../../scripts/bms-flow-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [board-game-library-browser-smoke.mjs](../../../scripts/board-game-library-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [board-game-offer-checkout-browser-smoke.mjs](../../../scripts/board-game-offer-checkout-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [branch-requisitions-browser-smoke.mjs](../../../scripts/branch-requisitions-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [checkout-invalid-link-browser-smoke.mjs](../../../scripts/checkout-invalid-link-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [checkout-signed-link-browser-smoke.mjs](../../../scripts/checkout-signed-link-browser-smoke.mjs) | isolated-checkout | chrome | ผ่าน |
| [cost-allocation-browser-smoke.mjs](../../../scripts/cost-allocation-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [cost-pricing-browser-smoke.mjs](../../../scripts/cost-pricing-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [cross-sku-promotion-browser-smoke.mjs](../../../scripts/cross-sku-promotion-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [customer-master-browser-smoke.mjs](../../../scripts/customer-master-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [customer-merge-browser-smoke.mjs](../../../scripts/customer-merge-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [customer-purchase-browser-smoke.mjs](../../../scripts/customer-purchase-browser-smoke.mjs) | pr | chrome | ผ่านหลังทวน |
| [dashboard-actions-browser-smoke.mjs](../../../scripts/dashboard-actions-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [desktop-checkout-summary-browser-smoke.mjs](../../../scripts/desktop-checkout-summary-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [desktop-costing-prices-browser-smoke.mjs](../../../scripts/desktop-costing-prices-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [desktop-pickup-queue-browser-smoke.mjs](../../../scripts/desktop-pickup-queue-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [desktop-pos-theme-browser-smoke.mjs](../../../scripts/desktop-pos-theme-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [desktop-refresh-status-browser-smoke.mjs](../../../scripts/desktop-refresh-status-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [desktop-scan-selection-browser-smoke.mjs](../../../scripts/desktop-scan-selection-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [desktop-store-loyalty-browser-smoke.mjs](../../../scripts/desktop-store-loyalty-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [desktop-unpair-browser-smoke.mjs](../../../scripts/desktop-unpair-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [desktop-update-browser-smoke.mjs](../../../scripts/desktop-update-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [fish-dock-browser-smoke.mjs](../../../scripts/fish-dock-browser-smoke.mjs) | pr | firefox | ผ่าน |
| [followup-queue-browser-smoke.mjs](../../../scripts/followup-queue-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [freemium-feature-browser-smoke.mjs](../../../scripts/freemium-feature-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [getting-started-browser-smoke.mjs](../../../scripts/getting-started-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [inbox-detail-browser-smoke.mjs](../../../scripts/inbox-detail-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [inbox-partial-browser-smoke.mjs](../../../scripts/inbox-partial-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [inbox-real-db-browser-smoke.mjs](../../../scripts/inbox-real-db-browser-smoke.mjs) | isolated-retail | chrome | ผ่าน |
| [installer-reports-browser-smoke.mjs](../../../scripts/installer-reports-browser-smoke.mjs) | isolated-installer | chrome | ผ่าน |
| [inventory-intelligence-browser-smoke.mjs](../../../scripts/inventory-intelligence-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [kiosk-learning-browser-smoke.mjs](../../../scripts/kiosk-learning-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [learning-center-browser-smoke.mjs](../../../scripts/learning-center-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [monthly-package-browser-smoke.mjs](../../../scripts/monthly-package-browser-smoke.mjs) | isolated-monthly | chrome | ผ่าน |
| [net-profit-browser-smoke.mjs](../../../scripts/net-profit-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [operating-cost-browser-smoke.mjs](../../../scripts/operating-cost-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [operation-checklists-browser-smoke.mjs](../../../scripts/operation-checklists-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [operation-improvement-browser-smoke.mjs](../../../scripts/operation-improvement-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [operation-material-browser-smoke.mjs](../../../scripts/operation-material-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [operation-production-browser-smoke.mjs](../../../scripts/operation-production-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [operation-quality-browser-smoke.mjs](../../../scripts/operation-quality-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [order-payment-browser-smoke.mjs](../../../scripts/order-payment-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [pet-supply-learning-browser-smoke.mjs](../../../scripts/pet-supply-learning-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [platform-tenant-confirmation-browser-smoke.mjs](../../../scripts/platform-tenant-confirmation-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [playground-denial-browser-smoke.mjs](../../../scripts/playground-denial-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [pos-connection-errors-browser-smoke.mjs](../../../scripts/pos-connection-errors-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [pos-language-browser-smoke.mjs](../../../scripts/pos-language-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [pos-pairing-qr-browser-smoke.mjs](../../../scripts/pos-pairing-qr-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [pos-purchase-status-browser-smoke.mjs](../../../scripts/pos-purchase-status-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [pos-stock-rejection-browser-smoke.mjs](../../../scripts/pos-stock-rejection-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [presales-callback-browser-smoke.mjs](../../../scripts/presales-callback-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [public-learning-header-search-browser-smoke.mjs](../../../scripts/public-learning-header-search-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [public-package-browser-smoke.mjs](../../../scripts/public-package-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [public-seo-browser-smoke.mjs](../../../scripts/public-seo-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [purchase-landed-cost-browser-smoke.mjs](../../../scripts/purchase-landed-cost-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [recipe-versioning-browser-smoke.mjs](../../../scripts/recipe-versioning-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [restaurant-actual-costs-browser-smoke.mjs](../../../scripts/restaurant-actual-costs-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [restaurant-completion-live-browser-smoke.mjs](../../../scripts/restaurant-completion-live-browser-smoke.mjs) | isolated-costing | chrome | ผ่านหลังทวน |
| [restaurant-costing-gaps-live-browser-smoke.mjs](../../../scripts/restaurant-costing-gaps-live-browser-smoke.mjs) | isolated-costing | chrome | ผ่านหลังทวน |
| [restaurant-costing-live-browser-smoke.mjs](../../../scripts/restaurant-costing-live-browser-smoke.mjs) | isolated-costing | chrome | ผ่านหลังทวน |
| [restaurant-kiosk-admin-browser-smoke.mjs](../../../scripts/restaurant-kiosk-admin-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [restaurant-kiosk-attract-browser-smoke.mjs](../../../scripts/restaurant-kiosk-attract-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [restaurant-kiosk-browser-smoke.mjs](../../../scripts/restaurant-kiosk-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [restaurant-kiosk-desktop-browser-smoke.mjs](../../../scripts/restaurant-kiosk-desktop-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [restaurant-kiosk-pos-browser-smoke.mjs](../../../scripts/restaurant-kiosk-pos-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [restaurant-menu-plan-browser-smoke.mjs](../../../scripts/restaurant-menu-plan-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [restaurant-playback-browser-smoke.mjs](../../../scripts/restaurant-playback-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [restaurant-price-plan-browser-smoke.mjs](../../../scripts/restaurant-price-plan-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [restaurant-public-browser-smoke.mjs](../../../scripts/restaurant-public-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [restaurant-recorded-audio-browser-smoke.mjs](../../../scripts/restaurant-recorded-audio-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [retail-kiosk-browser-smoke.mjs](../../../scripts/retail-kiosk-browser-smoke.mjs) | pr | raw-chrome | ผ่าน |
| [retail-kiosk-uncertain-browser-smoke.mjs](../../../scripts/retail-kiosk-uncertain-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [retail-local-ai-browser-smoke.mjs](../../../scripts/retail-local-ai-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [retail-local-commercial-browser-smoke.mjs](../../../scripts/retail-local-commercial-browser-smoke.mjs) | isolated-retail | chrome | ผ่าน |
| [retail-local-guide-browser-smoke.mjs](../../../scripts/retail-local-guide-browser-smoke.mjs) | isolated-retail | chrome | ผ่านหลังทวน |
| [shop-format-browser-smoke.mjs](../../../scripts/shop-format-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [stock-transfers-browser-smoke.mjs](../../../scripts/stock-transfers-browser-smoke.mjs) | pr | chrome | ผ่านหลังทวน |
| [store-profile-payment-account-browser-smoke.mjs](../../../scripts/store-profile-payment-account-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [supplier-master-browser-smoke.mjs](../../../scripts/supplier-master-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [community-account-browser-smoke.mjs](../../../scripts/community-account-browser-smoke.mjs) | isolated-retail | chrome | ผ่านหลังทวน |
| [live-dashboard-browser-smoke.mjs](../../../scripts/live-dashboard-browser-smoke.mjs) | isolated-retail | chrome | ผ่าน |
| [system-health-browser-smoke.mjs](../../../scripts/system-health-browser-smoke.mjs) | isolated-retail | chrome | ผ่านหลังทวน |
| [tax-controls-browser-smoke.mjs](../../../scripts/tax-controls-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [tax-document-preview-browser-smoke.mjs](../../../scripts/tax-document-preview-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [tax-request-email-browser-smoke.mjs](../../../scripts/tax-request-email-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [tax-request-form-browser-smoke.mjs](../../../scripts/tax-request-form-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [team-browser-smoke.mjs](../../../scripts/team-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [twenty-baht-browser-smoke.mjs](../../../scripts/twenty-baht-browser-smoke.mjs) | pr | chrome | ผ่าน |
| [retail-local-commercial-integration-browser.mjs](../../../scripts/retail-local-commercial-integration-browser.mjs) | isolated-retail | chrome | ผ่าน |
| [retail-local-license-rehearsal-browser.mjs](../../../scripts/retail-local-license-rehearsal-browser.mjs) | isolated-retail | chrome | ผ่าน |
