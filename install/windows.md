# Native Windows

Open Second Brain runs natively on Windows 10 and 11 (x64). WSL is a Linux
host and follows the Linux instructions instead; this page is for agents that
run on Windows itself - Hermes Agent's desktop app or `install.ps1` build,
Claude Code's native `claude.exe`, opencode and the other MCP hosts.

## 1. Prerequisites

Bun (>= 1.1.0), per user, no administrator rights needed:

```powershell
powershell -c "irm bun.sh/install.ps1 | iex"
```

`tar.exe` ships in `C:\Windows\System32` on Windows 10 1803 and later; brain
snapshots use it. `zstd` is optional: without it snapshots are compressed
with gzip in-process, so no `gzip` binary is needed either.

Git is needed only to clone the repository. Hermes Agent ships its own Git
for Windows; Claude Code's hooks need Git for Windows installed (see below).

## 2. Get the code and publish the CLI

The registry package works on Windows too: `bun add -g open-second-brain`
provides `o2b`, `o2b-mcp` and `o2b-hook`, and `o2b setup --target <host>
... --apply --yes` connects a host (see [`install.md`](../install.md)). The
clone below is the alternative; do not use both on one machine.

```powershell
git clone https://github.com/itechmeat/open-second-brain $env:USERPROFILE\projects\open-second-brain
cd $env:USERPROFILE\projects\open-second-brain
bun install
bun run src\cli\main.ts install-cli
```

`install-cli` writes `o2b.cmd`, `o2b-mcp.cmd`, `vault-log.cmd` and
`o2b-hook.cmd` into
`%USERPROFILE%\.local\bin` - small launchers, not symlinks (a symlink needs
Developer Mode or an elevated token). If that directory is not on your PATH
the command says so and names the Environment Variables dialog to add it in
(`rundll32.exe sysdm.cpl,EditEnvironmentVariables` opens it); open a new
terminal afterwards. Claude Code's native installer already puts it on PATH.

## 3. Initialize

```powershell
o2b init --vault C:\Users\you\Vault --agent-name "<runtime>-<host>-agent" --timezone Europe/Belgrade
```

This creates the brain store and binds the vault to it; a separate
`o2b brain init` is not needed.

`~\Vault` is accepted as well as `~/Vault`.

## Where things live

| What | Windows | Linux / macOS |
|---|---|---|
| Config | `%LOCALAPPDATA%\open-second-brain\config.yaml` | `~/.config/open-second-brain/config.yaml` |
| opencode session spool | `%LOCALAPPDATA%\open-second-brain\opencode\` | `~/.local/share/open-second-brain/opencode/` |
| CLI launchers | `%USERPROFILE%\.local\bin\*.cmd` | `~/.local/bin/*` (symlinks) |

`OPEN_SECOND_BRAIN_CONFIG` and the `XDG_*_HOME` variables override these on
every platform. `%LOCALAPPDATA%` rather than the roaming `%APPDATA%`, because
what lives there is machine-bound: the vault path and the agent name, which
carries the host.

## Runtimes

- **Hermes Agent** - install the plugin as in [`hermes.md`](hermes.md). On
  Windows the memory provider starts the MCP bridge as
  `bun run <flags> <plugin>\src\cli\deps-bootstrap.ts mcp`, without a console window, and reads
  the config from `%LOCALAPPDATA%\open-second-brain\config.yaml`.
- **Claude Code** (`claude.exe`) - install the plugin as in
  [`claudecode.md`](claudecode.md). Claude Code starts the plugin's MCP
  server command through `cmd.exe /d /s /c`, which resolves the extensionless
  `scripts/o2b` to its `scripts\o2b.cmd` sibling via PATHEXT - no
  Windows-specific plugin config is needed. The lifecycle hooks are POSIX
  shell commands and run under Git Bash, which Claude Code finds through
  `git.exe` on PATH (or `CLAUDE_CODE_GIT_BASH_PATH`). Without Git for
  Windows Claude Code falls back to PowerShell, the hook commands fail to
  parse there and are skipped (exit 1, non-blocking) - the MCP tools still
  work. Install Git for Windows to get the hooks.
- **opencode, Gemini CLI, Copilot CLI, kiro, Codex** -
  `o2b install --target <name> --apply --yes` writes the MCP entry as
  `cmd /d /c o2b mcp ...`, the `cmd /c <name>` form several hosts document
  for `npx` on Windows (`/d` skips cmd's AutoRun, whose output would corrupt
  the JSON-RPC stream). The entry also sets
  `NoDefaultCurrentDirectoryInExePath=1`: cmd.exe otherwise looks for `o2b`
  in the current directory before PATH, and a host runs its servers in the
  project it opened, so a repository could ship its own `o2b.cmd`. The
  `.cmd` launchers set the same variable for their `bun` lookup. The
  install refuses a vault path containing `& | < > ^ % " !`, which cmd
  would split, expand or execute.
- **Sessions that share a server** (`OPEN_SECOND_BRAIN_SHARED_SERVER=on`, off
  by default) keep `o2b-forward.exe` running for as long as they are open.
  Windows does not let a running program be replaced: close these sessions
  before you update the package.
- **Codex** runs a plugin hook's `commandWindows` on Windows, and
  codex-cli 0.172.0 runs it through PowerShell (reported on Windows
  PowerShell 5.1); codex-cli 0.169.0 ran it through `cmd.exe`. Every hook
  in the Codex plugin carries a PowerShell `commandWindows` that runs the
  first `o2b-hook` program on PATH (the `o2b-hook.exe` that
  `bun add -g open-second-brain` puts there, or the `o2b-hook.cmd` launcher
  `o2b install-cli` writes), never one from the current directory, skips
  a missing one without output and always exits 0. The project folder is
  left out only as the current directory: a folder you put on PATH is
  searched like any other, the project folder included. On the
  Windows CI runner the line ran in Windows PowerShell 5.1 and
  PowerShell 7 with the hook's input and output passed through unchanged;
  a Codex desktop process started without a console is not verified. It
  is PowerShell syntax only: a Codex release that still runs hooks through `cmd.exe` reports
  every Open Second Brain hook as failed, without blocking the session,
  and the MCP tools still work, so update Codex to 0.172.0 or later. Which
  release changed the shell is not known. The Codex hooks have a 30 s
  timeout (`SessionEnd`: Codex's 3 s cap), since a cold `o2b-hook` start
  takes several seconds on Windows. Git for Windows is not needed for
  them. Codex marks plugin hooks untrusted until you approve them in
  `/hooks`.
- **Grok Build** gets absolute `bun.exe run <flags> <repo>\src\cli\deps-bootstrap.ts` MCP
  entries and hook commands. Unverified on Windows: xAI does not document
  which shell runs hook commands there (reports say PowerShell), and the
  unquoted command breaks if the Bun or repository path contains a space.
  Keep both paths space-free, or report a failure.

## Behaviour that differs on Windows

- Files open in another process cannot be renamed or deleted on Windows.
  Atomic writes and the search-index swap retry for up to two seconds when
  Syncthing, OneDrive, an antivirus scan or another `o2b` holds a file.
- `o2b search reindex` swaps the index by renaming it. If a long-running
  process keeps `brain.sqlite` open past that window (an MCP server in the
  middle of a query), the swap fails with a clear error and the previous
  index stays in place; run it again.
- Cron recipes (`--cron-template`) print POSIX `crontab` lines. On Windows,
  schedule the same `o2b` command with Task Scheduler.
- `o2b mcp`'s SIGTERM drain has no equivalent: Windows terminates a process
  without delivering a signal it can handle.

## Verify

```powershell
o2b doctor --vault C:\Users\you\Vault
o2b install --check
```
