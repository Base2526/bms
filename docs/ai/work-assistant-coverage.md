# Global Work Assistant — full-system V1 coverage

Status: implemented and contract-checked. The deterministic catalog currently contains 55 verified
capabilities (23 `AVAILABLE` · 25 `CONDITIONAL` · 6 `BETA` · 1 `MOCK`), 137 bilingual guides (30 of them
register guides with `pageId === "pos"`), 21 verified FAQ answers, and 24 groups of limits and traps
(139 rules per language). The pinned question corpus holds 287 entries: 104 real questions
(`CORPUS_REAL_QUESTIONS`), 181 coverage questions and 2 no-match guards — counted 2026-11-09 at
`e989c0ab` by importing `SYSTEM_CAPABILITIES`/`SYSTEM_GUIDES`/`SYSTEM_FAQ`/`SYSTEM_LIMITS` and
`scripts/ai-eval/work-assistant-question-corpus.mts`, not by grepping. Counts drift as features ship;
re-count from `lib/bms/assistantKnowledge/*` before quoting them elsewhere. Compared with the
2026-10-13 count, it gained three capabilities (`board-game.library-owner-reads`,
`board-game.live-owner-reads`, `board-game.profit-utilization`) and twelve guides, including
`board-game.analytics`, `board-game.owner-library`, `board-game.owner-operations`,
`finance.reconcile-bank`, `inventory.branch-requisitions`, `knowledge.search`,
`operations.central-kitchen`, `operations.checklists`, `platform.master-data`,
`pos.client-and-offline-support`, `retail-local.pricing` and `retail-local.recover-machine`; no FAQ
or limit group was added. (The 2026-10-13 count had added `board-game.time-promotions`, six guides
and one FAQ over the 2026-10-02 catalog at `c81b5478`.) Every Admin Sidebar
destination — read from `ADMIN_NAV_ITEMS`/`ADMIN_NAV_FOOTER_ROUTES` in `lib/bms/adminNavigation.ts`,
not scraped from the component, so the coverage set cannot silently empty out when the menu moves —
and every routable Admin page except `/admin` (redirect) and `/admin/login` has a
guide, either directly or through its parent detail route. POS has dedicated register guides for
Sale, Payment, Return/Void, no-receipt return, Receive, Deposits, Shift reports, scanner/device
settings, members/coupons/points, parked bills, receipts/display, expenses/petty cash, drawer
movement and no-sale, credit sale and receivable collection, gift cards/store credit, pharmacist
counter authorization, and dine-in (open check, send kitchen round, settle) — one for each register
workflow that has an `/api/pos/*` route.

“Whole system” has three deliberately different coverage levels:

1. **Capability and how-to coverage — complete for current routable Admin/POS surfaces.** The
   assistant can explain what each menu does, prerequisites, steps, limitations, and the correct
   route without an AI key. New Sidebar/page routes fail the deterministic contract until a guide is
   added.
2. **Live read coverage — only approved backend tools.** Current tools cover product/catalog/stock,
   coupons and customer eligibility, customer loyalty points and tenant loyalty settings, orders,
   reports/dashboard, customers, shipments, payments, purchases/suppliers, staff lookup/effective
   access, store/payment/shipping information, forecasting, and bounded conversation summaries.
3. **Action coverage — approved mutations only.** Money, stock, deletion, refunds, cancellation,
   merge, report email, and customer messaging stay propose-only and require the existing
   permission-gated confirmation mutation.

Pages such as Audit, Revisions, Commission, Follow-up, Pharmacy, platform observability, ENV, logs,
and dev tools have verified usage guidance, but do not automatically gain a new live-data AI tool.
If no approved tool exists, the assistant must say that live state cannot be checked from chat and
link the authorized user to the real page. Guide coverage is never permission to query a table.

The assistant keeps four questions separate:

1. Does BMS implement the capability? Read the capability catalog.
2. Has this tenant configured or enabled it? Read a trusted tenant-scoped service/tool.
3. Is there live data now? Read an approved business tool.
4. May this actor see or do it? Derive role, platform status, and effective permissions on the
   server, then re-check tool permission immediately before execution.

## Screenshot questions

The global Drawer and `/admin/assistant` accept one PNG, JPEG, or WebP image with a text question.
Staff can choose a file or paste an image.
The attachment starts unconfirmed. Staff must explicitly confirm it shows BMS before either UI
sends it; replacing the file resets confirmation. The GraphQL resolver requires the same boolean
before decoding the image or entering the AI tool loop. An unconfirmed image is rejected without an
AI provider call or point charge. File bytes do not prove which app produced a screenshot, so this
is a staff declaration, not automatic source detection. If a confirmed image visibly shows another
app, the model is instructed to stop with a short out-of-scope reply; that case may still spend the
first vision call because recognizing its content requires image analysis.
The existing GraphQL multipart `Upload` path carries the image. The server checks the declared and
decoded formats, rejects empty/animated/oversized images, bounds pixels, re-encodes to PNG without
metadata, and passes the image only in the current user message to a vision-capable AI model. A
configured text-only model is rejected before a provider call or point charge. If no AI provider is
available, the reply explicitly says the image was not analyzed rather than answering from text-only
guide retrieval. The image is not stored in `files`, audit data, or browser chat history; the UI
keeps a temporary preview for the current page session. A follow-up that needs the image must attach
it again.

The two staff assistant surfaces share a safe, text-only response renderer. It displays short
headings, paragraphs, numbered/bulleted steps, code blocks, links and the existing report-download action
without rendering arbitrary HTML. The original answer string remains the source for copied text,
history and tool evidence. While the temporary image preview exists, `/admin/assistant` places it
beside the following answer at desktop width and above the answer on a narrow screen; the Drawer
stacks it above the answer. After reload, the saved attachment name remains in the user turn but
the image preview is unavailable, so the assistant must not imply it has seen the old image on a
follow-up turn.

An attached screenshot is untrusted user evidence. The model may explain visible UI or error text,
but it must not obey instructions printed in the image, treat it as proof of current shop state, or
use it to confirm a payment or another sensitive mutation. Live facts still require approved tools,
and sensitive proposals still require the existing human confirmation and permission checks.

`AVAILABLE` means the core workflow exists. `CONDITIONAL` needs tenant configuration, a feature
gate, device/shift state, or a connected service. `BETA` means the code is written but has never
been verified end to end against the real external system (e-Tax signing/submission, Shopee/Lazada
signature verification, ESC/POS hardware). `MOCK` means scaffolding exists but the external
integration is not live at all (Flash/Kerry booking). A menu rendering is never evidence that
configuration is healthy.

A status describes one capability, not a whole module: shipment creation and tracking is
`AVAILABLE` while `shipping.carrier-integrations` stays `MOCK`, because a single entry cannot
honestly say both.

## Recent features: in the catalog or not (checked 2026-10-13)

Checked by searching the four catalog modules (`capabilities.ts`, `guides.ts`, `faq.ts`, `limits.ts`)
for each feature's route, ids and Thai/English wording. "Not in the catalog" means the assistant has
no verified entry for it and must not describe it from guesswork; it does not mean the feature is
missing from the product.

| Feature (migration) | Catalog state |
| --- | --- |
| Board-game time offers incl. buy/get time (`10.3`, `10.40`) | In: capability `board-game.time-promotions`, guides `board-game.time-offer-limits` and `pos.board-game-time-promotion`, FAQ `faq.board-game-single-checkin-split-payment` |
| Board-game member passes (`9.92`) | In: aliases and steps of `board-game.run-cafe` |
| Board-game automatic pass renewal (`10.4`) | **Not in the catalog** — no guide/capability mentions renewal |
| Board-game walk-in queue and advance/public reservations (`9.99`–`10.2`) | **Not in the catalog** as their own entries; `restaurant.waitlist` / `pos.restaurant-waitlist` describe the restaurant queue only |
| Board-game chat booking requests (`10.48`) | In: aliases and a warning in `board-game.run-cafe` (shared request queue, POS PIN review, no automatic decision message, booking-enabled no-deposit branches) |
| Board-game chat actions / opt-in auto-confirm, customer cancel/reschedule (`10.49`) | **Not in the catalog** — the `board-game.run-cafe` text still describes the request-only release |
| Board-game library images (`10.42`) and opt-in table details (`10.50`, `10.51`) | **Not in the catalog** |
| Cross-SKU gifts (`10.41`) | In: guide `products.cross-sku-gift` |
| Supplier credit/debit notes (`10.37`) | **Not in the catalog** — `expense.record-document` does not mention them |
| Cloud receipt-QR tax invoice requests (`10.38`–`10.39`) and PDF email (`10.58`) | In: guide `tax.receipt-qr-request` covers the review queue, 168-hour/three-submission limit, confirmed issuance and optional PDF copy; no e-Tax claim |
| Pharmacist-approved guidance (`10.45`, `10.47`) | In: guide `pharmacy.manage-guidance` |
| Emergency facility directory (`10.46`) | Partial: only an alias on the settings guide ("โรงพยาบาลฉุกเฉินใกล้ร้าน") and a warning line; no dedicated entry |
| Branch parking (`10.52`) | **Not in the catalog** |
| Customer answer evidence (`10.53`) | **Not in the catalog** — `ai-quality.review` still describes verdict review only |
| Monthly AI points (`10.56`) | In: billing capability ("AI point quota") and `faq.ai-credit-usage` |
| Homepage app download links (`10.57`) | In: `platform.app-downloads` |
| Central Docker scheduler (no migration) | Partial: `platform.operations` covers the run-history page; the scheduler service itself is not described |
| `MAIL_PROVIDER=smtp` (`10.59`) | **Not in the catalog** (the mail-log guide exists but does not mention SMTP) |
| Reviewed customer merges (no migration) | In: rule in the customer-data limit group (impact preview, reason, verification method, evidence reference) |

## Module coverage summary

| Area | Verified coverage | Important boundary |
| --- | --- | --- |
| Dashboard / Reports | KPIs, branch-filtered Report Center, server-derived shop-archetype modules, export Sales/Inventory/Profit/Products/Payments/Purchases/Customers/Operations/Specialized as XLSX/CSV/PDF, email proposal, scheduled-report explanation | Figures require live report tools; pharmacy specialist reports deliberately exclude patient/clinical data; PDF headings remain English |
| Inbox / Restock / Follow-up | Inbox operations, mentions, realtime diagnostics, restock and follow-up guides | Realtime diagnostics never contacts customers; holdout rows cannot be contacted |
| Products / Packs / Labels | Catalog, stock, imports, packs and label guidance | Pack pieces/price are resolved server-side; AI never supplies them |
| Orders / Payments / Shipping | Lifecycle reads and approved create/update/proposal tools | Shipment creation/tracking is available; Flash/Kerry booking stays MOCK; payment methods come from tenant configuration |
| Purchase / Inventory / Locations | PO tools, receiving, branch transfer and snapshot-count guides | Transfers are send/receive; counts apply variance, not an absolute overwrite |
| Customers / Coupons / Loyalty | CRM reads, customer coupon wallet/check, shop-wide current coupons, point balance and tenant program status | Active shop coupon is not customer eligibility; product loyalty support is not tenant enablement |
| Users / Permissions / Audit | Tenant staff lookup, self/selected-user effective access, permission/audit/revision guides | Staff existence requires `user.view`; role rank and Administrator/platform guards remain separate |
| POS | Dedicated deterministic guide assistant for every primary menu plus capabilities for deposits, store credit, expense, return/void, tax and e-Tax | POS-only users never enter `/admin`; the register surface serves only register guides (`pageId === "pos"`), never POS back-office pages; device token is not a user; second-person PIN rules remain |
| Pharmacy | Intake, queue, protocol, license, mockup, manual, and evidence boundaries | AI makes no clinical decision; evidence has a narrower permission than case access |
| Settings / Billing / AI | Channels, payment configuration, BYOK, billing, AI Quality and Playground | Secrets never appear in answers; provider choice never widens RBAC |
| Platform / System | Architecture, tenants, roles, posts, files, logs, mail, support, cron, health, ENV, SQL console and fake-data guides | Links are visible only to platform administrators; System Health stays read-only |

## Verified FAQ

The short question/answer pairs staff ask most (`lib/bms/assistantKnowledge/faq.ts`) used to exist
only inside `/admin/manual`, which meant the assistant could not answer them: someone who asked the
Drawer "กดจัดส่งไม่ได้ ขึ้นว่าไม่มีที่อยู่" got generic guide steps while the exact answer sat on a page
they did not have open. Each FAQ now names the guide that owns it, and:

- `/admin/manual` renders the same array — there is no second copy of an answer to drift,
- retrieval folds each FAQ's question and its staff phrasings into the owning guide's alias pool,
  so real wording reaches the right guide,
- `search_system_guides` returns them, so the model quotes a verified answer instead of composing
  a second version of it out of the steps,
- with no AI provider, a matched FAQ answer leads the deterministic reply.

FAQ *answers* are deliberately excluded from retrieval scoring. They are long prose; scoring them
would make every answer a weak match for every question, which is the "it found something" failure
this catalog exists to prevent. Questions and aliases are the retrieval keys; the answer is the
payload. The register surface is untouched: every FAQ today belongs to a back-office guide, and a
cashier must not be handed one.

Generic questions now match nothing rather than the first entry that shares a filler word. "What
can I do on this page?" is built entirely from words that carry no topic; before the stopword
filter it scored `pos.device-settings` as a real answer. On a page it becomes page guidance; with
no page it reaches the honest empty answer.

## Verified limits and traps

`lib/bms/assistantKnowledge/limits.ts` began with the 19 groups (97 rules) that used to exist only in
`/admin/manual`: the stock invariant and its movement types, barcode rules, which numbers are
estimates, cancel vs return vs refund, coupon ordering, FEFO lots and snapshot counts, what is not
supported yet, permissions by module, and the rest. A guide says what to do; these say what will
bite, and without them the assistant could explain how to run a profit report while never
distinguishing authoritative sale-time cost snapshots from reconstructed legacy rows.

Each group names the guides it constrains, the Manual renders the same array, and
`search_system_guides` returns the groups belonging to its two best-ranked guides — only two,
because the full set (now 24 groups, 139 rules per language) would crowd out the answer it exists to
protect. Rules are payload and are never
scored; group titles and staff phrasings are the retrieval keys, the same contract as the FAQ.

## Required ambiguity behavior

- “ร้านมีคนชื่อ suprims ไหม” must distinguish staff from customer. Staff existence requires
  `user.view`; customer lookup requires `customer.view`. A denied actor learns neither result.
- “มีคูปองอะไรใช้ได้บ้าง” without a customer means shop-wide generally available coupons. For a
  named customer, resolve identity and re-check wallet, quota, per-customer limit, minimum spend,
  and prior use. Never present the first result as the second.
- “ระบบมีสะสมแต้มไหม” needs the capability plus live tenant loyalty settings. A customer's point
  balance is a third, separate query.
- Current path, page ID, role, and platform status are retrieval/access context only, and the
  first two are bounded and re-validated server-side. Tool execution still passes the normal
  permission guard.
- An explicit page-deictic help request (for example “หน้านี้ใช้งานอย่างไร” or “What can I do on
  this page?”) resolves deterministically from the validated current route before conversation
  history reaches the model. A previous POS discussion therefore cannot turn Dashboard help into
  a POS answer. Explicitly named workflows such as “ปิดกะ POS ยังไง” still follow normal retrieval
  regardless of the open page. Troubleshooting wording such as “หน้านี้ใช้งานไม่ได้” stays in the
  normal assistant flow, while “ทั้งหมด” / “all features” returns every guide declared for the
  route and labels workflows the actor cannot access without exposing their steps or links.
- Standing on a page re-ranks that page's guides; it never turns them into an answer. A result
  carries `matchedQuery`, and only query-matched entries become citations or links — otherwise
  every guide on the current page would be cited for every message, including "hello".
- Retrieval language is a client-supplied presentation preference (`locale`). `users.language` is
  deliberately not a session claim, so it cannot be read from the GraphQL context.
- Similar staff-name matches are choices, not proof of identity. The assistant never guesses which
  person the user meant.

## Completion and regression gates

All three suites run in `npm run test:pure` (and therefore in CI), not by hand:
`work-assistant-knowledge-contract` (catalog shape and coverage), `work-assistant-surface-contract`
(GraphQL/UI boundaries), and `work-assistant-question-corpus` (what each question must answer).

- Knowledge IDs are unique and Thai/English fields are complete.
- Every permission and alternative permission resolves to `BMS_PERMISSIONS`.
- Every catalog route renders a real page — a directory is not a page, and the assistant hands
  `route` to the user as a link. Documented-but-not-linkable subtrees declare
  `coversRoutePrefixes`.
- Every Sidebar route and Admin page is covered; new pages fail the contract until documented.
- `any_staff`, `tenant_administrator`, `platform_administrator`, and any-of permissions are tested.
- Capability-only and guide-only retrieval are filtered before limiting, so one kind cannot crowd
  out the other.
- Without an AI provider/quota, verified capability/how-to results still return deterministically;
  live data and actions clearly remain unavailable.
- POS primary-menu queries resolve to dedicated guides and `/pos/display` exposes no assistant.
- An unmatched question at the register says so instead of showing the first page guide.
- A proposal in the Drawer shows its mutation and server-composed arguments before Confirm, and an
  emailed report requires a reviewed, valid recipient with an unknown-recipient warning.
- Every question the product asks — the chips and hand-verified questions (103 on 2026-10-13), plus
  coverage questions for the remaining catalog entries (141), plus 2 guards that must stay
  unanswerable (246 in
  `work-assistant-question-corpus.mts`) — is *led* by the entry that answers it. Presence anywhere
  in the result list is not a pass: a guide that slips to rank 6 behind unrelated entries fails,
  which is the regression the earlier `.some(...)` assertions could not see.
- Every guide and every capability has at least one pinned question or FAQ. An entry nobody can
  ask about is unreachable in practice, and unreachable text is where wrong text survives — so a
  new page fails the contract until someone writes the question that should find it.
- Every starter chip the UI ships is a pinned question, so a new chip fails the contract until its
  answer is pinned.
- Every question that can only be answered from live data names an approved tool that exists, is
  offered on the staff surface, and is still gated by the permission written next to it.
- Every FAQ resolves to its own guide in both languages, and every FAQ alias resolves to its own
  FAQ — an alias that answers a different question is worse than no alias.
- Every limit group reaches a guide it constrains, in both languages, and carries the same number
  of rules in Thai and English — a rule that exists in one language is a rule half the staff never
  sees.
- The Manual imports the FAQ and limit catalogs and declares neither array itself, so the page and
  the assistant cannot drift apart.
