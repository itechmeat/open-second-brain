#!/usr/bin/env bash
# The verdict of a required check: `validate`, `windows` or `full-suite`.
#
# Usage: .github/scripts/ci-verdict.sh <validate|windows|full-suite>
#
# Every input is a job result or an output the check reads through
# `needs`:
#
#   CHANGES PLAN          the planning jobs' results
#   VERIFIED MODE         the plan job's verdict (true, none|affected|full)
#   PY MCP MACOS          the verified auxiliary assignments
#   EXECUTION             the execution job's result, and its outputs
#   DECISION FAULT RECOVER PRIMARY_OK
#   FORWARDER MCP_JOB MACOS_JOB
#   R_LINUX R_WINDOWS R_PYTHON R_MCP R_MACOS   the recovery jobs
#   STATIC PYTHON_JOB LINUX                    validate only
#   WINDOWS                                    windows only
#   all of the above, HERMES, VALIDATE and WINDOWS_CHECK   full-suite
#
# Passing results by decision (`openspec` design, section 4):
#
#   none      both planning jobs and execution succeeded, every test job
#             and every recovery job skipped
#   affected  the assigned jobs succeeded, exactly the disabled
#             assignments skipped, recovery skipped
#   full      every primary test job succeeded, recovery skipped; this
#             includes the early fallback of an unverified plan
#   recovery  all five recovery jobs succeeded after a transfer fault,
#             with no test failure, cancellation or unexpected skip
#
# Everything else fails, a cancelled or skipped required job included.
# The forwarder must succeed for both checks and the static job for
# `validate`. Exact shard coverage is proven by the steps after this one.
# The script can be sourced: `verdict <check>` then returns the status.
set -uo pipefail

all_are() {
  local want="$1"
  shift
  local name
  for name in "$@"; do
    [ "${!name:-}" = "$want" ] || return 1
  done
}

expect_flag() {
  # The result a job must have when its assignment flag is true or false.
  local job="$1" flag="$2"
  if [ "${!flag:-}" = "true" ]; then
    [ "${!job:-}" = "success" ]
  else
    [ "${!job:-}" = "skipped" ]
  fi
}

recovery=(R_LINUX R_WINDOWS R_PYTHON R_MCP R_MACOS)

effective() {
  if [ "${CHANGES:-}" = "success" ] && [ "${PLAN:-}" = "success" ] && [ "${VERIFIED:-}" = "true" ]; then
    case "${MODE:-}" in none | affected | full) echo "$MODE" ;; *) echo invalid ;; esac
  else
    echo fallback
  fi
}

# The test jobs one check reads directly.
own_jobs() {
  case "$1" in
    validate) echo LINUX PYTHON_JOB MCP_JOB MACOS_JOB ;;
    windows) echo WINDOWS MCP_JOB MACOS_JOB ;;
    full-suite) echo LINUX WINDOWS PYTHON_JOB MCP_JOB MACOS_JOB ;;
  esac
}

recovered() {
  [ "${EXECUTION:-}" = "success" ] && [ "${RECOVER:-}" = "true" ] && [ "${FAULT:-}" = "transfer" ] \
    && all_are success "${recovery[@]}"
}

verdict() {
  local check="$1" mode
  mode=$(effective)
  local -a own
  read -r -a own <<< "$(own_jobs "$check")"
  [ "${#own[@]}" -gt 0 ] || { echo "unknown check '$check'"; return 2; }

  [ "${FORWARDER:-}" = "success" ] || { echo "the forwarder ended ${FORWARDER:-without a result}"; return 1; }
  if [ "$check" != "windows" ]; then
    [ "${STATIC:-}" = "success" ] || { echo "the static checks ended ${STATIC:-without a result}"; return 1; }
  fi
  if [ "$check" = "full-suite" ]; then
    all_are success HERMES VALIDATE WINDOWS_CHECK \
      || { echo "a required check or the plugin scan did not pass"; return 1; }
  fi

  if [ "${RECOVER:-}" = "true" ]; then
    recovered || { echo "the recovery pass did not prove a complete run"; return 1; }
    echo "the complete recovery pass replaced a lost plan"
    return 0
  fi
  [ "${EXECUTION:-}" = "success" ] || { echo "execution ended ${EXECUTION:-without a result}"; return 1; }
  [ "${RECOVER:-}" = "false" ] || { echo "execution gave no recovery decision"; return 1; }
  [ "${PRIMARY_OK:-}" = "true" ] || { echo "the test jobs did not end as the plan assigned"; return 1; }
  all_are skipped "${recovery[@]}" || { echo "a recovery job ran without a recovery decision"; return 1; }
  [ "${DECISION:-}" = "$mode" ] || { echo "execution decided ${DECISION:-nothing}, the plan is $mode"; return 1; }

  case "$mode" in
    none)
      [ "$check" != "full-suite" ] || { echo "a verified none plan has no complete result"; return 1; }
      all_are skipped "${own[@]}" || { echo "a test job ran on a verified none plan"; return 1; }
      ;;
    affected)
      [ "$check" != "full-suite" ] || { echo "an affected plan has no complete result"; return 1; }
      local job
      for job in "${own[@]}"; do
        case "$job" in
          LINUX | WINDOWS) [ "${!job:-}" = "success" ] || { echo "$job ended ${!job:-}"; return 1; } ;;
          PYTHON_JOB) expect_flag PYTHON_JOB PY || { echo "Python ended ${PYTHON_JOB:-} for $PY"; return 1; } ;;
          MCP_JOB) expect_flag MCP_JOB MCP || { echo "shared MCP ended ${MCP_JOB:-} for $MCP"; return 1; } ;;
          MACOS_JOB) expect_flag MACOS_JOB MACOS || { echo "macOS ended ${MACOS_JOB:-} for $MACOS"; return 1; } ;;
        esac
      done
      ;;
    full | fallback)
      all_are success "${own[@]}" || { echo "a complete test job did not pass"; return 1; }
      ;;
    *)
      echo "the plan mode is not usable"
      return 1
      ;;
  esac
  echo "$check: $mode run passed"
  return 0
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  verdict "${1:?usage: ci-verdict.sh <validate|windows|full-suite>}"
  exit $?
fi
