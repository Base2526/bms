#!/usr/bin/env bash
# Applies the triage patch to a clean checkout, refuses anything outside patch-scope.mjs, then
# commits it on its own branch and opens a draft PR into develop. No model runs in this job.
# Needs HANDOFF (folder with triage.patch, bms-log-report.md, log-triage-analysis.md) and GH_TOKEN.
set -euo pipefail

tools="$(mktemp -d)"
# Copies taken before the patch is applied, so the patch cannot change its own check.
cp scripts/bms-log-triage/*.mjs "$tools/"

if [ -s "$HANDOFF/triage.patch" ]; then git apply --index "$HANDOFF/triage.patch"; fi
node "$tools/patch-scope.mjs"
(cd "$HANDOFF" && node "$tools/pr-body.mjs")

branch="bot/log-triage-$(date -u +%Y%m%d)-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}"
git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
git switch -c "$branch"
# Without a code change the team still needs a PR that carries the analysis.
git commit --allow-empty -m "chore(bms): daily log triage"
git push origin "$branch"
url=$(gh pr create --draft --base develop --head "$branch" \
  --title "chore(bms): daily log triage — proposed fixes" --body-file "$HANDOFF/log-triage-pr-body.md")
echo "url=$url" >> "$GITHUB_OUTPUT"
