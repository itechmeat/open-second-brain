#!/usr/bin/env bash
# Check the plan again where a job consumes it, before it runs a subset.
#
# Usage: .github/scripts/ci-consume-plan.sh <plan-dir> <fault-dir> [<platform> <slice>]
#
# Reads PLAN_DIGEST (needs.plan.outputs.plan_digest), EVENT, HEAD_SHA,
# REPOSITORY, RUN_ID and RUN_ATTEMPT. The delivered plan must verify,
# carry the digest the `plan` job verified and, given a platform and a
# slice, assign that slice at least one file. Any fault writes
# <fault-dir>/plan-fault.txt with its reason and fails the step: the
# job then uploads the marker with its evidence, and `execution` starts
# the complete recovery pass instead of reading the failure as a test
# failure.
set -uo pipefail

dir="${1:?usage: ci-consume-plan.sh <plan-dir> <fault-dir> [<platform> <slice>]}"
faults="${2:?usage: ci-consume-plan.sh <plan-dir> <fault-dir> [<platform> <slice>]}"
platform="${3:-}"
slice="${4:-}"
mkdir -p "$faults"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

fault() {
  echo "$1" > "$faults/plan-fault.txt"
  echo "::error::the plan could not be consumed: $1" >&2
  exit 1
}

[ -f "$dir/plan.json" ] && [ -f "$dir/envelope.json" ] || fault "the plan was not delivered"
bun scripts/test-selection.ts verify --plan "$dir/plan.json" --envelope "$dir/envelope.json" \
  --repository "${REPOSITORY:?}" --event "${EVENT:?}" --run-id "${RUN_ID:?}" \
  --attempt "${RUN_ATTEMPT:?}" --head "${HEAD_SHA:?}" --github-output "$tmp/verify" >&2 \
  || fault "the delivered plan does not verify"
digest=$(sed -n 's/^plan_digest=//p' "$tmp/verify" | tail -n 1)
[ -n "${PLAN_DIGEST:-}" ] && [ "$digest" = "$PLAN_DIGEST" ] \
  || fault "the delivered plan is not the verified one"
mode=$(sed -n 's/^mode=//p' "$tmp/verify" | tail -n 1)
[ "$mode" = "affected" ] || fault "the delivered plan is $mode, not affected"
if [ -n "$platform" ]; then
  bun scripts/test-selection.ts files --plan "$dir/plan.json" --platform "$platform" \
    --slice "$slice" > "$tmp/files" || fault "no slice $slice for $platform"
  [ -s "$tmp/files" ] || fault "slice $slice for $platform is empty"
  echo "slice $slice for $platform: $(wc -l < "$tmp/files") files"
fi
