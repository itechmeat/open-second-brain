#!/usr/bin/env bash
# Proves that the Linux test shards of one CI run together ran every test
# file, each in exactly one shard.
#
# Usage: .github/scripts/shard-coverage.sh <dir>
#
# <dir> holds the run's `linux-timings-<shard>` uploads, one JSON file each
# (`{ "files": { "<path>": <ms>, ... } }`). Under `--shard`, bun's
# `--update-timings` writes only the files that shard ran, so the keys of
# all uploads together are the files the run ran. They are compared with
# the test files git tracks. A tracked file no shard ran fails: a matrix
# that lists fewer shards than `--shard=k/N` cuts, or a cut that leaves a
# file out. A file two shards ran fails too: the shards then disagreed on
# where to cut, and the next change could as well leave a file out.
#
# Each shard's file count and summed test time are printed first, so the
# log of the first run after a change to the shards says how they split.
set -euo pipefail

dir="${1:?usage: shard-coverage.sh <dir>}"
mapfile -t uploads < <(find "$dir" -name '*.json' | sort)
[ "${#uploads[@]}" -gt 0 ] || { echo "::error::no shard timings under $dir" >&2; exit 1; }

for f in "${uploads[@]}"; do
  jq -r --arg name "$(basename "$(dirname "$f")")" \
    '"\($name): \(.files | length) files, \((([.files[]] | add) // 0) / 1000 | round) s of tests"' "$f"
done

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

git ls-files 'tests/*.test.ts' | sort > "$tmp/listed"
jq -r '.files | keys[] | gsub("\\\\"; "/")' "${uploads[@]}" | sort > "$tmp/ran"
uniq -d "$tmp/ran" > "$tmp/twice"
sort -u "$tmp/ran" > "$tmp/ran-once"
comm -23 "$tmp/listed" "$tmp/ran-once" > "$tmp/missing"
echo "$(wc -l < "$tmp/listed") tracked test files; the shards ran $(wc -l < "$tmp/ran-once")"

status=0
if [ -s "$tmp/missing" ]; then
  echo "::error::no shard ran $(wc -l < "$tmp/missing") tracked test files:" >&2
  cat "$tmp/missing" >&2
  status=1
fi
if [ -s "$tmp/twice" ]; then
  echo "::error::$(wc -l < "$tmp/twice") test files ran in more than one shard:" >&2
  cat "$tmp/twice" >&2
  status=1
fi
exit "$status"
