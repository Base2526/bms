# Restaurant opening and café planning

This page documents the visible topics in the linked restaurant/café guide advertisement: opening
planning, menu cost and pricing, marketing and brand, standard recipes and SOPs, cost/error control,
cash flow, and Excel/opening forms. The source does not show the contents of its advertised “65
topics”; BMS does not claim coverage of those unseen topics.

## Opening plans and scenarios

`/admin/restaurant-planning` saves a tenant plan and optional branch, named scenarios, and append-only
versions. Each save previews the server projection and asks the operator to confirm it. The server
checks `product.edit` + `report.view`, the active branch, the current shop currency, tenant RLS,
request idempotency, and expected version. Scenario versions retain the normalized assumptions and
projection used at that save, so an operator can compare scenarios and inspect prior versions.

Inputs include available opening investment, working-capital target, average ticket, transactions
per open day, monthly open days, growth and variable-cost assumptions, one-time and recurring costs,
other dated cash flows, and the source for assumptions. Money inputs use decimal strings and exact
minor-unit arithmetic. A missing value is `Unknown`; zero is accepted only when the operator enters
zero. Unreviewed cost categories keep related cash projections unknown. The calculated runway is
limited to the saved projection horizon and working-capital target.

The projection is a plan sidecar. It does not write to orders, inventory, payments, expenses, tax,
ledger or actual profit reports. It does not infer an investment amount or sales forecast from past
orders. A user can compare an estimate with actual reports separately from this page.

## Menu cost and price

The planner links to Stock models, where the existing versioned recipe/BOM, pinned subrecipes, output
yield, wastage and recipe-cost services remain authoritative. Recipe cost inputs cover recorded
ingredient costs and explicit recipe labor/energy assumptions. Missing costs remain unknown. The
existing server-side Price Plan calculates tax basis, GP fee basis, contribution, break-even units,
target units and target-margin price from the current recipe cost and user-entered assumptions. It
does not change selling prices. The actual menu analysis/report remains separate and uses recorded
sales and historical cost evidence when available; incomplete actual evidence remains unknown.

From a calculated recipe Price Plan, “Download BMS calculation workbook” asks the server to calculate
the same recipe plan again and exports the recipe version/time, cost basis, scenario inputs and
results. It uses the existing `getRecipeCostEstimate()` and `calculatePricePlan()` services. The
workbook's blank menu calculator sheet is an input template; the BMS results sheet is the
server-calculated result. It is not a sales mix or whole-shop forecast.

## Campaigns and store brand

The existing retention campaign screen uses CRM customer identity, current RFM segments, optional
loyalty membership-tier filters, and references to existing coupons and product promotions. Saving
the campaign stores planning metadata and references; it does not issue coupons, edit a promotion,
post campaign budget as expense, or call a new marketing provider. Tier eligibility is checked again
when the campaign is approved and before a LINE provider call. Coupon and product-promotion
references are checked as active in the tenant; before a send they must still be effective. A human
must include any code in the exact message that gets reviewed.

The planned budget, schedule, and channels are not performance results. Only the existing LINE
delivery flow can send, and only when `LINE` is one of the planned channels, with verified marketing
consent, explicit staff approval, and an individual or batch confirmation. `IN_STORE` and
`PUBLIC_STOREFRONT` are planning labels; no channel API is called for them. Existing cohort outcomes
report observed records and do not prove that a campaign caused additional sales.

The shared store profile has a customer-visible storefront color alongside the existing name,
description and logo settings. It applies to the public shop's primary controls. No change is made to
payment or POS authority.

## Recipe SOP and operating evidence

Recipe definitions already support versioned SOP text and pinned subrecipes. The Operations screen
provides the existing checklist, corrective action, training and acknowledgement flows. The planner
links to these existing workflows instead of creating a parallel SOP ledger. SOP text, acknowledgement,
training and evaluation remain distinct evidence. None of these records certifies food safety or
employee competence.

## Workbook and opening form

The tenant/branch-checked XLSX export contains bilingual opening-plan inputs, the exact server cash
projection, a blank menu-cost/price input worksheet, BMS server-calculated menu results when exported
from the Price Plan, and an opening form with fields for evidence, owner and review status. It includes
no customer PII or secrets. Export requires `report.view` and `product.view`; weighted-average recipe
cost reads also enforce the existing branch valuation permission.

## Deployment and limits

Migration `10.173__bms_restaurant_launch_planning.sql` creates the tenant launch-plan/version/request
tables with FORCE RLS and a fail-closed tenant policy, adds storefront color, and adds campaign
planning/reference columns. Apply the migration before deploying the matching Web code. The source
implementation and contract suites are not evidence that a production database has applied this
migration. No external marketing integrations are included.
