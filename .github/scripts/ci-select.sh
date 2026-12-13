#!/usr/bin/env bash
# The selection step of the `changes` job: one plan for this run.
#
# Usage: .github/scripts/ci-select.sh <out-dir>
#
# Reads EVENT (github.event_name), HEAD_SHA (the checked-out commit),
# BEFORE (github.event.before of a push), LABEL_FORCE (the decision of
# `pr-labels.ts`: `label`, `label-unreadable` or empty), REPOSITORY,
# RUN_ID and RUN_ATTEMPT. Writes <out-dir>/plan.json and
# <out-dir>/envelope.json, and checks them with the selector's `verify`
# the way every consumer does before they are published.
#
#   pull_request       the merge commit against its first parent
#   push               the pushed head against github.event.before, so a
#                      push of several commits is one range
#   schedule           a full plan, no diff needed
#   workflow_dispatch  a full plan, no diff needed
#
# A selection that cannot produce a safe plan is a full decision: the
# step writes a full plan naming why. Only when not even a full plan can
# be written does it fail, and the `plan` job then runs everything.
set -euo pipefail

out="${1:?usage: ci-select.sh <out-dir>}"
mkdir -p "$out"
plan="$out/plan.json"
envelope="$out/envelope.json"
: "${EVENT:?}" "${HEAD_SHA:?}" "${REPOSITORY:?}" "${RUN_ID:?}" "${RUN_ATTEMPT:?}"

selector=(bun scripts/test-selection.ts)
actual=$(git rev-parse HEAD)
[ "$actual" = "$HEAD_SHA" ] || {
  echo "::error::the checkout is $actual, not $HEAD_SHA" >&2
  exit 1
}

full() {
  local reason="$1" base="${2:-}"
  local args=(full --head "$HEAD_SHA" --reason "$reason" --out "$plan")
  [ -n "$base" ] && args+=(--base "$base")
  "${selector[@]}" "${args[@]}"
}

base=""
case "$EVENT" in
  schedule) full schedule ;;
  workflow_dispatch) full dispatch ;;
  pull_request | push)
    if [ "$EVENT" = "pull_request" ]; then
      base=$(git rev-parse --verify --quiet "HEAD^1^{commit}" || true)
    else
      base="${BEFORE:-}"
    fi
    force=()
    case "${LABEL_FORCE:-}" in
      "") ;;
      label | label-unreadable) force=(--force "$LABEL_FORCE") ;;
      *)
        echo "::warning::unknown label decision '${LABEL_FORCE}'; running everything" >&2
        force=(--force label-unreadable)
        ;;
    esac
    if [ -z "$base" ]; then
      echo "::warning::no base revision for this $EVENT; running everything" >&2
      full range-unavailable
    elif ! "${selector[@]}" select --base "$base" --head "$HEAD_SHA" "${force[@]}" --out "$plan"; then
      echo "::warning::the selection produced no safe plan; running everything" >&2
      full selection-failed "$base"
    fi
    ;;
  *)
    echo "::warning::unknown event '$EVENT'; running everything" >&2
    full unknown-event
    ;;
esac

"${selector[@]}" envelope --plan "$plan" --repository "$REPOSITORY" --event "$EVENT" \
  --run-id "$RUN_ID" --attempt "$RUN_ATTEMPT" --head "$HEAD_SHA" --out "$envelope"

check="$out/check.txt"
: > "$check"
"${selector[@]}" verify --plan "$plan" --envelope "$envelope" --repository "$REPOSITORY" \
  --event "$EVENT" --run-id "$RUN_ID" --attempt "$RUN_ATTEMPT" --head "$HEAD_SHA" \
  --github-output "$check"
mode=$(sed -n 's/^mode=//p' "$check")
case "$EVENT:$mode" in
  schedule:full | workflow_dispatch:full | pull_request:* | push:*) ;;
  *)
    echo "::error::a $EVENT run must run everything, the plan says $mode" >&2
    exit 1
    ;;
esac
echo "selected mode: $mode"
