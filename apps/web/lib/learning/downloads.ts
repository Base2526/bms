import type { TrackId } from "./catalog";

/** Public Thai exercise built by scripts/build-food-cost-workbook.py; its answers are tested against the BMS calculators. */
export const FOOD_COST_WORKBOOK = "/guides/recipe-food-cost/bms-food-cost-workbook-th.xlsx";

/** Public, Thai-only files generated from docs/public-pos-guides/*.md. */
export const POS_GUIDE_REVIEWED_AT = "2026-11-21";
export const posGuideReviewedAt = (track: TrackId) => track === "tax-accounting" ? "2026-12-08" : track === "pet-supply" ? "2026-11-23" : POS_GUIDE_REVIEWED_AT;

const guideSlugs = ["retail", "board-game", "restaurant", "pharmacy", "pet-supply", "building-materials", "tax-accounting"] as const;
type GuideSlug = typeof guideSlugs[number];

export function isDownloadablePosGuide(track: TrackId): track is GuideSlug {
  return (guideSlugs as readonly string[]).includes(track);
}

export function posGuideFile(track: GuideSlug, format: "docx" | "pdf"): string {
  return `/guides/pos/bms-pos-${track}-th.${format}`;
}
