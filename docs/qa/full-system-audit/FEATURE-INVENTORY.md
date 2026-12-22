# บัญชีกรณีตรวจตามฟีเจอร์

> ล่าสุด 13 ธ.ค. 2569 ชุดตรวจในเครื่องผ่าน 3/3 รอบบนโค้ดชุดเดียวกัน สถานะทั้งระบบ **PARTIALLY VERIFIED** ดู [ผลสามรอบ](THREE-ROUNDS.md) และ [รายละเอียดรายหน้า](THREE-ROUNDS-COVERAGE.md)

> 13 ธันวาคม 2569 — **PARTIALLY VERIFIED** ทะเบียน 97 รายการยังมีลิงก์ครบ เพิ่ม [แผนผังเส้นทางและปุ่ม](ROUTES.md), [ตรวจสิทธิ์รายชื่อ](PERMISSIONS.md), [ทวนฐานข้อมูล](DATABASE-RECHECK.md) และ [ปัญหาข้ามโมดูล](RECHECK-2026-12-13.md) คงผลรอบเดิมด้านล่างไว้เพื่อเทียบย้อนหลัง

ใช้ทะเบียน release 97 รายการและเพิ่ม 10 รายการจากโค้ดกับงานที่แก้ ชื่อก่อนจุดแรกเป็นกลุ่มงาน **105 PASSED และ 2 BLOCKED** ในขอบเขตชุดทดสอบที่ผูกไว้เท่านั้น ห้ามใช้ตัวเลขนี้เป็นเปอร์เซ็นต์ความพร้อมใช้งานจริง

แต่ละลิงก์ระบุกรณีและผลที่คาดหวังใน assertion ของไฟล์นั้น เป้าหมายคือผ่านทุก assertion ที่เกี่ยวข้อง ผลจริงใช้ W สำหรับ Web pure ที่ผ่านในรอบทวน N สำหรับ Desktop/Kiosk ที่ผ่าน DB✓ สำหรับผลจาก [ฐานจำลอง](DATABASE.md) และ DB? เมื่อยังไม่รัน Marketplace กับขนส่งมีผลทดสอบภายในผ่าน แต่ยัง BLOCKED เฉพาะสัญญาภายนอก หากขาดไฟล์หรือมี DB? แม้แต่รายการเดียวถือว่า BLOCKED ดูข้อยกเว้นรายแพลตฟอร์มที่ [ผลทดสอบ](TEST-RESULTS.md) และเส้นทางข้ามระบบที่ [แผน](PLAN.md)

| ID | ฟีเจอร์ | ผลชุดที่ระบุ | กรณีตรวจและหลักฐาน |
|---|---|---|---|
| access.matrix | Role permission matrix | PASSED | [access-matrix-boundary-contract](../../../scripts/access-matrix-boundary-contract.test.mts) W |
| ai.answer-evidence | Customer AI answer provenance | PASSED | [customer-answer-evidence-contract](../../../scripts/customer-answer-evidence-contract.test.mts) W<br>[customer-answer-evidence-db-contract](../../../scripts/customer-answer-evidence-db-contract.test.mts) DB✓ |
| ai.monthly-points | Monthly AI points and usage accounting | PASSED | [ai-usage-contract](../../../scripts/ai-usage-contract.test.mts) W<br>[ai-usage-db-contract](../../../scripts/ai-usage-db-contract.test.mts) DB✓ |
| ai.quality | AI quality review | PASSED | [ai-quality-review-boundary-contract](../../../scripts/ai-quality-review-boundary-contract.test.mts) W |
| audit.revisions | Audit and revision history | PASSED | [audit-revisions-boundary-contract](../../../scripts/audit-revisions-boundary-contract.test.mts) W |
| billing.plan | Plan and AI usage | PASSED | [freemium-plan-contract](../../../scripts/freemium-plan-contract.test.mts) W<br>[freemium-plan-db-contract](../../../scripts/freemium-plan-db-contract.test.mts) DB✓ |
| board-game.library-owner-reads | Assistant library status and loan history | PASSED | [board-game-owner-reads-contract](../../../scripts/board-game-owner-reads-contract.test.mts) W<br>[board-game-library-search](../../../scripts/board-game-library-search.test.mts) W |
| board-game.live-owner-reads | Assistant live floor, queue and pass reads | PASSED | [board-game-owner-reads-contract](../../../scripts/board-game-owner-reads-contract.test.mts) W |
| board-game.profit-utilization | Board-game profit and table utilization | PASSED | [board-game-analytics-contract](../../../scripts/board-game-analytics-contract.test.mts) W<br>[board-game-analytics-db-contract](../../../scripts/board-game-analytics-db-contract.test.mts) DB✓ |
| board-game.time-promotions | Board-game play-time promotions | PASSED | [board-game-time-promotion-flow](../../../scripts/board-game-time-promotion-flow.test.mts) W |
| catalog.labels | Product barcode labels | PASSED | [product-barcode-db-contract](../../../scripts/product-barcode-db-contract.test.mts) DB✓ |
| catalog.product-packs | Product packs and selling units | PASSED | [product-catalog-foundation-contract](../../../scripts/product-catalog-foundation-contract.test.mts) W |
| catalog.products | Products and catalog | PASSED | [product-catalog-foundation-contract](../../../scripts/product-catalog-foundation-contract.test.mts) W<br>[product-import-workbook-contract](../../../scripts/product-import-workbook-contract.test.mts) W |
| catalog.sourced-technical-specs | Sourced variant technical facts with independent publication | PASSED | [product-technical-specs-route-contract](../../../scripts/product-technical-specs-route-contract.test.mts) W<br>[product-technical-specs-db-contract](../../../scripts/product-technical-specs-db-contract.test.mts) DB✓ |
| catalog.weighted-kg-prices | Exact per-kilogram pricing for verified prefix-22 retail labels | PASSED | [weighted-kg-preview-contract](../../../scripts/weighted-kg-preview-contract.test.mts) W<br>[weighted-kg-pricing-db-contract](../../../scripts/weighted-kg-pricing-db-contract.test.mts) DB✓ |
| checkout.signed-link | Signed customer checkout | PASSED | [checkout-public-boundary-contract](../../../scripts/checkout-public-boundary-contract.test.mts) W |
| commission.staff | Staff commission | PASSED | [commission-db-contract](../../../scripts/commission-db-contract.test.mts) DB✓ |
| coupons.promotions | Coupons and eligibility | PASSED | [coupon-contract](../../../scripts/coupon-contract.test.mts) W |
| customer.merge-reviewed | Reviewed customer merges | PASSED | [customer-merge-review-contract](../../../scripts/customer-merge-review-contract.test.mts) W |
| customer.web-chat-session | Tenant-bound signed web chat sessions | PASSED | [web-chat-session-contract](../../../scripts/web-chat-session-contract.test.mts) W |
| customers.crm | Customers and Customer 360 | PASSED | [customer-purchase-detail](../../../scripts/customer-purchase-detail.test.mts) W |
| dashboard.overview | Store overview | PASSED | [dashboard-actions](../../../scripts/dashboard-actions.test.mts) W<br>[report-center-contract](../../../scripts/report-center-contract.test.mts) W |
| desktop.pos-shell | Electron POS shell | PASSED | [pairing](../../../apps/desktop/test/pairing.test.mjs) N |
| expense.documents | Expense documents and input VAT | PASSED | [expense-documents-db-contract](../../../scripts/expense-documents-db-contract.test.mts) DB✓ |
| finance.bank-reconciliation | Bank statement reconciliation evidence | PASSED | [bank-reconciliation-contract](../../../scripts/bank-reconciliation-contract.test.mts) W |
| followup.retention | Follow-up and retention | PASSED | [retention-engine-contract](../../../scripts/retention-engine-contract.test.mts) W |
| inbox.meta-durable-inbound | Durable Facebook and Instagram inbound processing | PASSED | [meta-inbound-worker-contract](../../../scripts/meta-inbound-worker-contract.test.mts) W |
| inbox.omnichannel | Customer inbox | PASSED | [inbox-ai-reply-delivery-contract](../../../scripts/inbox-ai-reply-delivery-contract.test.mts) W |
| inbox.reply-delivery | AI reply delivery status and failed-reply retry | PASSED | [inbox-ai-reply-delivery-contract](../../../scripts/inbox-ai-reply-delivery-contract.test.mts) W |
| integrations.delivery-platforms | Delivery-platform webhook and command foundation | PASSED | [delivery-platform-hardening-contract](../../../scripts/delivery-platform-hardening-contract.test.mts) W<br>[delivery-platform-hardening-db-contract](../../../scripts/delivery-platform-hardening-db-contract.test.mts) DB✓ |
| inventory.branch | Branch inventory | PASSED | [multi-store-stock-db-contract](../../../scripts/multi-store-stock-db-contract.test.mts) DB✓ |
| inventory.branch-intelligence | Branch inventory forecast and transfer proposals | PASSED | [inventory-intelligence-service-contract](../../../scripts/inventory-intelligence-service-contract.test.mts) W<br>[inventory-intelligence-sql-db-contract](../../../scripts/inventory-intelligence-sql-db-contract.test.mts) DB✓ |
| inventory.branch-requisitions | Branch requisitions and allocation planning | PASSED | [branch-requisitions-contract](../../../scripts/branch-requisitions-contract.test.mts) W<br>[branch-requisitions-db-contract](../../../scripts/branch-requisitions-db-contract.test.mts) DB✓ |
| inventory.snapshot-counts | Snapshot-based stock counts | PASSED | [stock-integrity-contract](../../../scripts/stock-integrity-contract.test.mts) W<br>[stock-integrity-db-contract](../../../scripts/stock-integrity-db-contract.test.mts) DB✓ |
| inventory.stock-model | Per-shop stock models | PASSED | [multi-store-stock-contract](../../../scripts/multi-store-stock-contract.test.mts) W<br>[lot-shipping-boundary-contract](../../../scripts/lot-shipping-boundary-contract.test.mts) W<br>[multi-store-stock-db-contract](../../../scripts/multi-store-stock-db-contract.test.mts) DB✓ |
| inventory.transfer-lots | Lot identity across branch transfers | PASSED | [stock-transfer-lots-contract](../../../scripts/stock-transfer-lots-contract.test.mts) W |
| inventory.transfers | Inter-branch stock transfers | PASSED | [staff-stock-transfer-route-db-contract](../../../scripts/staff-stock-transfer-route-db-contract.test.mts) DB✓ |
| inventory.wastage-ledger | Wastage ledger | PASSED | [stock-ledger-db-contract](../../../scripts/stock-ledger-db-contract.test.mts) DB✓ |
| kitchen.workflow | Kitchen workflow by station | PASSED | [kitchen-board-contract](../../../scripts/kitchen-board-contract.test.mts) W<br>[kitchen-station-db-contract](../../../scripts/kitchen-station-db-contract.test.mts) DB✓ |
| loyalty.points | Membership and loyalty points | PASSED | [loyalty-contract](../../../scripts/loyalty-contract.test.mts) W<br>[loyalty-db-contract](../../../scripts/loyalty-db-contract.test.mts) DB✓ |
| mobile.pos-register | Native mobile POS register | PASSED | [mobile-graphql-contract](../../../scripts/mobile-graphql-contract.test.mts) W |
| operations.checklists | Versioned operational checklists and corrective actions | PASSED | [operation-checklists-contract](../../../scripts/operation-checklists-contract.test.mts) W<br>[operation-checklists-db-contract](../../../scripts/operation-checklists-db-contract.test.mts) DB✓ |
| operations.improvement | SOP learning, recurring issues and weekly review | PASSED | [operation-improvement-contract](../../../scripts/operation-improvement-contract.test.mts) W<br>[operation-improvement-db-contract](../../../scripts/operation-improvement-db-contract.test.mts) DB✓ |
| operations.materials | Material plans and inspected receiving | PASSED | [operation-material-contract](../../../scripts/operation-material-contract.test.mts) W<br>[operation-material-db-contract](../../../scripts/operation-material-db-contract.test.mts) DB✓ |
| operations.production | Explicit production batch posting and lot costing | PASSED | [operation-production-contract](../../../scripts/operation-production-contract.test.mts) W<br>[operation-production-db-contract](../../../scripts/operation-production-db-contract.test.mts) DB✓ |
| operations.quality | Quality cases and usable-lot holds | PASSED | [operation-quality-contract](../../../scripts/operation-quality-contract.test.mts) W<br>[operation-quality-db-contract](../../../scripts/operation-quality-db-contract.test.mts) DB✓ |
| operations.team | Duty rosters, assignments and handovers | PASSED | [operation-team-contract](../../../scripts/operation-team-contract.test.mts) W |
| orders.lifecycle | Order management | PASSED | [order-journey-contract](../../../scripts/order-journey-contract.test.mts) W |
| orders.pickup-status-email | Pickup-specific customer status emails | PASSED | [order-pickup-email-contract](../../../scripts/order-pickup-email-contract.test.mts) W |
| orders.public-retail-cart | Public retail cart with server review | PASSED | [retail-cart-pickup-contract](../../../scripts/retail-cart-pickup-contract.test.mts) W<br>[retail-cart-db-contract](../../../scripts/retail-cart-db-contract.test.mts) DB✓<br>[inventory-tenant-scope-contract](../../../scripts/inventory-tenant-scope-contract.test.mts) W |
| orders.retail-click-collect | Branch-selected retail pickup with staff ready and attested handover | PASSED | [retail-pickup-ready-contract](../../../scripts/retail-pickup-ready-contract.test.mts) W<br>[retail-cart-db-contract](../../../scripts/retail-cart-db-contract.test.mts) DB✓<br>[order-route-boundary-contract](../../../scripts/order-route-boundary-contract.test.mts) W<br>[order-pickup-email-contract](../../../scripts/order-pickup-email-contract.test.mts) W |
| payments.review | Payment review | PASSED | [payment-confirm-boundary-contract](../../../scripts/payment-confirm-boundary-contract.test.mts) W |
| pharmacy.evidence | Restricted clinical evidence | PASSED | [pharmacy-clinical-evidence-db-contract](../../../scripts/pharmacy-clinical-evidence-db-contract.test.mts) DB✓ |
| pharmacy.workflow | Pharmacy workflow | PASSED | [pharmacy-approval-reuse-db-contract](../../../scripts/pharmacy-approval-reuse-db-contract.test.mts) DB✓ |
| platform.master-data | Platform reference-data management | PASSED | [master-data-phase8-contract](../../../scripts/master-data-phase8-contract.test.mts) W<br>[master-data-write-db-contract](../../../scripts/master-data-write-db-contract.test.mts) DB✓ |
| platform.private-files | Private file ownership and community chat media | PASSED | [file-visibility-contract](../../../scripts/file-visibility-contract.test.mts) W<br>[community-chat-security-contract](../../../scripts/community-chat-security-contract.test.mts) W |
| platform.social-login | Per-surface social login configuration | PASSED | [social-auth-settings-contract](../../../scripts/social-auth-settings-contract.test.mts) W |
| pos.deposits | POS deposits and settlement | PASSED | [deposits-db-contract](../../../scripts/deposits-db-contract.test.mts) DB✓ |
| pos.expenses | POS expenses, petty cash, and drawer movements | PASSED | [pos-cash-approval-boundary-contract](../../../scripts/pos-cash-approval-boundary-contract.test.mts) W<br>[pos-shift-ops-db-contract](../../../scripts/pos-shift-ops-db-contract.test.mts) DB✓ |
| pos.hardware-printing | ESC/POS receipt printing and cash drawer | PASSED | [desktop-printer-client](../../../scripts/desktop-printer-client.test.mts) W |
| pos.operations | Point of sale | PASSED | [pos-sale-retry-contract](../../../scripts/pos-sale-retry-contract.test.mts) W |
| pos.pickup-queue | Pickup queue numbers and call screen | PASSED | [pickup-queue-contract](../../../scripts/pickup-queue-contract.test.mts) W |
| pos.queue-board-media | Branch queue-board promotion images | PASSED | [queue-board-media-contract](../../../scripts/queue-board-media-contract.test.mts) W |
| pos.return-lot-reconciliation | POS return lot reconciliation | PASSED | [pos-cross-branch-return-db-contract](../../../scripts/pos-cross-branch-return-db-contract.test.mts) DB✓ |
| pos.returns | POS returns, voids, and blind returns | PASSED | [pos-cross-branch-return-db-contract](../../../scripts/pos-cross-branch-return-db-contract.test.mts) DB✓<br>[pos-blind-return-db-contract](../../../scripts/pos-blind-return-db-contract.test.mts) DB✓ |
| pos.store-credit | Store credit | PASSED | [store-credit-db-contract](../../../scripts/store-credit-db-contract.test.mts) DB✓ |
| pricing.branch-windows | Scheduled branch base and pack prices | PASSED | [branch-price-compat-contract](../../../scripts/branch-price-compat-contract.test.mts) W<br>[restaurant-completion-db-contract](../../../scripts/restaurant-completion-db-contract.test.mts) DB✓<br>[restaurant-costing-migrations-db-contract](../../../scripts/restaurant-costing-migrations-db-contract.test.mts) DB✓ |
| purchase.orders | Purchase orders and receiving | PASSED | [stock-integrity-contract](../../../scripts/stock-integrity-contract.test.mts) W<br>[stock-integrity-db-contract](../../../scripts/stock-integrity-db-contract.test.mts) DB✓<br>[purchase-supplier-units-db-contract](../../../scripts/purchase-supplier-units-db-contract.test.mts) DB✓ |
| purchase.supplier-unit-snapshot | Frozen supplier package conversion on purchase orders and partial receipts | PASSED | [stock-integrity-contract](../../../scripts/stock-integrity-contract.test.mts) W<br>[purchase-supplier-units-db-contract](../../../scripts/purchase-supplier-units-db-contract.test.mts) DB✓<br>[mobile-graphql-contract](../../../scripts/mobile-graphql-contract.test.mts) W |
| receivables.credit-sales | Credit sales and receivables | PASSED | [ar-contract](../../../scripts/ar-contract.test.mts) W<br>[ar-db-contract](../../../scripts/ar-db-contract.test.mts) DB✓ |
| receivables.ledger-statement-preview | Internal AR statement and due tracking from the ledger | PASSED | [ar-contract](../../../scripts/ar-contract.test.mts) W<br>[ar-db-contract](../../../scripts/ar-db-contract.test.mts) DB✓ |
| reports.email | Email a report | PASSED | [report-email-boundary-contract](../../../scripts/report-email-boundary-contract.test.mts) W |
| reports.export | Report export | PASSED | [report-center-contract](../../../scripts/report-center-contract.test.mts) W<br>[report-pdf-thai-contract](../../../scripts/report-pdf-thai-contract.test.mts) W |
| reports.schedule | Scheduled reports | PASSED | [freemium-feature-contract](../../../scripts/freemium-feature-contract.test.mts) W |
| restaurant.chat-requests | Take restaurant orders from chat as requests | PASSED | [restaurant-request-contract](../../../scripts/restaurant-request-contract.test.mts) W<br>[restaurant-request-db-contract](../../../scripts/restaurant-request-db-contract.test.mts) DB✓ |
| restaurant.desktop-kiosk | Standalone customer ordering Desktop Kiosk with maintenance PIN | PASSED | [window-policy](../../../apps/kiosk-desktop/test/window-policy.test.mjs) N<br>[restaurant-kiosk-device-db-contract](../../../scripts/restaurant-kiosk-device-db-contract.test.mts) DB✓ |
| restaurant.dine-in | Restaurant dine-in service | PASSED | [restaurant-pos-db-contract](../../../scripts/restaurant-pos-db-contract.test.mts) DB✓ |
| restaurant.kiosk-idle-images | Branch-published still images on an idle customer kiosk | PASSED | [restaurant-kiosk-attract-contract](../../../scripts/restaurant-kiosk-attract-contract.test.mts) W |
| restaurant.kiosk-self-order | Restaurant self-order Kiosk screen | PASSED | [restaurant-kiosk-contract](../../../scripts/restaurant-kiosk-contract.test.mts) W<br>[restaurant-kiosk-db-contract](../../../scripts/restaurant-kiosk-db-contract.test.mts) DB✓<br>[restaurant-kiosk-device-db-contract](../../../scripts/restaurant-kiosk-device-db-contract.test.mts) DB✓<br>[restaurant-kiosk-attribution-contract](../../../scripts/restaurant-kiosk-attribution-contract.test.mts) W<br>[kiosk-desktop-release-contract](../../../scripts/kiosk-desktop-release-contract.test.mts) W |
| restaurant.qr-ordering | Customer scan-to-order at the table | PASSED | [restaurant-qr-ordering-contract](../../../scripts/restaurant-qr-ordering-contract.test.mts) W |
| restaurant.waitlist | Walk-in queue and table reservations | PASSED | [restaurant-pos-contract](../../../scripts/restaurant-pos-contract.test.mts) W<br>[restaurant-pos-db-contract](../../../scripts/restaurant-pos-db-contract.test.mts) DB✓ |
| restock.subscriptions | Restock subscriptions | PASSED | [restock-lifecycle-contract](../../../scripts/ai-eval/restock-lifecycle-contract.test.mts) W |
| retail-local.consented-leads | Consented Retail Local leads and erasure | PASSED | [retail-local-lead-contract](../../../scripts/retail-local-lead-contract.test.mts) W<br>[retail-local-lead-db-contract](../../../scripts/retail-local-lead-db-contract.test.mts) DB✓ |
| retail-local.runtime | Retail Local managed runtime | PASSED | [retail-local-managed-runtime-contract](../../../scripts/retail-local-managed-runtime-contract.test.mts) W |
| sales.project-quotations | Versioned project quotations with approved customer prices | PASSED | [quotation-boundary-contract](../../../scripts/quotation-boundary-contract.test.mts) W<br>[sales-quotations-db-contract](../../../scripts/sales-quotations-db-contract.test.mts) DB✓ |
| settings.byok | Bring your own AI provider key | PASSED | [tenant-settings-transaction-contract](../../../scripts/tenant-settings-transaction-contract.test.mts) W |
| settings.channels | Store, channel, and AI settings | PASSED | [meta-channel-read-probe](../../../scripts/meta-channel-read-probe.test.mts) W |
| settings.marketplaces | Marketplace channels (Shopee/Lazada) | BLOCKED | [webhook-signature-compare-contract](../../../scripts/webhook-signature-compare-contract.test.mts) W<br>[webhook-rate-limit-stage-contract](../../../scripts/webhook-rate-limit-stage-contract.test.mts) W |
| shipping.carrier-integrations | Carrier integrations (Flash/Kerry) | BLOCKED | [store-profile-shipping-contract](../../../scripts/store-profile-shipping-contract.test.mts) W |
| shipping.fulfillment | Shipping and tracking | PASSED | [shipping-pickup-boundary-contract](../../../scripts/shipping-pickup-boundary-contract.test.mts) W<br>[order-shipping-stock-contract](../../../scripts/order-shipping-stock-contract.test.mts) W<br>[lot-shipping-boundary-contract](../../../scripts/lot-shipping-boundary-contract.test.mts) W<br>[shipment-lot-db-contract](../../../scripts/shipment-lot-db-contract.test.mts) DB✓<br>[multi-store-stock-db-contract](../../../scripts/multi-store-stock-db-contract.test.mts) DB✓<br>[master-data-phase3-contract](../../../scripts/master-data-phase3-contract.test.mts) W |
| system.health | System health | PASSED | [system-health-boundary-contract](../../../scripts/system-health-boundary-contract.test.mts) W |
| tax.documents | POS tax documents | PASSED | [tax-invoice-eligibility-contract](../../../scripts/tax-invoice-eligibility-contract.test.mts) W<br>[tax-backoffice-guards-db-contract](../../../scripts/tax-backoffice-guards-db-contract.test.mts) DB✓ |
| tax.etax | e-Tax submission queue | PASSED | [etax-cron-boundary-contract](../../../scripts/etax-cron-boundary-contract.test.mts) W |
| tax.invoice-pdf-email | Full tax invoice PDF email outbox | PASSED | [cloud-tax-request-contract](../../../scripts/cloud-tax-request-contract.test.mts) W |
| tax.receipt-qr-request | Receipt QR request for a full tax invoice | PASSED | [cloud-tax-request-contract](../../../scripts/cloud-tax-request-contract.test.mts) W<br>[cloud-tax-request-db-contract](../../../scripts/cloud-tax-request-db-contract.test.mts) DB✓ |
| tax.sales-report | Monthly sales tax report | PASSED | [tax-sales-report-db-contract](../../../scripts/tax-sales-report-db-contract.test.mts) DB✓ |
| users.access | Users, roles, and permissions | PASSED | [user-admin-contract](../../../scripts/user-admin-contract.test.mts) W |
| ai.request-history | ประวัติ AI และสิทธิ์ผู้ดูแล | PASSED | [ai-request-history-contract](../../../scripts/ai-request-history-contract.test.mts) W<br>[ai-request-history-access-contract](../../../scripts/ai-request-history-access-contract.test.mts) W<br>[ai-request-history-db-contract](../../../scripts/ai-request-history-db-contract.test.mts) DB✓ |
| platform.scheduler | งานตามกำหนดเวลาและการแย่งสิทธิ์ผ่าน Redis | PASSED | [central-scheduler-contract](../../../scripts/central-scheduler-contract.test.mts) W |
| platform.upload-cleanup | จัดการไฟล์เมื่อบันทึก metadata ล้มเหลว | PASSED | [storage-metadata-cleanup-contract](../../../scripts/storage-metadata-cleanup-contract.test.mts) W<br>[store-profile-upload-error-contract](../../../scripts/store-profile-upload-error-contract.test.mts) W |
| platform.realtime | การส่งเหตุการณ์ตามสิทธิ์ | PASSED | [realtime-domain-contract](../../../scripts/realtime-domain-contract.test.mts) W<br>[realtime-domain-coverage-contract](../../../scripts/realtime-domain-coverage-contract.test.mts) W<br>[realtime-domain-db-contract](../../../scripts/realtime-domain-db-contract.test.mts) DB✓ |
| pos.client-core | การคำนวณของ POS ที่ใช้ร่วมกัน | PASSED | [pos-client-core-contract](../../../scripts/pos-client-core-contract.test.mts) W |
| clinic.pilot | นัดหมาย เอกสารและบิลคลินิก | PASSED | [clinic-pilot-contract](../../../scripts/clinic-pilot-contract.test.mts) W<br>[clinic-pilot-route-contract](../../../scripts/clinic-pilot-route-contract.test.mts) W<br>[clinic-pilot-billing-contract](../../../scripts/clinic-pilot-billing-contract.test.mts) W<br>[clinic-pilot-access-db-contract](../../../scripts/clinic-pilot-access-db-contract.test.mts) DB✓<br>[clinic-pilot-calendar-db-contract](../../../scripts/clinic-pilot-calendar-db-contract.test.mts) DB✓<br>[clinic-pilot-db-contract](../../../scripts/clinic-pilot-db-contract.test.mts) DB✓ |
| fish.dock | รับปลาและต้นทุนย้อนหลัง | PASSED | [fish-intake-contract](../../../scripts/fish-intake-contract.test.mts) W<br>[fish-owner-contract](../../../scripts/fish-owner-contract.test.mts) W<br>[fish-late-cost-contract](../../../scripts/fish-late-cost-contract.test.mts) W<br>[fish-dock-db-contract](../../../scripts/fish-dock-db-contract.test.mts) DB✓ |
| pharmacy.emergency | คำตอบฉุกเฉินและกรณีฐานข้อมูลไม่พร้อม | PASSED | [emergency-facilities-contract](../../../scripts/emergency-facilities-contract.test.mts) W<br>[emergency-facilities-db-contract](../../../scripts/emergency-facilities-db-contract.test.mts) DB✓ |
| restaurant.public-guide | แผนภาพและคำแนะนำร้านอาหารสองภาษา | PASSED | [restaurant-public-guide-contract](../../../scripts/restaurant-public-guide-contract.test.mts) W |
| restaurant.pickup | ส่งมอบของร้านอาหารและแยก retail pickup | PASSED | [restaurant-pickup-checkout-contract](../../../scripts/restaurant-pickup-checkout-contract.test.mts) W<br>[restaurant-pickup-db-contract](../../../scripts/restaurant-pickup-db-contract.test.mts) DB✓ |

## ขอบเขตจากโค้ด ณ b82aa3fe5

| สิ่งที่นับ | จำนวน | วิธีตรวจ |
|---|---:|---|
| หน้าของ Web | 168 | ไฟล์ page.ts และ page.tsx ใน app |
| REST | 279 + 4 | route.ts ใน app/api และไฟล์ .ts ใน pages/api |
| UI Web และ Mobile | 126 + 18 | ไฟล์ .tsx ใน web/components และ mobile/src/screens |
| Business logic | 498 | ไฟล์ .ts ใน web/lib/bms และโฟลเดอร์ย่อย |
| GraphQL | 384 / 412 / 33 | อ่านฟิลด์ราก Query, Mutation, Subscription จาก schema.graphql ด้วย buildSchema |
| สิทธิ์และเครื่องมือ | 174 / 87 | รหัสใน BMS_PERMISSIONS และชื่อ literal ที่ประกาศใน tools/catalog.ts รวมรายการที่มีเงื่อนไข |
| Scheduler และ CI | 23 / 10 | jobs.json และ .github/workflows |
| Migration | 447 | ไฟล์ SQL ใน db/migrations พบชื่อ bms_* ที่ประกาศ CREATE TABLE 366, TRIGGER 18 และ FUNCTION 78 แบบไม่ซ้ำตามตัวอักษร อาจมีชื่อเก่าและไม่รวมคำสั่งที่สร้างแบบ dynamic |

จำนวนเหล่านี้ใช้ระบุพื้นที่ตรวจ มีการทับซ้อนกัน ไม่ใช่จำนวนฟีเจอร์หรือรายงานว่าเรียกใช้งานทุก endpoint แล้ว ตรวจประกอบกับ [รายการฟีเจอร์](../../feature-inventory.md), [ข้อกำหนดแต่ละโดเมน](../../agent-invariants.md), [ชุดทดสอบ](../../../scripts/README.md) และ [แผนเดิม](../../feature-completion-plan.md) การตรวจ feature flag รวมกฎแพ็กเกจ รายงานตามเวลา Retention และข้อจำกัด pilot เฉพาะที่มีหลักฐาน ไม่ได้เปลี่ยนค่า flag ของร้าน
