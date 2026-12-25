# shellcheck shell=bash
# Sourced by scripts/o2b and scripts/o2b-mcp after the Bun precheck.
#
# With OPEN_SECOND_BRAIN_SHARED_SERVER=on, a stdio `mcp` server is replaced
# by the native forwarder (native/forward/o2b-forward.c), which joins the
# session to the one shared MCP process of this user, code root, version and
# config (docs/mcp.md "Shared server"). Off by default. Everything else, a
# missing binary for this platform, and any other value of the switch keep
# today's path: a Bun server of the session's own. The forwarder itself
# falls back to that path whenever the shared process cannot serve.
#
# Usage: o2b_shared_forward <repo-root> mcp [argv...]   (returns when not taken)
o2b_shared_forward() {
  local root=$1
  shift
  [[ "${OPEN_SECOND_BRAIN_SHARED_SERVER:-}" == "on" ]] || return 0
  # A server started only to see whether it answers starts and joins no
  # shared process (CONNECTION_CHECK_ENV in src/core/runtime/connection-context.ts).
  [[ "${OPEN_SECOND_BRAIN_CONNECTION_CHECK:-}" != "1" ]] || return 0
  # The shared process itself (the watch service's start, or a start by
  # hand) runs with the runtime's repeating heap timer off
  # (SHARED_GC_TIMER_ENV in src/core/serving/shared-socket.ts), then returns to
  # the usual path.
  if [[ "$#" -eq 3 && "$1" == "brain" && "$2" == "pulse" && "$3" == "watch" ]] ||
    [[ "${1:-}" == "mcp" && "${2:-}" == "shared" && "${3:-}" == "serve" ]]; then
    export BUN_GC_TIMER_DISABLE=1
    # Never the identity or secret of the session whose shell started it
    # (SHARED_SESSION_ONLY_ENV in src/core/runtime/connection-context.ts).
    unset OPEN_SECOND_BRAIN_SECRETS_PASSPHRASE OPEN_SECOND_BRAIN_SESSION_ID CLAUDE_CODE_SESSION_ID \
      OPEN_SECOND_BRAIN_SESSION_ROLE OPEN_SECOND_BRAIN_LANE_ID OPEN_SECOND_BRAIN_WORK_ID \
      VAULT_AGENT_NAME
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
  local os arch
  case "$(uname -s)" in
    Linux) os=linux ;;
    Darwin) os=darwin ;;
    *) return 0 ;;
  esac
  case "$(uname -m)" in
    x86_64 | amd64) arch=x64 ;;
    aarch64 | arm64) arch=arm64 ;;
    *) return 0 ;;
  esac
  local forwarder="$root/native/forward/bin/$os-$arch/o2b-forward"
  [[ -x "$forwarder" ]] || return 0
  local bun
  bun=$(command -v bun) || return 0
  exec "$forwarder" "$root" "$bun" "$@"
}
