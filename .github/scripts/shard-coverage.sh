#!/usr/bin/env bash
# Proves that the test shards of one platform in one CI run together ran
# exactly the files they were assigned, each file once.
#
# Usage: .github/scripts/shard-coverage.sh <dir> [--platform linux|windows]
#          [--plan <plan.json>] [--prefix <artifact prefix>] [--shards <n>]
#          [--committed <timings file>]
#
# <dir> holds the run's timing uploads, one directory per shard named
# `<prefix><shard>` (default prefix `<platform>-timings-`, so
# `linux-timings-3`; a recovery pass uploads `recovery-linux-timings-3`),
# each with one JSON file `{ "files": { "<path>": <ms>, ... } }` and,
# from a run of an affected slice (required with --plan), `observed.txt`,
# one observed file per line. Bun's `--update-timings` writes only the files a shard ran, so the
# keys of the uploads are the files the run ran.
#
# Without --plan the run was complete: shards 1..4 on Linux and 1..10 on
# Windows (or --shards), cut natively, and their union must be every test
# file git tracks. With --plan the run was an affected subset: the shards
# are the plan's slices for the platform, each upload must hold exactly
# its slice, and their union is the plan's selection.
#
# Fails, naming what it found, on a missing or unexpected shard, a shard
# number outside the expected set, an upload with no JSON or more than
# one, an empty upload, an upload whose content is the staged timings the
# shards started from (`--committed`; CI passes the map
# `scripts/test-timings.ts stage` gives this revision, the default is the
# starting map), which is an input never written, so no execution, an
# affected upload without `observed.txt`, a file missing from every shard,
# a file no shard was assigned, a file two shards ran or one observed twice
# in a shard's batches, and a file run in a shard other than the one it
# was assigned to.
set -euo pipefail

dir=""
platform=linux
plan=""
prefix=""
shards=""
committed=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --platform) platform="$2"; shift 2 ;;
    --plan) plan="$2"; shift 2 ;;
    --prefix) prefix="$2"; shift 2 ;;
    --shards) shards="$2"; shift 2 ;;
    --committed) committed="$2"; shift 2 ;;
    -*) echo "unknown option $1" >&2; exit 2 ;;
    *) [ -z "$dir" ] || { echo "one directory only" >&2; exit 2; }; dir="$1"; shift ;;
  esac
done
[ -n "$dir" ] || { echo "usage: shard-coverage.sh <dir> [options]" >&2; exit 2; }
case "$platform" in
  linux) full_count=4 ;;
  windows) full_count=10 ;;
  *) echo "unknown platform '$platform'" >&2; exit 2 ;;
esac
prefix="${prefix:-${platform}-timings-}"
committed="${committed:-.github/${platform}-test-timings.json}"

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
status=0
fail() {
  echo "::error::$1" >&2
  status=1
}
norm() { tr '\\' '/'; }

# The expected shard numbers and, for a subset, each shard's assignment.
if [ -n "$plan" ]; then
  jq -e --arg p "$platform" '.mode == "affected" and (.slices[$p] | type == "array")' "$plan" >/dev/null \
    || { echo "::error::$plan is no affected plan with $platform slices" >&2; exit 1; }
  count=$(jq --arg p "$platform" '.slices[$p] | length' "$plan")
  jq -r '.selected[]' "$plan" | LC_ALL=C sort > "$tmp/listed"
  for ((k = 1; k <= count; k++)); do
    jq -r --arg p "$platform" --argjson k "$k" '.slices[$p][$k - 1][]' "$plan" | LC_ALL=C sort > "$tmp/assigned-$k"
  done
else
  count="${shards:-$full_count}"
  git ls-files 'tests/*.test.ts' | LC_ALL=C sort > "$tmp/listed"
fi
seq 1 "$count" > "$tmp/expected-ids"

: > "$tmp/ran"
: > "$tmp/found-ids"
[ -d "$dir" ] || { echo "::error::no uploads under $dir" >&2; exit 1; }
while IFS= read -r upload; do
  name=$(basename "$upload")
  id="${name#"$prefix"}"
  if [ "$id" = "$name" ] || ! [[ "$id" =~ ^[1-9][0-9]*$ ]]; then
    fail "unexpected upload $name: not a shard of $prefix"
    continue
  fi
  echo "$id" >> "$tmp/found-ids"
  mapfile -t jsons < <(find "$upload" -maxdepth 1 -name '*.json' -type f | LC_ALL=C sort)
  if [ "${#jsons[@]}" -ne 1 ]; then
    fail "$name holds ${#jsons[@]} timing files, not one"
    continue
  fi
  json="${jsons[0]}"
  if ! jq -e '.files | type == "object"' "$json" >/dev/null 2>&1; then
    fail "$name is no timings upload"
    continue
  fi
  jq -r '"\(input_filename | split("/") | .[-2]): \(.files | length) files, \((([.files[]] | add) // 0) / 1000 | round) s of tests"' "$json"
  if [ "$(jq '.files | length' "$json")" -eq 0 ]; then
    fail "$name is empty: the shard ran no file"
    continue
  fi
  if [ -f "$committed" ] && { cmp -s "$json" "$committed" \
    || jq -e --slurpfile c "$committed" '.files == $c[0].files' "$json" >/dev/null 2>&1; }; then
    fail "$name is the committed timings file, untouched: no execution wrote it"
    continue
  fi
  jq -r '.files | keys[]' "$json" | norm | LC_ALL=C sort > "$tmp/keys-$id"
  if [ -n "$plan" ] && [ ! -f "$upload/observed.txt" ]; then
    fail "$name holds no observed.txt: the affected slice's batches are unproven"
  fi
  if [ -f "$upload/observed.txt" ]; then
    norm < "$upload/observed.txt" | sed '/^$/d' | LC_ALL=C sort > "$tmp/observed-$id"
    if [ -n "$(uniq -d "$tmp/observed-$id")" ]; then
      fail "$name observed a file twice across its batches: $(uniq -d "$tmp/observed-$id" | tr '\n' ' ')"
    fi
    if ! LC_ALL=C sort -u "$tmp/observed-$id" | cmp -s - "$tmp/keys-$id"; then
      fail "$name timed other files than it observed"
    fi
  fi
  if [ -n "$plan" ] && [ -f "$tmp/assigned-$id" ] && ! cmp -s "$tmp/keys-$id" "$tmp/assigned-$id"; then
    fail "$name ran other files than its slice: $(LC_ALL=C comm -3 "$tmp/keys-$id" "$tmp/assigned-$id" | tr -d '\t' | tr '\n' ' ')"
  fi
  cat "$tmp/keys-$id" >> "$tmp/ran"
done < <(find "$dir" -mindepth 1 -maxdepth 1 -type d | LC_ALL=C sort)

LC_ALL=C sort -n "$tmp/found-ids" > "$tmp/found-sorted"
dupes=$(uniq -d "$tmp/found-sorted")
[ -z "$dupes" ] || fail "shard numbers uploaded twice: $(echo "$dupes" | tr '\n' ' ')"
missing_ids=$(LC_ALL=C comm -23 <(LC_ALL=C sort -u "$tmp/expected-ids") <(LC_ALL=C sort -u "$tmp/found-sorted") | sort -n | tr '\n' ' ')
extra_ids=$(LC_ALL=C comm -13 <(LC_ALL=C sort -u "$tmp/expected-ids") <(LC_ALL=C sort -u "$tmp/found-sorted") | sort -n | tr '\n' ' ')
[ -z "${missing_ids// /}" ] || fail "no upload from $platform shard(s) $missing_ids(expected $count)"
[ -z "${extra_ids// /}" ] || fail "upload from unexpected $platform shard(s) $extra_ids(expected $count)"

LC_ALL=C sort "$tmp/ran" > "$tmp/ran-sorted"
uniq -d "$tmp/ran-sorted" > "$tmp/twice"
LC_ALL=C sort -u "$tmp/ran-sorted" > "$tmp/ran-once"
LC_ALL=C comm -23 "$tmp/listed" "$tmp/ran-once" > "$tmp/missing"
LC_ALL=C comm -13 "$tmp/listed" "$tmp/ran-once" > "$tmp/unexpected"
echo "$(wc -l < "$tmp/listed") assigned test files; the $platform shards ran $(wc -l < "$tmp/ran-once")"
if [ -s "$tmp/missing" ]; then
  fail "no shard ran $(wc -l < "$tmp/missing") assigned test files:"
  cat "$tmp/missing" >&2
fi
if [ -s "$tmp/unexpected" ]; then
  fail "the shards ran $(wc -l < "$tmp/unexpected") files nobody assigned:"
  cat "$tmp/unexpected" >&2
fi
if [ -s "$tmp/twice" ]; then
  fail "$(wc -l < "$tmp/twice") test files ran in more than one shard:"
  cat "$tmp/twice" >&2
fi
exit "$status"
