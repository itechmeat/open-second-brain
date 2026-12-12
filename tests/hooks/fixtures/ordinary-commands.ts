/**
 * Ordinary shell commands a main session and a subagent run, for the
 * pulse gate's matcher (closure review of the project names, finding 3):
 * none of them runs an owner's command, so none may be denied, neither
 * as an owner's verb nor as the bridge's write. Reads of the board and
 * the settings, writes of settings that are not the owner's with
 * expansions in flag values and operands, git, bun, npm, searches with
 * globs, launchers, pipelines and here-documents.
 */
export const ORDINARY_COMMANDS: ReadonlyArray<string> = [
  // Reads of the board and of the settings.
  "o2b brain pulse list --json",
  "o2b brain pulse show al4",
  'o2b brain pulse list --project "$(basename "$PWD")"',
  'o2b brain pulse --project="$P" list',
  'o2b brain pulse show "$TOKEN"',
  "o2b brain pulse show ${N:-5}",
  "o2b brain settings get pulse.project_names",
  'o2b brain settings get "$KEY"',
  "o2b brain settings list --json",
  // Settings writes of keys that are not the owner's, with expansions.
  'o2b brain settings set --vault="$PWD" pulse.turn_reminder false',
  'o2b brain settings set --vault "$PWD" pulse.turn_reminder true',
  "o2b brain settings set --vault=$HOME/vault recall.k 5",
  'o2b brain settings set --vault="$(pwd)" view.about_me_limit 20',
  'o2b brain settings set pulse.turn_reminder "$REMIND"',
  'o2b brain settings unset --vault "$VAULT" view.about_me_limit',
  'o2b brain settings set --agent="$AGENT" dream.auto false',
  'o2b brain settings set view.about_me_limit "${LIMIT%%.*}"',
  'o2b brain settings set --json --vault="$HOME/notes" recall.k "$K"',
  // Other reads through the binary and the bridge.
  'o2b brain search "$Q" --limit 5',
  "o2b brain search $Q",
  "o2b status --json",
  "o2b brain dream status",
  "o2b tool-call brain_pulse --tool-arg op=read",
  'o2b tool-call brain_search --tool-arg "query=$Q"',
  'o2b tool-call brain_pulse --tool-arg op=read --tool-arg "scope=$SCOPE"',
  '"$(command -v o2b)" brain pulse list',
  'bun "$ROOT/src/cli/main.ts" brain pulse show 5',
  'cd "$(git rev-parse --show-toplevel)" && o2b brain pulse list',
  'export PATH="$HOME/.bun/bin:$PATH"; o2b brain pulse show 5',
  'test -n "$X" && o2b brain pulse show "$X"',
  // Launchers and lookups.
  "command -v o2b",
  "which o2b && o2b --version",
  "sudo -n true",
  "env NODE_ENV=test bun test tests/hooks",
  "env VAR=x o2b brain pulse list",
  "time bun test tests/core/pulse",
  "timeout 60 bun test tests/mcp",
  'nohup bun run watch > "$LOG" 2>&1 &',
  // Version control, builds and tests.
  "git status --short",
  'git -C "$WT" log --oneline -5',
  'git commit --no-verify -m "wip: gate fixes for o2b brain pulse adopt"',
  "git diff --stat -- hooks/ src/",
  "bun test tests/hooks/*.test.ts --parallel",
  "bun run typecheck",
  "bun x tsc --noEmit",
  "npm run build",
  'npx -y prettier --check "src/**/*.ts"',
  '"$BUN" test tests/hooks',
  "$EDITOR notes.md",
  "$EDITOR $FILE",
  '"$BUN" $FLAGS test tests/hooks',
  'bash -c "cd $WT && bun test"',
  "bash -lc 'o2b brain pulse list'",
  // Searches with globs, pipelines and xargs.
  'grep -rn "o2b brain pulse" docs/*.md | head -5',
  "ls *.md | xargs -n 1 wc -l",
  "find . -name '*.ts' -print0 | xargs -0 grep -l runsPulseWrite",
  "xargs -I{} git show {} < commits.txt",
  'zg --rg -F "o2b brain pulse adopt"',
  "printf '%s\\n' \"$@\" | sort",
  'echo "$@"',
  'for f in tests/hooks/*.test.ts; do echo "$f"; done',
  '[ -f "$F" ] && cat "$F"',
  // Temporary folders.
  "T=$(mktemp -d) && echo $T",
  'mkdir -p "$T/home" "$T/cfg"',
  'rm -rf "$T"',
  // Here-documents whose lines name only reads.
  "cat <<'EOF' > notes.md\no2b brain pulse show 5\nEOF",
  "cat <<EOF\nrun $HOME/bin/o2b brain pulse list\nEOF",
  "openspec validate pulse-project-names --strict",
];
