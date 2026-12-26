# Proposal

## Why

A broken connection between a host and Open Second Brain is noticed today only because an agent silently has no memory.

1. `o2b update` refuses to bring the entries of five hosts (Cursor, Kiro, Gemini CLI, OpenCode, Aider) up to date as soon as the host has saved its own settings file, and calls that a hand edit. For Copilot CLI it has no such rule and overwrites an entry changed by hand.
2. `o2b setup` calls a connection good after a check inside its own process. The command the host will start is never started.
3. A `CLAUDE.local.md`, a `.claude/CLAUDE.md` or a `CLAUDE.md` in a parent folder turns `AGENTS.md` off for Claude Code, and no check says so. The same holds for a disabled plugin.
4. On macOS an update can leave the watch service stopped, exit 0 and print a command that cannot start it.
5. The report on the permissions of the config file calls a file it could repair an error, and tells a user to change a file that is not theirs.

## What Changes

1. **Changed:** `o2b update` and `o2b install` judge the entries of Cursor, Kiro, Gemini CLI, OpenCode, Copilot CLI and Aider by their content; for all but Copilot CLI this replaces the time of the file. An entry changed by hand stays kept, an entry of another brain is left to that brain.
2. The bytes of an existing host file are copied beside it before every change, and the path is printed.
3. `o2b setup`, `o2b install --target <host> --check` and `o2b doctor --readiness` start the registered command and list its tools. Missing tools are named, and what could not be tried is "not checked".
4. `o2b doctor --readiness` finds every file and setting that keeps `AGENTS.md` from Claude Code, and names skills that are hidden there.
5. On macOS the update waits until the old service is gone, tries again a bounded number of times, and **changed:** exits 1 with the exact command when a service that ran does not run afterwards.
6. The report on the permissions of the config file is true for a file its owner cannot read, a file of someone else, a file system that keeps the old mode, and a dry run.

There is no new command, flag, setting or tool.

## Capabilities

New: `host-registration`, `host-connection`, `agent-instructions-check`, `machine-config-permissions`. Extended: `pulse-owner-asks`.

## Impact

`src/core/install/`, `src/core/fs-atomic.ts`, `src/core/doctor.ts`, `src/core/brain/notes/writeback-contract.ts`, `src/core/paths/host-memory-facts.ts`, `src/cli/setup.ts`, `src/cli/update.ts`, `src/cli/dispatch.ts`, `src/cli/launcher.ts`, `src/cli/install/`, `src/mcp/server.ts`, `src/core/runtime/`, `scripts/_shared-forward.sh`, `plugins/hermes/config.py`, `docs/cli-reference.md`, `install.md`, the catalog and the generated files. The field `written` of `install.lock.json` is filled for more hosts; its schema stays the same. No hook, no MCP tool, no change to the store or the vault.
