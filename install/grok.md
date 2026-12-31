# Grok Build

`o2b install --target grok --apply` performs a native [Grok Build](https://docs.x.ai/build/overview)
integration in one pass, writing to grok's own primary config locations:

- **MCP servers** - registers `open-second-brain` and `open-second-brain-writer`
  in `${GROK_HOME:-$HOME/.grok}/config.toml` under `[mcp_servers.*]` (grok's
  highest-priority MCP source), each with an absolute command
  (`bun run <flags> <repo>/src/cli/deps-bootstrap.ts mcp ...`, the entry that
  first installs missing packages; the flags keep the files of
  the project folder from steering it). User-authored `[mcp_servers.*]` and
  other config sections are preserved.
- **Lifecycle hooks** - writes `${GROK_HOME:-$HOME/.grok}/hooks/open-second-brain.json`
  (grok's native, always-trusted hooks dir), again with absolute `bun` commands.

A command you change by hand in either file, or a hook you add to ours, is
kept: `o2b install` and `o2b update` then name the file, leave it as it is and
exit 4, and `--force` writes our form again. The other file is still brought
up to date. A server you switched off with `enabled = false` is no such change
and stays off. While kept commands lack the flags above, `o2b doctor` reports it.
Grok works with one brain at a time. When you registered it for another brain
since, `o2b update` leaves it there and names the `o2b install --target grok`
command for that brain, and the one that moves Grok back to this brain.
A hook of your own is safest in a file of its own beside ours.

Why an absolute command rather than a bare `o2b`: verified against live grok
0.2.45 (the session debug log), grok spawns MCP servers and hook scripts with a
restricted PATH that excludes `~/.local/bin`, so a bare `o2b` fails to spawn and
no tools load. The absolute `bun run` form is what grok actually
launches and handshakes in a session (71 + 5 tools registered, hooks dispatched).

## Install

On a fresh machine with the registry package, one command configures
the machine and the brain, runs this install and verifies it (see
[`install.md`](../install.md#install-from-the-registry)):

```bash
o2b setup --target grok --vault /path/to/vault --agent-name "<agent-name>" --timezone UTC --apply --yes
```

On a machine that is already configured, the adapter alone:

```bash
o2b install --target grok --apply --yes
```

Start grok (or press `r` in the `/mcps` and `/hooks` modals) to load them.
Confirm with `grok inspect` and, for a live check, `grok mcp doctor
open-second-brain`.

## What it provides

- **MCP servers** - `open-second-brain` (full Brain surface) and
  `open-second-brain-writer` (the always-loaded writer set). grok namespaces
  the tools as `open-second-brain__<tool>` / `open-second-brain-writer__<tool>`
  and the model reaches them through grok's `search_tool` / `use_tool`.
- **Active context inject** - `SessionStart` runs `hooks/active-inject.ts`,
  appending the rendered `Brain/active.md` digest so the agent sees live
  preferences without calling `brain_query` first.
- **Post-write reminder** - after a file-mutating tool (grok's `search_replace`,
  plus the Claude-style `Write` / `Edit` / `MultiEdit` / `apply_patch` aliases)
  `hooks/post-write-reminder.ts` appends the logging nudge.
- **Session capture and the stop-log guardrail** - the `Stop` / `SessionEnd`
  hooks capture the session and check that an artifact turn logged a Brain
  event, mirroring the Claude Code behavior. The capture hook writes the event
  down and returns; a background worker captures it, and after a session's end
  ends its lines on the pulse board and promotes recurring gaps when that is on.

Every hook is fail-soft: a missing vault or runtime error never breaks the grok
session.

grok's Brain writes (hook captures and tool calls) attribute to a **grok-specific
identity** derived from your configured `agent_name`: the host segment is kept and
the vendor token is swapped to `grok` (`claude-vps-agent` -> `grok-vps-agent`; a
name that does not fit the `<vendor>-<host>-agent` shape is prefixed with `grok-`).
So grok activity is distinguishable per runtime - and, in a shared multi-device
vault, per device - rather than logged under the shared identity. Both the MCP
env (`config.toml`) and the hooks file carry this same derived name.

## Importing grok sessions

grok stores each session as
`${GROK_HOME:-$HOME/.grok}/sessions/<encoded-cwd>/<id>/updates.jsonl` (an ACP
session-update stream). Import one session, or a directory of them, into the
Brain:

```bash
o2b brain import-session \
  ~/.grok/sessions/<encoded-cwd>/<session-id>/updates.jsonl \
  --vault /path/to/vault
```

Autodetect resolves the `grok` format; pass `--format grok` to force it. The
importer extracts `@o2b` markers from messages and replays `brain_feedback`
tool calls (grok's `open-second-brain__brain_feedback` is normalized to the
bare name first).

## Verify

```bash
o2b install --check --target grok
```

Reports drift when the `config.toml` MCP tables or the hooks file differ from
canonical (for example after an Open Second Brain upgrade, or if `bun`/the repo
moved - re-run apply to refresh the absolute paths).

A successful check prints:

<!-- expected-output: o2b install --check --target grok -->

```text
o2b install --check
--------------------
  grok          ok
```

This block is asserted against the adapter's real `verify()` output
by `tests/docs/install-verify-conformance.test.ts`, so it cannot
drift from the code.

## A host that may only read

```bash
o2b install --target grok --read-only --apply --yes
```

This registers `open-second-brain` alone, started with `--read-only`, and takes
the writer entry away: searches and reads are answered, a call that writes is
refused. Later installs and updates keep the choice, and `--allow-writes
--apply`, at your own terminal, takes it back. What it does not stop:
[CLI reference](../docs/cli-reference.md#a-host-that-may-only-read).

## A session that works for another one

```bash
OPEN_SECOND_BRAIN_SESSION_ROLE=child grok -p "<task>"
```

A session that starts this host headless to work for it sets the variable.
Its hooks then give the started session the rules and a line about its
report, no reminders and no pulse board. The servers offer only the tools for
looking something up, with a short instruction text, where this host hands
them the variable. Without the variable it is a main session. Whoever starts it
arranges a reader for its report. The whole list, and the cases nothing
covers: [Sessions that work for another session](../docs/how-it-works.md#sessions-that-work-for-another-session).

## Uninstall

```bash
o2b uninstall --target grok --apply
```

Removes the two `[mcp_servers.*]` tables from `config.toml` and deletes the
hooks file. Unrelated grok configuration (other MCP servers, `[cli]`,
`[marketplace]`) is left intact.

## Relationship to the Claude Code integration

Grok reads Claude Code configuration for compatibility (MCP from
`~/.claude.json`, hooks from `~/.claude/settings.json`). An operator who already
runs the Open Second Brain Claude Code integration may see some of it picked up
that way. The native `grok` target exists so that operators who run only grok
get a first-class, in-session-working install, and so grok sessions import
**into** the Brain (no compatibility path covers that direction). The
integration uses grok's own `config.toml` and hooks dir - it does not write into
the `~/.claude/` namespace.

## Notes

- Verified against grok 0.2.45 and its bundled docs (`~/.grok/docs/user-guide/`).
- `GROK_HOME` overrides the `~/.grok` base directory; the adapter honors it.
- The absolute `bun`/repo paths are resolved at install time. If you move the
  Open Second Brain checkout or change the `bun` binary, re-run
  `o2b install --target grok --apply --yes`.
- Rules: grok reads `AGENTS.md` and `CLAUDE.md` natively, so vault-level rules
  can travel as project instructions without any Open Second Brain involvement.
