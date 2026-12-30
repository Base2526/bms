# Public learning center

The public entry point is `/learn`, linked from the public header (including the mobile menu),
footer and existing `/admin/manual`. `/learn/board-game`, `/learn/restaurant`, the pilot
`/learn/building-materials`, and the specialist pilot `/learn/kiosk` provide ordered
learning paths. `/learn/tax-accounting` adds six bilingual steps for reviewing tax exceptions,
choosing the period and branch, exporting sales VAT, purchase VAT and goods/materials reports,
checking generated files and handing them to an accountant. Shared articles have a single canonical `/learn/guides/[slug]` URL; `?track=` only
preserves previous/next navigation. Unknown tracks/articles render a not-found page.

## Content and maintenance

The six business cards offer an anonymous Thai Word download. Each matching track page
offers both Thai Word and PDF beside the title, with the review date and an explicit
Thai-language label on English pages. The building-materials download is marked PILOT.
The handbooks are authored in `docs/public-pos-guides/`, generated into
`apps/web/public/guides/pos/`, and link back to their online track. See
`docs/public-pos-guides/README.md` for regeneration and visual review. Keep the online
path and downloadable content aligned; a dated file can be forwarded after the site
changes, so the online path remains the latest reference.
The tax and accounting specialist track also has real Thai Word and PDF handbooks beside
its heading. The report data exports described there are XLSX/CSV; full table-layout PDF
exports are not implemented. These exports support accountant review and are not filing-ready
PP.30 or PND.3/53 returns. Its public page links to the real tax documents, expenses and reports
screens, while those screens and the in-app manual link back to the guide. Report generation
requires `report.view` plus source permissions (`tax.document.view` or `expense.view` as applicable)
and server-checked branch scope. Staff-assistant email requires `report.email`, source permission
and human confirmation.

`apps/web/lib/learning/catalog.ts` is an explicitly authored, bilingual public catalogue: 140 unique
articles, reused in the board-game, restaurant and building-materials paths. Every article has
audience, menu, prerequisites, steps, success check and relevant limitations. It does not expose
internal documentation, assistant tool metadata, permissions catalogues or tenant data. Content is
reviewed against board-game-cafe.md, the restaurant manuals, pos.md, the in-app manual, desktop
README and implemented routes. Update both languages and the reviewed date when behavior changes.
Do not publish a capability just because it was in a proposed manual outline.

## Kiosk pilot guide

`/learn/kiosk` is a bilingual specialist path with eight ordered lessons in
`apps/web/lib/learning/kioskLessons.ts`. It separates Restaurant Desktop/Android,
food/beverage Retail and DINE_IN table QR, and labels both assisted pilots and
QR self-checkout **No-Go**. The track overview has an explicit current/unsupported/
required-evidence matrix and installer, staff and manager entry links. It covers
branch/products/POS preparation, per-device pairing and maintenance PIN, a
TAKEAWAY assisted request, POS receipt and pickup queue, trace/report, recovery
and a fictional rehearsal. The practical sequence follows Android Restaurant
TAKEAWAY; Retail and table QR use their own workflows. The Android LAN printer
test page is not a sale receipt.
The overview also has an 11-node, three-lane assisted Flow with bilingual
transcripts, step controls and the shared fullscreen viewer. Guest submission,
staff kitchen acceptance, POS settlement and queue/receipt evidence are separate
nodes. Staff acceptance sends kitchen work before POS payment; the guest's PAID
status derives from sale/payment evidence, while receipt and issued pickup number
are checked separately. Thai speech uses the device engine while `kioskThaiAudio.json` is empty;
the page does not claim an AI Studio recording or call Gemini at runtime.
`scripts/generate-kiosk-guide-tts.mts` is the offline Google AI Studio Gemini TTS
build path for a complete reviewed Thai pack with hashes and provenance. Publish
all 11 recordings together after listening and checking the transcript; a
partial pack must not appear as recorded narration.
The guide contains no live shop data, credential or provider QR. Public reading
does not enable the branch QR preference. No Word/PDF download is shown because
no Kiosk file has been authored and visually verified through the download
pipeline; the online lessons are the current public version. The detailed Thai
operator instructions remain in `docs/business/android-kiosk-operator-guide-th.md`.

## Recipe and food cost guide

`/learn/recipe-food-cost` is a bilingual specialist path for Yield, Q-Factor and food cost %.
It has eleven lessons in `apps/web/lib/learning/recipeFoodCostLessons.ts`, a 12-node, three-lane Flow in
`recipeFoodCostFlow.ts`, a worked shrimp fried rice example and six real screens per language.
The page opens with four Excel steps (download, work it out, add your own item, import and compare); `#recipe-workbook` explains
the import. Its two wrong-cell examples use the import screen's own messages, and `recipe-workbook-contract` compares them with
the real importer. The Excel steps are not Flow nodes: a new node needs a Thai recording, or the page returns to the device voice.
Publish this page together with the import feature, because it tells readers to use that button.
The example figures are fictional. `learning-center-contract` recalculates them with the production
recipe and price calculators, so a formula change fails the test instead of leaving the guide wrong.
Like the business guides, it has customer and owner AI sections with badges on two Flow nodes. They state
what the tools expose: no AI tool calculates a recipe or food cost %, and customer tools return no cost.
Thai narration is a complete pack of 12 Google AI Studio recordings (`gemini-3.8-flash-tts`, voice Kore),
served as MP3 with `recipeFoodCostThaiAudio.json` and `provenance.json`; the page makes no Google request.
If a Thai line changes, the page returns to the device voice and the contract test fails until that line is
recorded again and `scripts/import-recipe-food-cost-thai-audio.mts` republishes the pack. English uses the
device speech engine. No Word/PDF download is offered.

The page, its hero and the Stock models page offer one Thai Excel exercise,
`apps/web/public/guides/recipe-food-cost/bms-food-cost-workbook-th.xlsx`: 25 questions to work out by hand, cells for
what BMS shows, an answer sheet with live formulas, and an own-menu sheet that Stock models → Import a recipe from Excel
accepts. That sheet's cell positions are a contract with `recipeWorkbook.ts`: moving one needs a new version id on both sides.
Build it with `python scripts/build-food-cost-workbook.py` (needs `xlsxwriter==3.2.0`) and commit the result.
`food-cost-workbook-contract` compares every answer and formula with the production calculators;
`food-cost-workbook-db-contract` imports the file, receives, sells and compares again in a real database.

The screens in `apps/web/public/guides/recipe-food-cost/` come from
`scripts/capture-recipe-food-cost-guide.mjs`, which opens the real Stock models page with mocked API
answers and the same example. `--import-only` retakes just the two Excel import screens, judged by the real evaluator. Run it against a local production build after changing those screens,
then look at every image before committing. The Stock models page and `/admin/manual` link to the
guide. The full Thai text, including administrator and rollback notes, is in
`docs/manual/recipe-food-cost.md`.

The `/learn/getting-started` path is the public, cross-business entry point. Its 16 bilingual
articles live in `apps/web/lib/learning/gettingStartedLessons.ts` and reuse the existing lesson
renderer, GET search, review dates, canonical article URLs, previous/next links, and local reading
checklist. It starts with signup and sign-in, then shop profile, Dashboard, shop staff, channel
setup, receiving accounts/products, POS, inbound verification, diagnostics and go-live review.
The article action link is a convenience: `/admin/*` still requires the existing session and
permission. `GuideLinks` connects the relevant article from signup/login, Getting Started,
the in-app manual, Settings, Dashboard, Users, POS Devices, Audit, Revisions, Support and
Realtime Diagnostics, and platform System Health. Keep article labels and the actual form names,
roles and provider capability in sync. A connection/token check is distinct from receiving a
real inbound webhook; TikTok remains inbound-only and staff reply in TikTok.

The 2026-10-28 board-game review added 16 detailed lessons and corrected existing guidance against
the services and actual Admin/POS forms. See [the evidence matrix](board-game-manual-review.md)
for sources, discovered limitations and coverage. Keep the summary in `/admin/manual` and
`board-game-cafe-setup-guide.md` consistent with the public path.

Explicit limitations include no production-verified e-Tax provider; Desktop manual download/update;
hardware printing verification; no board-game/restaurant emergency offline; no generic POS credit
issue/redeem controls; no-deposit chat booking; product-only coupon base; and authorized, scoped AI
reads. Reading progress does not certify shop readiness. Full customer-data migration, holiday
management and maintenance workflows are not advertised as universal one-click capabilities.

The public page uses server-rendered content and GET search with bounded input, business and role
filters. Search reads only this authored catalogue. There is no public LLM endpoint or hidden
tenant query. Existing staff AI is described and linked through authorized workspaces, not copied
into an anonymous assistant. Public guidance can be read without JavaScript or authentication.

Reading completion is local to the browser (`bms.learning.read.v1`), contains only article slugs,
and is optional. Storage failures are explained. Print, copy-link, on-page contents, previous/next,
related articles and support links work without analytics or a feedback database. No fake helpfulness
votes or review counts are displayed. Task CTA destinations still enforce their own RBAC; navigation
does not grant permission. Existing admin sessions see dashboard/workspace CTAs instead of signup.

Track contents use a compact heading with the start action beside it on wide screens, two-column
lesson lists where space allows, and single-column rows on phones. Full titles and descriptions
remain visible. The duplicate sidebar is hidden on smaller screens; guide switching remains in
the header. The optional reading checklist is in a native expandable section so it does not
repeat the entire contents list by default.

The learning-center home uses the same compact spacing: a short heading area, one desktop row
for search/business/role controls, smaller business cards and denser lesson cards. Narrow screens
stack the search field and submit action around two labelled filters and omit the duplicate sidebar.
Full summaries and native GET search remain available; no lesson text is truncated.

Article pages keep body text at 16px on desktop and phones with 1.8 line spacing. Smaller titles,
inline audience/review metadata, tighter section/step spacing and compact callouts reduce scrolling
without hiding lesson content. Desktop keeps the sticky section sidebar; phones and tablets use
a native collapsed section menu after the introduction, operable without JavaScript. Previous/next,
reading progress, print, copy-link and related lessons remain available with compact controls.

The shared header now keeps four desktop choices: All guides, Getting started, Business types and
Specialist guides. The latter two are native disclosure menus, so their server-rendered links remain
available without JavaScript. The Business types menu contains the six business tracks; Specialist
guides contains recipe and food cost, tax and accounting, inventory, the Kiosk pilot, both existing pilot paths, POS and hardware, LINE OA + AI, troubleshooting and the
launch checklist. The brand still goes home, and the original sidebar and footer stay available.
LanguageControl remains in the header and preserves the current path, query and hash. StoreLink
continues to determine its destination from the account state; it appears beside the desktop menu
and inside the mobile disclosure.

At widths up to 1100px the header stays on one row with the brand, language control and a 44px
menu control. The native mobile disclosure opens an overlaid scrollable panel with the same links.
Both desktop and mobile disclosures support keyboard activation, Escape with focus return,
outside-click dismissal, link selection and viewport resize dismissal. They do not push article
content down or widen the page. The skip link and print behavior remain unchanged.

Header navigation parity (all destinations are localized with `localizedPublicPath()`):

| Destination | Before | Desktop now | Mobile now |
| --- | --- | --- | --- |
| `/` | Brand | Brand | Brand |
| `/learn` | Flat header link; sidebar link | Direct choice; sidebar link | First menu link; sidebar link |
| `/learn/getting-started` | Flat header link; sidebar link | Direct choice; sidebar link | Second menu link; sidebar link |
| `/learn/retail` | Flat header link; sidebar link | Business types; sidebar link | Business guides group; sidebar link |
| `/learn/board-game` | Flat header link; sidebar link | Business types; sidebar link | Business guides group; sidebar link |
| `/learn/restaurant` | Flat header link; sidebar link | Business types; sidebar link | Business guides group; sidebar link |
| `/learn/pharmacy` | Flat header link; sidebar link | Business types; sidebar link | Business guides group; sidebar link |
| `/learn/building-materials` | Flat header link; sidebar link, pilot label | Business types; sidebar link, pilot label | Business guides group; sidebar link, pilot label |
| `/learn/inventory` | Flat header link; sidebar link | Specialist guides; sidebar link | Specialist guides group; sidebar link |
| `/learn/recipe-food-cost` | New guide | Specialist guides; sidebar link | Specialist guides group; sidebar link |
| `/learn/tax-accounting` | New guide | Specialist guides; sidebar link | Specialist guides group; sidebar link |
| `/learn/kiosk` | No public path | Specialist guides; sidebar link, pilot label | Specialist guides group; sidebar link, pilot label |
| `/learn/twenty-baht-shop` | Flat header link; sidebar link, pilot label | Specialist guides; sidebar link, pilot label | Specialist guides group; sidebar link, pilot label |
| `/learn/factory-twine-straw` | Flat header link; sidebar link, pilot label | Specialist guides; sidebar link, pilot label | Specialist guides group; sidebar link, pilot label |
| `/learn/guides/pos-devices` | Sidebar link | Also in Specialist guides | Also in Specialist guides group |
| `/learn/guides/line-ai-booking` | Sidebar link | Also in Specialist guides | Also in Specialist guides group |
| `/learn/guides/outages-support` | Sidebar link | Also in Specialist guides | Also in Specialist guides group |
| `/learn/guides/launch-checklist` | Sidebar link | Also in Specialist guides | Also in Specialist guides group |
| `/support` | Footer link | Footer link | Footer link |
| `/help` | Footer link | Footer link | Footer link |
| `/privacy` | Footer link | Footer link | Footer link |

The existing LanguageControl moves from duplicated navigation lists to one always-visible header
button. The existing StoreLink still appears on desktop and inside the mobile menu, including its
loading and error states. The sidebar, search and filters, reading checklist, article content,
metadata and canonical URLs are unchanged.

| Behavior | Before | Now |
| --- | --- | --- |
| Language | Shared `LanguageControl` in both navigation layouts | Same control beside the brand/actions; preserves path, query and hash |
| Shop action | Shared `StoreLink` in both navigation layouts | Same control beside desktop choices and in the mobile panel; preserves anonymous, signed-in, loading and error destinations/states |
| Mobile navigation | Native disclosure with guide links | Native scrollable overlay, grouped links, keyboard activation, Escape/focus return, outside click, link and resize dismissal |
| Desktop navigation | Flat links | Two direct links and two native disclosure overlays with the same dismissal behavior |
| No JavaScript | Server-rendered links and native mobile disclosure | Server-rendered links and native desktop/mobile disclosures |
| Accessibility and layout | Skip link, sidebar, footer, print styles | Same skip link, sidebar, footer and print styles; overlays do not shift or widen content |
| Learning pages | Lessons, search/filter, checklist and SEO | Same pages and behavior; no lesson content changed |

`/learn` skips SessionLayer (not the auth-route gate) so the article HTML remains server-rendered and
does not initialize global chat/realtime. A small session-aware CTA reads `/api/auth/me` only.
The pages use normal global theme variables, scoped CSS and language-prefixed public URLs. Requests
to `/th/learn/**` and `/en/learn/**` are rewritten to the shared page implementation while the
middleware pins the request language, so the server-rendered `<html lang>`, copy and metadata agree.
Legacy unprefixed public URLs use a temporary 307 redirect to the current cookie language (Thai by
default), with private/no-store caching so a user's language choice is not cached permanently.
Every page has a self-canonical plus reciprocal `th-TH`, `en-US` and `x-default` alternates.
`/sitemap.xml` is the primary site sitemap; `/learn/sitemap.xml` remains as the localized
learning-only compatibility sitemap. Existing help pages stay available.

Design references: [Shopify initial setup](https://help.shopify.com/en/manual/intro-to-shopify)
and [setup-guide composition](https://shopify.dev/docs/api/app-home/latest/patterns/compositions/setup-guide):
searchable guidance, step-by-step paths and a printable checklist, adapted to actual BMS POS+ workflows.

## Narrated workflow overviews

The retail, board-game, restaurant, pharmacy, building-materials pilot and specialist inventory paths include bilingual
workflow diagrams with separate customer and owner AI examples. Owner narration covers operational
analysis and reports, with data completeness and human confirmation boundaries. Board-game analytics
exports are XLSX; the general report examples show XLSX/CSV/PDF. Pharmacy clinical decisions remain
with a licensed pharmacist.

Thai business narration ships as 61 recorded MP3 cues, including 12 newly recorded building-materials cues, using the same pinned `thai_som` voice as the Restaurant
guide; English uses browser speech synthesis when available. The generated-audio directory carries
the FastThaiG2P license alongside provenance. The active diagram node follows each
cue's completion. Pause keeps the current position for resume; previous/next, restart and speed
changes stop the current cue. Playing the final
cue replays that cue rather than resetting the guide. Generation instructions are in `scripts/README.md`.

The shared full-screen viewer is a native modal dialog with keyboard focus containment, Escape and
focus return, scrollable narration, zoom/pan and optional cue following. Background page scrolling
is suspended during narration in the dialog. Phones retain a scrollable transcript below the diagram.
These public examples do not query shop data or execute AI tools.

The building-materials path includes nine dedicated lessons on packs, separately counted paint,
serials, sourced specs, prefix-22 weighed goods, quotations, credit, procurement/delivery,
customer channels and a pilot rehearsal. It reuses relevant shared lessons. New articles show their
2026-11-19 review date; unchanged shared articles retain their earlier review date. The guide labels its
pilot state on the home card, hero and workflow. It states that quotations do not reserve stock;
conversion rechecks availability. Roll cutting, multi-trip delivery, accounts payable and
VAT-exclusive B2B pricing across channels are not presented as live workflows. The public guide
is linked from the shorter in-app `/admin/manual/building-materials` page. Audio clips were
generated from the new flow text, while the existing tracks' MP3 files remain unchanged.

The `/learn/twenty-baht-shop` pilot guide is a separate public, bilingual specialist page. It
walks through one branch, distinct SKUs at the same 20-baht price, CSV/XLSX preview, a separate
opening stock count, PO receipt, register sale, partial return, shift reconciliation and outage
recovery. Its fictional 30/20/10 opening quantities become 28/25/9 after a five-unit soap receipt,
one 95-baht sale and a 20-baht soap return. It is `noindex` until real-shop pilot evidence exists.
The five Thai flow captions have locally hosted MP3s with checksum provenance; English uses device
speech. Neither a public visit nor playback performs a business mutation. Hardware, accountant
tax review and production migration state are separate go-live gates.

The factory pilot flow narrates its 15 bilingual captions. Thai first uses complete, locally hosted
Gemini 3.8 Flash TTS recordings when its `factoryThaiAudio.json` manifest is populated; until then,
and for English, it uses the browser's speech engine when available. Playback advances after each
spoken cue ends, and selecting a step or changing speed stops the current cue. The site does not
send guide text or shop data to a TTS provider at runtime. The factory recordings are built with
`scripts/generate-factory-guide-tts.mts` after connecting an AI Studio API key.

## Verification commands

- `cd apps/web && npm run typecheck`
- `node scripts/run-contract-tests.mjs pure learning-center`
- `node scripts/run-contract-tests.mjs pure i18n-keys`
- `BMS_PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs node scripts/learning-center-browser-smoke.mjs`
- `cd apps/web && npm run build`

The browser smoke uses read-only routes and isolated auth fixtures. It checks Thai/light and
English/dark at 1440, 1100, 390 and 320px; search/no-match; progress persistence; print; article language
switching; signed-in CTAs; no public business API calls; JavaScript-disabled SSR; canonical links;
sitemap and missing articles. Screenshots go to a fresh OS temporary directory.
It also follows every board-game contents link in both languages and checks rendered steps and
mobile overflow, including the longer deposit and rehearsal lessons.
