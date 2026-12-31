# Claude Code

Claude Code installs Open Second Brain through its marketplace subsystem. The
`mcpServers` block in the bundled `.claude-plugin/plugin.json`
auto-registers both MCP servers, so there is no explicit
`claude mcp add` step.

## 1. Install the plugin

```bash
claude plugin marketplace add itechmeat/open-second-brain
claude plugin install open-second-brain@open-second-brain
```

## 2. Publish the `o2b` CLI on PATH

Claude caches the plugin at a versioned path; locate the script:

```bash
O2B_SCRIPT="$(find ~/.claude/plugins/cache -path '*open-second-brain*/scripts/o2b' -type f 2>/dev/null | head -1)"
[ -n "$O2B_SCRIPT" ] || { echo "o2b installer not found in Claude plugin cache" >&2; exit 1; }
"$O2B_SCRIPT" install-cli
```

Or install the CLI from the registry instead (Bun is the only
prerequisite; do not also publish the launcher of the plugin with
`install-cli` on one machine):

```bash
bun add -g open-second-brain
```

## 3. Initialize the vault

```bash
o2b init --vault /path/to/vault --name "My Second Brain" \
    --agent-name "<chosen-agent-name>" --timezone "<chosen-tz>"
```

On a fresh machine `o2b init` creates the brain store in the vault's hidden
`.open-second-brain-store/` folder,
binds the vault to it, and makes this installation the dream owner (check
with `o2b dream owner`). A separate `o2b brain init` is not needed.

`o2b init` persists `vault`, `agent_name`, and `timezone` into
`~/.config/open-second-brain/config.yaml`. The auto-registered
servers call `o2b mcp` with no vault flags; the server reads the
persisted config at spawn time.

## 4. Verify

```bash
o2b doctor --vault /path/to/vault --repo .
claude plugin list
claude mcp list
```

`claude mcp list` must show
`plugin:open-second-brain:open-second-brain` with `✓ Connected`.
Run the daily-identity check from `install/prerequisites.md`.

## Native Windows

`claude.exe` on Windows starts the plugin's MCP servers from
`scripts\o2b.cmd`. Step 2 above is `bun run src\cli\main.ts install-cli`
from the plugin directory, and it writes `.cmd` launchers into
`%USERPROFILE%\.local\bin`. The lifecycle hooks are POSIX shell commands:
they run when Git for Windows is installed (Claude Code then uses Git
Bash) and are skipped under the PowerShell fallback. See
[`windows.md`](windows.md).

## Lifecycle hooks (auto-enabled)

The bundled `hooks/hooks.json` registers a `PostToolUse` hook
(matcher `Write|Edit|MultiEdit|apply_patch`). To watch the hook
fire end-to-end use
`--output-format=stream-json --verbose --include-hook-events`.

## Machine-enforce write protection (optional)

```bash
o2b brain protect --target claudecode --vault /path/to/vault --apply --yes
o2b brain unprotect --target claudecode --vault /path/to/vault
```

The sidecar manifest at
`<vault>/.open-second-brain/protect.lock.json` records exactly the
`permissions.deny` / `permissions.allow` entries Open Second Brain owns.

## A session that may only read (optional)

The plugin registers its two servers itself, so `o2b install --read-only` does
not apply here. With `OPEN_SECOND_BRAIN_MCP_READ_ONLY=1` in the environment the
servers start with, both refuse every call that writes. The hooks go on
recording the session, a nightly pass that starts from it goes on writing, and an agent with a shell can still run other commands
([what that does not stop](../docs/cli-reference.md#a-host-that-may-only-read)).

## A session that works for another one

```bash
OPEN_SECOND_BRAIN_SESSION_ROLE=child claude -p "<task>"
```

A session that starts this host headless to work for it sets the variable.
The started session then gets the rules and a line about its report, no
reminders, no pulse board, and only the tools for looking something up. Without the variable it is a main session. Whoever starts it
arranges a reader for its report. The whole list, and the cases nothing
covers: [Sessions that work for another session](../docs/how-it-works.md#sessions-that-work-for-another-session).

## Update

```bash
claude plugin marketplace update open-second-brain
claude plugin update open-second-brain@open-second-brain
```

## Uninstall

```bash
claude plugin uninstall open-second-brain@open-second-brain
claude plugin marketplace remove open-second-brain
o2b uninstall --apply-local --remove-cli
```

With the registry package, also remove the package:

```bash
bun remove -g open-second-brain
```
