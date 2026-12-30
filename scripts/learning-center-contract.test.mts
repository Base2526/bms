import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { businessTrackIds, getTrackLessons, isRestaurantFormat, isRetailFormat, isTrack, lessons, searchLessons, specialistTrackIds, trackOrder } from "../apps/web/lib/learning/catalog.ts";
import { inventoryNarrationCues } from "../apps/web/lib/learning/inventoryNarration.ts";
import { businessGuideFlows, businessNarrationCues, type BusinessTrackId } from "../apps/web/lib/learning/businessGuideFlow.ts";
import { factoryNodes } from "../apps/web/lib/learning/factoryGuideFlow.ts";
import { kioskFlowLanes, kioskFlowNodes } from "../apps/web/lib/learning/kioskGuideFlow.ts";
import { recipeFoodCostAi, recipeFoodCostExample, recipeFoodCostLanes, recipeFoodCostNodes } from "../apps/web/lib/learning/recipeFoodCostFlow.ts";
import { calculateRecipeCostEstimate } from "../apps/web/lib/bms/recipeCosting.ts";
import { calculatePricePlan } from "../apps/web/lib/bms/restaurantPricePlanning.ts";
import { twentyBahtFlow, twentyBahtSteps } from "../apps/web/lib/learning/twentyBahtGuide.ts";

test("twenty-baht pilot guide ships complete bilingual steps and verified Thai clips", () => {
  const manifest = JSON.parse(readFileSync(new URL("../apps/web/app/learn/twenty-baht-shop/twentyBahtThaiAudio.json", import.meta.url), "utf8"));
  const provenance = JSON.parse(readFileSync(new URL("../apps/web/public/audio/twenty-baht-shop/th/provenance.json", import.meta.url), "utf8"));
  assert.equal(twentyBahtSteps.length, 11);
  assert.deepEqual(Object.keys(manifest), twentyBahtFlow.map((node) => node.caption.th));
  for (const node of twentyBahtFlow) {
    assert.ok(node.title.th && node.title.en && node.caption.th && node.caption.en);
    const id = createHash("sha256").update(`twenty-baht-shop\0${node.caption.th}`).digest("hex").slice(0, 24);
    const clip = manifest[node.caption.th];
    assert.equal(clip.file, `/audio/twenty-baht-shop/th/${id}.mp3`);
    const file = new URL(`../apps/web/public${clip.file}`, import.meta.url);
    assert.ok(statSync(file).size > 1000);
    assert.equal(createHash("sha256").update(readFileSync(file)).digest("hex"), provenance[id].sha256);
    assert.equal(provenance[id].track, "twenty-baht-shop");
  }
  for (const item of twentyBahtSteps) {
    assert.ok(existsSync(resolve(import.meta.dirname, "../apps/web/app", "(admin)", item.page.slice(1), "page.tsx"))
      || existsSync(resolve(import.meta.dirname, "../apps/web/app", "(pos)", item.page.slice(1), "page.tsx"))
      || existsSync(resolve(import.meta.dirname, "../apps/web/app", item.page.slice(1), "page.tsx")), item.page);
    for (const field of [item.title, item.prepare, item.action, item.check, item.repair, item.limit]) {
      assert.ok(field.th.trim() && field.en.trim());
    }
  }
});

test("public learning paths resolve unique bilingual lessons and real action destinations", () => {
  assert.equal(new Set(lessons.map((lesson) => lesson.slug)).size, lessons.length);
  for (const track of [...businessTrackIds, ...specialistTrackIds]) {
    const path = getTrackLessons(track);
    assert.equal(path.length, trackOrder[track].length);
    assert.equal(new Set(path.map((lesson) => lesson.slug)).size, path.length);
    assert.equal(path[0].slug, track === "inventory" ? "inventory-overview" : track === "tax-accounting" ? "tax-accounting-exceptions" : track === "kiosk" ? "kiosk-overview" : track === "recipe-food-cost" ? "recipe-food-cost-overview" : track === "pet-supply" ? "pet-supply-start" : "start-here");
    assert.equal(path.at(-1)?.slug, track === "inventory" ? "inventory-rehearsal" : track === "tax-accounting" ? "tax-accounting-share" : track === "kiosk" ? "kiosk-rehearsal" : track === "recipe-food-cost" ? "recipe-food-cost-troubleshooting" : track === "building-materials" ? "building-materials-rehearsal" : track === "pet-supply" ? "pet-supply-launch" : "launch-checklist");
    for (const lesson of path) assert.ok(lesson.tracks.includes(track));
    assert.deepEqual(new Set(path.map((lesson) => lesson.slug)), new Set(lessons.filter((lesson) => lesson.tracks.includes(track)).map((lesson) => lesson.slug)));
  }
  for (const lesson of lessons) {
    assert.match(lesson.slug, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    assert.ok(lesson.steps.length >= (lesson.tracks.includes("getting-started") ? 3 : 4));
    for (const field of [lesson.title, lesson.summary, lesson.menu, lesson.prerequisite, ...lesson.steps, lesson.check, lesson.caution]) {
      assert.ok(field.th.trim() && field.en.trim(), `${lesson.slug}: missing translation`);
      assert.doesNotMatch(`${field.th} ${field.en}`, /TODO|bms_\w+|BMS_SECRET|sk-[a-zA-Z0-9]+/);
    }
    assert.ok(["", "(main)", "(admin)", "(auth)", "(pos)"].some((group) => existsSync(resolve(import.meta.dirname, "../apps/web/app", group, lesson.action.slice(1), "page.tsx")))
      || ((lesson.action === "/learn/getting-started" || lesson.action === "/learn/kiosk") && isTrack(lesson.action.split("/").at(-1)!) && existsSync(resolve(import.meta.dirname, "../apps/web/app/learn/[track]/page.tsx"))), `Missing destination: ${lesson.action}`);
  }
});

test("tax and accounting guide stays bilingual, linked and downloadable", () => {
  const path = getTrackLessons("tax-accounting");
  assert.deepEqual(path.map((lesson) => lesson.slug), trackOrder["tax-accounting"]);
  assert.equal(path.length, 6);
  const copy = path.flatMap((lesson) => [lesson.title, lesson.summary, lesson.prerequisite, ...lesson.steps, lesson.check, lesson.caution]);
  for (const field of copy) assert.ok(field.th.trim() && field.en.trim());
  assert.match(copy.map((field) => field.th).join(" "), /report\.email/);
  assert.match(copy.map((field) => field.th).join(" "), /ภ\.พ\.30/);
  const root = resolve(import.meta.dirname, "../apps/web/public/guides/pos");
  for (const extension of ["docx", "pdf"]) {
    assert.ok(statSync(resolve(root, `bms-pos-tax-accounting-th.${extension}`)).size > 10_000);
  }
  for (const page of ["tax-documents", "expenses", "reports", "manual"]) {
    assert.match(readFileSync(resolve(import.meta.dirname, "../apps/web/app/(admin)/admin", page, "page.tsx"), "utf8"), /\/learn\/tax-accounting/);
  }
});

test("getting-started path is ordered, public, bilingual and linked from task pages", () => {
  assert.equal(isTrack("getting-started"), true);
  const path = getTrackLessons("getting-started");
  assert.deepEqual(path.map((lesson) => lesson.slug), trackOrder["getting-started"]);
  assert.equal(path[0].slug, "bms-overview");
  assert.equal(path.at(-1)?.slug, "opening-checklist");
  for (const lesson of path) {
    assert.ok(lesson.reviewedAt);
    assert.ok(lesson.example?.th && lesson.example?.en, `${lesson.slug}: missing fictional example`);
    assert.equal(lesson.tracks.includes("getting-started"), true);
    for (const copy of [lesson.title, lesson.summary, lesson.menu, lesson.prerequisite, ...lesson.steps, lesson.example, lesson.check, lesson.caution]) {
      assert.ok(copy.th.trim() && copy.en.trim(), lesson.slug);
    }
    assert.doesNotMatch(JSON.stringify(lesson), /(?:sk-[a-zA-Z0-9]{16}|Bearer\s+[a-zA-Z0-9]{16}|\b\d{6}\b)/);
  }
  const links = [
    ["(auth)/shop-signup/page.tsx", "shop-signup-verification"],
    ["(admin)/admin/login/page.tsx", "sign-in-account"],
    ["(admin)/admin/getting-started/page.tsx", "channel-setup-overview"],
    ["(admin)/admin/settings/page.tsx", "channel-tiktok-inbound"],
    ["(admin)/admin/users/page.tsx", "shop-team-users"],
    ["(admin)/admin/pos-devices/page.tsx", "pos-pin-readiness"],
    ["(admin)/admin/audit/page.tsx", "logs-diagnostics-guide"],
  ];
  for (const [page, slug] of links) {
    assert.match(readFileSync(resolve(import.meta.dirname, "../apps/web/app", page), "utf8"), new RegExp(slug));
  }
});

test("inventory is a cross-business specialist guide with the complete controlled stock lifecycle", () => {
  assert.deepEqual(businessTrackIds, ["retail", "board-game", "restaurant", "pharmacy", "pet-supply", "building-materials"]);
  assert.deepEqual(specialistTrackIds, ["inventory", "recipe-food-cost", "tax-accounting", "kiosk"]);
  const path = getTrackLessons("inventory");
  const slugs = path.map((lesson) => lesson.slug);
  for (const required of [
    "inventory-overview", "products-import", "inventory-catalog-models", "inventory-branch-balances",
    "inventory", "inventory-purchase-receiving", "inventory-requisitions", "inventory-transfer-control",
    "inventory-count-control", "inventory-reservations", "inventory-lots-quality", "inventory-wastage",
    "inventory-ai-assistant", "inventory-reports-recovery", "inventory-rehearsal",
  ]) assert.ok(slugs.includes(required), `Inventory guide is missing ${required}`);
  const inventoryText = path.flatMap((lesson) => [lesson.title, lesson.summary, ...lesson.steps, lesson.check, lesson.caution])
    .map((copy) => `${copy.th} ${copy.en}`).join(" ");
  assert.match(inventoryText, /send then receive|Send.*Receive|ส่ง.*รับ/);
  assert.match(inventoryText, /counted.*snapshot|counted − snapshot|Snapshot/);
  assert.match(inventoryText, /reserved|ยอดจอง/);
  assert.match(inventoryText, /quarantine|กักกัน/);
  assert.match(inventoryText, /unknown|ไม่ทราบ/);
  assert.match(inventoryText, /Excel.*CSV.*PDF|Excel, CSV or PDF/);
  assert.match(inventoryText, /human.*confirm|คน.*ยืนยัน/);
  assert.equal(isTrack("inventory"), true);
});

test("kiosk pilot guide is bilingual, ordered, searchable and separated from payment authority", () => {
  const path = getTrackLessons("kiosk");
  assert.deepEqual(path.map((lesson) => lesson.slug), trackOrder.kiosk);
  assert.equal(path.length, 8);
  assert.equal(isTrack("kiosk"), true);
  assert.ok(searchLessons("PIN ดูแลจอ", "th", "kiosk").some((lesson) => lesson.slug === "kiosk-pair-device"));
  assert.ok(searchLessons("queue receipt", "en", "kiosk").some((lesson) => lesson.slug === "kiosk-queue-receipt"));
  const copy = path.flatMap((lesson) => [lesson.title, lesson.summary, lesson.menu, lesson.prerequisite,
    ...lesson.steps, lesson.example, lesson.check, lesson.caution].filter(Boolean))
    .map((field) => `${field!.th} ${field!.en}`).join(" ");
  for (const required of ["Restaurant", "Retail", "DINE_IN", "TAKEAWAY", "POS", "cashier PIN",
    "LAN", "pickup", "report.view", "No-Go", "sandbox"]) {
    assert.ok(copy.includes(required), `Missing Kiosk topic: ${required}`);
  }
  assert.match(copy, /ไม่ใช่ใบเสร็จขาย/);
  assert.match(copy, /ไม่มี.*print job|no sale-receipt print job/i);
  const overview = readFileSync(new URL("../apps/web/app/learn/KioskGuideOverview.tsx", import.meta.url), "utf8");
  assert.match(overview, /ทำได้ตอนนี้ใน source pilot/);
  assert.match(overview, /ยังไม่รองรับ/);
  assert.match(overview, /ต้องทดสอบก่อนเปิดจริง/);
  assert.match(overview, /QR self-checkout/);
  assert.match(overview, /ตรวจและรับคำขอ → ส่งครัว → รับเงินใน POS/);
  const requestLesson = path.find((lesson) => lesson.slug === "kiosk-request-pos")!;
  assert.match(requestLesson.check.th, /PAID จากบิลขายสำเร็จและ payment ที่ยืนยันแล้ว ใบเสร็จต้องตรวจแยก/);
  assert.match(path.find((lesson) => lesson.slug === "kiosk-rehearsal")!.summary.en, /kitchen → POS payment/);
  const layout = readFileSync(new URL("../apps/web/app/learn/layout.tsx", import.meta.url), "utf8");
  assert.match(layout, /path: "\/learn\/kiosk"/);
});

test("inventory Thai narration ships one verified recording for every highlighted cue", () => {
  const manifest = JSON.parse(readFileSync(new URL("../apps/web/app/learn/inventoryThaiAudio.json", import.meta.url), "utf8"));
  const provenance = JSON.parse(readFileSync(new URL("../apps/web/public/audio/inventory/th/provenance.json", import.meta.url), "utf8"));
  const texts = inventoryNarrationCues.th.map((cue) => cue.text);
  assert.deepEqual(Object.keys(manifest), texts);
  assert.deepEqual(inventoryNarrationCues.th.map((cue) => cue.target), [
    "product", "receiving", "sellable", "reservation", "handoff", "deduction",
    "transfer", "transit", "outcome", "snapshot", "physical-count", "approve-delta", "adjust-delta",
    "customer", "owner",
  ]);
  assert.match(inventoryNarrationCues.th.at(-1)?.text ?? "", /แอดมิน.*ยอดขาย.*สต็อก.*ส่งออกรายงาน.*ยืนยัน/);
  for (const text of texts) {
    const id = createHash("sha256").update(text).digest("hex").slice(0, 24);
    const recording = manifest[text];
    assert.equal(recording.file, `/audio/inventory/th/${id}.mp3`);
    assert.ok(recording.duration > 0.2 && recording.duration < 90);
    const file = new URL(`../apps/web/public${recording.file}`, import.meta.url);
    assert.ok(statSync(file).size > 1000);
    assert.equal(createHash("sha256").update(readFileSync(file)).digest("hex"), provenance[id].sha256);
  }
});

test("business overviews ship bilingual flows and verified recordings where authored", () => {
  const manifest = JSON.parse(readFileSync(new URL("../apps/web/app/learn/businessThaiAudio.json", import.meta.url), "utf8"));
  const provenance = JSON.parse(readFileSync(new URL("../apps/web/public/audio/learning-business/th/provenance.json", import.meta.url), "utf8"));
  assert.deepEqual(new Set(Object.keys(businessGuideFlows)), new Set(businessTrackIds));
  for (const track of businessTrackIds as readonly BusinessTrackId[]) {
    const config = businessGuideFlows[track];
    assert.ok(config.lanes.length >= 2, `${track}: missing flow branches`);
    const targets = config.lanes.flatMap((lane) => lane.map((node) => node.target));
    assert.equal(new Set(targets).size, targets.length, `${track}: duplicate flow target`);
    assert.ok(targets.includes(config.customer.focusTarget));
    assert.ok(targets.includes(config.owner.focusTarget));
    assert.ok(config.owner.analyses.th.length >= 4 && config.owner.analyses.en.length >= 4, `${track}: incomplete Admin analysis examples`);
    for (const node of config.lanes.flat()) {
      for (const lang of ["th", "en"] as const) {
        assert.ok(node.title[lang].trim() && node.description[lang].trim() && node.narration[lang].trim());
      }
    }
    for (const { text } of businessNarrationCues(track, "th")) {
      if (track === "pet-supply") continue; // The visual and transcript work without a recording.
      const id = createHash("sha256").update(`${track}\0${text}`).digest("hex").slice(0, 24);
      const recording = manifest[text];
      assert.equal(recording.file, `/audio/learning-business/th/${id}.mp3`);
      assert.ok(recording.duration > 0.2 && recording.duration < 90);
      assert.equal(recording.duration, provenance[id].duration);
      const file = new URL(`../apps/web/public${recording.file}`, import.meta.url);
      assert.ok(statSync(file).size > 1000);
      assert.equal(createHash("sha256").update(readFileSync(file)).digest("hex"), provenance[id].sha256);
      assert.equal(provenance[id].track, track);
    }
  }
  assert.match(businessGuideFlows.pharmacy.flowNote.th, /AI ไม่วินิจฉัย/);
  assert.match(businessGuideFlows["board-game"].flowNote.th, /กลุ่มบิลเป็นเจ้าของเงิน/);
  assert.match(businessGuideFlows.restaurant.flowNote.th, /การชำระเงินไม่สร้างงานครัว/);
  assert.match(businessGuideFlows.retail.owner.limit.th, /ปรับสต็อก.*ยืนยัน/);
  assert.match(businessNarrationCues("retail", "th").at(-1)?.text ?? "", /แอดมิน.*ยอดขาย.*โปรโมชัน.*ส่งออกรายงาน.*ยืนยัน/);
  assert.match(businessNarrationCues("board-game", "th").at(-1)?.text ?? "", /แอดมิน.*รายได้ต่อโต๊ะ.*โนโชว์.*ส่งออกรายงาน.*ยืนยัน/);
  assert.match(businessNarrationCues("restaurant", "th").at(-1)?.text ?? "", /แอดมิน.*ยอดเฉลี่ยต่อบิล.*ฟู้ดคอสต์.*คอขวด.*ส่งออกรายงาน.*ยืนยัน/);
  assert.match(businessNarrationCues("pharmacy", "th").at(-1)?.text ?? "", /แอดมิน.*วันหมดอายุ.*คิวที่รอเภสัชกร.*ไม่วินิจฉัย.*เภสัชกรที่มีใบอนุญาต/);
});

test("pet supply guide keeps retail authority and covers the complete fictional rehearsal", () => {
  assert.equal(isTrack("pet-supply"), true);
  const path = getTrackLessons("pet-supply");
  assert.equal(path.length, 11);
  for (const lesson of path) {
    assert.ok(lesson.example?.th && lesson.example?.en, lesson.slug);
    assert.equal(lesson.reviewedAt, "2026-11-23");
  }
  const copy = path.flatMap((lesson) => [lesson.title, lesson.summary, lesson.prerequisite, ...lesson.steps, lesson.example!, lesson.check, lesson.caution]);
  for (const lang of ["th", "en"] as const) {
    const body = copy.map((part) => part[lang]).join(" ");
    for (const token of ["pet_supply", "RETAIL_POS", "WEIGHTED_PRODUCT", "GRAM", "FEFO", "CAT-FOOD-1KG", "10", "9", "PIN", "AI"]) assert.ok(body.includes(token), `${lang}: ${token}`);
  }
  const layout = readFileSync(new URL("../apps/web/app/learn/layout.tsx", import.meta.url), "utf8");
  assert.match(layout, /path: "\/learn\/pet-supply"/);
  assert.match(layout, /LearningMenuLink key=\{link.path\}/);
  assert.ok(searchLessons("อาหารแมว", "th", "pet-supply").length > 0);
  assert.ok(searchLessons("cat food", "en", "pet-supply").length > 0);
});

test("building-materials pilot path covers real workflows and explicit gaps in both languages", () => {
  assert.equal(isTrack("building-materials"), true);
  assert.equal(isTrack("building_materials"), false);
  const path = getTrackLessons("building-materials");
  const slugs = path.map((lesson) => lesson.slug);
  assert.ok(!slugs.includes("launch-checklist"), "Pilot guide must not imply full launch readiness");
  assert.ok(path.filter((lesson) => lesson.slug.startsWith("building-materials-")).every((lesson) => lesson.reviewedAt === "2026-11-19"));
  for (const required of ["building-materials-packs", "building-materials-variants", "building-materials-specs", "building-materials-weighted", "building-materials-quotations", "building-materials-credit", "building-materials-purchase-delivery", "building-materials-chat-web", "building-materials-rehearsal"]) {
    assert.ok(slugs.includes(required), required);
  }
  const copy = path.filter((lesson) => lesson.slug.startsWith("building-materials-"))
    .flatMap((lesson) => [lesson.summary, lesson.prerequisite, ...lesson.steps, lesson.check, lesson.caution]);
  for (const lang of ["th", "en"] as const) {
    const text = copy.map((item) => item[lang]).join(" ");
    assert.match(text, lang === "th" ? /ไม่จองสต็อก/ : /does not reserve stock/);
    assert.match(text, lang === "th" ? /prefix 22/ : /prefix 22/);
    assert.match(text, lang === "th" ? /ส่งบิลเดียวหลายเที่ยว/ : /multi-trip/);
    assert.match(text, lang === "th" ? /เจ้าหนี้/ : /payables/);
    assert.match(text, lang === "th" ? /ไม่ทราบ/ : /unknown/);
  }
  assert.match(businessGuideFlows["building-materials"].flowNote.en, /do not reserve stock/);
  assert.equal(businessNarrationCues("building-materials", "th").length, 12);
  assert.deepEqual(businessNarrationCues("building-materials", "th").map((cue) => cue.target), businessNarrationCues("building-materials", "en").map((cue) => cue.target));
  assert.ok(searchLessons("พาเลท", "th", "building-materials").length > 0);
  assert.ok(searchLessons("pallet", "en", "building-materials").length > 0);
});

test("factory narration is either device-backed or a complete verified Gemini 3.8 pack", () => {
  const manifest = JSON.parse(readFileSync(new URL("../apps/web/app/learn/factory-twine-straw/factoryThaiAudio.json", import.meta.url), "utf8"));
  const indices = Object.keys(manifest);
  assert.ok(indices.length === 0 || indices.length === factoryNodes.length, "Do not publish a partial factory voice pack");
  if (!indices.length) return;
  const provenance = JSON.parse(readFileSync(new URL("../apps/web/public/audio/learning-factory/th/provenance.json", import.meta.url), "utf8"));
  assert.equal(provenance.provider, "google-ai-studio");
  assert.equal(provenance.model, "gemini-3.8-flash-tts");
  assert.equal(provenance.cues.length, factoryNodes.length);
  for (const [index, node] of factoryNodes.entries()) {
    const clip = manifest[String(index)];
    assert.equal(clip.text, node.explanation.th);
    assert.match(clip.file, /^\/audio\/learning-factory\/th\/[a-f0-9]{24}\.wav$/);
    assert.ok(clip.duration > 0.2 && clip.duration < 90);
    const file = new URL(`../apps/web/public${clip.file}`, import.meta.url);
    assert.ok(statSync(file).size > 1000);
    assert.equal(createHash("sha256").update(readFileSync(file)).digest("hex"), clip.sha256);
    assert.equal(provenance.cues[index].sha256, clip.sha256);
  }
});

test("Kiosk Flow stays assisted and publishes AI Studio voice only as a complete verified pack", () => {
  assert.equal(kioskFlowLanes.length, 3);
  assert.equal(kioskFlowNodes.length, 11);
  assert.equal(new Set(kioskFlowNodes.map((node) => node.id)).size, kioskFlowNodes.length);
  assert.deepEqual(kioskFlowNodes.map((node) => node.role).filter((role) => role === "guest"), ["guest", "guest"]);
  for (const node of kioskFlowNodes) {
    assert.ok(getTrackLessons("kiosk").some((lesson) => lesson.slug === node.lesson));
    for (const field of [node.title, node.detail, node.narration]) assert.ok(field.th.trim() && field.en.trim());
  }
  const thai = kioskFlowNodes.map((node) => node.narration.th).join(" ");
  assert.match(thai, /ยังไม่กันสต็อก/);
  assert.match(thai, /ส่งครัว.*ยังไม่ได้รับเงิน/);
  assert.match(thai, /PIN ของตน/);
  assert.match(thai, /ยังไม่พิมพ์ใบเสร็จขาย/);
  assert.match(thai, /payment ที่ยืนยันใน POS แล้วตรวจใบเสร็จของบิลนั้นแยกกัน/);
  assert.match(thai, /QR self-checkout ยังปิด/);
  const manifest = JSON.parse(readFileSync(new URL("../apps/web/app/learn/kioskThaiAudio.json", import.meta.url), "utf8"));
  const indices = Object.keys(manifest);
  assert.ok(indices.length === 0 || indices.length === kioskFlowNodes.length, "Never publish a partial Kiosk voice pack");
  if (!indices.length) return;
  const provenance = JSON.parse(readFileSync(new URL("../apps/web/public/audio/learning-kiosk/th/provenance.json", import.meta.url), "utf8"));
  assert.equal(provenance.provider, "google-ai-studio");
  assert.equal(provenance.model, "gemini-3.8-flash-tts");
  assert.equal(provenance.cues.length, kioskFlowNodes.length);
  for (const [index, node] of kioskFlowNodes.entries()) {
    const clip = manifest[String(index)];
    assert.equal(clip.text, node.narration.th);
    assert.match(clip.file, /^\/audio\/learning-kiosk\/th\/[a-f0-9]{24}\.wav$/);
    assert.ok(clip.duration > 0.2 && clip.duration < 90);
    const file = new URL(`../apps/web/public${clip.file}`, import.meta.url);
    assert.ok(statSync(file).size > 1000);
    assert.equal(createHash("sha256").update(readFileSync(file)).digest("hex"), clip.sha256);
    assert.equal(provenance.cues[index].sha256, clip.sha256);
  }
});

test("recipe food cost guide publishes AI Studio voice only as a complete verified pack", () => {
  const manifest = JSON.parse(readFileSync(new URL("../apps/web/app/learn/recipeFoodCostThaiAudio.json", import.meta.url), "utf8"));
  const folder = new URL("../apps/web/public/audio/learning-recipe-food-cost/th/", import.meta.url);
  const provenance = JSON.parse(readFileSync(new URL("provenance.json", folder), "utf8"));
  assert.deepEqual([provenance.provider, provenance.model, provenance.voice, provenance.locale], ["google-ai-studio", "gemini-3.8-flash-tts", "Kore", "th-TH"]);
  assert.deepEqual(Object.keys(manifest), recipeFoodCostNodes.map((_, index) => String(index)));
  assert.equal(provenance.cues.length, recipeFoodCostNodes.length);
  const published = new Set(["provenance.json"]);
  for (const [index, node] of recipeFoodCostNodes.entries()) {
    const clip = manifest[String(index)];
    // Changing a Thai line needs a new recording: see scripts/import-recipe-food-cost-thai-audio.mts.
    assert.equal(clip.text, node.narration.th, `${node.id}: narration changed after it was recorded`);
    const id = createHash("sha256").update(`${provenance.model}\0${provenance.voice}\0${clip.text}`).digest("hex").slice(0, 24);
    assert.equal(clip.file, `/audio/learning-recipe-food-cost/th/${id}.mp3`);
    assert.ok(clip.duration > 2 && clip.duration < 60, node.id);
    assert.equal(createHash("sha256").update(readFileSync(new URL(`${id}.mp3`, folder))).digest("hex"), clip.sha256);
    assert.deepEqual(provenance.cues[index], { index, text: clip.text, id, duration: clip.duration, sha256: clip.sha256 });
    published.add(`${id}.mp3`);
  }
  assert.deepEqual(readdirSync(folder).filter((name) => !name.startsWith(".")).sort(), [...published].sort(), "No leftover recordings");
});

test("recipe food cost guide is bilingual, linked from the app and backed by the real calculators", () => {
  const path = getTrackLessons("recipe-food-cost");
  assert.deepEqual(path.map((lesson) => lesson.slug), trackOrder["recipe-food-cost"]);
  assert.equal(path.length, 11);
  assert.equal(recipeFoodCostLanes.length, 3);
  assert.equal(recipeFoodCostNodes.length, 12);
  assert.equal(new Set(recipeFoodCostNodes.map((node) => node.id)).size, 12);
  for (const node of recipeFoodCostNodes) {
    assert.ok(path.some((lesson) => lesson.slug === node.lesson), node.id);
    for (const field of [node.title, node.detail, node.narration]) assert.ok(field.th.trim() && field.en.trim());
  }
  // AI badges point at the audience card that explains them, and the copy claims no recipe tool.
  for (const audience of ["customer", "owner"] as const) {
    assert.deepEqual(recipeFoodCostNodes.filter((node) => node.ai === audience).map((node) => node.id), [recipeFoodCostAi[audience].focus]);
  }
  for (const lang of ["th", "en"] as const) for (const list of [recipeFoodCostAi.customer.capabilities, recipeFoodCostAi.owner.capabilities, recipeFoodCostAi.authority]) {
    assert.ok(list[lang].length >= 3 && list[lang].every((item) => item.trim()));
  }
  assert.match(recipeFoodCostAi.customer.limit.en, /never see .*cost/);
  assert.match(recipeFoodCostAi.owner.limit.en, /cannot calculate/);
  const example = recipeFoodCostExample;
  const cost = calculateRecipeCostEstimate({ outputQty: 1,
    assumptions: { labor: { quantity: 5, rate: example.labor * 12, source: "example" }, electricity: { quantity: 0, rate: 0, source: "none" },
      gas: { quantity: 1, rate: example.gas, source: "example" }, qFactor: { percent: example.qFactorPercent, source: "example" } },
    ingredients: example.ingredients.map((item) => ({ sku: item.name.en, size: "BASE", qty: item.qty, unitCost: String(item.unitCost) })) });
  assert.deepEqual(cost.ingredients.map((item) => item.batchCost?.toFixed(2)), example.ingredients.map((item) => item.cost));
  assert.equal(cost.ingredientBatchCost?.toFixed(2), example.ingredientTotal);
  assert.equal(cost.qFactor?.batchCost?.toFixed(2), example.qFactor);
  assert.equal(cost.foodUnitCost?.toFixed(2), example.foodCost);
  for (const item of example.ingredients) if (item.yieldPercent) assert.equal(Math.ceil(item.usable! * 100 / item.yieldPercent), item.qty);
  const results = calculatePricePlan({ recipeId: "00000000-0000-4000-8000-000000000001", assumptionSource: "example", dailyFixedCost: null, dailyTargetProfit: 0,
    scenarios: example.scenarios.map((item) => ({ label: item.name.en, price: item.price, vatMode: item.vatPercent ? "INCLUSIVE" : "NONE", vatPercent: item.vatPercent,
      gpPercent: item.gpPercent, gpBasis: "CUSTOMER_TOTAL", extraUnitCost: item.box, expectedDailyUnits: null, targetMarginPercent: null, targetFoodCostPercent: example.targetPercent })) },
  cost.totalUnitCost, cost.foodUnitCost);
  assert.deepEqual(results.map((item) => [item.netRevenue.toFixed(2), `${item.foodCostPercent}%`, item.targetFoodCostPrice?.toFixed(2), item.contribution?.toFixed(2)]),
    example.scenarios.map((item) => [item.net, item.percent, item.target, item.contribution]));
  // The example lesson, the flow and docs/manual quote the same figures.
  const lesson = path.find((item) => item.slug === "recipe-food-cost-example")!;
  const manual = readFileSync(new URL("../docs/manual/recipe-food-cost.md", import.meta.url), "utf8");
  for (const lang of ["th", "en"] as const) {
    const copy = lesson.steps.map((step) => step[lang]).join(" ");
    const flow = recipeFoodCostNodes.map((node) => `${node.detail[lang]} ${node.narration[lang]}`).join(" ");
    for (const figure of [example.ingredientTotal, example.qFactor, example.foodCost, "39.22", "30.46", "73.12", "51.80"]) {
      assert.ok(copy.includes(figure) && flow.includes(figure) && manual.includes(figure), `${lang}: ${figure}`);
    }
    for (const screen of ["yield", "q-factor", "cost", "price", "import-errors", "import-compare"]) {
      assert.ok(statSync(new URL(`../apps/web/public/guides/recipe-food-cost/${lang}-${screen}.png`, import.meta.url)).size > 5_000);
    }
  }
  // The import lesson quotes the same plate and says what the file leaves out.
  const importing = path.find((item) => item.slug === "recipe-excel-import")!;
  for (const lang of ["th", "en"] as const) for (const figure of [example.foodCost, example.scenarios[0].percent]) assert.ok(importing.example![lang].includes(figure), `${lang}: ${figure}`);
  assert.match(importing.steps.map((step) => step.th).join(" "), /ค่าแรงและค่าแก๊ส/);
  assert.ok(searchLessons("Excel", "th", "recipe-food-cost").some((item) => item.slug === "recipe-excel-import"));
  assert.ok(searchLessons("Q-Factor", "th", "recipe-food-cost").some((item) => item.slug === "recipe-q-factor"));
  for (const page of ["stock-models", "manual"]) {
    assert.match(readFileSync(resolve(import.meta.dirname, "../apps/web/app/(admin)/admin", page, "page.tsx"), "utf8"), /\/learn\/recipe-food-cost/);
  }
  assert.match(readFileSync(new URL("../apps/web/app/learn/layout.tsx", import.meta.url), "utf8"), /path: "\/learn\/recipe-food-cost"/);
});

test("restaurant and cafe guide filters Restaurant POS formats without treating an ordinary counter cafe as a kitchen workflow", () => {
  const slugs = (format: "dine-in" | "counter-kitchen" | "pickup-delivery") => getTrackLessons("restaurant", format).map((lesson) => lesson.slug);
  const dineIn = slugs("dine-in");
  const counter = slugs("counter-kitchen");
  const delivery = slugs("pickup-delivery");
  for (const path of [dineIn, counter, delivery]) {
    assert.equal(path[0], "start-here");
    assert.equal(path.at(-1), "launch-checklist");
  }
  assert.ok(dineIn.includes("restaurant-floor"));
  assert.ok(dineIn.includes("restaurant-service"));
  assert.ok(dineIn.includes("restaurant-online"));
  assert.ok(counter.includes("restaurant-service"));
  assert.ok(!counter.includes("restaurant-floor"));
  assert.ok(!counter.includes("restaurant-online"));
  assert.ok(delivery.includes("restaurant-online"));
  assert.ok(!delivery.includes("restaurant-floor"));
  assert.ok(!delivery.includes("restaurant-service"));
  for (const path of [dineIn, counter, delivery]) {
    assert.ok(path.includes("restaurant-kitchen-availability"));
    assert.ok(path.includes("restaurant-costs-quality"));
    assert.ok(path.includes("restaurant-rehearsal"));
    assert.ok(path.includes("expenses-input-vat"));
  }
  assert.equal(isRestaurantFormat("counter-kitchen"), true);
  assert.equal(isRestaurantFormat("toString"), false);
});

test("retail guide covers shared POS work and reveals only the selected specialized retail lessons", () => {
  const slugs = (format: "general" | "variants" | "food-counter" | "wholesale") => getTrackLessons("retail", format).map((lesson) => lesson.slug);
  const general = slugs("general");
  const variants = slugs("variants");
  const food = slugs("food-counter");
  const wholesale = slugs("wholesale");
  for (const path of [general, variants, food, wholesale]) {
    assert.equal(path[0], "start-here");
    assert.equal(path.at(-1), "launch-checklist");
    assert.ok(path.includes("retail-pos-sale"));
    assert.ok(path.includes("retail-purchase-receiving"));
  }
  assert.ok(variants.includes("retail-variants-serials"));
  assert.ok(!general.includes("retail-variants-serials"));
  assert.ok(food.includes("retail-food-counter"));
  assert.ok(food.includes("restaurant-operations-checklists"));
  assert.ok(!wholesale.includes("retail-food-counter"));
  assert.ok(!wholesale.includes("restaurant-operations-checklists"));
  assert.ok(wholesale.includes("retail-credit-receivables"));
  assert.ok(!food.includes("retail-credit-receivables"));
  assert.equal(isRetailFormat("food-counter"), true);
  assert.equal(isRetailFormat("restaurant"), false);
});

test("pharmacy guide keeps clinical authority with licensed pharmacists and covers the safe operating lifecycle", () => {
  const path = getTrackLessons("pharmacy");
  const slugs = path.map((lesson) => lesson.slug);
  for (const required of [
    "pharmacy-readiness-licenses", "pharmacy-product-policies", "pharmacy-counter-sale",
    "pharmacy-intake-queue", "pharmacy-evidence-privacy", "pharmacy-guidance-protocols",
    "pharmacy-emergency-boundary", "pharmacy-rehearsal", "expenses-input-vat",
  ]) assert.ok(slugs.includes(required), `Pharmacy guide is missing ${required}`);
  assert.ok(path.some((lesson) => lesson.roles.includes("pharmacist")));
  const pharmacyText = path
    .filter((lesson) => lesson.slug.startsWith("pharmacy-"))
    .flatMap((lesson) => [lesson.title, lesson.summary, lesson.prerequisite, ...lesson.steps, lesson.check, lesson.caution])
    .map((copy) => `${copy.th} ${copy.en}`)
    .join(" ");
  assert.match(pharmacyText, /licensed pharmacist|เภสัชกร.*ใบอนุญาต/);
  assert.match(pharmacyText, /AI (?:neither diagnoses|ไม่วินิจฉัย)|AI.*ไม่.*อนุมัติ/);
  assert.match(pharmacyText, /default off|เริ่มต้น.*ปิด/);
  assert.doesNotMatch(pharmacyText, /AI (?:approves|diagnoses)|AI อนุมัติยา|AI วินิจฉัย/);
});

test("learning search respects role and track, handles unknown input and searches both languages", () => {
  assert.equal(searchLessons("แยกกลุ่ม", "th", "board-game")[0]?.slug, "board-game-move-split");
  assert.equal(searchLessons("second display", "en")[0]?.slug, "desktop-hardware");
  assert.ok(searchLessons("QR", "th", "restaurant", "cashier").every((lesson) => lesson.tracks.includes("restaurant") && lesson.roles.includes("cashier")));
  assert.equal(searchLessons("unmatched-example-987654321", "th").length, 0);
  assert.equal(searchLessons("<script>alert(1)</script>", "en").length, 0);
  assert.equal(searchLessons("", "en").length, lessons.length);
  assert.equal(searchLessons("รองรับระบบอะไรบ้าง", "th").length, lessons.length);
  assert.ok(searchLessons("รองรับร้านอาหารไหม", "th").some((lesson) => lesson.tracks.includes("restaurant")));
  assert.ok(searchLessons("เพิ่มสินค้ายังไง", "th").length > 0);
  assert.ok(searchLessons("How do I add a product?", "en").length > 0);
  assert.equal(isTrack("toString"), false);
});
