import assert from "node:assert/strict";
import test from "node:test";
import { existsSync } from "node:fs";

import { getMessage } from "../apps/web/i18n/index.ts";
import {
  flowEdges,
  flowNodes,
  flowScenarios,
  getFlowTransition,
  isFlowNodeRelevant,
} from "../apps/web/components/marketing/flow/flowData.ts";
import { flowDetails } from "../apps/web/components/marketing/flow/flowDetails.ts";
import { getLesson } from "../apps/web/lib/learning/catalog.ts";
import { localizedPublicPath } from "../apps/web/lib/publicSeo.ts";

const ids = new Set(flowNodes.map((node) => node.id));
const forbiddenProviders = [
  "ShopeeFood", "Robinhood", "Lalamove", "Grab Express", "LINE MAN Messenger", "ไปรษณีย์ไทย", "foodpanda",
];

test("BMS flow node ids are unique", () => {
  assert.equal(ids.size, flowNodes.length);
});

test("homepage summary keeps all six modules and all five outcomes", () => {
  const shown = flowNodes.filter((node) => node.compact);
  assert.equal(shown.filter((node) => node.group === "module").length, 6);
  assert.equal(shown.filter((node) => node.group === "output").length, 5);
});

test("BMS flow edges and scenarios reference existing nodes", () => {
  for (const edge of flowEdges) {
    assert.ok(ids.has(edge.from), `missing edge source ${edge.from}`);
    assert.ok(ids.has(edge.to), `missing edge target ${edge.to}`);
  }
  for (const scenario of flowScenarios) {
    for (const step of scenario.steps) assert.ok(ids.has(step.nodeId), `missing scenario node ${step.nodeId}`);
  }
});

test("unavailable intake is labeled and cannot feed the live flow", () => {
  const unavailable = flowNodes.filter((node) => node.status === "planned");
  assert.deepEqual(unavailable.map((node) => node.id), ["in-grabfood", "in-lineman"]);
  assert.equal(flowEdges.some((edge) => edge.from === "in-lineman"), false);
  assert.equal(getMessage("th", "bmsFlow.status.planned"), "ยังไม่เปิด");
  assert.equal(getMessage("en", "bmsFlow.status.planned"), "Not available");
  assert.equal(flowNodes.find((node) => node.id === "in-grabfood")?.status, "planned");
  assert.equal(flowNodes.find((node) => node.id === "in-kiosk")?.status, "pilot");
});

test("the three entry groups converge at confirmation without implying a sequence", () => {
  const sources = ["ai-inbox", "intake-accept", "cloud-pos"];
  for (const from of sources) {
    assert.ok(flowEdges.some((edge) => edge.from === from && edge.to === "confirm"), `${from} must enter confirmation`);
  }
  assert.equal(flowEdges.some((edge) => sources.includes(edge.from) && sources.includes(edge.to)), false);
});

test("shop filters distinguish the aggregate view from a specific shop", () => {
  const node = (id: string) => flowNodes.find((item) => item.id === id)!;
  assert.equal(isFlowNodeRelevant(node("in-kiosk"), "all"), true);
  assert.equal(isFlowNodeRelevant(node("in-kiosk"), "restaurant"), true);
  assert.equal(isFlowNodeRelevant(node("in-kiosk"), "pharmacy"), false);
  assert.equal(isFlowNodeRelevant(node("o-shipping"), "restaurant"), false);
  assert.equal(isFlowNodeRelevant(node("o-shipping"), "retail"), true);
  assert.equal(isFlowNodeRelevant(node("pos-web"), "boardgame"), true);
});

test("customer-facing payment and pharmacy examples do not claim unconfigured or clinical AI actions", () => {
  for (const lang of ["th", "en"] as const) {
    const payment = getMessage(lang, "bmsFlow.scenarios.retail.step5");
    const pharmacy = getMessage(lang, "bmsFlow.scenarios.pharmacy.step2");
    assert.match(payment, lang === "th" ? /ร้านรองรับ/ : /shop supports/);
    assert.match(pharmacy, lang === "th" ? /เภสัชกร/ : /pharmacist/);
    assert.doesNotMatch(pharmacy, /AI (?:collects|approves)|AI ซักประวัติ/);
  }
});

test("playback never invents a connection between unrelated stages", () => {
  const restaurant = flowScenarios.find((scenario) => scenario.id === "restaurant")!;
  assert.deepEqual(
    getFlowTransition(restaurant.steps, 2),
    flowEdges.find((edge) => edge.from === "intake-accept" && edge.to === "confirm"),
  );
  assert.equal(getFlowTransition(restaurant.steps, 5), null, "kitchen output must not appear wired to payment");
  assert.equal(getFlowTransition(restaurant.steps, 7), null, "tax module must not appear wired to reports");

  const pharmacy = flowScenarios.find((scenario) => scenario.id === "pharmacy")!;
  assert.deepEqual(pharmacy.steps.map((step) => step.nodeId), ["ch-line", "ai-inbox", "confirm", "bms-core", "m-stock"]);
  for (let index = 1; index < pharmacy.steps.length; index++) {
    assert.ok(getFlowTransition(pharmacy.steps, index), `pharmacy transition ${index} must follow a directed edge`);
  }
});

test("every BMS flow key resolves in Thai and English", () => {
  const keys = new Set<string>();
  for (const node of flowNodes) {
    keys.add(node.labelKey); keys.add(node.shortKey); keys.add(node.detail.whatKey);
    if (node.detail.exampleKey) keys.add(node.detail.exampleKey);
    if (node.detail.noteKey) keys.add(node.detail.noteKey);
  }
  for (const scenario of flowScenarios) {
    keys.add(scenario.labelKey);
    for (const step of scenario.steps) keys.add(step.captionKey);
  }
  for (const edge of flowEdges) if (edge.labelKey) keys.add(edge.labelKey);

  for (const key of keys) {
    assert.notEqual(getMessage("th", key), key, `missing Thai key ${key}`);
    assert.notEqual(getMessage("en", key), key, `missing English key ${key}`);
  }
});

test("BMS flow data contains no prohibited provider name", () => {
  const serialized = JSON.stringify({ flowNodes, flowEdges, flowScenarios });
  for (const provider of forbiddenProviders) assert.equal(serialized.includes(provider), false, provider);
});

test("every selectable node has bilingual detail and an exact existing destination", () => {
  assert.deepEqual(Object.keys(flowDetails).sort(), [...ids].sort());
  const publicPages = new Set(["/live-dashboard", "/ai-business-system"]);
  const dedicatedTemplate = new URL("../apps/web/app/(main)/how-it-works/details/[id]/page.tsx", import.meta.url);
  assert.ok(existsSync(dedicatedTemplate));
  for (const node of flowNodes) {
    const detail = flowDetails[node.id];
    assert.equal(node.href, detail.href);
    assert.ok(node.href.startsWith("/") && !node.href.startsWith("/admin/"), node.id);
    for (const lang of ["th", "en"] as const) {
      for (const field of ["step", "actors", "requirements"] as const) {
        assert.ok(detail[lang][field].trim().length >= 20, `${node.id} ${lang} ${field}`);
      }
      const localized = localizedPublicPath(node.href, lang);
      assert.ok(localized === node.href || localized.startsWith(`/${lang}/`), `${node.id} ${lang} destination`);
    }
    if (node.href.startsWith("/learn/guides/")) {
      const lesson = getLesson(node.href.slice("/learn/guides/".length));
      assert.ok(lesson, node.href);
      assert.ok(lesson.title.th && lesson.title.en && lesson.summary.th && lesson.summary.en, node.href);
    } else if (node.href.startsWith("/how-it-works/details/")) {
      assert.equal(node.href, `/how-it-works/details/${node.id}`);
    } else {
      assert.ok(publicPages.has(node.href), node.href);
      assert.ok(existsSync(new URL(`../apps/web/app/(main)${node.href}/page.tsx`, import.meta.url)), node.href);
    }
  }
});


test("flow section header names the product once, inside the hub", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("../apps/web/components/marketing/flow/BmsFlowDiagram.tsx", import.meta.url), "utf8");
  const start = source.indexOf("styles.flowHeader");
  assert.ok(start > 0, "flow header not found");
  const header = source.slice(start, source.indexOf("</div>", start));
  assert.ok(header.length > 0, "flow header slice is empty");
  // The eyebrow used to spell out "BUSINESS MANAGEMENT SYSTEM" right above a
  // heading that said "BMS" again, with the hub naming it a third time.
  assert.equal(/BUSINESS MANAGEMENT SYSTEM/.test(header), false, "eyebrow must not spell the product name");
  assert.equal(header.includes('t("bmsFlow.title")'), false, "heading must not repeat the product name");
  assert.ok(header.includes('t("bmsFlow.eyebrow")'), "eyebrow must come from i18n");
  assert.ok(header.includes('t("bmsFlow.subtitle")'), "heading must state the outcome");
  for (const key of ["bmsFlow.eyebrow", "bmsFlow.subtitle"]) {
    assert.notEqual(getMessage("th", key), key, `missing Thai key ${key}`);
    assert.notEqual(getMessage("en", key), key, `missing English key ${key}`);
    assert.equal(/BMS/.test(getMessage("th", key)), false, `${key} (th) repeats BMS`);
    assert.equal(/BMS/.test(getMessage("en", key)), false, `${key} (en) repeats BMS`);
  }
});

test("/how-it-works has one visible title, the diagram's own h1", async () => {
  const { readFileSync } = await import("node:fs");
  const page = readFileSync(new URL("../apps/web/app/(main)/how-it-works/page.tsx", import.meta.url), "utf8")
    .replace(/\/\/.*$/gm, "");
  const diagram = readFileSync(new URL("../apps/web/components/marketing/flow/BmsFlowDiagram.tsx", import.meta.url), "utf8");
  // The page used to render its own h1 + description right above the
  // diagram's eyebrow + heading + intro: two stacked titles for one idea.
  assert.equal(/<h1[\s>]/.test(page), false, "page must not render a second title above the diagram");
  assert.ok(page.includes('variant="full"'), "page must render the full diagram");
  assert.ok(/const Heading = variant === "full" \? "h1" : "h2"/.test(diagram), "full diagram heading must be the page h1");
});

test("flow diagram draws no dashed strokes", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("../apps/web/components/marketing/flow/BmsFlowDiagram.module.css", import.meta.url), "utf8");
  const tsx = readFileSync(new URL("../apps/web/components/marketing/flow/BmsFlowDiagram.tsx", import.meta.url), "utf8");
  assert.equal(/stroke-dasharray|strokeDasharray|\bdashed\b/.test(css + tsx), false, "dashed stroke found");
  assert.equal(/<marker\b|markerEnd=|marker-end:/.test(css + tsx), false, "flow lines must not have arrowheads");
});

test("detail panel can stick: the flow section clips instead of becoming a scroll container", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync(new URL("../apps/web/components/marketing/flow/BmsFlowDiagram.module.css", import.meta.url), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "");
  const rule = (selector: string) => {
    const start = css.search(new RegExp(`^\\${selector} \\{`, "m"));
    assert.ok(start >= 0, `${selector} rule not found`);
    return css.slice(start, css.indexOf("}", start));
  };
  // overflow: hidden on the section made it the panel's sticky scroll
  // container, so the panel scrolled off-screen with the diagram.
  const root = rule(".flowRoot");
  const overflows = [...root.matchAll(/overflow:\s*([a-z]+)/g)].map((m) => m[1]);
  assert.equal(overflows.at(-1), "clip", "the last overflow declaration on .flowRoot must be clip");
  const panel = rule(".detailPanel");
  assert.match(panel, /position:\s*sticky/);
  assert.match(panel, /top:\s*\d+px/);
});
