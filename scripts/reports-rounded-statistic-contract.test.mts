import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { roundToDecimals } from "../apps/web/lib/roundToDecimals.ts";
import * as roundedStatistic from "../apps/web/components/admin/RoundedStatistic.tsx";

const requireWeb = createRequire(new URL("../apps/web/package.json", import.meta.url));
const { createElement } = requireWeb("react");
const { renderToStaticMarkup } = requireWeb("react-dom/server");
// tsx may load the component as CommonJS, which wraps the default export once more.
const loaded = roundedStatistic.default as any;
const RoundedStatistic = loaded.default ?? loaded;

const shown = (value: number | string, precision?: number) =>
  renderToStaticMarkup(createElement(RoundedStatistic, { title: "", value, precision }))
    .match(/statistic-content-value">(.*?)<\/span><\/div>/)![1].replace(/<[^>]+>/g, "");

test("a profit made by subtraction shows the satang a calculator shows", () => {
  // The two demo bills of 2026-12-31: antd alone showed 90.47, 180.95 and 65.0.
  assert.equal(shown(139 - 48.52, 2), "90.48");
  assert.equal(shown(278 - 97.04, 2), "180.96");
  assert.equal(shown(((278 - 97.04) / 278) * 100, 1), "65.1");
  assert.equal(shown(407.96, 0), "408");
});

test("whole amounts, thousands, negatives and text keep their form", () => {
  assert.equal(shown(278, 2), "278.00");
  assert.equal(shown(1234567.895, 2), "1,234,567.90");
  assert.equal(shown(-90.47999999999999, 2), "-90.48");
  assert.equal(shown(-0.001, 2), "0.00");
  assert.equal(shown("ยังไม่ทราบ", 2), "ยังไม่ทราบ");
  assert.equal(shown(12.345), "12.345");
});

test("rounding is half away from zero and ignores binary noise", () => {
  assert.equal(roundToDecimals(1.005, 2), 1.01);
  assert.equal(roundToDecimals(-1.005, 2), -1.01);
  assert.equal(roundToDecimals(0.1 + 0.2, 2), 0.3);
  assert.equal(roundToDecimals(2.5, 0), 3);
  assert.equal(roundToDecimals(1e-9, 2), 0);
  assert.equal(roundToDecimals(9_999_999_999.994, 2), 9_999_999_999.99);
  assert.ok(Number.isNaN(roundToDecimals(Number.NaN, 2)));
});

test("rounding agrees with integer satang for every amount up to 1,000 baht", () => {
  for (let cents = 0; cents <= 100_000; cents++) {
    const cost = 4852;
    const value = cents / 100 - cost / 100;
    assert.equal(Math.round(roundToDecimals(value, 2) * 100), cents - cost, `${cents}`);
  }
});

test("a comparison with nothing to compare against shows a dash, never 0%", () => {
  const markup = renderToStaticMarkup(createElement(RoundedStatistic, { title: "", value: "—", precision: 1, suffix: undefined }));
  assert.match(markup, />—</); assert.doesNotMatch(markup, /0|%/);
  const page = readFileSync(new URL("../apps/web/app/(admin)/admin/reports/page.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(page, /value=\{\(value as number \| null \| undefined\) \?\? 0\}/);
  assert.match(page, /suffix=\{value == null \? undefined : "%"\}/);
});

test("the reports page uses the rounding card, not antd's own", () => {
  const page = readFileSync(new URL("../apps/web/app/(admin)/admin/reports/page.tsx", import.meta.url), "utf8");
  assert.match(page, /import Statistic from "@\/components\/admin\/RoundedStatistic"/);
  const antd = page.match(/import \{([^}]*)\} from "antd"/)![1];
  assert.doesNotMatch(antd, /\bStatistic\b/);
});

test("no admin screen gives antd's own card a precision, because it cuts instead of rounding", () => {
  const web = new URL("../apps/web/", import.meta.url), offenders: string[] = [];
  let checked = 0;
  for (const folder of ["app/(admin)/", "components/"]) for (const file of readdirSync(new URL(folder, web), { recursive: true, encoding: "utf8" })) {
    if (!file.endsWith(".tsx") || file.endsWith("RoundedStatistic.tsx")) continue;
    const source = readFileSync(new URL(folder + file.replaceAll("\\", "/"), web), "utf8");
    if (!/<Statistic\b/.test(source) || !/\bprecision=/.test(source)) continue;
    checked++;
    const antd = [...source.matchAll(/import \{([^}]*)\}\s*from "antd"/g)].map((match) => match[1]).join();
    // A Statistic from antd is fine for whole numbers; one element with both is not.
    if (/\bStatistic\b/.test(antd) && [...source.matchAll(/<Statistic\b/g)].some((match) => /\bprecision=/.test(source.slice(match.index).split("/>")[0]))) offenders.push(file);
  }
  assert.ok(checked >= 10, `only ${checked} screens were read`);
  assert.deepEqual(offenders, []);
});
