#!/usr/bin/env bash
# The `plan` job: verify the published plan before any job reduces work.
#
# Usage: .github/scripts/ci-plan.sh <downloaded-plan-dir>
#
# Reads CHANGES_RESULT (needs.changes.result), CHANGES_PUBLISHED,
# CHANGES_MODE and CHANGES_DIGEST (the outputs `changes` exposed after
# its upload), EVENT, HEAD_SHA, REPOSITORY, RUN_ID and RUN_ATTEMPT, and
# appends to $GITHUB_OUTPUT:
#
#   verified        true only when every check below passed
#   mode            none, affected or full
#   linux_slices    1..4 for a verified affected plan, else 0
#   windows_slices  1..10 for a verified affected plan, else 0
#   python          true or false
#   mcp_shared      true or false
#   macos           true or false
#   plan_digest     the digest the consumers check again
#
# The default is full. A failed `changes`, a plan that never reached
# the artifact store, broken JSON, a stale or foreign plan (another head,
# run or attempt), a mode a schedule or dispatch may not have and any
# disagreement with what `changes` said it published all leave
# `verified=false mode=full`, so every job runs its complete commands.
# Only a failure to write the outputs at all fails this job, and every
# consumer reads a failed `plan` as full as well.
set -uo pipefail

dir="${1:?usage: ci-plan.sh <downloaded-plan-dir>}"
out="${GITHUB_OUTPUT:?}"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

fallback() {
  echo "::warning::the test selection plan is not usable ($1); running everything" >&2
  {
    echo "verified=false"
    echo "mode=full"
    echo "linux_slices=0"
    echo "windows_slices=0"
    echo "python=true"
    echo "mcp_shared=true"
    echo "macos=true"
    echo "plan_digest="
  } >> "$out"
  exit 0
}

[ "${CHANGES_RESULT:-}" = "success" ] || fallback "the changes job ended ${CHANGES_RESULT:-without a result}"
[ "${CHANGES_PUBLISHED:-}" = "true" ] || fallback "the changes job published no plan"
[ -f "$dir/plan.json" ] || fallback "no plan was delivered"
[ -f "$dir/envelope.json" ] || fallback "no envelope was delivered"

if ! bun scripts/test-selection.ts verify --plan "$dir/plan.json" --envelope "$dir/envelope.json" \
  --repository "${REPOSITORY:?}" --event "${EVENT:?}" --run-id "${RUN_ID:?}" \
  --attempt "${RUN_ATTEMPT:?}" --head "${HEAD_SHA:?}" --github-output "$tmp/verify" >&2; then
  fallback "verification failed"
fi

value() { sed -n "s/^$1=//p" "$tmp/verify" | tail -n 1; }
[ "$(value verified)" = "true" ] || fallback "the plan is not verified"
mode=$(value mode)
digest=$(value plan_digest)
linux=$(value linux_slices)
windows=$(value windows_slices)
python=$(value python)
mcp=$(value mcp_shared)
macos=$(value macos)

case "$mode" in none | affected | full) ;; *) fallback "unknown mode '$mode'" ;; esac
[ "$mode" = "${CHANGES_MODE:-}" ] || fallback "changes said '${CHANGES_MODE:-}', the plan says '$mode'"
[ "$digest" = "${CHANGES_DIGEST:-}" ] || fallback "the delivered plan is not the one changes published"
case "$EVENT:$mode" in
  schedule:full | workflow_dispatch:full | pull_request:* | push:*) ;;
  *) fallback "a $EVENT run cannot be $mode" ;;
esac
for flag in "$python" "$mcp" "$macos"; do
  case "$flag" in true | false) ;; *) fallback "an auxiliary flag is '$flag'" ;; esac
done
if [ "$mode" = "affected" ]; then
  case "$linux" in [1-4]) ;; *) fallback "affected with $linux Linux slices" ;; esac
  case "$windows" in [1-9] | 10) ;; *) fallback "affected with $windows Windows slices" ;; esac
else
  [ "$linux" = "0" ] && [ "$windows" = "0" ] || fallback "a $mode plan carries slices"
  if [ "$mode" = "none" ]; then
    [ "$python$mcp$macos" = "falsefalsefalse" ] || fallback "a none plan runs auxiliary tests"
  else
    [ "$python$mcp$macos" = "truetruetrue" ] || fallback "a full plan skips auxiliary tests"
  fi
fi

{
  echo "verified=true"
  echo "mode=$mode"
  echo "linux_slices=$linux"
  echo "windows_slices=$windows"
  echo "python=$python"
  echo "mcp_shared=$mcp"
  echo "macos=$macos"
  echo "plan_digest=$digest"
} >> "$out"
echo "verified plan: $mode (Linux $linux, Windows $windows, Python $python, shared MCP $mcp, macOS $macos)"
