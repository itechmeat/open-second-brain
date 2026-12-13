#!/usr/bin/env bash
# The `execution` job: compare what ran with what the verified plan
# assigned, and decide whether the complete recovery pass must run.
#
# Usage: .github/scripts/ci-execution.sh <evidence-dir>
#
# Reads the planning results and outputs (CHANGES, PLAN, VERIFIED, MODE,
# PY, MCP, MACOS) and the results of the five primary test jobs (LINUX,
# WINDOWS, PYTHON_JOB, MCP_JOB, MACOS_JOB). <evidence-dir> holds the
# downloaded `linux-failed-<k>`, `windows-failed-<k>` and `mcp-failed`
# uploads; a `plan-fault.txt` in one of them marks a job that failed
# because its plan could not be consumed, not because a test failed.
# Appends to $GITHUB_OUTPUT:
#
#   decision    none, affected, full (a verified full plan) or fallback
#               (no verified plan: every job ran its complete commands)
#   fault       none, transfer, test, skip, unexpected-run or cancelled
#   recover     true when the complete recovery pass must run
#   primary_ok  true when every primary job ended as the plan assigned
#
# A plan fault after dispatch (`transfer`) and a job that should have run
# and did not (`skip`) start the recovery pass. Only a transfer fault can
# still pass, with complete recovery results; a skip remains a coverage
# fault whatever the recovery shows. A test failure never starts a
# retry, and a verified none never starts recovery.
set -uo pipefail

evidence="${1:-}"
out="${GITHUB_OUTPUT:?}"

emit() {
  {
    echo "decision=$1"
    echo "fault=$2"
    echo "recover=$3"
    echo "primary_ok=$4"
  } >> "$out"
  echo "decision $1, fault $2, recover $3, primary jobs as assigned: $4"
  exit 0
}

marked() {
  # Whether an upload of the job named by its artifact prefix carries a plan fault.
  local prefix="$1"
  [ -n "$evidence" ] && [ -d "$evidence" ] || return 1
  find "$evidence" -path "*/${prefix}*/plan-fault.txt" -print -quit 2>/dev/null | grep -q .
}

jobs=(LINUX WINDOWS PYTHON_JOB MCP_JOB MACOS_JOB)
declare -A prefix=([LINUX]=linux-failed- [WINDOWS]=windows-failed- [MCP_JOB]=mcp-failed)

for job in "${jobs[@]}"; do
  [ "${!job:-}" = "cancelled" ] && emit "unknown" cancelled false false
done

if [ "${CHANGES:-}" = "success" ] && [ "${PLAN:-}" = "success" ] && [ "${VERIFIED:-}" = "true" ]; then
  decision="${MODE:-}"
else
  decision=fallback
fi

declare -A want
case "$decision" in
  none) for job in "${jobs[@]}"; do want[$job]=skipped; done ;;
  full | fallback) for job in "${jobs[@]}"; do want[$job]=success; done ;;
  affected)
    want[LINUX]=success
    want[WINDOWS]=success
    want[PYTHON_JOB]=$([ "${PY:-}" = "true" ] && echo success || echo skipped)
    want[MCP_JOB]=$([ "${MCP:-}" = "true" ] && echo success || echo skipped)
    want[MACOS_JOB]=$([ "${MACOS:-}" = "true" ] && echo success || echo skipped)
    ;;
  *) emit fallback skip true false ;;
esac

transfer=0
test=0
skip=0
extra=0
for job in "${jobs[@]}"; do
  got="${!job:-}"
  expected="${want[$job]}"
  [ "$got" = "$expected" ] && continue
  echo "$job ended $got, the plan assigned $expected"
  if [ "$expected" = "skipped" ]; then
    extra=1
  elif [ "$got" = "failure" ] && [ "$decision" = "affected" ] && [ -n "${prefix[$job]:-}" ] \
    && marked "${prefix[$job]}"; then
    transfer=1
  elif [ "$got" = "failure" ]; then
    test=1
  else
    skip=1
  fi
done

if [ "$extra" = 1 ]; then emit "$decision" unexpected-run false false; fi
if [ "$test" = 1 ]; then emit "$decision" test false false; fi
if [ "$skip" = 1 ]; then emit "$decision" skip true false; fi
if [ "$transfer" = 1 ]; then emit "$decision" transfer true false; fi
emit "$decision" none false true
