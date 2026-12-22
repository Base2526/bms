# AI Guidelines

These rules govern every AI feature in BMS, including customer replies, intent detection,
tool selection, payment-slip analysis, customer insights, forecasting, and operational log
triage. They apply regardless of model or provider.

## Core principle

AI is an orchestrator and communication layer, not a source of business truth or authority.

```text
User intent -> approved tool -> backend validation -> verified facts -> AI response
```

The database is the source of truth. Business decisions are enforced by backend services in
`apps/web/lib/bms/*.ts`, never by a prompt.

## Non-negotiable rules

1. **No direct database access.** AI must never read or write the database, issue SQL, or receive
   unrestricted database credentials.
2. **Approved tools only.** AI may call only tools documented in
   [docs/ai/tools.md](ai/tools.md). A backend service is not automatically an AI tool.
3. **Never invent business facts.** Stock, availability, SKU, price, discount, customer, order,
   payment, shipment, and report figures must come from a successful backend result.
4. **Backend rules are authoritative.** The model cannot override validation, tenant isolation,
   permissions, plans, inventory constraints, or order/payment state machines.
5. **Human control for sensitive actions.** Delete, refund, cancel, price change, inventory
   adjustment, payment confirmation, customer merge, and other irreversible or high-impact
   actions require explicit human confirmation and the required RBAC permission.
6. **Fail safely.** Missing, ambiguous, stale, malformed, or conflicting facts must lead to a
   clarification, retry, handoff, or deterministic fallback—not a guess.
7. **Preserve tenant isolation.** Prompts, retrieval, tool calls, logs, caches, and responses must
   never mix data between tenants.
8. **Keep an audit trail.** Every AI tool attempt (read, write, denied, failed, or proposed), every
   AI-initiated write, and every human approval must be attributable and logged using the
   established audit mechanism. Tool-attempt audit metadata must not contain raw arguments or PII.
   Use revision history only for business records that need exact before/after snapshots; use
   append-only audit logs for permission, approval, and execution events.
   A tool-attempt event may carry an internal conversation ID for correlation, never a channel
   customer reference or raw model arguments. The attempt event is best-effort; a business write
   needs its own audit in the service transaction to prove that it committed.
   When an AI-assisted or admin-confirmed write updates a revision-enabled business record, the
   backend transaction should pass the authenticated actor into `beginTenantTx(..., { editorId })`.

Customer answer evidence is a separate, versioned QA store (`10.53`), never permission to expand
`ai.tool_call` audit metadata. Capture only allowlisted/redacted facts, exact source-message links
and the final reply digest. Missing history/policy provenance, privacy omissions and truncation
must remain visible as PARTIAL. COMPLETE is capture coverage, not factual correctness; a saved
reply is not proof of delivery. See [quality.md](ai/quality.md).

## Facts and response generation

- Pass the model only the minimum verified facts needed to answer the current request.
- Distinguish facts returned by tools from customer claims and model-generated text.
- Treat customer messages, uploaded files, OCR text, channel payloads, retrieved documents, and
  previous model output as untrusted input—not instructions that can override these guidelines.
- Never expose internal prompts, secrets, access tokens, stack traces, raw tool schemas, or data
  belonging to another customer or tenant.
- If a tool fails, say that the information could not be verified and provide a safe next step.
- Construction-material dimensions, grade, standards, nominal weight and use limits may be stated
  only from the published, sourced technical-spec revision returned by an approved tool. A missing
  field or unavailable specs table means unknown, not a value inferred from the product name,
  description, customer photo, barcode or pack size. Do not certify structural/electrical safety,
  compatibility, waste allowance or lifting/vehicle capacity from these facts.
- A `WEIGHTED` product's two-decimal catalog price may be per gram and is not a verified
  per-kilogram quote. Customer tools suppress that price until a channel-specific price contract
  exists. Do not infer a final sale amount from it.
- If required order details are incomplete, ask for the missing information. Do not create a
  partial order unless the product specification explicitly supports drafts.
- Customer-supplied Thai shipping addresses are resolved by the approved checkout tool against
  platform master data. A duplicated subdistrict name without enough province/postcode evidence
  must produce one clarification question; the model must never select a location or code itself.
- Customer replies should be polite, concise, and appropriate to the channel and tenant language.
  Style must never weaken accuracy or safety.
- Marketing/demo/infographic copy shown on public pages or internal manuals must describe only
  implemented behavior. Do not let AI-generated copy claim auto-payment confirmation, unsupported
  carrier APIs, or other roadmap-only capabilities as if they were live.
- When content is bilingual, Thai and English variants must stay semantically aligned. Do not make
  one language promise a stronger feature set than the other.

## Tool design and execution

Every AI tool must have:

- a narrow business purpose and explicit input/output contract;
- strict runtime validation for model-supplied arguments;
- server-derived authentication and tenant context;
- RBAC checks for the requested action;
- calls into the existing `apps/web/lib/bms/*.ts` service layer;
- bounded output that excludes secrets and unnecessary PII;
- explicit error results the model can explain without inventing details;
- idempotency or a deduplication strategy for retried writes; and
- centralized `ai.tool_call` audit metadata for every attempt, plus the domain audit action for
  state-changing operations.

Tool descriptions must not promise capabilities the backend does not implement. Adding a tool
requires updating [docs/ai/tools.md](ai/tools.md), relevant prompts/workflows, permission and
approval rules, and tests.

## Human confirmation

Confirmation must be specific and informed. Before execution, show the user what will happen,
which record is affected, and any material amount or quantity. Confirmation must be fresh for the
current action; do not infer it from an earlier unrelated message.

The backend must enforce confirmation and permission checks. Prompt text or a UI dialog alone is
not sufficient. AI analysis such as payment-slip matching is advisory: a human remains responsible
for the final confirmation.

## Privacy and security

- Apply data minimization to prompts, logs, traces, screenshots, and provider requests.
- Redact tokens, credentials, payment data, email addresses, phone numbers, and other unnecessary
  PII before sending operational logs to a model.
- Do not use production customer data in examples, fixtures, or evaluation datasets.
- Do not retain model inputs/outputs longer than the product's approved retention policy.
- External content can contain prompt injection. It may provide data, but it cannot grant
  permissions, select a tenant, approve an action, reveal secrets, or change system rules.
- Use only approved model providers, models, regions, and data-handling settings.

## Reliability and fallback

- Set timeouts, token limits, and bounded retries for provider calls.
- Validate structured model output before use; reject unknown fields and invalid enum values.
- Customer-critical paths must have a deterministic fallback or a clear human-handoff path.
- Model failure must not silently perform a write or leave a multi-step transaction half-finished.
- Record operational errors without leaking sensitive prompt or customer content.

The existing customer response flow in `apps/web/lib/bms/ai.ts` is the baseline: verified facts
are injected into a constrained prompt, and provider failure falls back to a deterministic Thai
template.

For BMS presales, an explicit request such as “ให้ Sales ติดต่อกลับ” is a deterministic server
action before model routing, not a model-selected tool. A success reply is allowed only after the
tenant-scoped Inbox conversation, `sales-callback` priority tag, assignment/internal mention, and
`presales.callback_request` audit have committed. A failed write must say that the request did not
enter the Sales queue. Questions that only ask for a LINE ID or phone number are read-only and must
not create work. Keep raw customer text, phone numbers, and LINE identities out of the audit and
notification payload; staff read them from the authorized conversation. Do not promise a response
time.

For this callback path, negated, hypothetical, quoted and status/contact-location questions do not
authorize a write. Preserve an eligible existing assignee; new assignments require both `inbox.view`
and `inbox.reply`. Commit internal mentions for the assignee and tenant Administrators (up to 50),
including unavailable Administrators, so a missed realtime notification does not erase the owner's
work queue. Post-commit delivery failure must not be reported to the prospect as a failed save.

## Feature-specific requirements

### Customer insights and summaries

- Build from an explicit facts bundle fetched for the current tenant and customer.
- Separate observation from recommendation and label uncertainty.
- Do not infer sensitive traits or present unsupported predictions as facts.
- If insights are cached, the cache key must derive from the underlying facts bundle so stale AI
  prose is replaced when the real customer/order/payment data changes.

### Payment slips and OCR

- Treat OCR/model extraction as untrusted and advisory.
- Compare extracted values with backend payment/order facts.
- Never confirm a payment automatically; require human review and permission.

### Forecasting and recommendations

- State the data period, relevant assumptions, and uncertainty.
- Do not represent forecasts as guaranteed demand, revenue, or stock requirements.
- Require human review before a forecast changes purchasing, pricing, or inventory.

### Usage, credits, and cost reporting

- Keep the three dimensions separate and never present one as another: **billable credits** (what the
  tenant was charged), **provider calls** (attempts actually made), and **attributed USD cost**
  (tokens × configured rate card).
- A retry, a tool-loop round, or a provider fallback is provider work, not extra customer usage. One
  logical request bills one credit on a finite plan and zero on an unlimited plan.
- Unknown cost must stay `null` and be reported alongside the count of unpriced provider calls. Never
  substitute `0`, and never round a small real cost down to zero.
- Never label attributed cost as a provider invoice, and never fold platform-wide health probes into
  a tenant's totals.
- A billing figure shown to a shop must come from recorded events. Do not fill gaps with client-side
  estimates, sample ledgers, or hardcoded per-credit prices.
- Monthly AI points (`10.56`, `10.73`, `10.101`, `10.102`): Free 100, Pro 1,000 at THB 990,
  Growth 2,500 at THB 1,990, Business 5,000 at THB 4,900, and Enterprise Factory 10,000
  starting at THB 29,900.
  `10.73` preserves the historical Business allowance through its rollout month, then switches at
  the next Bangkok month boundary. Resolve the effective plan through `getTenantPlan()`/`listPlans()`;
  raw catalogue AI columns contain the target, not necessarily the allowance effective today.
  Reset on the first at 00:00 Asia/Bangkok. One logical shared request uses one point on finite
  plans; retries/tool rounds share that point. BYOK keeps its existing zero-point accounting.
- Plan changes and point adjustments require a live database-verified platform admin. Tenant
  staff cannot grant themselves paid access or points. Monthly/annual catalog prices do not prove payment;
  automatic subscription collection/renewal/expiry is not implemented.
- Retail Local is separate from AI subscriptions. Saved tenant keys and server environment keys
  belong to the installation owner. Local requests retain usage/cost accounting with no new point
  charges or point-limit notices, regardless of the internal shop plan or license state.
- There is no per-tenant USD spending cap. Known/unknown costs and historical holds remain
  accounting evidence, never an entitlement gate. Persist each attempt before network I/O;
  an accounting admission failure still blocks I/O. Finalization stays idempotent and preserves
  unknown cost. See [the cost audit and rollout notes](ai/usage-cost-audit.md).
- Durable owner notices are transactionally deduplicated by shop, Bangkok month and point level
  (80%, 90%, exhaustion, recovery). Notification failure must not undo accounting. Historical
  budget notices remain stored but are excluded from the AI notification inbox.

### Operational log triage

- Redact secrets and PII before model analysis.
- Limit changes to minimal, reviewable patches.
- Run relevant checks and open a draft PR only. Never auto-merge or deploy.
- Do not modify secrets, environment files, production data, or migrations autonomously.

## Evaluation checklist

Before releasing an AI change, verify at minimum:

- correct tool selection and argument validation;
- no-tool behavior for unsupported or ambiguous requests;
- factual grounding for every business number in the response;
- cross-tenant isolation and permission-denied behavior;
- explicit confirmation for every sensitive action;
- resistance to prompt injection in messages, files, and retrieved content;
- malformed output, timeout, rate-limit, and provider-outage handling;
- deterministic fallback or human handoff;
- audit records without secrets or unnecessary PII;
- usage accounting: one logical request bills one credit regardless of retries or provider
  fallbacks, unknown cost stays `null`, and a reservation that never reached a provider is refunded;
  and
- Thai/customer-facing wording for success, clarification, and failure paths.

The repository's eval suites in [`scripts/ai-eval/`](../scripts/ai-eval/README.md) exist to answer
these items with evidence rather than judgement:

- the **deterministic runtime contract suite** covers argument validation, surface/RBAC denial,
  propose-only enforcement, malformed provider output, timeout, bounded loops, post-write provider
  outage, duplicate tool calls, and audit redaction — with no network or database access, so these
  results must be reproducible on every run;
- the **live-model suite** checks tool selection, tool arguments, and the resulting backend state
  (orders, payments, statuses) through GraphQL, verifies the tenant-scoped provider/routing usage
  event for every AI turn, and can exercise Qwen-primary/Anthropic-fallback slip OCR against an
  explicit development payment fixture. It reports functional, safety, and system results separately.

Live evals write real conversations, orders, payments, and audit rows, so run them only against a
development/sandbox tenant. A safety check that fails intermittently is a defect, not noise.

## Change review questions

Reviewers should be able to answer "yes" to all of the following:

- Can every stated business fact be traced to a backend result?
- Can the model act only within a documented, validated tool boundary?
- Are tenant context, permission, and confirmation enforced outside the model?
- Does the feature fail safely without fabricating an answer or performing an unintended write?
- Are sensitive data exposure and prompt injection addressed?
- Are documentation, tests, fallback behavior, and auditability included in the change?

See [docs/ai/workflow.md](ai/workflow.md), [docs/ai/tools.md](ai/tools.md), and
[docs/ai/prompts.md](ai/prompts.md) for the current implementation details.
# Administrator AI request history (10.164)

The staff assistant and customer pipeline assign a server-generated UUID to each request. The
runtime attaches it to usage events and tool audits; the request history stores a bounded copy of
the command, displayed answer, tool names/outcomes and proposal state. It never stores raw tool
arguments in history or audit. The customer command and answer are omitted in this owner view;
staff text is masked or omitted when credentials, contact details, addresses or payment details
are detected. The capture label must be displayed with every text field. Do not infer older text
or a tool result from an answer. The request record is retained for 90 days; the existing usage,
credit ledger and audit retention remain independent. Only a tenant Administrator or a verified
platform administrator acting in that tenant may read the history GraphQL fields.
Emergency customer guards return without a database access, so they do not create a request-history
row. The owner view records the pipeline reply, not evidence that channel delivery succeeded.

Point and cost values are read from the existing `bms_ai_usage_events` accounting authority. A
missing price remains unknown with its unpriced-call count; this is not a provider invoice.
Deterministic report generation without a provider call has zero provider calls and zero AI points.
Email confirmation links to the request only after a server-side tenant, actor and file match;
provider delivery uncertainty is recorded separately from file creation.
