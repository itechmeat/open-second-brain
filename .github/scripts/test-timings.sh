#!/usr/bin/env bash
# Folds what one CI run measured into a run file of its own.
#
# Usage: .github/scripts/test-timings.sh <windows|linux> [run-id]
#        (or the wrappers windows-timings.sh / linux-timings.sh [run-id])
#
#   windows: the Windows shards of `windows-tests`, artifacts
#            `windows-timings-<shard>`;
#   linux:   the Linux shards of `validate-tests`, artifacts
#            `linux-timings-<shard>`.
#
# Every shard uploads the durations of the files it ran as one artifact.
# This downloads them from the given run (default: the latest successful
# scheduled CI run on main with a green `full-suite` job; a pull request's
# own run works too, for the files it adds) and writes their union, as
# measured, to `.github/test-timings/<platform>/<run-id>.json` through
# `scripts/test-timings.ts fold`. The starting map
# `.github/<platform>-test-timings.json` is never rewritten: every consumer
# stages it with the run files in increasing run order (`test-timings.ts
# stage`). A retry of the same run with the same numbers changes nothing; a
# retry with other numbers fails and keeps the first file.
#
# Needs `gh` (authenticated) and `bun`. Run from the repository root, then
# commit the new run file.
set -euo pipefail

usage() {
  echo "usage: $0 <windows|linux> [run-id]" >&2
  exit 2
}

platform="${1:-}"
case "$platform" in
  windows | linux) ;;
  *) usage ;;
esac
run="${2:-}"
if [ -n "$run" ] && ! [[ "$run" =~ ^[1-9][0-9]*$ ]]; then
  usage
fi
fold="$(dirname "$0")/../../scripts/test-timings.ts"

# The default is the latest successful scheduled run on main whose
# `full-suite` job passed: a complete run, so every shard measured its
# whole share. A push or pull request run may have run an affected subset,
# and a run that needed the recovery pass keeps its timings under
# `recovery-*` names this never folds in.
if [ -z "$run" ]; then
  for candidate in $(gh run list --workflow ci.yml --branch main --event schedule --status success \
    --limit 20 --json databaseId --jq '.[].databaseId'); do
    if [ "$(gh run view "$candidate" --json jobs \
      --jq '[.jobs[] | select(.name == "full-suite" and .conclusion == "success")] | length')" = "1" ]; then
      run="$candidate"
      break
    fi
  done
fi
[ -n "$run" ] || { echo "no CI run to read timings from" >&2; exit 1; }

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

if ! gh run download "$run" --pattern "${platform}-timings-*" --dir "$tmp"; then
  echo "could not download the ${platform}-timings artifacts of run $run" >&2
  exit 1
fi
bun "$fold" fold --platform "$platform" --run "$run" "$tmp"
