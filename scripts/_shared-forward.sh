# shellcheck shell=bash
# Sourced by scripts/o2b and scripts/o2b-mcp after the Bun precheck.
#
# With the switch OPEN_SECOND_BRAIN_SHARED_SERVER on, a stdio `mcp` server is
# replaced by the native forwarder (native/forward/o2b-forward.c), which joins
# the session to the one shared MCP process of this user, code root, version
# and config (docs/mcp.md "Shared server"). Everything else, and a missing
# binary for this platform, keep the ordinary path: a Bun server of the
# session's own. The forwarder itself falls back to that path whenever the
# shared process cannot serve.
#
# The words of the switch are those of `onOffWord` in src/core/text/shared-names.ts, and
# tests/scripts/shared-switch.test.ts holds every reader to them. This file
# reads the variable only, never the machine setting `mcp_shared_server`: every
# start of a session passes here, so it starts no program and opens no file.
#
# Usage: o2b_shared_forward <repo-root> mcp [argv...]   (returns when not taken)
o2b_shared_forward() {
  local root=$1
  shift
  # An absent switch, and a value that is no word (MCP_SHARED_SERVER there).
  local wanted=off
  # Spaces and tabs around the word do not count. Letter case by pattern: the
  # bash 3.2 of macOS has no expansion for it.
  local blank=$' \t' word=${OPEN_SECOND_BRAIN_SHARED_SERVER:-}
  word=${word#"${word%%[!$blank]*}"}
  word=${word%"${word##*[!$blank]}"}
  case "$word" in
    [Oo][Nn] | 1 | [Tt][Rr][Uu][Ee] | [Yy][Ee][Ss]) wanted=on ;;
    [Oo][Ff][Ff] | 0 | [Ff][Aa][Ll][Ss][Ee] | [Nn][Oo]) wanted=off ;;
  esac
  [[ "$wanted" == "on" ]] || return 0
  # A server started only to see whether it answers starts and joins no
  # shared process (CONNECTION_CHECK_ENV in src/core/runtime/connection-context.ts).
  [[ "${OPEN_SECOND_BRAIN_CONNECTION_CHECK:-}" != "1" ]] || return 0
  # The shared process itself (the watch service's start, or a start by
  # hand) runs with the runtime's repeating heap timer off
  # (SHARED_GC_TIMER_ENV in src/core/serving/shared-socket.ts), then returns to
  # the usual path. What belongs to one session it takes out itself, once it
  # serves: a watch service that runs by itself after all keeps it.
  if [[ "$#" -eq 3 && "$1" == "brain" && "$2" == "pulse" && "$3" == "watch" ]] ||
    [[ "${1:-}" == "mcp" && "${2:-}" == "shared" && "${3:-}" == "serve" ]]; then
    export BUN_GC_TIMER_DISABLE=1
    return 0
  fi
  [[ "${1:-}" == "mcp" ]] || return 0
  # Management verbs, HTTP and probes are not shared (the shared process
  # refuses the dream executor itself, and the forwarder then falls back).
  case "${2:-}" in token | shared | http) return 0 ;; esac
  local word previous=""
  for word in "${@:2}"; do
    case "$word" in
      --probe | --transport=http | -h | --help) return 0 ;;
    esac
    if [[ "$previous" == "--transport" && "$word" == "http" ]]; then return 0; fi
    previous=$word
  done
  local platform
  case "$(uname -sm)" in
    "Linux x86_64" | "Linux amd64") platform=linux-x64 ;;
    "Linux aarch64" | "Linux arm64") platform=linux-arm64 ;;
    "Darwin x86_64" | "Darwin amd64") platform=darwin-x64 ;;
    "Darwin aarch64" | "Darwin arm64") platform=darwin-arm64 ;;
    *) return 0 ;;
  esac
  local forwarder="$root/native/forward/bin/$platform/o2b-forward"
  [[ -x "$forwarder" ]] || return 0
  local bun
  bun=$(command -v bun) || return 0
  # A program this machine cannot run, or one that an update left half written
  # and that dies at its start (the shell says why): a server of the session's
  # own. After the exec nobody could tell any more.
  "$forwarder" --surroundings </dev/null >/dev/null || return 0
  shopt -s execfail
  exec "$forwarder" "$root" "$bun" "$@" || true
  shopt -u execfail
}
