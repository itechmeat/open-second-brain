#!/usr/bin/env bash
# Writes two outputs to $GITHUB_OUTPUT.
#
# `code=true|false`: false only for a pull request whose every changed file
# is prose or an image under docs/, or Markdown at the repository root or
# under .github/. Anything else - a push, any code, test, fixture, script,
# skill, hook, plugin, manifest or workflow change, a non-prose file under
# docs/, or a diff that cannot be read - is true, so a doubtful case runs
# the full gate. A rename counts as its removed and its added path. Only the Windows shards use it: the Linux suite always
# runs, because some tests read docs/ and CHANGELOG.md.
#
# Needs a checkout of the pull_request merge commit with fetch-depth 2: its
# first parent is the base tip, so HEAD^1..HEAD is exactly the PR's change.
# A root README, LICENSE or SECURITY edit also changes its copy under
# plugins/codex/, so it counts as code.
#
# `delta=light|full`: light only for a follow-up push to a pull request
# whose previous head already passed this workflow, when the push changed
# nothing but prose (as above) or the version line of a version carrier.
# Every one of these must hold, or the delta is full:
#   - the event is `pull_request` with action `synchronize`, and the
#     previous head (PR_BEFORE), the new head (PR_AFTER) and the base tip
#     (PR_BASE) are all known;
#   - GitHub's compare of PR_BEFORE...PR_AFTER says the new head is purely
#     ahead (no rebase, no force push: status `ahead`, nothing behind, the
#     merge base is PR_BEFORE) and lists fewer files than the API's cap;
#   - this workflow has a successful pull_request run for head PR_BEFORE
#     over the same base tip (a base that moved since is a combination no
#     run proved);
#   - every file the push changed is prose, or a modified version carrier
#     whose every changed line is its version line; a renamed or copied
#     file is light only when both its previous and its new path are
#     prose, a removed or added file only when its own path is, a file
#     whose mode or type changed never, and a status not named here never.
# Any API error, unreadable answer or doubt is full. A light delta skips
# the Windows shards and the macOS package job and nothing else.
# `validate` runs its whole suite on every head, light or not: which tests
# a prose or version line reaches cannot be listed from the tree. The
# version flows through most of the product (the CLI, the MCP handshake,
# the update and stale-server checks), and the product reads Markdown from
# folders chosen at run time (agent instruction files, notes) where the
# CLI test helper's default working folder is the repository root, so no
# static list of the tests that read those files can be shown complete.
#
# A light run is itself a successful run for its head, and a later light
# push builds on it. That is sound because light deltas compose: every
# head of such a chain differs from the last fully verified head only in
# prose and version lines, and `validate` runs every Linux test on every
# head. What the skipped jobs add are the Windows-only and macOS-only
# paths: the Windows-only tests that read a version compare the version
# the launcher prints with `package.json`, which one version line moves
# together, and none of them names a prose file; the macOS job installs
# the packed package, which `validate` also does on Linux. Only those two
# jobs skip on this output; the `windows` check reads it only to tell
# shards skipped on purpose from shards skipped by a fault
# (`tests/scripts/ci-scope.test.ts` holds both). A push to main and the
# release workflow never read it.
#
# The API is read with the job token (`actions: read`, `contents: read`);
# CI_SCOPE_API names a command that takes an API path and prints the JSON
# answer, so a test can stand in for GitHub.
set -euo pipefail

out="${GITHUB_OUTPUT:-/dev/stdout}"

prose='^(docs/.*\.(md|txt|png|jpe?g|gif|svg|webp)|[^/]+\.md|\.github/.*\.md)$'

# ---------------------------------------------------------------------------
# code

code_scope() {
  if [ "${GITHUB_EVENT_NAME:-}" != "pull_request" ]; then
    echo true
    return
  fi
  local changed
  # --no-renames: a rename is listed as its removed and its added path, so
  # a code file moved to a prose name still counts as code.
  if ! changed=$(git diff --no-renames --name-only HEAD^1 HEAD 2> /dev/null) || [ -z "$changed" ]; then
    echo true
    return
  fi
  printf '%s\n' "$changed" >&2
  # No `grep -q` here: it exits at the first match, the printf then dies of
  # SIGPIPE on a long list, and under pipefail the pipeline reads as "no
  # code file", which skipped the Windows shards of a large code change.
  if printf '%s\n' "$changed" | grep -vE "$prose" > /dev/null; then
    echo true
  else
    echo false
  fi
}

# ---------------------------------------------------------------------------
# delta

# The most files GitHub's compare answer lists; an answer this long may be cut.
COMPARE_FILES_CAP=300

SHA_RE='^[0-9a-f]{40}$'
SEMVER='[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?'

api() {
  if [ -n "${CI_SCOPE_API:-}" ]; then
    "$CI_SCOPE_API" "$1"
    return
  fi
  curl -fsS --max-time 20 \
    -H "Authorization: Bearer ${GITHUB_TOKEN:?}" \
    -H "Accept: application/vnd.github+json" \
    -H "X-GitHub-Api-Version: 2022-11-28" \
    "${GITHUB_API_URL:-https://api.github.com}/$1"
}

# The version line of a version carrier, and the context line that must
# stand right above it where the file holds other version lines ("" when
# the file holds one).
carrier_line() {
  case "$1" in
    package.json | .claude-plugin/plugin.json | .codex-plugin/plugin.json | \
      plugins/codex/.codex-plugin/plugin.json | openclaw.plugin.json)
      printf '%s\n%s\n' "^  \"version\": \"$SEMVER\",\$" ""
      ;;
    plugin.yaml | plugins/hermes/plugin.yaml)
      printf '%s\n%s\n' "^version: \"$SEMVER\"\$" ""
      ;;
    pyproject.toml)
      printf '%s\n%s\n' "^version = \"$SEMVER\"\$" ""
      ;;
    uv.lock)
      printf '%s\n%s\n' "^version = \"$SEMVER\"\$" '^name = "open-second-brain"$'
      ;;
    openclaw/index.js)
      printf '%s\n%s\n' "^  version: \"$SEMVER\",\$" '^  name: "open-second-brain",$'
      ;;
    *)
      return 1
      ;;
  esac
}

# Whether `patch` (a unified diff hunk list) changes nothing but the
# version line of `file`: every removed or added line is that line, as
# many added as removed, each right under the required context line.
version_only() {
  local file="$1" patch="$2" lines version anchor
  lines=$(carrier_line "$file") || return 1
  version=$(sed -n 1p <<< "$lines")
  anchor=$(sed -n 2p <<< "$lines")
  local added=0 removed=0 above="" line body
  while IFS= read -r line; do
    case "$line" in
      @@*)
        above=""
        ;;
      [+-]*)
        body="${line:1}"
        grep -qE "$version" <<< "$body" || return 1
        if [ -n "$anchor" ]; then grep -qE "$anchor" <<< "$above" || return 1; fi
        if [ "${line:0:1}" = "+" ]; then added=$((added + 1)); else removed=$((removed + 1)); fi
        ;;
      " "*)
        above="${line:1}"
        ;;
      \\*)
        # "\ No newline at end of file"
        ;;
      *)
        return 1
        ;;
    esac
  done <<< "$patch"
  [ "$added" -ge 1 ] && [ "$added" -eq "$removed" ]
}

# Prints `light` or `full`, and why on stderr.
delta_scope() {
  full() {
    echo "delta: full ($1)" >&2
    echo full
  }
  [ "${GITHUB_EVENT_NAME:-}" = "pull_request" ] || { full "not a pull request"; return; }
  [ "${PR_ACTION:-}" = "synchronize" ] || { full "not a follow-up push"; return; }
  local before="${PR_BEFORE:-}" after="${PR_AFTER:-}" base="${PR_BASE:-}" repo="${GITHUB_REPOSITORY:-}"
  if ! [[ "$before" =~ $SHA_RE && "$after" =~ $SHA_RE && "$base" =~ $SHA_RE ]] || [ -z "$repo" ] ||
    [ "$before" = "0000000000000000000000000000000000000000" ]; then
    full "the previous head, the new head or the base is unknown"
    return
  fi

  local compare
  compare=$(api "repos/$repo/compare/$before...$after") || { full "compare unreadable"; return; }
  local shape
  shape=$(jq -r '[.status, (.behind_by|tostring), (.ahead_by|tostring), .merge_base_commit.sha, (.files|length|tostring)] | join(" ")' \
    <<< "$compare" 2> /dev/null) || { full "compare unreadable"; return; }
  local status behind ahead merge_base files
  read -r status behind ahead merge_base files <<< "$shape"
  if [ "$status" != "ahead" ] || [ "$behind" != "0" ] || [ "$merge_base" != "$before" ] ||
    ! [[ "$ahead" =~ ^[1-9][0-9]*$ ]]; then
    full "the new head is not purely ahead of the previous one"
    return
  fi
  if ! [[ "$files" =~ ^[0-9]+$ ]] || [ "$files" -eq 0 ] || [ "$files" -ge "$COMPARE_FILES_CAP" ]; then
    full "the compare lists no files or may be cut"
    return
  fi

  local runs proven
  runs=$(api "repos/$repo/actions/workflows/ci.yml/runs?head_sha=$before&event=pull_request&status=success&per_page=50") ||
    { full "runs unreadable"; return; }
  proven=$(jq -r --arg sha "$before" --arg base "$base" \
    '[.workflow_runs[]? | select(.head_sha == $sha and .event == "pull_request" and .conclusion == "success" and ((.pull_requests // []) | any(.base.sha == $base)))] | length' \
    <<< "$runs" 2> /dev/null) || { full "runs unreadable"; return; }
  if ! [[ "$proven" =~ ^[0-9]+$ ]] || [ "$proven" -eq 0 ]; then
    full "no successful run of the previous head over the same base"
    return
  fi

  local i name file_status previous patch
  for ((i = 0; i < files; i++)); do
    name=$(jq -r ".files[$i].filename // \"\"" <<< "$compare")
    [ -n "$name" ] || { full "a file without a name"; return; }
    file_status=$(jq -r ".files[$i].status // \"\"" <<< "$compare")
    # Every status the compare can give a file is named here; any other
    # (or none) is full. A path is light only when it is prose, so a file
    # is never judged by its new name alone.
    case "$file_status" in
      added | removed | unchanged)
        # An added or removed file changes only its own path.
        [[ "$name" =~ $prose ]] && continue
        ;;
      renamed | copied)
        # Both the previous and the new path must be prose: a code file
        # moved to a prose name removes (or doubles) the code file.
        previous=$(jq -r ".files[$i].previous_filename // \"\"" <<< "$compare")
        [[ "$name" =~ $prose && "$previous" =~ $prose ]] && continue
        full "$name (from ${previous:-an unnamed path}) is more than a prose rename"
        return
        ;;
      modified)
        [[ "$name" =~ $prose ]] && continue
        patch=$(jq -r ".files[$i].patch // \"\"" <<< "$compare")
        [ -n "$patch" ] && version_only "$name" "$patch" && continue
        ;;
      changed)
        # A mode or type change, which a text diff does not show.
        full "$name changed mode or type"
        return
        ;;
      *)
        full "$name has a status this script does not know (${file_status:-none})"
        return
        ;;
    esac
    full "$name is more than prose or a version line"
    return
  done
  echo "delta: light" >&2
  echo light
}

echo "code=$(code_scope)" >> "$out"
delta=$(delta_scope) || delta=full
[ "$delta" = "light" ] || delta=full
echo "delta=$delta" >> "$out"
