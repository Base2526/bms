# AI Pharmacy Intake Assistant

AI takes a structured intake from a pharmacy customer (symptoms, allergies, current
medications, red flags) and hands a summary to a **licensed pharmacist**, who makes and
types the actual clinical decision. AI **never** diagnoses, creates a drug order, or
approves anything, and never sends a drug-related message to the customer directly —
every safety-critical decision (red flags, missing fields, state transitions, who may
approve) is enforced by deterministic server-side code, never by the LLM's own judgment.

**One deliberate, tightly-scoped exception** (added after the base module, at the user's
explicit request — see § AI medication suggestions below): AI may suggest specific drug/
strength/dosage candidates, but *only* as a pharmacist-only draft the pharmacist must
review, edit, and explicitly choose to use — this never reaches the customer on its own
and never bypasses the approve gate below.

This clinical boundary does not prohibit factual catalog reads. Customer label facts are distinct
from clinical advice and from the **not-yet-implemented** pharmacist-approved publication workflow
for quoting indications, usage, warnings or storage instructions (including household remedies).

## Status

Clinical evidence uploads through the POS and pharmacist queue are bounded to 11 MiB per multipart
request before parsing; the POS text-only JSON path is bounded to 64 KiB. This limits memory use
even for chunked requests with absent or forged `Content-Length`, while the existing 10 MiB file
limit and private-file authorization remain in force.

Code + `tsc`/lint pass. **Not yet verified against a live Postgres or a live AI provider**
on this machine (no docker/DB running while this module was built) — see "Before relying on
this in production" below before treating any of it as verified end-to-end.

## Non-clinical customer assistance (`10.44`)

Apply `10.44__bms_pharmacy_customer_label_facts.sql` before this app version. Products may carry
bounded `medicine_label` JSON (active ingredients, labelled strength, dosage form), edited in the
pharmacy product form. Omitted input preserves the label; missing fields mean unknown. This never
changes product sale policy, creates an approval, or establishes suitability/equivalence.

Customer tools are pharmacy-only: `get_pharmacy_product_facts` requires an exact visible SKU and,
for an optional unallocated expiry snapshot, both branch and variant. Pack counts come from the
catalog; expiry does not promise the lot eventually dispensed. `get_pharmacy_service_status`
exposes branch names/IDs and a boolean shift stamp, never staff identities. A pharmacist recorded
on an open shift may have authorised an earlier sale: current presence, consultation hours and
reply ETA are **unknown**, even when the stamp exists. `get_pharmacy_case_status` reads only the
server-established channel identity's recent short references/status/expiry, with no complaint,
patient fields or clinical decision text. Expiry is not a response SLA; pharmacist re-evaluation
remains required rather than extending an approval automatically.

Explicit medication-advice questions return a fixed pharmacist handoff before catalog/order or
model paths (also during an active intake). Emergencies retain priority; symptom-only questions
may enter an approved intake, but otherwise get the same non-clinical handoff. A refusal does not
claim that a case or staff notification was created. These guards do not activate any feature flag
or approve any seeded protocol; the wording matcher is conservative, not proof of understanding
every possible clinical phrasing. The model prompt separately prohibits clinical advice.

Routing recheck (2026-10-07): every clinical example in the guidance corpus must reach an entry
guard, not merely classify correctly after entry. Follow-ups about adverse effects, missed pills,
non-improvement, prescribed-drug comparisons and pet suitability also bypass commerce. Safety
matching removes invisible formatting, normalizes Thai digits and tolerates Thai word spacing;
the original message, SKU input and evidence remain unchanged. Clinical/emergency wording wins
over a case/status/presence question in the same message. Bare pregnancy/chronic-condition
disclosures may still answer an active approved intake; without intake they get a handoff.
Restricted-product names, pregnancy tests, child products and blood-pressure devices do not by
themselves authorize clinical advice or bypass the existing SKU sale policy. Tests invoke the
actual pipeline, active-intake handler and Lab with fake dependencies, not a live provider/DB.

The follow-up recheck also guards short suitability/safety questions, stopping/restarting medicine,
dose confirmations and alcohol co-use, including mixed case-status messages. Reports of taking the
wrong medicine or struggling to breathe use the existing fixed emergency copy. These are routing
matches, not diagnoses or a claim of complete triage. Shop profile loads independently of optional
history/identity/protocol discovery: failure of those reads cannot erase the pharmacy archetype.
If the profile itself cannot be read, the pipeline returns a fixed unavailable reply before any
model/catalog/order path; the earlier emergency fast path remains independent of the profile.

Recheck of the [58 customer questions](../../../../../scripts/ai-eval/README.md#รายการร้านยา-58-ข้อ--ผล-recheck-2026-10-07)
distinguishes implemented reads from partial answers, missing data and human-only tasks. Product
facts now expose `approvedPolicy` only for `APPROVED` rows; `approvedUsageQuotationAvailable:false`
explicitly prevents confusing sale-policy review with approval to publish clinical label text.
Neither emergency contraception nor sleeping/weight-loss medicines are classified from a common
name: exact SKU + pharmacist-approved policy remain authoritative. The case-status tool accepts an
optional short reference/UUID **within** the existing tenant/channel/customer identity filter;
unknown references return no case and ambiguous short references require staff clarification.

`emergency.ts` shares fixed Thai/English routing copy for overdose, accidental ingestion, severe
allergy terms and self-harm wording across pipeline, active intake and Lab. It names Thailand's
1669 for immediate danger and 1323 for mental-health support without substituting it for emergency
care; outside Thailand it points to local services. Lab checks emergency wording before protocol
database discovery. No model, protocol approval, sale or invented staff-notification claim is used
to compose the reply. Raw-message matching is conservative, not diagnosis or complete triage; have
a licensed clinician review the wording/test matrix before production. Contact sources are in the
eval README and `emergency.ts`. Existing active-case persistence remains best-effort.

## Config (env)

### Emergency contacts and nearby shop facilities (`10.46`)

All store types inspect raw emergency text before context/profile/identity reads. `emergency.ts`
separates MEDICAL / POISONING / SELF_HARM and composes static Thai/English copy without imports.
1669/immediate emergency care is always the first line. Poisoning adds Ramathibodi Poison Center
1367; self-harm retains supportive language and 1323; English adds Tourist Police 1155 last.
Official contact sources were checked on 2026-10-07:
[Ramathibodi](https://www.rama.mahidol.ac.th/poisoncenter/sites/default/files/public/pdf/books/Antidote_book4.pdf)
and [Tourist Police](https://www.touristpolice.go.th/contact-us). Since `10.80`, the reply can read
the four values from `bms_master_emergency_numbers`; the same values remain fixed in dependency-free
`emergency.ts` as the mandatory database-failure fallback. This is never a runtime web request.
Wording is still **not clinically reviewed**, and matching is not complete triage.

Settings → store tab maintains public emergency departments near the **shop**, not the customer.
Only the shop Administrator (or a verified platform admin) can add, edit or deactivate them
(since 2026-11-24; before that any admin-scope login could).
Only active 24h entries supplement the reply (max 3, sort order then distance). An unknown chat
branch uses all-branch rows only; no customer location is requested or stored. SQL work runs with
tenant RLS, a 400 ms statement timeout and a 500 ms wall-clock response budget including pool wait.
Missing table/error/timeout returns `pharmacyEmergencyReply(message)` exactly. This canonical copy
changes from pre-10.46 to meet the new first-line/contact requirements; “unchanged fallback” means
the same new standard copy with or without optional directory availability, not the old wording.
Late read completion is discarded and the client released; existing-case persistence runs
best-effort without blocking urgent instructions. A process exit can still lose that evidence.

`10.46` is optional for customer replies but required to manage the directory. No feature flag,
protocol approval or sale policy changes. Pure tests: `emergency-facilities-contract`; DB tests:
`emergency-facilities-db-contract` (not yet run). The Lab retains the standard directory-free copy.

| Var | Default | Meaning |
| --- | --- | --- |
| `PHARMACY_INTAKE_ENABLED` | `false` | Intake switch (pipeline intake branch, clinical GraphQL resolvers, cron). Emergency/clinical refusal guards, product sale policy and non-clinical customer reads remain active independently. |
| `PHARMACY_AI_ENABLED` | `false` | Whether the AI (extraction/next-question/summary) may run at all. `false` forces every turn straight to manual pharmacist review — no guessing. |
| `PHARMACY_PROTOCOLS_ENABLED` | *(empty)* | Comma list of `protocol_key`s allowed to run, e.g. `headache,cough,diarrhea`. A protocol also needs its own DB `enabled=true` — **both** gates must agree. |
| `PHARMACY_AI_PROVIDER` | *(unset → shared routing)* | Force `anthropic` or `deepseek` for pharmacy calls specifically. |
| `PHARMACY_AI_MODEL` | *(unset)* | Model override when `PHARMACY_AI_PROVIDER` is set. |
| `PHARMACY_ASSESSMENT_TTL_MINUTES` | `60` | Case expiry window; extended on every re-engagement loop. |

Pharmacy AI **always uses the platform shared key — never a tenant's own BYOK key**
(`lib/bms/pharmacy/ai.ts`'s `resolvePharmacyAiCredentials()` deliberately skips the BYOK
branch that `lib/bms/ai.ts`'s `resolveAiCredentials()` tries first for every other module).
This is a deliberate deviation, decided with the user: platform ops controls model/prompt
quality for this feature end-to-end, not each shop's own key. It still consumes the
tenant's monthly AI quota like any other shared-key call.
Shared AI uses monthly plan points (`10.56`, `10.73`), resetting at 00:00 Asia/Bangkok on the first:
Free 100, Pro 1,000, Growth 2,500, Business 5,000 after the scheduled transition. Business retains its old
allowance until the first Bangkok month boundary after `10.73`; the shared plan service resolves
that date for accounting. There is no per-shop USD cap. Each retry still records
its attempt before I/O without charging a second point; accounting failure uses the existing
pharmacist handoff. This never relaxes clinical validation or grants a sale approval.

## Migrations (apply in order)

- `7.57__bms_pharmacy_rbac.sql` — new `Pharmacist` role, `users.is_licensed_pharmacist` +
  `pharmacist_license_no`, the 8 `pharmacy.*` permissions seeded to `Pharmacist` (all) and
  `Manager` (read/assign/protocol.manage/audit.read only — never
  review/approve/reject/request_more_information).
- `7.58__bms_pharmacy_protocols.sql` — protocol registry table + 3 MVP protocols
  (headache/cough/diarrhea) seeded **DRAFT, disabled, `clinically_approved=false`**.
- `7.59__bms_pharmacy_assessments.sql` — the core case entity.
- `7.60__bms_pharmacy_events.sql` — append-only clinical event trail
  (`bms_pharmacy_assessment_events`), in addition to `bms_audit_log`.
- `7.61__bms_conversations_pharmacy_intake.sql` — `bms_conversations.pharmacy_intake_case_id`.
- `7.62__bms_pharmacy_medication_suggestions.sql` — `bms_pharmacy_assessments.medication_suggestions`
  (pharmacist-only AI drug/dosage draft — see § AI medication suggestions).
- `7.64__bms_pharmacist_license_check.sql` — tenant-scoped `SECURITY DEFINER` boolean check used
  by clinical decisions, avoiding a broad `SELECT` grant on the `users` table.
- `7.71__bms_pharmacy_product_policy.sql` — SKU-level product type/regulatory/sale policy. Every
  row starts as Draft and requires licensed-pharmacist review; pharmacy order creation fails closed
  when an SKU has no approved policy.
- `7.72__bms_pharmacy_regulatory_classification.sql` — closed-set regulatory framework/class plus
  evidence source/reference; the admin workflow no longer accepts an arbitrary class string. Existing
  approved policies return to Draft once so a licensed pharmacist can verify the new evidence fields.
- `7.73__bms_pharmacy_product_framework_consistency.sql` — DB-level product-type/framework consistency;
  contradictory legacy rows fail closed to `UNKNOWN`/`DRAFT`.
- `7.83__bms_pharmacy_seed_protocol_safety_fields.sql` — repairs untouched MVP Drafts by declaring
  every safety/red-flag question referenced by their rules. This lets stores converted to the
  Pharmacy archetype submit the samples for review without weakening field-reference validation.
- `10.82__bms_master_drugs.sql` — optional global drug-policy suggestions plus tenant snapshots.
  The only seed is an inactive shape example; no real drug content ships without a named licensed
  pharmacist owning and reviewing the dataset.
- `10.111__bms_pharmacist_license_admin_write.sql` — narrow tenant-bound Administrator helper
  for recording/revoking a pharmacist licence fact. Apply before using the new licence form;
  it grants `bms_app` EXECUTE, never general UPDATE access to licence columns.

## Permissions

`pharmacy.assessment.read` / `.assign` / `.request_more_information` / `.review` /
`.approve` / `.reject`, `pharmacy.protocol.manage`, `pharmacy.audit.read`.

**`.approve`/`.reject`/`.review`'s permission check is not the whole story.** Every clinical
decision (`approveAssessment`/`rejectAssessment`/`referToDoctor` in `assessments.ts`) *also*
checks `users.is_licensed_pharmacist` unconditionally, with **no `Administrator` super-role
shortcut** — `loadPermissions()` in `lib/bms/permissions.ts` gives `Administrator` every
`BMS_PERMISSIONS` string automatically, and that bypass must never extend to "is this
person actually a licensed pharmacist," which is a fact about the human, not a
role/permission. A tenant's own `Administrator` account **cannot approve a case** unless
someone has separately set `is_licensed_pharmacist = true` on that user row.

## State machine

```
DRAFT → COLLECTING_INFORMATION → PENDING_CONFIRMATION → WAITING_FOR_PHARMACIST → PHARMACIST_REVIEWING
                    ↑                        ↑                    │
                    └── NEED_MORE_INFORMATION ┘         ┌──────────┼──────────┬─────────────────┐
                                                          ▼          ▼          ▼                 ▼
                                                     APPROVED   REJECTED  REFER_TO_DOCTOR   (any open state)
                                                          │          │          │            EMERGENCY_REFERRAL
                                                          └──────────┴──────────┴──────────────────┘
                                                                              ▼
                                                                           CLOSED
```

Only `PHARMACIST_REVIEWING` can reach `APPROVED`/`REJECTED`/`REFER_TO_DOCTOR` — a case can
never be one-hop approved straight out of intake. `EMERGENCY_REFERRAL` is reachable from
every open state because a red flag can appear mid-intake and must short-circuit
immediately. See `lib/bms/pharmacy/stateMachine.ts` for the full matrix and
`lib/bms/pharmacy/assessments.ts` for the guarded `UPDATE ... WHERE status = ANY($from)`
writes (same style as `lib/bms/orders.ts`/`lib/bms/payments.ts` — no generic FSM engine
exists in this codebase, and this module doesn't invent one either).

**Mechanical guarantee that AI can never approve**: `approveAssessment()` in
`assessments.ts` is the *only* function in the codebase that writes `status = 'APPROVED'`
(grep for the literal string across `lib/bms/pharmacy/**` and `graphql/**` to verify). No
function reachable from the AI/rule-engine layer (`lib/bms/pharmacy/intake.ts`) ever
includes `status` in a `SET` clause.

## Workflow

1. Customer says something matching a symptom keyword → deterministic entry, not AI-decided.
   Medicine-shaped but unclear wording is first clarified as named-product purchase vs symptom
   assessment. Pack count/container text alone never makes a generic symptom medicine a named
   product. A named-product purchase exits to commerce; it is not a clinical protocol.
   A direct request to speak with a pharmacist enters the existing assessment queue when an intake
   is active; without an active assessment it creates an internal Inbox handoff note and notifies
   available licensed pharmacists plus the assigned staff member, without creating synthetic health data.
   In Pharmacy Intake Lab, an approved `DIRECT_SALE` SKU is added to a session cart using the
   live catalog price. The customer can add multiple SKUs, change the latest item's quantity,
   remove an item, review line totals and the cart total, then confirm the cart once. Confirmation
   re-reads every SKU's current price/stock and Product Policy before creating a real test-channel
   order through the same `createOrder()` service used elsewhere; it does not create a pharmacy
   assessment queue row for this direct-sale path.
   If backend Product Policy requires a short safety check or pharmacist approval after the customer
   confirms an exact SKU/size/quantity, the customer tool creates an idempotent product-review case
   in the same Pharmacy Queue and returns an eight-character tracking id.
   Production customer chat also preserves a structured multi-item draft across turns. Corrections
   by product name or line number update only that line; an incomplete or ambiguous line prevents a
   partial order. Named-product lines mixed with generic symptom-medicine wording are retained while
   the customer clarifies purchase-vs-assessment intent, and one named item never makes the generic
   clinical line bypass that clarification. Configured selling units are resolved from
   `bms_product_packs` again inside the order transaction; tablet/capsule counts used as strength or
   package descriptors are not assumed to be the requested quantity.
   If one named line matches several live catalog SKUs, production chat persists server-owned,
   line-scoped choice codes internally, while displaying one ambiguous line at a time with numbered
   options. A customer replies `1/2/3/4` to the latest menu; all remaining lines/quantities are kept.
   Legacy explicit `A1 B2` answers remain supported. The selected SKU, size, stock, and configured selling unit are checked
   again before the backend composes a fresh whole-basket confirmation. A word such as `ยืนยัน`
   attached to the choice reply confirms only the selection step; it cannot skip the subsequent
   itemised basket confirmation or create a partial order.
2. Disclaimer ("AI ≠ pharmacist") + consent prompt, both fixed backend copy.
   Consent, final summary, supported fixed-answer questions and approved-checkout replies have
   contextual numbered menus. Menu state stores a prompt hash, expiry and non-clinical option
   labels; intake selections also bind to the assessment/stage/question key. The backend checks
   that context again before accepting the answer. An expired menu cannot consent, submit a
   summary or purchase. Numeric age/severity/duration fields retain their ordinary meaning.
   Typed checkout confirmation must also match the current approved-case menu; a negative phrase
   containing the word "confirm" is not consent. The Lab binds menus to its session stage/question,
   pages long variant lists, and preserves the requested quantity across product/size selection.
   Lab menus remain presentation only, never clinical or purchase authorization.
3. Consent granted → AI (or a deterministic fallback if AI is off) asks one question at a
   time, chosen from the protocol's own field list — it can never invent a new question.
   For the same canonical customer and `SELF` relationship only, the intake can reuse the newest
   consented and customer-confirmed age (up to 365 days old), biological sex, allergies, and chronic
   diseases. Purchase history by itself is not health-memory consent. Current medications,
   pregnancy, breastfeeding, and dependent-patient data are always collected again. Reuse is
   disclosed without echoing health values early, audited with per-field source assessment ids, and
   every value is shown again in the final confirmation; the customer's latest non-blank correction
   always wins and a null/blank AI extraction cannot erase known data.
4. Every answer is run through the deterministic rule engine
   (`lib/bms/pharmacy/ruleEngine.ts`): red flag → `EMERGENCY_REFERRAL` immediately (stop
   asking); missing fields → ask the next one; conflicting answers → ask for clarification;
   complete → AI summarizes (never recommends) → customer confirms summary → `WAITING_FOR_PHARMACIST`.
   Emergency text is checked before expiry/database maintenance so the fixed emergency reply is
   still returned if persistence fails. Cancellation/restart closes the case from every open intake
   stage, including `DRAFT` and `PENDING_CONFIRMATION`, before unlinking it from the conversation.
5. A pharmacist claims the case (`WAITING_FOR_PHARMACIST → PHARMACIST_REVIEWING`), reviews
   raw conversation + AI summary + missing/conflicting fields + red flags, can request more
   info, edit, and finally Approve/Reject/Refer/Emergency-refer. On approve the pharmacist
   may also attach a tenant-catalog-backed checkout draft (SKU + size + qty); if the customer
   later replies `ยืนยันสั่งซื้อ` in that same conversation, the normal BMS order/checkout
   flow creates a real order and returns the usual checkout link.
6. On Approve, the customer receives **the pharmacist's own typed text, verbatim** —
   delivered as a `staff:<email>`-attributed message, never AI-authored, never paraphrased.
   Reject/Refer-to-doctor/Emergency-referral each deliver a fixed, safe, non-clinical-detail
   notice instead (the pharmacist's internal reason text is not customer-facing copy). All
   four are wired through `notifyCustomerOfDecision()` in `assessments.ts`, which fires
   right after the DB transaction commits — a delivery failure never undoes the decision.
   A pharmacist reviewing a case can also independently trigger **Emergency referral**
   (`bmsEscalateAssessmentToEmergency`) — this is a "become more conservative" action, not
   an authorization to dispense, so it's gated by `pharmacy.assessment.review` only, not the
   `is_licensed_pharmacist` check.
7. A pharmacist can also **edit the AI-drafted summary** before deciding
   (`bmsEditAssessmentSummary`) — tracked separately from AI-authored summaries
   (`pharmacist_edits` on the case record + a dedicated `assessment.summary_edited` event).
8. Every state transition and clinical event is logged to both `bms_audit_log` (actor/
   action/target, same convention as every other BMS module) and the pharmacy-specific
   `bms_pharmacy_assessment_events` (queryable previous/next state), via the single choke
   point `recordPharmacyEvent()`/`minimizeForAudit()` in `events.ts` — raw health data
   (`raw_messages`/`structured_answers`/`medical_info`/`complaint`/`ai_summary`) is never
   written into either log.

### Customer-facing intake and final-confirmation example

This example is explanatory copy, not a new protocol or prompt. The actual question set and final
fields come only from the active, clinically approved protocol. The assistant asks one question per
turn, discloses reuse without echoing health values early, and shows every reused and newly collected
value in the final confirmation.

> **Customer:** ปวดหัวเหมือนครั้งก่อนค่ะ<br>
> **AI:** ระบบพบข้อมูลสุขภาพที่คุณเคยยืนยันและอนุญาตให้จดจำไว้ จะนำมาใช้เพื่อลดการถามซ้ำนะคะ
> ผู้ที่จะใช้ยาคือคุณเองใช่ไหมคะ?<br>
> **Customer:** ใช่ค่ะ<br>
> **AI:** อาการครั้งนี้เริ่มมานานเท่าไรแล้วคะ?<br>
> **Customer:** ประมาณ 2 ชั่วโมง<br>
> **AI:** ระดับความปวดจาก 0-10 อยู่ที่ประมาณเท่าไรคะ?<br>
> **Customer:** ประมาณ 5<br>
> **AI:** ขณะนี้กำลังใช้ยาหรือเพิ่งรับประทานยาอะไรอยู่หรือไม่คะ?<br>
> **Customer:** ไม่มีค่ะ

An illustrative final confirmation may then show:

> **กรุณาตรวจสอบข้อมูลก่อนส่งให้เภสัชกร**<br>
> ผู้ใช้ยา: ลูกค้าเอง · อายุ: 35 ปี · เพศกำเนิด: หญิง<br>
> อาการหลัก: ปวดศีรษะ · เริ่มมีอาการ: ประมาณ 2 ชั่วโมง · ความรุนแรง: 5/10<br>
> อาการร่วม: ไม่มี · สัญญาณอันตรายที่รายงาน: ไม่พบ<br>
> ประวัติแพ้ยา: เพนิซิลลิน · โรคประจำตัว: ความดันโลหิตสูง<br>
> ยาที่กำลังใช้: ไม่มี · การตั้งครรภ์/ให้นมบุตร: ไม่ได้ตั้งครรภ์และไม่ได้ให้นมบุตร<br>
> ตอบ `ยืนยันข้อมูล`, `แก้ไขข้อมูล` หรือ `ยกเลิก`

All values above are fictional. Confirmation sends the case to the pharmacist queue; it never
approves or recommends medication. A customer correction replaces the reused value for this case.
If a red flag appears at any point, the deterministic emergency path interrupts this normal summary
flow immediately. Current channels deliver this as plain text; the example does not claim a custom
button widget. A client may render suggested actions, but the backend confirmation must still belong
to the current case.

## AI abstraction

```ts
interface PharmacyIntakeAI {
  extractStructuredData(input: IntakeAIInput): Promise<IntakeExtraction | null>;
  selectNextQuestion(input: NextQuestionInput): Promise<NextQuestionResult | null>;
  summarizeAssessment(input: SummaryInput): Promise<AssessmentSummary | null>;
  suggestMedications(input: MedicationSuggestionInput): Promise<MedicationSuggestionResult | null>;
}
```

`lib/bms/pharmacy/ai.ts`'s `AnthropicCompatiblePharmacyIntakeAI` is the only implementation,
reusing the existing provider-agnostic transport (`callAnthropicCompatibleMessages()` in
`lib/bms/aiProvider.ts` — the same function both Anthropic and DeepSeek already speak
through). AI output is validated with **hand-rolled validators** (no zod/ajv anywhere in
this codebase — matches `lib/bms/tools/types.ts`'s `reqString`/`enumVal`/`ToolArgError`
style exactly), retried up to `MAX_AI_VALIDATION_RETRIES` (2) times on failure, and returns
`null` on exhaustion — the caller (`intake.ts`) then treats it exactly like "AI unavailable"
and hands the case to a human; it never persists a partial/guessed answer.

`selectNextQuestion`'s validator checks the returned `questionKey` against the protocol's
own field keys — the model can pick *which* known question to ask, never invent one.
`summarizeAssessment`'s validator runs a denylist regex for drug-name/dosage-shaped text
(`\d+\s*mg` etc. + a short Thai/English OTC drug-name list) and treats a match as a
validation failure, never a passed-through recommendation.

A test seam (`__pharmacyAiTest`, mirroring `lib/bms/tools/runtime.ts`'s `__toolLoopTest`)
lets `scripts/ai-eval/pharmacy-intake-contract.test.mts` inject a fake provider/credential
resolver with zero network calls.

## AI medication suggestions (pharmacist-only — a deliberate scope expansion)

The rest of this module was built around "AI never recommends a drug." This one capability
is the explicit, narrow exception the user asked for, added after the base module — read
this section before touching it, the safety boundary is entirely procedural (there is no
technical wall stopping a future change from misusing `suggestMedications()`'s output; the
call sites listed below are what currently enforces the boundary):

- **Staff-initiated only, never automatic.** `suggestMedications()` is called from exactly
  one place: the `bmsGenerateMedicationSuggestions` GraphQL mutation
  (`graphql/bmsPharmacy.ts`), which a pharmacist triggers with an explicit button click on
  the case page. It is **never** called from `lib/bms/pharmacy/intake.ts`'s customer-facing
  turn handler — grep `suggestMedications(` to confirm there is exactly one call site.
- **Gated by `pharmacy.assessment.review` + `status === 'PHARMACIST_REVIEWING'`** — a case
  still being collected, or already decided, cannot generate suggestions.
- **Minimum medication-safety profile is mandatory.** Age, biological sex, allergies, and
  current medications must be known; female patients additionally require pregnancy and
  breastfeeding status. The GraphQL mutation rejects the request and lists missing fields
  instead of asking the model to guess.
- **Two independent safety layers before a pharmacist ever sees it**: (1) the model itself
  is prompted with the patient's allergies/current meds/pregnancy/breastfeeding/age and told
  to exclude anything contraindicated; (2) `filterMedicationSuggestionsAgainstAllergies()`
  (`ai.ts`) is a second, deterministic, non-AI check — a plain substring match against the
  patient's own reported allergy text — applied *after* AI validation, *before* anything is
  persisted. Excluded items are kept (tagged `excluded: true` + a reason), not silently
  dropped, so the pharmacist can see what AI proposed and why it got filtered.
- **Persisted to `bms_pharmacy_assessments.medication_suggestions`** for audit/traceability
  only — this column is denylisted in `events.ts`'s `minimizeForAudit()` (never copied into
  `bms_audit_log`/`bms_pharmacy_assessment_events` meta) and is **never read by
  `notifyCustomerOfDecision()`** or any customer-facing code path.
- **Never auto-applied.** The case page's "ใช้คำแนะนำนี้" (use this) button copies the
  suggestion's text into the *same editable* `pharmacistResponse` textarea the pharmacist
  already types their own advice into — it does not skip or shortcut the existing
  Approve/Reject/Refer flow, and the pharmacist can edit or delete it before Approve like
  any other text they typed themselves.
- **Catalog matching is factual but non-clinical.** Each AI draft is searched against the
  tenant's current active, in-stock catalog through `listSellableProducts()`. Bounded matches
  show SKU, price, and availability to the pharmacist, but are labelled as name matches only:
  the shop-transcribed ingredient/form/strength fields added in `10.44` are label facts only,
  not validated therapeutic-equivalence data.
- **Not available to Manager/Administrator via a role shortcut** — same
  `is_licensed_pharmacist` boundary as approve/reject/refer still applies at the point the
  *case* is actually approved; generating a suggestion doesn't itself authorize anything.

**What this does NOT change**: the customer-facing pipeline, `extractStructuredData()`,
`selectNextQuestion()`, and `summarizeAssessment()` are completely unaffected — the
drug-name/dosage denylist inside `summarizeAssessment()`'s validator is still active, so the
AI *summary* still can never contain a recommendation; only this one new, separately-gated
function can.

## AI-unavailable fallback

No credentials / quota exhausted / validation exhausted after retries / provider error →
the customer always sees one fixed Thai message (never AI-generated): *"ขออภัยค่ะ ระบบ
ผู้ช่วยไม่พร้อมใช้งานชั่วคราว ทางร้านได้บันทึกอาการที่แจ้งไว้แล้ว เภสัชกรจะติดต่อกลับโดยตรงค่ะ"*
The case is marked `needs_manual_intake = true` and sent to `WAITING_FOR_PHARMACIST` with
whatever partial structured answers exist — the pharmacist reads the raw conversation
directly. Every fallback is logged via `recordPharmacyEvent(action:"ai.fallback"|
"ai.validation_exhausted", ...)` **and** `reportBmsFailure({code:"pharmacy_ai.unavailable"|
"pharmacy_ai.validation_exhausted", ...})` (`lib/bms/failureAlert.ts`, reused as-is — no new
alerting pipe).

## Testing

Customer safety/read regressions: `node scripts/run-contract-tests.mjs pure pharmacy` from the
repo root. `scripts/ai-eval/pharmacy-customer-corpus.mjs` shares synthetic clinical refusal,
symptom, emergency, service and own-case questions between pure contracts and the live runner.
Pure tests use a fake database pool for service scoping/redaction: they do not prove SQL validity,
RLS or provider behavior. Run the live eval only against a disposable, migrated sandbox.

```bash
cd apps/web && npx tsx ../../scripts/ai-eval/pharmacy-intake-contract.test.mts
```

`node:test` + `node:assert/strict`, no network/DB — the only test framework used anywhere
in this repo. Covers: rule-engine red-flag/missing-field/conflict/completion logic
(including "unknown must never collapse to missing/false") for all 3 MVP protocols, the
full state-transition matrix, `minimizeForAudit()`'s health-data stripping, and the AI
validation/retry/manual-fallback seam (malformed JSON, unknown `questionKey`, drug-name
leak, no-credentials short-circuit, prompt-injection-shaped payloads being ignored because
the validators only ever read whitelisted keys).

**Explicitly NOT covered by this test file** (requires a live Postgres — run these as a
manual/integration pass before production, matching this codebase's own convention of
saying so rather than claiming an unverified pass):
- non-pharmacist / `Administrator`-bypass rejection on approve/reject/refer (needs a real
  `users.is_licensed_pharmacist` row)
- cross-tenant read/write blocked by RLS
- two concurrent `approveAssessment()` calls resolving to exactly one `APPROVED` + one
  `INVALID_STATE`
- approving an expired assessment being rejected without re-evaluation
- duplicate case creation for the same conversation being deduped
- a pharmacist edit producing an audit/event row end-to-end through the GraphQL layer

## Demo data

`POST /api/dev/fake/bms-pharmacy-assessments` (same `requirePlatformAdminSeeder()`/
`BMS_ALLOW_FAKE_SEED` gate as the other fake-seed routes) creates the 5 required
scenarios: normal-complete, incomplete, allergy-history, high-risk-group (pregnancy),
emergency-red-flag. Marked with `channel_id = 'FAKE-DEMO'`; `DELETE` on the same route
removes them. The route is available from `/admin/dev/fake`; provisioning the Pharmacy
scenario also creates these cases automatically, and the global Cleanup action removes
them before deleting their assigned fake pharmacist.

Migration 7.58 seeded the three sample protocols only for tenants that existed at migration
time. A newly provisioned pharmacy demo therefore copies the latest `headache`, `cough`, and
`diarrhea` templates from the system tenant. Copies always start as `DRAFT`, disabled, and not
clinically approved; fixture creation never bypasses pharmacist review or enables clinical use.

## An approval is spent once

`checkPharmacySaleInTx()` clears a sku only while the approving case is still unspent. It selects the
assessment `FOR UPDATE` (two registers scanning the same case code serialise on that lock) and treats
a `checkout_order_draft.status` of `ORDER_CREATED` as spent, contributing no approved skus — so the
basket falls back to needing a fresh review rather than passing silently.
`markAssessmentOrderCreatedInTx()` writes that marker, and the reversal trail with it, inside the same
transaction that reserves the stock the approval authorises.

Before this, the marker was written fire-and-forget *after* the sale had committed and nothing ever
read it back, so a single approved case could dispense an approval-gated drug an unlimited number of
times. Two deliberate consequences of the fix:

- **A cancelled bill does not return the approval.** The customer needs a new review. Releasing it
  would turn "cancel the bill" into a way to earn another dispense, which is worse than the
  inconvenience.
- **`ONLINE_SALE_PROHIBITED` is channel-scoped.** `evaluatePharmacySale()` takes a `channel`; online
  stays a hard refusal, while the counter falls through to `PHARMACY_REVIEW_REQUIRED` — the
  classification says a product may not be sold *online*, never that a pharmacist may not hand it
  over in person. The parameter defaults to `"online"`, so a caller that does not pass one keeps the
  strict behaviour. Counter approvals therefore also clear this policy, or an approved case would sit
  approved and refused forever.

Covered by `scripts/pharmacy-approval-reuse-db-contract.test.mts`, which builds and drops its own
tenant rather than borrowing the first one — flipping a shared shop's `business_archetype` to
`pharmacy` changes gating for every product it sells.

### What the approval covers (quantity, patient, survival)

Three further boundaries of the same approval, all found in a later recheck of the counter flow:

- **Quantity is a bill total per (sku, size), not a per-line ceiling.**
  `approvedSkusFromCheckoutDraft()` in `productPolicyDecision.ts` sums both the requested lines and
  the draft's items before comparing. `9.21` lets one bill carry the same SKU+size in two selling
  units ("1 box + 3 tablets"), and the old per-line check compared each line on its own against the
  first matching draft item — so an approval for 10 tablets cleared a bill holding 10 + 10. It also
  under-counted a draft the pharmacist had built as two rows of the same product. A SKU clears only
  when every size it appears in is covered; an approval for one size never authorises another.
  The function is pure and covered by `scripts/pharmacy-policy-decision-contract.test.mts`.
- **An approval that names a patient authorises that patient only.** When the case has a
  `customer_id` and the sale is for a different customer, the approval contributes nothing. A sale
  with no customer attached is not treated as a mismatch — the counter may sell anonymously; what it
  may not do is move one named patient's safety check onto another's identical basket.
- **`approveAssessment()` no longer erases a draft it was not given one to replace.** A counter case
  is born with the scanned basket already in `checkout_order_draft`, and that draft is the only thing
  that can clear the parked bill. Overwriting it with `NULL` left the case APPROVED but unusable —
  the cashier resumed the bill, pressed Pay, and got `PHARMACY_REVIEW_REQUIRED` again with no way
  back, because an APPROVED case cannot be approved twice. A draft the caller *does* supply still
  wins: reducing the basket stays a pharmacist's decision.
- **A counter case is judged as "counter" when its draft is re-checked at approval time.**
  `checkPharmacistDraftPolicyInTx()` takes the channel, derived from `channel_id === "pos"` — a
  plain column stamped once when the case was created, **not** `complaint.sourceMeta`, which is a
  JSONB blob `updateAnswers()` replaces wholesale (a future intake write would otherwise turn a
  counter case into an "online" one and make its items unapprovable). Judged as "online", an
  `ONLINE_SALE_PROHIBITED` product raised from a register was unapprovable: the pharmacist standing
  next to the customer still could not say yes.

## Global drug-policy suggestions (`10.82`)

`bms_master_drugs` reduces repeated data entry; it does not create a shared clinical decision.
Platform admins maintain effective-dated versions of generic name/form/strength, regulatory class and suggested sale
conditions with source provenance. A row that has not been reviewed by a named pharmacist is visibly
labelled **ยังไม่ได้ตรวจโดยเภสัชกร**. The repository deliberately seeds no real drug: the one
`SAMPLE-DO-NOT-USE` row is inactive and exists only to document the shape.
The runtime role keeps SELECT-only table access; platform-admin mutations and reviewed barcode linking
go through narrow security-definer functions after server-side RBAC and remain in the caller's audited transaction.

The Product Policy page can find a suggestion through an `APPROVED` Phase 6 product/pack barcode or
let authorized staff choose one manually. **ใช้ค่าแนะนำ** requires `pharmacy.policy.review` and
copies a version/source/reviewer snapshot into that shop's policy as `DRAFT`; it clears any previous
shop approval and records the audit row in the same tenant transaction. A later master edit cannot
change the copied regulatory class, sale policy or quantity limit. The shop still submits the Draft
and its own licensed pharmacist still approves it through the existing workflow. Neither
`evaluatePharmacySale()` nor any customer-facing clinical reply reads `bms_master_drugs`.

## Prescription items

`PRESCRIPTION_REQUIRED` used to be a dead end everywhere in the system, in a way that was easy
to miss: `evaluatePharmacySale()` would have cleared it for an approved case, but no caller
would ever open the case — each of `pipeline.ts`, `tools/catalog.ts` and `pos.ts` kept its own
hardcoded pair of "reviewable" statuses. So the block was reachable and the resolution was not.

A pharmacist's decision now resolves it **at the counter**, which is where an ordinary pharmacy
dispenses one:

- **A prescription is a piece of paper the pharmacist takes in their own hand.** They read it,
  a copy stays with the case as `PRESCRIPTION_IMAGE` / `PRESCRIPTION_REF` clinical evidence
  (`9.25`), and the drug goes across the counter. Approving that from a chat thread and shipping
  the box is not the same act, so `approvedAssessmentSkus` clears this block only when
  `channel === "counter"`.
- **Online, a prescription item is refused outright and no case is opened for it.**
  `PHARMACIST_REVIEWABLE_BLOCK_STATUSES_BY_CHANNEL` in `productPolicyDecision.ts` is the single
  list every "should I open a case for this?" caller reads, and `PHARMACY_PRESCRIPTION_REQUIRED`
  is in the `counter` set only — otherwise the queue would produce approvals that can never be
  spent. `isPharmacistReviewableBasket()` stays all-or-nothing: a basket that also holds an
  unreviewable item gets no case at all.
- **The queue detail lets a pharmacist pick a prescription item into the checkout draft for a
  case that came from a register**, tags it `ต้องมีใบสั่งแพทย์` in the picker, and warns —
  without blocking — when the case carries no prescription evidence yet. Whether the evidence is
  sufficient is the pharmacist's judgement, which is exactly the kind of thing code should not
  decide. Prescription and online-prohibited items are both hidden from the picker for an online
  case (`channelId !== "pos"`), because `approveAssessment()` would refuse that draft anyway.
- **At the counter there are two routes**, and a shop can use either: the pharmacist's PIN at
  the register (`9.29`, below) or the same queue case.

What is still impossible: dispensing a prescription item with no pharmacist involved at all,
anything of the sort over the internet, and `PHARMACY_ONLINE_SALE_PROHIBITED` online — that
classification is about the channel itself, not about who is willing to vouch for the sale.
`PHARMACY_POLICY_UNKNOWN` also stays outside both reviewable sets: nobody has classified the
product yet, so there is nothing for a case to be about.

Covered by `scripts/pharmacy-policy-decision-contract.test.mts` and the prescription case in
`scripts/pharmacy-approval-reuse-db-contract.test.mts` (online blocked even with an approval in
hand, counter cleared by the same approval).

## The pharmacist at the register (9.29)

The rest of this module is built around an online intake: the customer types, the rule
engine asks the next question, a pharmacist reviews the case later and approves it. An
ordinary pharmacy does not work like that. The pharmacist is standing at the counter, looks
at the box, asks two questions and says yes — and the evidence worth keeping is **who
authorised what**, not a transcript.

Without that path two blocks were dead ends rather than gates:

- `PRESCRIPTION_REQUIRED` could not be dispensed **anywhere**. `requestPosPharmacyReview()`
  refused to even open a case for it, and the queue cannot pull a prescription item into an
  approval draft, so there was no sequence of actions that sold it.
- `PHARMACY_POLICY_UNKNOWN` (a SKU nobody has reviewed yet) stopped the sale mid-queue, and
  a shop with a few thousand SKUs meets that constantly.

### How it works

`/api/pos/sale` accepts `pharmacistAuthorizerUserId` + `pharmacistAuthorizerPin` (+ an
optional free-text `pharmacistAuthorizationNote`), verified exactly like a manual discount's
approver. Two deliberate differences from the discount approver:

- **The authoriser may be the cashier.** A small pharmacy has one pharmacist who also rings
  up the sale; demanding a second person there just teaches the shop to work around its own
  system. When the authoriser *is* the signed-in cashier, the cashier's own PIN counts.
- **The boundary is the licence, not a permission.** `verifyCashierPin()` returns
  `isLicensedPharmacist`, and `checkPharmacySaleInTx()` re-checks
  `bms_is_licensed_pharmacist()` inside the transaction that moves the stock. An
  `Administrator` does not get this by holding every permission — same rule as
  `approveAssessment()`.

`evaluatePharmacySale()` takes a fifth argument, the set of counter-authorised SKUs, honoured
only when `channel === "counter"`. It clears `PHARMACY_POLICY_UNKNOWN`,
`SHORT_SAFETY_CHECK`, `PHARMACIST_APPROVAL`, `ONLINE_SALE_PROHIBITED` and
`PRESCRIPTION_REQUIRED`. It does **not** clear `PHARMACY_QUANTITY_LIMIT_EXCEEDED`: that cap
is a number the shop configured for itself, so selling past it is a policy edit, not a
counter decision.

`checkPharmacySaleInTx()` evaluates the basket **without** the authorisation first. That is
what tells it which SKUs actually needed it — only those get an evidence row, and a basket
that was fine on its own records nothing at all.

### Evidence

`bms_pos_pharmacist_authorizations` holds one row per (order, sku, size): the quantity
handed over, the pharmacist, the optional note, and a **snapshot of the policy that was
cleared** (editing the product's policy later must not rewrite the meaning of evidence
already issued). The rows and a `pharmacy.counter_authorization` audit entry are written in
the same transaction as the order, so a committed bill can never lack the record of who
released the drug. The authorising pharmacist is also stamped onto
`bms_pos_shifts.pharmacist_user_id` when that column is still null — before this, a shift
opened by a cashier recorded no pharmacist at all.

### Scope of one authorisation

Three things keep the PIN from meaning more than the pharmacist agreed to, all found while
rechecking this feature:

- **It covers the basket that was on screen.** The register drops the authorisation whenever
  the cart changes, because the server authorises every blocked SKU in the bill it receives —
  without that, a cashier could add another drug after the pharmacist walked away and the
  evidence row would name them for a product they never saw.
- **It ends with the bill.** Finishing or clearing a sale drops it; it is never a mode the
  register stays in. The PIN is never written to browser storage, so a pending bill recovered
  after a reload asks for it again (and the pharmacist who re-authorises may be a different
  person — the fresh authoriser wins over the one recorded in the pending body).
- **It supersedes the queue case instead of racing it.** A bill already sent to the pharmacist
  queue can still be paid once a pharmacist authorises at the register, and the case is closed
  (`dispensed_at_counter_with_pharmacist_authorization`) **inside the same transaction as the
  bill** — `closeAssessmentSupersededByCounterInTx()`. Leaving it open would let someone approve
  it afterwards and hold a spendable approval for goods that already left the shop, and the
  earlier best-effort-after-commit version could not close a case the queue had just approved
  (`closeAssessment()` does not accept `APPROVED`), which is exactly the race that left one
  behind. The register supplies the case id, so the closer verifies three things before touching
  the row: the case came from a register (`channel_id`), it belongs to the shift being sold on,
  and every line of its draft is present in this basket. Otherwise one register could close
  another customer's case with a guessed id. A refusal is logged, never fatal — the drug is
  already dispensed on the pharmacist's decision.

### Reading the log back

`bmsPharmacistCounterAuthorizations` (`pharmacy.audit.read` — Pharmacist + Manager, no new
permission) pages the evidence newest-first with the pharmacist's and cashier's names, the short
bill code, the receipt/tax document number once one exists, and the policy snapshot. It renders
as **บันทึกการจ่ายยาที่เคาน์เตอร์** at the bottom of `/admin/pharmacy-queue`, sharing that page's
time filter. `lib/bms/pharmacy/counterAuthorizations.ts` is read-only on purpose and the table is
granted `SELECT, INSERT` only: evidence that can be edited is not evidence. Without this the rows
existed but answered nobody's question without a `psql` session.

### Ordering inside the transaction

The shift stamp and the superseded-case close both happen **before** the first `bms_inventory` row
is locked. `finalizePosSale()` locks the shift row first and cuts stock after, so stamping the shift
at the end of `createOrder()` (inventory → shift) inverted the lock order against it and two
concurrent requests on one shift could deadlock (40P01) mid-bill; `checkPharmacySaleInTx()` likewise
locks the assessment row before any stock. Same rule for anything added here later: **shift and case
rows first, stock after** — and that is why the case's `assessment.closed` event carries no
`orderId` (there is no bill row yet). The link back lives on the bill's
`pharmacy.counter_authorization` audit entry as `supersededAssessmentId`.

### Two shop-level switches

Both live on `bms_store_profile` and are edited at `/admin/pos-readiness`
(`pharmacy.policy.review`):

- `pharmacy_counter_authorization` (default **on**) — turn it off and everything goes back
  through the queue, for a shop whose pharmacist is not at the counter.
- `pharmacy_block_shift_on_unreviewed_policy` (default **off**) — the old behaviour, where
  `assertPharmacyPolicyReadyToOpenShift()` refuses to open a till until every active SKU has
  an approved policy. It is opt-in now precisely because an unreviewed SKU is no longer a
  dead end; the readiness counters still report the backlog either way.

Both switches are written by `setPharmacyCounterSettings()`, which refuses a shop whose
`business_archetype` is not `pharmacy` and writes its `pharmacy.counter_settings_set` audit row in
the same transaction as the change — these two flags decide who may release a drug, so a change
with no trace of who made it is not acceptable.

Covered by `scripts/pharmacy-policy-decision-contract.test.mts` (pure) and
`scripts/pharmacy-counter-authorization-db-contract.test.mts` (its own throwaway tenant: evidence,
the licence boundary, the quantity cap, the two switches, the superseded case in all four of its
outcomes, the shift stamp, and the read path).

### What this deliberately does not do

Returning medicine to sellable stock still has no pharmacy-specific gate, and nothing
requires a pharmacist to be on duty for an ordinary OTC sale — the shift stamp above records
who was there, it does not enforce presence. (The queue path used to be listed here as
unable to handle prescription items; that is what § Prescription items above changed.)

## Clinical evidence at the counter (9.25)

`bms_pharmacy_clinical_evidence` holds three kinds of record against one case, and
`lib/bms/pharmacy/clinicalEvidence.ts` is the only thing that writes it:

| kind | holds |
| --- | --- |
| `PRESCRIPTION_IMAGE` | a photo or PDF of the prescription (`file_id`, no text) |
| `PRESCRIPTION_REF` | the prescriber's reference number |
| `COUNSELING_NOTE` | what the pharmacist actually advised |

A table CHECK makes the wrong combination unrepresentable, so an image row can never
carry text and a text row can never carry a file.

**Decided with the user, not defaults to change casually:**

- **Nothing expires.** Retention is manual; rows live until somebody deletes them.
  Deletion is a soft delete (`deleted_at`/`deleted_by`) — a prescription that
  vanished without trace is worse than one marked deleted.
- **Attaching is never forced.** The pharmacist decides whether a case needs
  evidence; no policy blocks a sale for lacking it.
- **Audience is narrower than the case.** `pharmacy.evidence.read` and
  `pharmacy.evidence.manage` are seeded to `Pharmacist` only. Administrator is a
  super-role in `lib/bms/permissions.ts` and gets them automatically, so the
  audience is exactly admin + pharmacist. Manager can read the case but not the
  prescription image, because that image is health data about an identifiable
  patient.

**Never serve an image through `/api/files/[id]`.** That route authenticates
nothing and its ids are sequential integers, so anything reachable there is
effectively public. `file_id` is deliberately absent from every shape the service
returns; images stream from `/api/bms/pharmacy/evidence/[id]/file`, which requires
a session, `pharmacy.evidence.read`, and a tenant match on the evidence row, sends
`Cache-Control: private, no-store`, and refuses to serve anything but PNG/JPEG/
WebP/GIF/PDF inline (an SVG would execute script on our own origin).

The counter **writes but cannot read**: `/api/pos/pharmacy-evidence` authenticates
a device token plus cashier PIN and needs `pos.sell`, and it returns only an id —
so a cashier can capture the prescription a customer hands over without being able
to browse other patients' prescriptions from the register.

Both write paths record `assessment.clinical_evidence_added` /
`assessment.clinical_evidence_deleted` in the same transaction as the row, and the
trail carries only metadata (kind, source, id) — never the note text or the
reference number, which are health data.

Covered by `scripts/pharmacy-clinical-evidence-db-contract.test.mts`.

## Pharmacist-approved guidance for clinical customer questions (10.45)

Before 10.45 every clinical question (which medicine, interactions, allergies, missed doses,
pregnancy, ...) got one fixed handoff. That stays the default. A shop can now replace it, per
question type and language, with a text **its own licensed pharmacist approved**.

- **11 question types** (`PHARMACY_GUIDANCE_CODES` in `guidanceTemplates.ts`) chosen by a
  deterministic classifier, ordered most specific/risky first. The model never chooses the type
  and never writes or rephrases the text.
  The 2026-10-07 guard recheck shares `normalizePharmacySafetyText()` from the existing
  dependency-free `emergency.ts` leaf (the classifier's only import). Formatting/zero-width
  characters cannot select a different template. Empty-stomach wording is not pregnancy,
  environmental/food allergy is not drug substitution, and medicine names are not cough/fever
  symptoms. Animal medication uses one shared predicate that excludes human bite/scratch reports.
- **Emergency routing runs first**, unchanged. A message that is both an emergency and a clinical
  question gets the emergency reply.
  The 2026-10-07 recheck expands deterministic crisis/ingestion/medical matching and, by explicit
  user decision, routes dog/cat bite/scratch reports to the existing MEDICAL copy, never the
  veterinarian copy. Medication-use guards cover implicit dosing, alternating medicines and
  tablet manipulation while keeping pack-content questions in commerce. No reply text, flag,
  protocol or approval is changed. See [guard report](../../../../../docs/ai/pharmacy-guards-recheck.md)
  for literal before/after goldens, verification counts and read-only follow-ups.
- **Only `APPROVED` rows reach a customer.** No row, a draft, a retired row, a slow database
  (> 500 ms) or any read error all mean the existing handoff, byte for byte.
- **Approval is a fact about the person**: `bms_is_licensed_pharmacist`, no Administrator
  shortcut, and it pins the version that was read. The licence number is snapshotted on the row.
  Apply `10.47__bms_guidance_approval_license_lock.sql` before new approvals: its narrow
  `bms_lock_guidance_pharmacist_license` helper checks the transaction tenant, locks that user's
  licence row through commit and calls the existing licence check. The check, snapshot, template
  update and audit now share one tenant transaction; no general user-column grants are added.
- **Product Policy writes** (draft, submit, review) also set tenant RLS and commit their audit
  in the same transaction. Review uses the `10.47` licence-row lock before changing policy;
  apply that migration before reviewing a Product Policy. A failed audit or revoked licence
  rolls back the policy change.
- **Editing approved text returns it to `DRAFT`** in the service and in a DB trigger, so an
  approved text cannot change under a pharmacist's name.
- **Rendering** fills `{{shop_phone}}`, `{{business_hours}}`, `{{shop_address}}` from the store
  profile via a narrow database read inside the 500 ms budget, so a Redis outage does not spend
  that budget before shop facts are read. A line whose value is unset (or whose placeholder is unknown) is dropped; the
  "not a medication approval" footer is always appended by the server.
  Malformed/non-ASCII/nested/multiline placeholders and placeholder syntax inside shop values
  also omit the affected line. Multiline shop facts are flattened, not inserted as new sentences.
- **Starting drafts live in code**, never seeded as rows. They contain only red-flag screening
  (→ 1669), what to prepare for the pharmacist, when to see a doctor, and how to reach the shop;
  no medicine names, doses or safety claims (pinned by tests). Content warnings are shown to the
  pharmacist but do not block approval: the pharmacist is the authority on the text.
  The 2026-10-07 recheck removes medicine-use/stop/compensation instructions from the built-in
  drafts. Existing shop drafts and approved rows are never overwritten; shops must review their
  own copies. Medicine-name warnings use a bounded example list, not an exhaustive safety check.
- **Approval remains per shop**, explicitly reconfirmed by the user; there is no shared approved
  platform fallback. Pharmacist attendance/hours and a successful-case reference are not invented:
  only recorded shop phone, business hours and address can be filled today.
- **Preview uses actual shop facts**, via the permission-gated editor context query, not sample
  phone/hours. A server-derived licence hint hides approval controls from unlicensed users; the
  mutation rechecks it under lock and never trusts that hint as authority.
- Page: `/admin/pharmacy-guidance` · read `pharmacy.assessment.read` · write
  `pharmacy.protocol.manage` (approve additionally needs the licence). No new permission.
- Tests: `scripts/pharmacy-guidance-contract.test.mts` (pure) and
  `scripts/pharmacy-guidance-db-contract.test.mts` (**not yet run against a database**).

## Known limitations (MVP scope, decided with the user)

- The queue detail's manual medication picker reads through the pharmacy-scoped
  `bmsPharmacyCatalog` query. It reuses `listSellableProducts()` and returns only this tenant's
  active, in-stock products, so a pharmacist reviewing a case does not also need the broader
  `product.view` permission. It also returns Product Policy status. Products whose policy is
  missing or not yet approved cannot be selected into an approval draft — that is fixed by
  reviewing the policy, not by approving one basket. Prescription-required and online-prohibited
  products can be selected **only for a case that came from the counter** (see § Prescription
  items below). The service checks the policy again during approval and order creation.

- **Plain-text delivery only, no custom chat widget.** LINE/Facebook/Instagram render their
  own native chat UI (this repo cannot ship custom interactive widgets into them), and there
  is no in-house customer-facing chat widget for the `web` channel either — every intake
  question/answer is a plain backend-composed Thai sentence, works identically on every
  channel. `bms_messages.meta.pharmacyIntake` carries `{kind, caseId}` only (not the richer
  per-message-kind shape a custom widget might eventually want).
- **`complaint`/`medical_info` JSONB columns exist per the original spec's category split
  but are not populated in this pass** — all extracted fields (including allergies/current
  medications) are stored flat in `structured_answers`, which is what the rule engine, the
  AI, and the pharmacist review UI all actually read. Splitting by category would need each
  protocol field to declare which bucket it belongs to; not implemented yet.
- **Conflict detection is a small built-in heuristic** (`ruleEngine.ts`'s `detectConflicts()`
  — currently only "male + pregnant/breastfeeding"), not a protocol-declared rule set.
  Extend with a `conflictRules` JSON column if more conflict types are needed.
- **No hard-delete/retention policy implemented.** `deleted_at` exists (matches the
  existing soft-delete convention) but nothing sets it yet — health-record retention
  duration is a legal/compliance decision this pass deliberately did not make unilaterally.
- **Protocol authoring and clinical review** live at `/admin/pharmacy-protocols`.
  New protocols are always `DRAFT`; backend validation checks field references,
  conditional rules, red-flag operators, completion fields, and trigger terms before
  a draft can move to `PENDING_REVIEW`. Only a licensed pharmacist can move it to
  `APPROVED`, and approval does not enable it automatically. Runtime additionally
  requires `APPROVED + clinically_approved + enabled + PHARMACY_PROTOCOLS_ENABLED`.
  Draft, submit, review and enable writes now commit their audit in one tenant transaction.
  Review uses the `10.47` licence-row lock, so a concurrent revocation cannot pass between
  the check and commit. Concurrent enables of two versions of one protocol are serialized.
- **Pharmacist licences** are edited at `/admin/pharmacy-protocols/licenses`: change the
  switch/number, press Save, then confirm the exact person and new state. The backend also
  requires the confirmation argument and `10.111` checks the tenant and Administrator actor
  inside the database before the change and audit commit together. The flag and number are
  shop-recorded evidence; the software does not check an external licence registry.
- Protocol discovery is data-driven through `display_label` and `trigger_terms`.
  LINE/customer intake and Pharmacy Intake Lab load the same active definitions;
  adding a protocol does not require another hardcoded starter or trigger regex.
- Red-flag rules accept either the legacy single-field shape or a bounded condition tree:
  `allOf`, `anyOf`, `not`, and leaf comparisons (`equals`, `notEquals`, `in`,
  `greaterThan*`, `lessThan*`, `exists`). Trees are limited to five levels and validated
  against declared/global field keys. `escalation_rules.bySeverity` deterministically maps
  `EMERGENCY` to emergency referral, `HIGH` to urgent medical review, `MODERATE` to direct
  pharmacist review, and `LOW` to continue (each mapping is configurable on the approved
  protocol). The model never selects an escalation tier.
- End-to-end rollout workflow and the migration/protocol/LINE/Lab/compound-rule QA matrix
  are documented in `docs/testing/pharmacy-protocol-workflow-and-test-cases.md`.
- **`PHARMACY_INTAKE_ENABLED`/`PHARMACY_AI_ENABLED`/`PHARMACY_PROTOCOLS_ENABLED` default to
  off/empty** — clinical intake does not run until a shop/ops explicitly turns it on (emergency,
  refusal guards, non-clinical reads and Product Policy checks remain active independently), and
  even then the 3 seeded protocols ship `enabled=false`/`clinically_approved=false` — a
  pharmacist must review and flip a protocol's `enabled` flag (via
  `bmsSetPharmacyProtocolEnabled`) before any live intake can start.
- **Cron `POST /api/bms/pharmacy/assessments/expire-stale` runs daily** in both scheduler
  manifests (job `pharmacy-expire-stale`). While `PHARMACY_INTAKE_ENABLED` is off it answers
  `skipped`, changes nothing and records no run.
- **`/admin/pharmacy-queue`'s sidebar badge counts `riskLevel=EMERGENCY` cases regardless of
  open/closed status** (the read API doesn't support a multi-status filter yet) — an
  approximate signal like several other sidebar badges in this codebase, not exact.
- **`out_of_scope_reason` column exists but nothing sets it yet** — intake only starts on an
  explicit protocol-keyword trigger, so an organic "this doesn't fit any protocol" case
  mid-conversation isn't classified into this field today.

**Fixed after the first completeness pass (2nd review round):**
- ~~Approving a case never delivered anything to the customer's chat~~ — fixed:
  `notifyCustomerOfDecision()` in `assessments.ts` now sends the pharmacist's verbatim text
  (Approve) or a fixed safe notice (Reject/Refer/Emergency) right after each decision commits.
- ~~No Emergency-referral action for a pharmacist actively reviewing a case~~ — fixed:
  `escalateToEmergency()` now also accepts `PHARMACIST_REVIEWING`, exposed as
  `bmsEscalateAssessmentToEmergency` + a button on the case page.
- ~~No way to edit the AI-drafted summary~~ — fixed: `editAssessmentSummary()` /
  `bmsEditAssessmentSummary` + an inline edit control, tracked in `pharmacist_edits` and a
  dedicated `assessment.summary_edited` event.
- ~~"message sent to customer" was never logged~~ — fixed, fired from
  `notifyCustomerOfDecision()`.
- ~~Queue page only had risk-level tabs~~ — fixed: added status/channel/time-range filters.
- ~~**A real dead end**: if AI degraded mid-conversation, `missing_fields` stayed populated
  forever — `approveAssessment()` blocks on it, and "request more info" just re-entered the
  same broken AI extraction loop~~ — fixed: `applyManualAnswers()` /
  `bmsManualFillAssessmentFields` lets a pharmacist type the answers in by hand, re-run
  through the exact same `evaluateAnswer()` rule engine (never a looser check), exposed as a
  small per-field form on the case page whenever `missingFields` is non-empty.
  Manual entry now accepts only fields that are actually missing, normalizes typed values
  (including a Thai-labelled `SELF/CHILD/PARENT/OTHER` selector), re-runs the deterministic
  rule engine, and records `assessment.manual_answer_recorded`. That event is the explicit,
  audited alternative to customer summary confirmation; approval still requires
  `completeness_status=COMPLETE`, no conflicts/anomalies, and all other pharmacist gates.
- ~~Pharmacy Lab queue rows could show `patient_relationship=SELF` while simultaneously
  listing `patient_relationship` as missing~~ — fixed: Lab now preserves the normalized
  relationship answer and stores `UNKNOWN` rather than inventing `SELF` when none was given.
- ~~`users.is_licensed_pharmacist` had no UI at all — the entire approve-gate was only
  reachable via raw SQL~~ — fixed: `bmsSetPharmacistLicense` (Administrator-only, standalone
  check, does not touch the shared `users`/`upsertUser` resolver) + `/admin/pharmacy-protocols/licenses`.

## Before relying on this in production

1. Apply migrations `7.57`–`7.73` plus `7.83`, `10.47`, and `10.111`; confirm they're
   idempotent (re-run once) on a throwaway database before rollout.
2. Set `PHARMACY_INTAKE_ENABLED=true` and `PHARMACY_AI_ENABLED=true` for a dev/sandbox
   tenant only.
3. As an Administrator, flip at least one real user's pharmacist license switch at
   `/admin/pharmacy-protocols/licenses`.
4. Save the protocol as `DRAFT`, submit it to `PENDING_REVIEW`, have a licensed pharmacist
   approve it through `/admin/pharmacy-protocols`, then separately enable it. Approval sets
   `clinically_approved`; it deliberately does not enable the protocol automatically.
5. Add the reviewed `protocol_key` to `PHARMACY_PROTOCOLS_ENABLED` and restart the service;
   all four runtime gates must agree before LINE OA or Lab can discover it.
6. Drive one full flow end-to-end: trigger a keyword, answer questions, hit a red flag,
   confirm it lands in `EMERGENCY_REFERRAL`, confirm a non-pharmacist cannot approve, confirm
   a licensed pharmacist can.
