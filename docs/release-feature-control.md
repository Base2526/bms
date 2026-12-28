# Release feature control

This is the release inventory for **known code capabilities**, not a production enablement list.
The registry has `scope: reconciled`: since 2026-12-23 every row of
[feature-inventory.md](feature-inventory.md) names a stable ID and every registered ID has a row.
That proves the two lists agree. It does not prove that nobody forgot a feature in both, and an
`AVAILABLE` entry is not active for every tenant.

## Sources and identity

- `apps/web/lib/bms/assistantKnowledge/capabilities.ts` supplies its stable capability IDs,
  product status, English title, and configuration dependencies. It is a product catalog, not a
  live tenant query.
- `scripts/release-feature-registry.json` adds workflows outside that catalog, with stable IDs,
  source paths, test links, and requirements. Its `capabilityTests` map links existing catalog IDs
  to suites that exercise them without changing their product status. Add or update an entry in the
  same change as a new workflow. Do not reuse an ID after removal.
- `docs/feature-inventory.md` is the human-readable business inventory. The last column of each
  feature table holds the IDs. A planned row (📋) has no code and shows `—` instead.

`npm run release:features:check` (part of `npm run gate`) validates duplicate IDs, status values,
source paths and test paths, and refuses any feature without a test link. It also fails when the
inventory and the registry disagree (`scripts/featureInventoryReconciliation.mts`): a row without
an ID, an unknown ID, a registered feature with no row, or a row marked ✅ whose feature is still
`PILOT`, `WIP`, `BETA` or `MOCK`.

A test link names a suite. The linked suites must run on the release commit, and DB, provider and
hardware results are recorded separately. Remaining product work is in
[feature-completion-plan.md](feature-completion-plan.md).

## Four separate answers

Each feature in the manifest carries an `evidence` object. One answer never implies the next.

| Field | Question | Source |
| --- | --- | --- |
| `code` | What does the code claim to be? | catalog or registry status |
| `linkedSuites` | How many pure, database and app suites exercise it? | test links |
| `pilot` | Is there a written record of a pilot? | `rolloutEvidence` in the registry |
| `production` | Is there a written record of a production rollout? | `rolloutEvidence` in the registry |

`rolloutEvidence` maps a feature ID to the path of a document under `docs/`. It is empty today, so
every feature reports `NOT_RECORDED` for both. Add an entry only when the pilot or deployment
record exists.

## Before release

1. Merge changes, then select the **exact clean commit** to release. `npm run gate` checks the
   registry, regression-file inventory, Web types, all database-free contracts, the Web production
   build, and the fixture-only browser catalog. Mobile, desktop, real-DB browser, DB contract,
   provider and hardware checks remain separate. Run the suites for
   the changed domains on isolated test infrastructure. DB suites write data and must never run
   on production.
2. From the repo root, run:

   ```text
   node apps/web/node_modules/tsx/dist/cli.mjs scripts/release-features.mts --version <release-id> --output .test-output/release
   ```

   Add `--previous <path-to-prior-release-features.json>` for the `added/changed/removed` diff.
   A dirty working tree is refused. `--allow-dirty` is only for a local draft and is marked in
   the output. GitHub Web gate uploads a candidate manifest after its checks pass.
3. Review `release-features.md` and the JSON artifact. Verify the changed feature IDs. Record DB, browser, mobile and desktop results for the **same commit**.
4. Run `scripts/preflight-deploy.mts` against the intended environment. Confirm migrations,
   configuration and flags there. Record the artifact digest, commit, deployment target and
   rollout state after deployment. The release manifest does not perform these target checks.

## Reading status

`AVAILABLE`, `CONDITIONAL`, `BETA`, and `MOCK` come from the existing capability catalog.
Additional registry entries may use `PILOT` or `WIP`. These are **code/product statuses**.
Production availability additionally requires the deployed artifact, target schema, flags,
provider configuration, package entitlement, permissions and rollout evidence. In particular,
`inventory.transfer-lots` remains WIP until production deployment is verified, and Retail Local
remains a pilot.

`feature_policy_version` on a tenant is the package-entitlement policy version; it is not the
application release version. A migration filename is a dependency, not proof that the migration
was applied to production. The version and commit in the manifest identify source code; a
deployment record must identify the running artifact and target environment.

## Still open

- Browser and native smokes are not linked: the registry accepts `*.test.*` files only.
- Persist production deployment records and the effective per-tenant flag/entitlement state.
  A code manifest alone cannot answer what a particular tenant can use right now.
