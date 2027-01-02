/**
 * The work assistant's pinned question corpus.
 *
 * Every question the product puts in front of staff (Drawer starter chips, register chips) and
 * every question the earlier contract tests exercised — 51 in total — plus 2 deliberate no-match
 * guards. Each one names the single entry that must *lead* the answer.
 *
 * Why this file exists: the previous assertions were `assert.ok(results.some(r => r.id === X))`.
 * That passes when the right guide is buried at rank 6 under five unrelated ones, which is exactly
 * how a retrieval catalog rots — every question "finds something", nobody notices that "ขายเชื่อ"
 * started answering with the generic sale guide. Pinning the top hit turns a silent quality
 * regression into a red test.
 *
 * The expectations are the *intended* answer, not a snapshot of today's ranking. When a case fails,
 * the question is which of the two is wrong; changing the expectation to match new output is only
 * correct when the new answer is genuinely the better one for the person who typed it.
 *
 * `expectTool` is the other half of "correct guide/tool": a how-to question is answered by a guide,
 * but "ทำไมออเดอร์ยังเป็น Pending" is only answerable by reading that order. The named tool must
 * exist, be offered on the staff surface, and be gated by the permission written here — a tool that
 * silently loses its permission would still answer the question, just for the wrong people.
 */

export type CorpusExpectation =
  /** The question must match a verified entry, and `expectTop` must be the first match. */
  | "answer"
  /**
   * The question matches nothing. Standing on a page may still rank that page's guides — as page
   * guidance, never as a match — and `expectTop` must be the first of those.
   */
  | "page-guidance"
  /** Nothing may come back as a match, with or without page context. */
  | "no-match";

export type CorpusCase = Readonly<{
  q: string;
  locale: "th" | "en";
  /** Retrieval context only. Page and register context re-rank; they never grant access. */
  context?: Readonly<{ currentPath?: string; pageId?: string; kind?: "capability" | "guide" }>;
  expect: CorpusExpectation;
  /** Knowledge id (capability or guide) that must rank first. Omitted for `no-match`. */
  expectTop?: string;
  /** Ids that must also be retrieved as matches — separate concerns the answer must not merge. */
  expectAlso?: readonly string[];
  /** Approved tool that must exist for the live half of the answer, and the permission gating it. */
  expectTool?: Readonly<{ name: string; permission: string | null }>;
  /**
   * For "does BMS actually do X yet" questions: the status the answer must carry. A capability
   * that quietly turns CONDITIONAL is a promise made to someone standing at a counter.
   */
  expectStatus?: "AVAILABLE" | "CONDITIONAL" | "BETA" | "MOCK" | "UNAVAILABLE";
  /**
   * `coverage` = written to give an entry its first pinned question, so the catalog cannot grow
   * a page nobody ever asks about. Anything without it is a question the product ships as a chip
   * or that was verified by hand — those are the original 51 and their count is asserted.
   */
  origin?: "coverage";
  why?: string;
}>;

/** Register questions are asked from `/pos`, which searches guides only. */
const REGISTER = { currentPath: "/admin/pos-manual", pageId: "pos", kind: "guide" } as const;
const PRODUCTS = { currentPath: "/admin/products", pageId: "products", kind: "guide" } as const;
/** The Drawer sends the page the user is standing on. Orders is used as a representative page. */
const ON_ORDERS_PAGE = { currentPath: "/admin/orders", pageId: "orders" } as const;
/**
 * How the two knowledge tools actually search. `search_system_guides` asks for guides and
 * `search_system_capabilities` asks for capabilities, so a "how do I" question is never judged
 * against the capability that shares its subject, and vice versa.
 */
const GUIDES = { kind: "guide" } as const;
const CAPABILITIES = { kind: "capability" } as const;

export const WORK_ASSISTANT_QUESTION_CORPUS: readonly CorpusCase[] = [
  // ── What can this product do (capability, not tenant state) ───────────────────────────────
  {
    q: "export PDF Excel", locale: "th", expect: "answer",
    expectTop: "reports.export", expectAlso: ["reports.create-export"],
    expectTool: { name: "generate_report", permission: "report.view" },
    why: "Capability answers 'can BMS do this'; the guide answers 'how'. Both, capability first.",
  },
  { q: "ระบบ export PDF หรือ Excel ได้ไหม", locale: "th", expect: "answer", expectTop: "reports.export" },
  { q: "Can BMS export PDF or Excel?", locale: "en", expect: "answer", expectTop: "reports.export" },
  {
    q: "ระบบมีสะสมแต้มไหม", locale: "th", expect: "answer",
    expectTop: "loyalty.points", expectAlso: ["loyalty.check-program"],
    expectTool: { name: "get_loyalty_program_status", permission: "member.view" },
    why: "Product support and tenant enablement are different answers and must both surface.",
  },
  {
    q: "ตอนนี้มีคูปองอะไรใช้ได้บ้าง", locale: "th", expect: "answer",
    expectTop: "coupons.check-availability", expectAlso: ["coupons.promotions"],
    expectTool: { name: "list_available_coupons", permission: "coupon.view" },
    why: "Shop-wide coupons, not one customer's wallet — the guide leads because that split is the answer.",
  },
  {
    q: "system health", locale: "en", expect: "answer",
    expectTop: "system.health", expectAlso: ["system-health.read"],
  },

  // ── How do I do my job (guides) ───────────────────────────────────────────────────────────
  {
    q: "ร้านนี้คำนวณแต้มอย่างไร", locale: "th", expect: "answer", expectTop: "loyalty.calculate-points",
    expectTool: { name: "get_loyalty_program_status", permission: "member.view" },
    why: "The rates are the shop's, never the catalog's defaults.",
  },
  { q: "แต้มคิดก่อนหรือหลังหักส่วนลด", locale: "th", expect: "answer", expectTop: "loyalty.calculate-points" },
  { q: "สร้างคูปองและส่งให้ลูกค้ายังไง", locale: "th", expect: "answer", expectTop: "coupons.create-and-send" },
  { q: "เพิ่มพนักงานและกำหนดสิทธิ์ยังไง", locale: "th", expect: "answer", expectTop: "users.add-and-authorize" },
  { q: "ตั้งราคาส่งหรือโปรโมชันซื้อแถมยังไง", locale: "th", expect: "answer", expectTop: "products.pricing-promotions" },
  {
    q: "แต่ละสาขาจัดโปรของตัวเองได้ไหม", locale: "th", expect: "answer", expectTop: "products.branch-promotions",
    origin: "coverage",
    why: "A chain asks this before opening branch two; the answer is the scope rule, not the product form.",
  },
  { q: "can each branch run its own promotion", locale: "en", expect: "answer", expectTop: "products.branch-promotions", origin: "coverage" },
  // 9.65 — ร้านค้าส่งที่มีหลายสาขาถามข้อนี้ก่อนเปิดสาขาที่สอง คำตอบคือกติกาขอบเขต
  // (บันไดของสาขาแทนที่ของทั้งร้าน) ไม่ใช่ฟอร์มสินค้าซึ่งแก้ได้แค่บันไดของทั้งร้าน
  { q: "แต่ละสาขาตั้งราคาส่งของตัวเองได้ไหม", locale: "th", expect: "answer", expectTop: "products.branch-promotions" },
  { q: "branch quantity pricing", locale: "en", expect: "answer", expectTop: "products.branch-promotions" },
  { q: "ซื้อ A แถม B คนละสินค้า", locale: "th", context: GUIDES, expect: "answer", expectTop: "products.cross-sku-gift", origin: "coverage" },
  { q: "buy A get B different SKU", locale: "en", context: GUIDES, expect: "answer", expectTop: "products.cross-sku-gift", origin: "coverage" },
  { q: "เล่น 2 ชั่วโมง แถม 1 ชั่วโมง", locale: "th", context: GUIDES, expect: "answer", expectTop: "board-game.time-offer-limits", origin: "coverage" },
  { q: "buy two hours get one free", locale: "en", context: GUIDES, expect: "answer", expectTop: "board-game.time-offer-limits", origin: "coverage" },
  { q: "โต๊ะไหนขายดี", locale: "th", context: GUIDES, expect: "answer", expectTop: "board-game.analytics", origin: "coverage" },
  { q: "อัตราการใช้โต๊ะ", locale: "th", context: GUIDES, expect: "answer", expectTop: "board-game.analytics", origin: "coverage" },
  { q: "board game profit", locale: "en", context: GUIDES, expect: "answer", expectTop: "board-game.analytics", origin: "coverage" },
  { q: "revenue per table hour", locale: "en", context: GUIDES, expect: "answer", expectTop: "board-game.analytics", origin: "coverage" },
  { q: "เกมไหนถูกเล่นมากสุด", locale: "th", context: GUIDES, expect: "answer", expectTop: "board-game.analytics", expectTool: { name: "get_board_game_top_games", permission: "report.view" }, origin: "coverage" },
  { q: "ยอดขายแยกตามโต๊ะ", locale: "th", context: GUIDES, expect: "answer", expectTop: "board-game.analytics", expectTool: { name: "get_board_game_table_revenue", permission: "report.view" }, origin: "coverage" },
  { q: "most played board games", locale: "en", context: GUIDES, expect: "answer", expectTop: "board-game.analytics", expectTool: { name: "get_board_game_top_games", permission: "report.view" }, origin: "coverage" },
  { q: "board game revenue by table", locale: "en", context: GUIDES, expect: "answer", expectTop: "board-game.analytics", expectTool: { name: "get_board_game_table_revenue", permission: "report.view" }, origin: "coverage" },
  { q: "สรุปร้านบอร์ดเกมวันนี้", locale: "th", context: GUIDES, expect: "answer", expectTop: "board-game.analytics", expectTool: { name: "get_board_game_report", permission: "report.view" }, origin: "coverage" },
  { q: "board game busiest hours", locale: "en", context: GUIDES, expect: "answer", expectTop: "board-game.analytics", expectTool: { name: "get_board_game_report", permission: "report.view" }, origin: "coverage" },
  { q: "โปรบอร์ดเกมไหนถูกใช้มากที่สุด", locale: "th", context: GUIDES, expect: "answer", expectTop: "board-game.analytics", expectTool: { name: "get_board_game_report", permission: "report.view" }, origin: "coverage" },
  { q: "board game product gross profit", locale: "en", context: GUIDES, expect: "answer", expectTop: "board-game.analytics", expectTool: { name: "get_board_game_report", permission: "report.view" }, origin: "coverage" },
  { q: "บอร์ดเกมตอนนี้โต๊ะว่างกี่โต๊ะ", locale: "th", context: GUIDES, expect: "answer", expectTop: "board-game.owner-operations", expectTool: { name: "get_board_game_live_operations", permission: "board_game.session.manage" }, origin: "coverage" },
  { q: "board game current queue", locale: "en", context: GUIDES, expect: "answer", expectTop: "board-game.owner-operations", expectTool: { name: "get_board_game_live_operations", permission: "board_game.session.manage" }, origin: "coverage" },
  { q: "แพ็กเกจบอร์ดเกมใกล้หมดอายุ", locale: "th", context: GUIDES, expect: "answer", expectTop: "board-game.owner-operations", expectTool: { name: "get_board_game_pass_balances", permission: "board_game.session.manage" }, origin: "coverage" },
  { q: "board game pass balances", locale: "en", context: GUIDES, expect: "answer", expectTop: "board-game.owner-operations", expectTool: { name: "get_board_game_pass_balances", permission: "board_game.session.manage" }, origin: "coverage" },
  { q: "board game pass balances", locale: "en", context: { kind: "capability" }, expect: "answer", expectTop: "board-game.live-owner-reads", origin: "coverage" },
  { q: "damaged board game copies", locale: "en", context: { kind: "capability" }, expect: "answer", expectTop: "board-game.library-owner-reads", origin: "coverage" },
  { q: "กล่องเกมไหนชำรุด", locale: "th", context: GUIDES, expect: "answer", expectTop: "board-game.owner-library", expectTool: { name: "get_board_game_library_report", permission: "board_game.library.view" }, origin: "coverage" },
  { q: "board games with no recorded loans", locale: "en", context: GUIDES, expect: "answer", expectTop: "board-game.owner-library", expectTool: { name: "get_board_game_library_report", permission: "board_game.library.view" }, origin: "coverage" },
  { q: "เล่น 2 ชั่วโมง แถม 1 ชั่วโมง", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "board-game.time-promotions", expectStatus: "CONDITIONAL", origin: "coverage" },
  { q: "buy two hours get one free", locale: "en", context: CAPABILITIES, expect: "answer", expectTop: "board-game.time-promotions", expectStatus: "CONDITIONAL", origin: "coverage" },
  { q: "ระบบมี kiosk ให้ลูกค้าสั่งอาหารเองไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "restaurant.kiosk-self-order", expectStatus: "BETA", origin: "coverage" },
  { q: "Does BMS support a restaurant self-order kiosk?", locale: "en", context: CAPABILITIES, expect: "answer", expectTop: "restaurant.kiosk-self-order", expectStatus: "BETA", origin: "coverage" },
  { q: "ระบบมีรายงานกำไรร้านบอร์ดเกมไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "board-game.profit-utilization", expectStatus: "BETA", origin: "coverage" },
  { q: "Does BMS report board game table utilization?", locale: "en", context: CAPABILITIES, expect: "answer", expectTop: "board-game.profit-utilization", expectStatus: "BETA", origin: "coverage" },
  { q: "เล่น 2 ชั่วโมง แถม 1 ชั่วโมง", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.board-game-time-promotion", origin: "coverage" },
  { q: "buy two hours get one free", locale: "en", context: REGISTER, expect: "answer", expectTop: "pos.board-game-time-promotion", origin: "coverage" },
  { q: "โปรไม่ลดค่าเล่น", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.board-game-time-promotion", origin: "coverage" },
  {
    q: "ทำไมสินค้ามีสต็อกแต่ขายไม่ได้", locale: "th", expect: "answer", expectTop: "inventory.stock-sale-blockers",
    expectTool: { name: "check_stock", permission: "product.view" },
    why: "Sellable stock is current minus reserved; only a live read separates the two.",
  },
  {
    q: "สินค้าที่จองไว้เป็นของออเดอร์ไหน", locale: "th", expect: "answer", expectTop: "inventory.reservation-owners",
    expectTool: { name: "get_variant_reservations", permission: "order.view" },
    why: "The answer names orders and customers, so it is gated by order.view, not product.view.",
  },
  {
    q: "ทำไมออเดอร์ยังเป็น Pending", locale: "th", expect: "answer", expectTop: "orders.pending-troubleshoot",
    expectTool: { name: "get_order_status", permission: "order.view" },
  },
  { q: "ลูกค้าไม่ได้รับอีเมลสถานะออร์เดอร์ ต้องทำยังไง", locale: "th", expect: "answer", expectTop: "orders.unsent-status-emails" },
  { q: "how do I resend an order status email", locale: "en", expect: "answer", expectTop: "orders.unsent-status-emails" },
  { q: "แก้ที่อยู่จัดส่งของลูกค้ายังไง", locale: "th", expect: "answer", expectTop: "customers.manage-address" },
  { q: "ส่งสินค้าและคูปองในแชทยังไง", locale: "th", expect: "answer", expectTop: "inbox.sell-from-conversation" },
  { q: "ทำไมจองขนส่งไม่สำเร็จ", locale: "th", expect: "answer", expectTop: "shipping.booking-troubleshoot" },
  {
    q: "ทำไมกดปุ่มนี้ไม่ได้", locale: "th", expect: "answer", expectTop: "permissions.action-unavailable",
    expectTool: { name: "get_my_access", permission: null },
    why: "Any signed-in actor may read their own access; that is why this tool has no permission.",
  },
  { q: "ถ้าทำรายการซ้ำ ระบบจะบันทึกซ้ำไหม", locale: "th", expect: "answer", expectTop: "assistant.retry-safely" },
  {
    q: "ข้อมูลใน Dashboard อัปเดตล่าสุดเมื่อไร", locale: "th", expect: "answer", expectTop: "dashboard.data-freshness",
    expectTool: { name: "get_dashboard", permission: "report.view" },
  },

  // ── Who is this person, what may this account do ──────────────────────────────────────────
  {
    q: "ค้นพนักงาน", locale: "th", expect: "answer", expectTop: "users.search-staff",
    expectTool: { name: "search_staff_users", permission: "user.view" },
    why: "Staff existence is a permissioned fact; a denied actor must learn nothing.",
  },
  { q: "ตั้ง PIN POS", locale: "th", expect: "answer", expectTop: "pos.configure-devices" },

  // ── The Drawer's own starter chips ────────────────────────────────────────────────────────
  {
    q: "หน้านี้ใช้งานอย่างไร", locale: "th", context: ON_ORDERS_PAGE,
    expect: "page-guidance", expectTop: "orders.follow-lifecycle",
    why: "'This page' names no topic. Page context may rank the page's guide, never claim a match.",
  },
  {
    q: "What can I do on this page?", locale: "en", context: ON_ORDERS_PAGE,
    expect: "page-guidance", expectTop: "orders.follow-lifecycle",
    why: "Every word is a filler word; matching on 'page' used to return whatever mentioned it.",
  },
  {
    q: "บัญชีฉันทำอะไรได้บ้าง", locale: "th", expect: "answer", expectTop: "permissions.my-access",
    expectTool: { name: "get_my_access", permission: null },
  },
  {
    q: "What can my account access?", locale: "en", expect: "answer", expectTop: "permissions.my-access",
    expectTool: { name: "get_my_access", permission: null },
  },

  // ── The register, Thai. Each chip is one /api/pos/* workflow ──────────────────────────────
  { q: "เมนูขาย", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.build-sale" },
  { q: "รับชำระ", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.take-payment" },
  { q: "คืนสินค้าและ Void", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.void-return" },
  { q: "คืนของไม่มีใบเสร็จ", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.blind-return" },
  { q: "เมนูรับของ", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.receive-purchase" },
  { q: "เมนูมัดจำ", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.manage-deposit" },
  { q: "บัตรของขวัญ", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.use-store-credit" },
  { q: "ขายเชื่อ", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.credit-sale" },
  { q: "เปิดโต๊ะ", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.restaurant-open-check" },
  { q: "open a table", locale: "en", context: REGISTER, expect: "answer", expectTop: "pos.restaurant-open-check" },
  { q: "ส่งครัว", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.restaurant-kitchen-round" },
  { q: "เปิดโต๊ะบอร์ดเกม", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.board-game-table" },
  { q: "open a board game table", locale: "en", context: REGISTER, expect: "answer", expectTop: "pos.board-game-table" },
  { q: "ค่าเล่นตามเวลา", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.board-game-table" },
  { q: "แยกบิลโต๊ะบอร์ดเกม", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.board-game-table" },
  { q: "split a board game table bill", locale: "en", context: REGISTER, expect: "answer", expectTop: "pos.board-game-table" },
  { q: "เช็คอินครั้งเดียวแต่แยกจ่ายรายคน", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.board-game-table" },
  { q: "check in once but pay separately per person", locale: "en", context: REGISTER, expect: "answer", expectTop: "pos.board-game-table" },
  { q: "โต๊ะยังไม่ว่างทั้งที่จ่ายแล้ว", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.board-game-table" },
  { q: "ย้ายโต๊ะบอร์ดเกม", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.board-game-table" },
  { q: "move a board game table", locale: "en", context: REGISTER, expect: "answer", expectTop: "pos.board-game-table" },
  { q: "รับบัตรไว้", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.board-game-table" },
  { q: "ปิดบิลไม่ได้ ขึ้นว่าให้คืนบัตร", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.board-game-table" },
  { q: "รวมโต๊ะ", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.board-game-table" },
  { q: "ค่าเล่นเป็นศูนย์", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.board-game-table" },
  { q: "board game member pass", locale: "en", context: REGISTER, expect: "answer", expectTop: "pos.board-game-table" },
  { q: "send to kitchen", locale: "en", context: REGISTER, expect: "answer", expectTop: "pos.restaurant-kitchen-round" },
  { q: "ย้ายโต๊ะ", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.restaurant-settle" },
  { q: "move table", locale: "en", context: REGISTER, expect: "answer", expectTop: "pos.restaurant-settle" },
  // "แยกบิล" คือคำที่ลูกค้าพูดกับพนักงานจริง ๆ ที่โต๊ะ ไม่ใช่ชื่อฟีเจอร์ — ต้องพามาที่ไกด์
  // ของมันเป็นอันดับหนึ่ง ไม่ใช่ไปโผล่ใต้ไกด์เก็บเงินซึ่งตอบคนละคำถาม
  { q: "แยกบิลยังไง", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.restaurant-split-merge" },
  { q: "ลูกค้าขอจ่ายแยกกันทำยังไง", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.restaurant-split-merge" },
  { q: "รวมบิลสองโต๊ะ", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.restaurant-split-merge" },
  { q: "split the bill", locale: "en", context: REGISTER, expect: "answer", expectTop: "pos.restaurant-split-merge" },
  { q: "merge two tables into one bill", locale: "en", context: REGISTER, expect: "answer", expectTop: "pos.restaurant-split-merge" },
  { q: "รับคิวยังไง", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.restaurant-waitlist" },
  { q: "โต๊ะเต็มลูกค้าต้องรอ ทำยังไง", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.restaurant-waitlist" },
  { q: "walk-in queue", locale: "en", context: REGISTER, expect: "answer", expectTop: "pos.restaurant-waitlist" },
  { q: "ระบบมีบัตรคิวไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "restaurant.waitlist" },
  { q: "can it take table bookings", locale: "en", context: { kind: "capability" }, expect: "answer", expectTop: "restaurant.waitlist" },
  // ก่อน 9.44 คำถามนี้ถูกปักไว้ที่ inventory.stock-model เพราะนั่นเป็นคำตอบจริงเพียงข้อเดียว
  // (สูตร/ตัวเลือก/คิวครัว) · ตอนนี้มีหน้าโต๊ะจริงแล้ว คนที่ถามหมายถึงบริการหน้าร้าน
  { q: "ระบบรองรับร้านอาหารไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "restaurant.dine-in" },
  { q: "does BMS support restaurant dine-in", locale: "en", context: { kind: "capability" }, expect: "answer", expectTop: "restaurant.dine-in" },
  { q: "ปิดเมนูชั่วคราวเฉพาะสาขายังไง", locale: "th", context: PRODUCTS, expect: "answer", expectTop: "restaurant.menu-availability" },
  { q: "how do I mark a dish sold out for one branch", locale: "en", context: PRODUCTS, expect: "answer", expectTop: "restaurant.menu-availability" },
  { q: "รับออร์เดอร์เดลิเวอรีเข้าครัวยังไง", locale: "th", context: REGISTER, expect: "answer", expectTop: "restaurant.delivery-accept" },
  { q: "accept a paid delivery order into the kitchen", locale: "en", context: REGISTER, expect: "answer", expectTop: "restaurant.delivery-accept" },
  { q: "ตัดอาหารที่ทำไม่ได้แล้วคืนเงินยังไง", locale: "th", context: REGISTER, expect: "answer", expectTop: "restaurant.delivery-cancel-refund" },
  { q: "cancel one delivery item and settle its refund", locale: "en", context: REGISTER, expect: "answer", expectTop: "restaurant.delivery-cancel-refund" },
  { q: "รายงานกะ", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.shift-reports" },
  { q: "ตั้งค่า scanner", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.device-settings" },
  { q: "ขายยา", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.pharmacist-authorization" },
  { q: "เปิดลิ้นชัก", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.cash-movement" },
  { q: "ใบกำกับภาษี", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.receipt-display" },

  // ── The register, English ─────────────────────────────────────────────────────────────────
  { q: "sale tab", locale: "en", context: REGISTER, expect: "answer", expectTop: "pos.build-sale" },
  { q: "take payment", locale: "en", context: REGISTER, expect: "answer", expectTop: "pos.take-payment" },
  { q: "return and void", locale: "en", context: REGISTER, expect: "answer", expectTop: "pos.void-return" },
  { q: "no receipt return", locale: "en", context: REGISTER, expect: "answer", expectTop: "pos.blind-return" },
  { q: "receive PO", locale: "en", context: REGISTER, expect: "answer", expectTop: "pos.receive-purchase" },
  { q: "deposit tab", locale: "en", context: REGISTER, expect: "answer", expectTop: "pos.manage-deposit" },
  { q: "gift card", locale: "en", context: REGISTER, expect: "answer", expectTop: "pos.use-store-credit" },
  { q: "credit sale", locale: "en", context: REGISTER, expect: "answer", expectTop: "pos.credit-sale" },
  { q: "shift report", locale: "en", context: REGISTER, expect: "answer", expectTop: "pos.shift-reports" },
  { q: "scanner settings", locale: "en", context: REGISTER, expect: "answer", expectTop: "pos.device-settings" },

  // ── Register safety questions ─────────────────────────────────────────────────────────────
  {
    q: "ทำไมส่วนลดต้องใช้ PIN คนที่สอง", locale: "th", context: { pageId: "pos" },
    expect: "answer", expectTop: "pos.manual-discount",
  },
  {
    q: "Void ต่างจาก Return ยังไง", locale: "th", context: { pageId: "pos" },
    expect: "answer", expectTop: "pos.void-return",
  },

  // ── Guards: the honest empty answer must stay reachable ───────────────────────────────────
  {
    q: "xyzzy", locale: "th", context: REGISTER, expect: "no-match",
    why: "The current-page bonus outweighs any relevance floor; without a separate match signal every register guide answers this.",
  },
  {
    q: "ทำยังไง", locale: "th", context: REGISTER, expect: "no-match",
    why: "A verb with no object is not a question the catalog can honestly answer.",
  },

  // ── Coverage: one pinned question per guide ───────────────────────────────────────────────
  // Asked the way the two knowledge tools ask (`kind: "guide"`), so a guide question is judged
  // against guides rather than losing a tie to the capability that shares its subject.
  { q: "เปิดกะแล้วปิดกะยังไง", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.shift", origin: "coverage" },
  { q: "ใช้แต้มสมาชิกที่หน้าร้านยังไง", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.member-coupon-points", origin: "coverage" },
  { q: "พักบิลแล้วเรียกกลับมายังไง", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.park-resume", origin: "coverage" },
  { q: "บันทึกค่าใช้จ่ายเงินสดย่อยหน้าร้าน", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.expense-petty-cash", origin: "coverage" },
  { q: "เปิดร้านมาต้องดูอะไรก่อน", locale: "th", context: GUIDES, expect: "answer", expectTop: "dashboard.daily-review", origin: "coverage" },
  { q: "เพิ่มสินค้าใหม่ยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "products.create", origin: "coverage" },
  // 9.51: คำถามสองข้อนี้คือสิ่งที่พนักงานถามจริงหลังการมองเห็นสินค้ากลายเป็นค่าที่ต้องประกาศ
  // ถ้ามันไม่พาไปที่ไกด์สินค้า กฎ limits.product-catalog ก็ไม่มีใครไปถึง
  { q: "ขอเติมสินค้าระหว่างสาขาต้องทำยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.branch-requisitions", origin: "coverage" },
  { q: "how do I submit a branch requisition", locale: "en", context: GUIDES, expect: "answer", expectTop: "inventory.branch-requisitions", origin: "coverage" },
  { q: "ครัวกลางผลิตแล้วส่งของไปสาขายังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "operations.central-kitchen", origin: "coverage" },
  { q: "how does the central kitchen ship production batches to branches", locale: "en", context: GUIDES, expect: "answer", expectTop: "operations.central-kitchen", origin: "coverage" },
  { q: "เช็กลิสต์งานเปิดร้านและตรวจอุณหภูมิทำยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "operations.checklists", origin: "coverage" },
  { q: "how do I use opening checklist and temperature log", locale: "en", context: GUIDES, expect: "answer", expectTop: "operations.checklists", origin: "coverage" },
  { q: "เพิ่มสินค้าแล้วขายไม่ได้", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.stock-sale-blockers", expectAlso: ["products.create"] },
  { q: "why a new product cannot be sold", locale: "en", context: GUIDES, expect: "answer", expectTop: "inventory.stock-sale-blockers", expectAlso: ["products.create"] },
  { q: "โอนของไปสาขาอื่นยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.transfer", origin: "coverage" },
  { q: "นับสต็อกแล้วปรับยอดยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.count", origin: "coverage" },
  { q: "ใส่ยอดตั้งต้นสต็อกก่อนเริ่มใช้ระบบยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.opening-stock", origin: "coverage" },
  { q: "how do I enter opening stock", locale: "en", context: GUIDES, expect: "answer", expectTop: "inventory.opening-stock", origin: "coverage" },
  { q: "ล้งปลานำเข้า Excel เก่าและรับปลาตามน้ำหนักจริงยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.fish-intake", origin: "coverage" },
  { q: "how do I import old fish Excel and receive weighed fish", locale: "en", context: GUIDES, expect: "answer", expectTop: "inventory.fish-intake", origin: "coverage" },
  { q: "ขายปลาโอลาย 43.17 บาทต่อกิโลตามน้ำหนักกรัมได้ตรงไหม", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.fish-intake", origin: "coverage" },
  { q: "can weighed fish sell accurately at 43.17 THB per kg", locale: "en", context: GUIDES, expect: "answer", expectTop: "inventory.fish-intake", origin: "coverage" },
  { q: "เจ้าของล้งจะดูปลาในห้องเย็น ค้างส่ง และลูกหนี้ตรงไหน", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.fish-owner", origin: "coverage" },
  { q: "how do I use the fish owner view to track delivery plans and AR", locale: "en", context: GUIDES, expect: "answer", expectTop: "inventory.fish-owner", origin: "coverage" },
  { q: "ตั้งสูตรตัดวัตถุดิบของเมนูยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.stock-models", origin: "coverage" },
  { q: "how do I set a recipe for a menu item", locale: "en", context: GUIDES, expect: "answer", expectTop: "inventory.stock-models", origin: "coverage" },
  { q: "ดู food cost ของเมนูตรงไหน", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.recipe-food-cost", origin: "coverage" },
  { q: "food cost % คิดยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.recipe-food-cost", origin: "coverage" },
  { q: "ตั้งราคาจาก food cost ยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.recipe-food-cost", origin: "coverage" },
  { q: "ใส่ yield ของวัตถุดิบยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.recipe-food-cost", origin: "coverage" },
  { q: "q-factor ใส่ตรงไหน", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.recipe-food-cost", origin: "coverage" },
  { q: "นำเข้าสูตรจาก Excel ยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.recipe-food-cost", origin: "coverage" },
  { q: "how do I import a recipe from Excel", locale: "en", context: GUIDES, expect: "answer", expectTop: "inventory.recipe-food-cost", origin: "coverage" },
  { q: "how do I see food cost percent", locale: "en", context: GUIDES, expect: "answer", expectTop: "inventory.recipe-food-cost", origin: "coverage" },
  { q: "where do I enter ingredient yield", locale: "en", context: GUIDES, expect: "answer", expectTop: "inventory.recipe-food-cost", origin: "coverage" },
  { q: "how do I set the q-factor", locale: "en", context: GUIDES, expect: "answer", expectTop: "inventory.recipe-food-cost", origin: "coverage" },
  { q: "how do I price a dish from food cost", locale: "en", context: GUIDES, expect: "answer", expectTop: "inventory.recipe-food-cost", origin: "coverage" },
  { q: "ต้นทุนต่อจานดูตรงไหน", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.recipe-food-cost", origin: "coverage" },
  { q: "food cost คือไร", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.recipe-food-cost", origin: "coverage" },
  { q: "ควรดันเมนูไหน", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "ai.menu-advisor", expectStatus: "BETA", expectTool: { name: "get_menu_advice", permission: "report.view" }, origin: "coverage" },
  { q: "เมนูไหนขายดีแต่เหลือเงินน้อย", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "ai.menu-advisor", expectTool: { name: "get_menu_advice", permission: "report.view" }, origin: "coverage" },
  { q: "which dish should I promote", locale: "en", context: CAPABILITIES, expect: "answer", expectTop: "ai.menu-advisor", expectTool: { name: "get_menu_advice", permission: "report.view" }, origin: "coverage" },
  { q: "ถาม AI ให้ช่วยดูราคาเมนูได้ไหม", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.recipe-food-cost", origin: "coverage" },
  { q: "ฟู้ดคอส", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.recipe-food-cost", origin: "coverage" },
  { q: "ฟูดคอส ดูตรงไหน", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.recipe-food-cost", origin: "coverage" },
  { q: "foodcost ดูตรงไหน", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.recipe-food-cost", origin: "coverage" },
  { q: "นำเข้าสูตรจาก excel", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.recipe-food-cost", origin: "coverage" },
  { q: "เอาสูตรจากเอ็กเซลเข้าระบบยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.recipe-food-cost", origin: "coverage" },
  { q: "นำเข้า excel วัตถุดิบเกิน 12 รายการ", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.recipe-food-cost", origin: "coverage" },
  { q: "yield คืออะไร", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.recipe-food-cost", origin: "coverage" },
  { q: "ยีลด์คืออะไร", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.recipe-food-cost", origin: "coverage" },
  { q: "คิวแฟคเตอร์คืออะไร", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.recipe-food-cost", origin: "coverage" },
  { q: "ทำไมกำไรขึ้นว่ายังไม่ทราบ", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.recipe-food-cost", origin: "coverage" },
  { q: "ตั้งราคาให้ food cost 35%", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.recipe-food-cost", origin: "coverage" },
  { q: "ค่าแรงค่าแก๊สใส่ตรงไหน", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.recipe-food-cost", origin: "coverage" },
  { q: "ทำไมเมนูขายได้ทีละ 2 จาน", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.recipe-food-cost", origin: "coverage" },
  { q: "ขายไม่ได้เพราะวัตถุดิบไม่พอ", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.stock-sale-blockers", origin: "coverage" },
  { q: "ยืนยันมูลค่าสต็อก", locale: "th", context: GUIDES, expect: "answer", expectTop: "reports.actual-food-cost", origin: "coverage" },
  { q: "ต้นทุนเฉลี่ยซื้อจริงดูตรงไหน", locale: "th", context: GUIDES, expect: "answer", expectTop: "reports.actual-food-cost", origin: "coverage" },
  { q: "เมนูไหนกำไรดี", locale: "th", context: GUIDES, expect: "answer", expectTop: "reports.actual-food-cost", origin: "coverage" },
  { q: "สูตรย่อย", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.stock-models", origin: "coverage" },
  { q: "แก้สูตรแล้วบิลเก่าเปลี่ยนไหม", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.stock-models", origin: "coverage" },
  { q: "คืนของบางส่วนไม่ได้", locale: "th", context: GUIDES, expect: "answer", expectTop: "pos.void-return", origin: "coverage" },
  { q: "นับสต็อกตอนมีโต๊ะยังไม่จ่าย", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.count", origin: "coverage" },
  { q: "Q factor", locale: "en", context: GUIDES, expect: "answer", expectTop: "inventory.recipe-food-cost", origin: "coverage" },
  { q: "how do I import a recipe", locale: "en", context: GUIDES, expect: "answer", expectTop: "inventory.recipe-food-cost", origin: "coverage" },
  { q: "what is food cost", locale: "en", context: GUIDES, expect: "answer", expectTop: "inventory.recipe-food-cost", origin: "coverage" },
  { q: "what is yield", locale: "en", context: GUIDES, expect: "answer", expectTop: "inventory.recipe-food-cost", origin: "coverage" },
  { q: "why does profit show unknown", locale: "en", context: GUIDES, expect: "answer", expectTop: "inventory.recipe-food-cost", origin: "coverage" },
  { q: "set price for 35% food cost", locale: "en", context: GUIDES, expect: "answer", expectTop: "inventory.recipe-food-cost", origin: "coverage" },
  { q: "why can I only sell 2 at a time", locale: "en", context: GUIDES, expect: "answer", expectTop: "inventory.recipe-food-cost", origin: "coverage" },
  { q: "not enough ingredients to sell", locale: "en", context: GUIDES, expect: "answer", expectTop: "inventory.stock-sale-blockers", origin: "coverage" },
  { q: "confirm stock value", locale: "en", context: GUIDES, expect: "answer", expectTop: "reports.actual-food-cost", origin: "coverage" },
  { q: "how do I add a subrecipe", locale: "en", context: GUIDES, expect: "answer", expectTop: "inventory.stock-models", origin: "coverage" },
  { q: "cannot return part of a batch", locale: "en", context: GUIDES, expect: "answer", expectTop: "pos.void-return", origin: "coverage" },
  { q: "count stock while tables are unpaid", locale: "en", context: GUIDES, expect: "answer", expectTop: "inventory.count", origin: "coverage" },
  { q: "มีฟอร์ม food cost ไหม", locale: "th", context: GUIDES, expect: "answer", expectTop: "restaurant.business-templates", origin: "coverage" },
  { q: "food cost template", locale: "en", context: GUIDES, expect: "answer", expectTop: "restaurant.business-templates", origin: "coverage" },
  { q: "เพิ่มโต๊ะและจัดผังร้านยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "restaurant.floor-management", origin: "coverage" },
  { q: "ตั้งจอ kiosk ให้ลูกค้าร้านอาหารสั่งเองและติดตั้งแอปจอยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "restaurant.kiosk-setup", origin: "coverage" },
  { q: "how do I register a restaurant kiosk device and install the kiosk app", locale: "en", context: GUIDES, expect: "answer", expectTop: "restaurant.kiosk-setup", origin: "coverage" },
  { q: "เปิดจอ Kiosk รับคำขออาหารและเครื่องดื่มที่เคาน์เตอร์ยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "retail-kiosk.counter-pickup", origin: "coverage" },
  { q: "how do I move a table to another dining area", locale: "en", context: GUIDES, expect: "answer", expectTop: "restaurant.floor-management", origin: "coverage" },
  { q: "เปิดโต๊ะบอร์ดเกมและคิดค่าเล่นยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "board-game.run-cafe", origin: "coverage" },
  { q: "how do I manage board-game time rates and game loans", locale: "en", context: GUIDES, expect: "answer", expectTop: "board-game.run-cafe", origin: "coverage" },
  { q: "ย้ายโต๊ะบอร์ดเกม", locale: "th", context: GUIDES, expect: "answer", expectTop: "board-game.run-cafe" },
  { q: "คำขอจองจากแชทร้านบอร์ดเกม", locale: "th", context: GUIDES, expect: "answer", expectTop: "board-game.run-cafe" },
  { q: "board-game chat booking request", locale: "en", context: GUIDES, expect: "answer", expectTop: "board-game.run-cafe" },
  { q: "merge board-game tables", locale: "en", context: GUIDES, expect: "answer", expectTop: "board-game.run-cafe" },
  { q: "ขายแพ็กเกจสมาชิก", locale: "th", context: GUIDES, expect: "answer", expectTop: "board-game.run-cafe" },
  { q: "sell a member pass", locale: "en", context: GUIDES, expect: "answer", expectTop: "board-game.run-cafe" },
  // `9.93` บัตรที่รับไว้ค้ำกล่องเกม — คำถามที่ร้านถามจริงคือ "เก็บเลขบัตรได้ไหม" ไม่ใช่ชื่อฟีเจอร์
  { q: "ขอบัตรประชาชนลูกค้าไว้ตอนให้ยืมเกม", locale: "th", context: GUIDES, expect: "answer", expectTop: "board-game.run-cafe" },
  { q: "keep an ID card while a game is out", locale: "en", context: GUIDES, expect: "answer", expectTop: "board-game.run-cafe" },
  { q: "เก็บเลขบัตรลูกค้าได้ไหม", locale: "th", context: GUIDES, expect: "answer", expectTop: "board-game.run-cafe" },
  { q: "ตัดของเสียออกจากสต็อกยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.wastage", origin: "coverage" },
  { q: "how do I write off expired stock", locale: "en", context: GUIDES, expect: "answer", expectTop: "inventory.wastage", origin: "coverage" },
  { q: "กระดานครัวใช้ยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "kitchen.board", origin: "coverage" },
  // 9.66: the question staff really ask is not "what is a request" but "why can't I confirm it",
  // and the answer is on the queue's own guide — the request card, not the order lifecycle.
  { q: "ตรวจคำขอสั่งอาหารจากแชทที่ไหน", locale: "th", context: GUIDES, expect: "answer", expectTop: "orders.restaurant-requests", origin: "coverage" },
  { q: "where do I review restaurant chat requests", locale: "en", context: GUIDES, expect: "answer", expectTop: "orders.restaurant-requests", origin: "coverage" },
  { q: "ยืนยันคำขอแล้วไม่มีบิลเกิดขึ้น", locale: "th", context: GUIDES, expect: "answer", expectTop: "orders.restaurant-requests", origin: "coverage" },
  { q: "ทำใบเสนอราคาโครงการให้ผู้รับเหมายังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "orders.project-quotation", origin: "coverage" },
  { q: "how do I revise a contractor project quotation", locale: "en", context: GUIDES, expect: "answer", expectTop: "orders.project-quotation", origin: "coverage" },
  { q: "เพิ่มสเปกเหล็กและมาตรฐานจากเอกสารผู้ผลิตยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "products.technical-specs", origin: "coverage" },
  { q: "how do I publish sourced material specifications", locale: "en", context: GUIDES, expect: "answer", expectTop: "products.technical-specs", origin: "coverage" },
  { q: "ตั้งราคาทรายชั่งต่อกิโลกรัมจากฉลากเครื่องชั่งยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "products.weighted-prices", origin: "coverage" },
  { q: "how do I publish a weighted price per kilogram", locale: "en", context: GUIDES, expect: "answer", expectTop: "products.weighted-prices", origin: "coverage" },
  { q: "โหลดคำขออาหารที่เครื่องขายยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "pos.restaurant-requests", origin: "coverage" },
  { q: "load restaurant requests at the register", locale: "en", context: GUIDES, expect: "answer", expectTop: "pos.restaurant-requests", origin: "coverage" },
  { q: "ระบบรับออร์เดอร์อาหารทางแชทไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "restaurant.chat-requests", origin: "coverage" },
  { q: "does it take food orders from chat", locale: "en", context: CAPABILITIES, expect: "answer", expectTop: "restaurant.chat-requests", origin: "coverage" },
  // 9.54: "หลายครัวในสาขาเดียว" ต้องพาไปที่หน้าที่ **จัดการ** สถานี ไม่ใช่กระดานที่แค่แสดงผล
  { q: "หลายครัวในสาขาเดียวตั้งยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "inventory.stock-models", origin: "coverage" },
  { q: "how do I set up several kitchen stations in one branch", locale: "en", context: GUIDES, expect: "answer", expectTop: "inventory.stock-models", origin: "coverage" },
  { q: "how do I move kitchen tickets to served", locale: "en", context: GUIDES, expect: "answer", expectTop: "kitchen.board", origin: "coverage" },
  // เสียงเตือน/ความเร็วที่ออร์เดอร์เด้ง (limits.order-alerts) — คำถามที่หน้าร้านถามจริงคือ
  // "ทำไมไม่มีเสียง" กับ "ทำไมเด้งช้า" ไม่ใช่ "ตั้งค่าเสียงอยู่ที่ไหน" · กฎอยู่ในแคตตาล็อก
  // ไม่ใช่บนหน้า Manual อย่างเดียว ผู้ช่วยจึงตอบได้จากทั้งสองที่
  { q: "กระดานครัว ไม่มีเสียงเตือน", locale: "th", context: GUIDES, expect: "answer", expectTop: "kitchen.board", origin: "coverage" },
  { q: "กระดานครัว ออร์เดอร์เด้งช้า", locale: "th", context: GUIDES, expect: "answer", expectTop: "kitchen.board", origin: "coverage" },
  { q: "how do I change the kitchen board alert sound", locale: "en", context: GUIDES, expect: "answer", expectTop: "kitchen.board", origin: "coverage" },
  { q: "kitchen board alert sound is silent", locale: "en", context: GUIDES, expect: "answer", expectTop: "kitchen.board", origin: "coverage" },
  { q: "ระบบรองรับร้านวัสดุก่อสร้างไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "inventory.stock-model", origin: "coverage" },
  { q: "ระบบมีคิวครัวไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "kitchen.workflow", origin: "coverage" },
  // 9.60: ออร์เดอร์ที่ลูกค้าสแกนสั่งเองคือ "คำขอ" ที่พนักงานต้องกดรับ — คำถามของคนหน้าเคาน์เตอร์
  // คือจะรับ/ปฏิเสธยังไง ไม่ใช่จะพิมพ์ QR ยังไง (อันหลังเป็นงานหลังบ้านที่ floor-management ถือ)
  { q: "ออร์เดอร์ QR ที่ลูกค้าส่งมา รับยังไง", locale: "th", context: REGISTER, expect: "answer", expectTop: "pos.restaurant-qr-orders", origin: "coverage" },
  { q: "how do I accept a QR order from a customer", locale: "en", context: REGISTER, expect: "answer", expectTop: "pos.restaurant-qr-orders", origin: "coverage" },
  { q: "ระบบมีสแกนสั่งอาหารไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "restaurant.qr-ordering", origin: "coverage" },
  { q: "can customers order themselves from a table QR", locale: "en", context: CAPABILITIES, expect: "answer", expectTop: "restaurant.qr-ordering", origin: "coverage" },
  { q: "ระบบบันทึกของเสียได้ไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "inventory.wastage-ledger", origin: "coverage" },
  {
    q: "ตรวจสลิปแล้วยืนยันเงินยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "payments.review-payment",
    expectTool: { name: "confirm_payment", permission: "payment.confirm" },
    why: "Confirming money is propose-only; the tool exists but must stay behind payment.confirm.",
    origin: "coverage",
  },
  { q: "สร้างพัสดุและใส่เลขติดตามยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "shipping.create", origin: "coverage" },
  {
    q: "รับของเข้าใบสั่งซื้อยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "purchase.receive",
    why: "Receiving changes stock and remains a manual Purchase/POS workflow; the assistant explains the verified guide but has no receiving tool.",
    origin: "coverage",
  },
  { q: "คิวติดตามลูกค้าใช้ยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "followup.review-queue", origin: "coverage" },
  { q: "ตรวจแคมเปญ retention ก่อนส่งยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "retention.review-campaign", origin: "coverage" },
  { q: "คำนวณเงินเดือนและ OT ยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "payroll.run-month", origin: "coverage" },
  { q: "how do I work out the payback period for a new branch", locale: "en", context: GUIDES, expect: "answer", expectTop: "restaurant.plan-opening", origin: "coverage" },
  { q: "ดูต้นทุนบุฟเฟต์ต่อหัวยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "restaurant.buffet-costing", origin: "coverage" },
  { q: "how do I track buffet leftovers and cost per head", locale: "en", context: GUIDES, expect: "answer", expectTop: "restaurant.buffet-costing", origin: "coverage" },
  { q: "มีแบบฟอร์มบันทึกอุณหภูมิตู้เย็นให้ดาวน์โหลดไหม", locale: "th", context: GUIDES, expect: "answer", expectTop: "restaurant.business-templates", origin: "coverage" },
  { q: "ตรวจคำขอคืนสินค้าของลูกค้ายังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "orders.review-return-request", origin: "coverage" },
  { q: "ตั้งกฎติดตามลูกค้ายังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "followup.configure-rules", origin: "coverage" },
  { q: "เคสร้านขายยาเดินยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "pharmacy.case-flow", origin: "coverage" },
  { q: "ทำงานจากคิวเภสัชกรยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "pharmacy.process-queue", origin: "coverage" },
  { q: "แก้คำถามคัดกรองของร้านยายังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "pharmacy.manage-protocols", origin: "coverage" },
  { q: "จะใช้คำแนะนำข้อมูลยากลางตั้ง Product Policy ยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "pharmacy.manage-protocols", origin: "phase7" },
  { q: "บันทึกใบอนุญาตเภสัชกรยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "pharmacy.manage-licenses", origin: "coverage" },
  { q: "อนุมัติข้อความที่ AI ตอบเรื่องยาตีกันยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "pharmacy.manage-guidance", origin: "coverage" },
  { q: "how do I approve pharmacist guidance for AI replies", locale: "en", context: GUIDES, expect: "answer", expectTop: "pharmacy.manage-guidance", origin: "coverage" },
  { q: "ดูตัวอย่างหน้าจอรีวิวของร้านยา", locale: "th", context: GUIDES, expect: "answer", expectTop: "pharmacy.review-mockup", origin: "coverage" },
  { q: "ดูยอดลูกหนี้ค้างทั้งร้าน", locale: "th", context: GUIDES, expect: "answer", expectTop: "receivables.review", origin: "coverage" },
  { q: "รายงานภาษีขายอยู่ไหน", locale: "th", context: GUIDES, expect: "answer", expectTop: "tax.review-sales-report", origin: "coverage" },
  { q: "ลูกค้าสแกน QR ใบเสร็จขอใบกำกับเต็มรูป", locale: "th", context: GUIDES, expect: "answer", expectTop: "tax.receipt-qr-request", origin: "coverage" },
  { q: "receipt QR full tax invoice request", locale: "en", context: GUIDES, expect: "answer", expectTop: "tax.receipt-qr-request", origin: "coverage" },
  { q: "where is the monthly sales tax report", locale: "en", context: GUIDES, expect: "answer", expectTop: "tax.review-sales-report", origin: "coverage" },
  { q: "ทำรายงานสินค้าและวัตถุดิบยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "tax.review-sales-report", origin: "coverage" },
  { q: "พิมพ์ใบลดหนี้เต็มรูปที่ไหน", locale: "th", context: GUIDES, expect: "answer", expectTop: "tax.review-sales-report", origin: "coverage" },
  { q: "where do I print a full credit note", locale: "en", context: GUIDES, expect: "answer", expectTop: "tax.review-sales-report", origin: "coverage" },
  { q: "ลูกค้าบุคคลธรรมดาไม่มีเลขผู้เสียภาษีขอใบกำกับได้ไหม", locale: "th", context: GUIDES, expect: "answer", expectTop: "tax.review-sales-report", origin: "coverage" },
  { q: "full tax invoice for an individual without a tax id", locale: "en", context: GUIDES, expect: "answer", expectTop: "tax.review-sales-report", origin: "coverage" },
  { q: "บันทึกภาษีซื้อและหัก ณ ที่จ่ายที่ไหน", locale: "th", context: GUIDES, expect: "answer", expectTop: "expense.record-document", origin: "coverage" },
  { q: "ระบบเก็บเอกสารรายจ่ายกับภาษีซื้อได้ไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "expense.documents", expectStatus: "AVAILABLE", origin: "coverage" },
  { q: "AI ตอบผิดต้องดูที่ไหน", locale: "th", context: GUIDES, expect: "answer", expectTop: "ai-quality.review", origin: "coverage" },
  { q: "AI ถูกใช้กับคำสั่งอะไรไปกี่ point", locale: "th", context: GUIDES, expect: "answer", expectTop: "ai-history.review", origin: "coverage" },
  { q: "ทดลองคำถามกับ AI ก่อนใช้จริง", locale: "th", context: GUIDES, expect: "answer", expectTop: "ai.use-playground", origin: "coverage" },
  { q: "ตั้งสิทธิ์ให้แต่ละ role ยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "permissions.explain", origin: "coverage" },
  { q: "เพิ่มสาขาใหม่ยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "locations.manage-branches", origin: "coverage" },
  { q: "พิมพ์สติกเกอร์บาร์โค้ดยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "catalog.print-labels", origin: "coverage" },
  { q: "ดูภาพรวมกะ POS ทุกเครื่องยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "pos.shift-overview", origin: "coverage" },
  { q: "คลินิกผู้ป่วยนอกทดลองใช้อย่างไร", locale: "th", context: GUIDES, expect: "answer", expectTop: "clinic.outpatient-pilot", origin: "coverage" },
  { q: "เครื่อง POS ออฟไลน์ต้องทำอย่างไร", locale: "th", context: GUIDES, expect: "answer", expectTop: "pos.client-and-offline-support", origin: "coverage" },
  { q: "เชื่อม foodpanda และจับคู่เมนูยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "delivery-platforms.review", origin: "coverage" },
  { q: "ดูค่าคอมพนักงานยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "commission.review", origin: "coverage" },
  { q: "นำเข้า statement แล้วกระทบยอดธนาคารยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "finance.reconcile-bank", origin: "coverage" },
  { q: "how do I import a statement and reconcile bank transactions", locale: "en", context: GUIDES, expect: "answer", expectTop: "finance.reconcile-bank", origin: "coverage" },
  { q: "ดู audit log ยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "access.review-audit", origin: "coverage" },
  { q: "เพิ่งเปิดร้านใหม่ต้องตั้งค่าอะไรก่อน", locale: "th", context: GUIDES, expect: "answer", expectTop: "onboarding.getting-started", origin: "coverage" },
  { q: "ค้นเอกสาร BMS ยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "knowledge.search", origin: "coverage" },
  { q: "คู่มือทั้งระบบอยู่ที่ไหน", locale: "th", context: GUIDES, expect: "answer", expectTop: "manual.find-instructions", origin: "coverage" },
  { q: "ดูสถาปัตยกรรมระบบที่ไหน", locale: "th", context: GUIDES, expect: "answer", expectTop: "platform.architecture", origin: "coverage" },
  { q: "ดูร้านทั้งหมดในระบบ", locale: "th", context: GUIDES, expect: "answer", expectTop: "platform.tenants", origin: "coverage" },
  { q: "ออก Trial Retail Local 30 วันยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "platform.retail-local-licenses", origin: "coverage" },
  { q: "ดู Lead Retail Local ที่ฝากเบอร์ให้ติดต่อกลับที่ไหน", locale: "th", context: GUIDES, expect: "answer", expectTop: "platform.retail-local-licenses", origin: "coverage" },
  { q: "ลงทะเบียน License ของเครื่องนี้", locale: "th", context: GUIDES, expect: "answer", expectTop: "retail-local.register-installation", origin: "coverage" },
  { q: "ราคา Local Plus เท่าไร", locale: "th", context: GUIDES, expect: "answer", expectTop: "retail-local.pricing", origin: "coverage" },
  { q: "เครื่อง Retail Local พัง ต้องกู้ไปเครื่องใหม่ยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "retail-local.recover-machine", origin: "coverage" },
  { q: "อัปโหลด installer Retail Local ยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "platform.retail-local-releases", origin: "coverage" },
  { q: "อัปโหลด signed component artifacts ของ Managed Runtime ยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "platform.retail-local-runtime-releases", origin: "coverage" },
  { q: "รายงานปัญหา installer ดูที่ไหน", locale: "th", context: GUIDES, expect: "answer", expectTop: "platform.installer-reports", origin: "coverage" },
  { q: "Where are installer errors?", locale: "en", context: GUIDES, expect: "answer", expectTop: "platform.installer-reports", origin: "coverage" },
  { q: "ตั้งตารางส่งรายงานอัตโนมัติ", locale: "th", context: GUIDES, expect: "answer", expectTop: "platform.report-schedule", origin: "coverage" },
  { q: "จัดการ role กลางของระบบ", locale: "th", context: GUIDES, expect: "answer", expectTop: "platform.roles", origin: "coverage" },
  { q: "ดูไฟล์ที่ระบบเก็บไว้", locale: "th", context: GUIDES, expect: "answer", expectTop: "platform.files", origin: "coverage" },
  { q: "ดู system log ย้อนหลัง", locale: "th", context: GUIDES, expect: "answer", expectTop: "platform.logs", origin: "coverage" },
  { q: "ส่ง log ให้ทีม support วิเคราะห์ยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "support.send-diagnostics", origin: "coverage" },
  { q: "อีเมลส่งออกไม่ถึงต้องดูที่ไหน", locale: "th", context: GUIDES, expect: "answer", expectTop: "platform.mail-log", origin: "coverage" },
  { q: "ดูคิว support ticket", locale: "th", context: GUIDES, expect: "answer", expectTop: "platform.support", origin: "coverage" },
  { q: "งาน cron รันจริงหรือยัง", locale: "th", context: GUIDES, expect: "answer", expectTop: "platform.operations", origin: "coverage" },
  { q: "เจ้าของระบบกรอก Partner API LINE MAN ที่ไหน", locale: "th", context: GUIDES, expect: "answer", expectTop: "platform.delivery-provider-settings", origin: "coverage" },
  { q: "เจ้าของระบบแก้ข้อมูลกลางธนาคารและหน่วยมาตรฐานที่ไหน", locale: "th", context: GUIDES, expect: "answer", expectTop: "platform.master-data", origin: "coverage" },
  { q: "Super Admin เปิดหรือปิด Social Login ที่ไหน", locale: "th", context: GUIDES, expect: "answer", expectTop: "platform.auth-settings", origin: "coverage" },
  { q: "ตั้งค่าลิงก์ดาวน์โหลดแอป Android และ App Store ที่ไหน", locale: "th", context: GUIDES, expect: "answer", expectTop: "platform.app-downloads", origin: "coverage" },
  { q: "เช็กว่า env ตั้งค่าไว้หรือยัง", locale: "th", context: GUIDES, expect: "answer", expectTop: "platform.env", origin: "coverage" },
  { q: "ดูสตอรี่บอร์ดและบทพูดวิดีโอที่ไหน", locale: "th", context: GUIDES, expect: "answer", expectTop: "platform.video-guide", origin: "coverage" },
  { q: "Where is the video storyboard?", locale: "en", context: GUIDES, expect: "answer", expectTop: "platform.video-guide", origin: "coverage" },
  { q: "ดู UI Journey Review และหลักฐานหน้าจอที่ไหน", locale: "th", context: GUIDES, expect: "answer", expectTop: "platform.ui-journeys", origin: "coverage" },
  { q: "Where do I review UI journey screenshots?", locale: "en", context: GUIDES, expect: "answer", expectTop: "platform.ui-journeys", origin: "coverage" },
  { q: "รัน query ตรวจข้อมูลที่ไหน", locale: "th", context: GUIDES, expect: "answer", expectTop: "platform.sql-console", origin: "coverage" },
  { q: "สร้างข้อมูลทดสอบยังไง", locale: "th", context: GUIDES, expect: "answer", expectTop: "platform.fake-data", origin: "coverage" },

  // ── Coverage: one pinned question per capability ──────────────────────────────────────────
  // "Does BMS do X" is a different question from "how do I do X", and the status it returns is
  // the promise the shop repeats to its own customers — so the honest ones are pinned too.
  { q: "ระบบมีหน้าสรุปภาพรวมร้านไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "dashboard.overview", origin: "coverage" },
  { q: "ระบบรวมแชททุกช่องทางไว้ที่เดียวได้ไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "inbox.omnichannel", origin: "coverage" },
  { q: "ระบบเก็บแคตตาล็อกสินค้าได้ไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "catalog.products", origin: "coverage" },
  { q: "ระบบแยกสต็อกตามสาขาได้ไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "inventory.branch", origin: "coverage" },
  { q: "ระบบจัดการออร์เดอร์ได้ถึงขั้นไหน", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "orders.lifecycle", origin: "coverage" },
  { q: "ระบบตรวจสลิปโอนเงินได้ไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "payments.review", origin: "coverage" },
  { q: "ระบบออกเลขพัสดุได้ไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "shipping.fulfillment", expectStatus: "AVAILABLE", origin: "coverage" },
  {
    q: "เชื่อมกับ Flash หรือ Kerry ได้จริงหรือยัง", locale: "th", context: CAPABILITIES, expect: "answer",
    expectTop: "shipping.carrier-integrations", expectStatus: "MOCK",
    why: "Shipment creation works; carrier booking does not. One entry cannot honestly say both.",
    origin: "coverage",
  },
  { q: "ระบบทำใบสั่งซื้อได้ไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "purchase.orders", origin: "coverage" },
  { q: "ระบบมีประวัติลูกค้าแบบ Customer 360 ไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "customers.crm", origin: "coverage" },
  { q: "ระบบตามลูกค้าที่หายไปได้ไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "followup.retention", origin: "coverage" },
  {
    q: "ระบบส่งรายงานเข้าอีเมลได้ไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "reports.email",
    expectTool: { name: "email_report", permission: "report.email" },
    why: "Sending to a free-text recipient stays propose-only behind its own permission.",
    origin: "coverage",
  },
  { q: "ระบบแยกสิทธิ์พนักงานได้ไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "users.access", origin: "coverage" },
  { q: "ระบบขายหน้าร้านได้ไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "pos.operations", origin: "coverage" },
  { q: "ระบบรองรับร้านขายยาไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "pharmacy.workflow", origin: "coverage" },
  { q: "ระบบเก็บประวัติว่าใครแก้อะไรไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "audit.revisions", origin: "coverage" },
  { q: "ระบบขายเชื่อได้ไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "receivables.credit-sales", origin: "coverage" },
  { q: "ระบบแจ้งลูกค้าเมื่อของเข้าได้ไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "restock.subscriptions", origin: "coverage" },
  { q: "ระบบขายเป็นแพ็กหรือยกกล่องได้ไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "catalog.product-packs", origin: "coverage" },
  { q: "ระบบคิดค่าคอมพนักงานได้ไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "commission.staff", origin: "coverage" },
  { q: "ระบบเชื่อมช่องทางแชทได้กี่ช่องทาง", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "settings.channels", origin: "coverage" },
  { q: "ระบบมีที่ตรวจคุณภาพคำตอบ AI ไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "ai.quality", origin: "coverage" },
  { q: "ระบบมีโควตาการใช้ AI ไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "billing.plan", origin: "coverage" },
  { q: "ระบบตั้งเวลาส่งรายงานอัตโนมัติได้ไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "reports.schedule", origin: "coverage" },
  { q: "ระบบมีตารางสิทธิ์ตาม role ไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "access.matrix", origin: "coverage" },
  { q: "ระบบโอนสต็อกข้ามสาขาได้ไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "inventory.transfers", origin: "coverage" },
  { q: "ระบบรองรับการตรวจนับสต็อกไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "inventory.snapshot-counts", origin: "coverage" },
  { q: "ระบบพิมพ์บาร์โค้ดสินค้าได้ไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "catalog.labels", origin: "coverage" },
  { q: "ระบบรับมัดจำได้ไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "pos.deposits", origin: "coverage" },
  { q: "ระบบมีเครดิตร้านหรือบัตรของขวัญไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "pos.store-credit", origin: "coverage" },
  { q: "ระบบบันทึกเงินสดย่อยหน้าร้านได้ไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "pos.expenses", origin: "coverage" },
  { q: "ระบบคืนสินค้าหน้าร้านได้ไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "pos.returns", origin: "coverage" },
  { q: "ระบบออกใบกำกับภาษีได้ไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "tax.documents", origin: "coverage" },
  { q: "ระบบทำรายงานภาษีขายได้ไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "tax.sales-report", origin: "coverage" },
  {
    q: "ส่ง e-Tax ให้สรรพากรได้จริงหรือยัง", locale: "th", context: CAPABILITIES, expect: "answer",
    expectTop: "tax.etax", expectStatus: "BETA",
    why: "Written but never proven against a real signing/submission provider.",
    origin: "coverage",
  },
  {
    q: "เชื่อม Shopee หรือ Lazada ได้จริงหรือยัง", locale: "th", context: CAPABILITIES, expect: "answer",
    expectTop: "settings.marketplaces", expectStatus: "BETA", origin: "coverage",
  },
  {
    q: "ต่อเครื่องพิมพ์สลิปกับลิ้นชักได้จริงหรือยัง", locale: "th", context: CAPABILITIES, expect: "answer",
    expectTop: "pos.hardware-printing", expectStatus: "BETA",
    why: "ESC/POS code exists but has never run against real hardware.",
    origin: "coverage",
  },
  { q: "ใส่ API key ของ AI เองได้ไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "settings.byok", origin: "coverage" },
  { q: "แนบรูปใบสั่งยาเก็บไว้ได้ไหม", locale: "th", context: CAPABILITIES, expect: "answer", expectTop: "pharmacy.evidence", origin: "coverage" },
];

/**
 * The original 51: every question the product ships as a chip plus everything verified by hand.
 * Coverage questions (one per catalog entry) are excluded so this count keeps meaning what it
 * meant when it was written.
 */
export const CORPUS_REAL_QUESTIONS = WORK_ASSISTANT_QUESTION_CORPUS.filter(
  (item) => item.expect !== "no-match" && item.origin !== "coverage"
);
