#!/usr/bin/env bash
# Refreshes the per-file durations a sharded test job splits the suite by,
# from what a CI run measured.
#
# Usage: .github/scripts/test-timings.sh <windows|linux> [run-id]
#        (or the wrappers windows-timings.sh / linux-timings.sh [run-id])
#
#   windows: `.github/windows-test-timings.json`, the Windows shards of
#            `windows-tests`, artifacts `windows-timings-<shard>`;
#   linux:   `.github/linux-test-timings.json`, the Linux shards of
#            `validate-tests`, artifacts `linux-timings-<shard>`.
#
# Every shard uploads the durations of the files it ran as one artifact.
# This downloads them from the given run (default: the latest successful
# scheduled CI run on main with a green `full-suite` job; a pull request's
# own run works too, for the files it adds),
# folds them into the committed file, and drops entries for test files that
# no longer exist.
# A file missing from the committed timings still runs: Bun gives it a
# default weight, so a stale file costs balance, never coverage.
#
# Needs `gh` (authenticated) and `jq`. Run from the repository root, then
# commit the result.
set -euo pipefail

platform="${1:-}"
case "$platform" in
  windows | linux) ;;
  *)
    echo "usage: $0 <windows|linux> [run-id]" >&2
    exit 2
    ;;
esac
timings=".github/${platform}-test-timings.json"
run="${2:-}"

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

gh run download "$run" --pattern "${platform}-timings-*" --dir "$tmp"
mapfile -t shards < <(find "$tmp" -name '*.json' | sort)
[ "${#shards[@]}" -gt 0 ] || { echo "run $run has no ${platform}-timings artifacts" >&2; exit 1; }

git ls-files 'tests/*.test.ts' | jq -R . | jq -s . > "$tmp/present.json"

# A measured file gets the mean of its committed and its new duration, a
# file measured for the first time gets the new one. Runners differ by 2x
# and more from one run to the next (Windows most of all), and replacing the
# numbers outright made the heaviest shard swing from one end to the other
# between runs. Keys are normalised to forward slashes in case a Windows
# shard wrote its own.
jq -s --slurpfile present "$tmp/present.json" '
  def norm: (.files // {}) | with_entries(.key |= gsub("\\\\"; "/"));
  (.[0] | norm) as $base
  | (reduce .[1:][] as $t ({}; . + ($t | norm))) as $measured
  | ($base + ($measured | with_entries(
      .value = (if $base[.key] == null then .value else (($base[.key] + .value) / 2 | round) end)
    ))) as $all
  | ($present[0] | map({ (.): true }) | add // {}) as $keep
  | { version: 1,
      files: ($all | with_entries(select($keep[.key])) | to_entries | sort_by(.key) | from_entries) }
' "$timings" "${shards[@]}" > "$tmp/merged.json"

mv "$tmp/merged.json" "$timings"
echo "updated $timings from run $run ($(jq '.files | length' "$timings") files, ${#shards[@]} shards)"
