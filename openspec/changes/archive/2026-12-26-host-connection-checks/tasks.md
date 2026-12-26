# Tasks

Slices 1 to 4 can be built side by side, 2 and 3 by one builder because both change `src/cli/update.ts`; the output of 1 in that file comes after them. Slice 5 follows 1, slice 6 follows 4 and 5, slice 7 is last. Every slice starts with its test, which must fail on the code before it. `src/core/install/doctor-readiness.ts` is changed by 1, 4, 5 and 6: each keeps its logic elsewhere and adds only its entry there.

## 1. Repair (side by side with 2, 3 and 4)

- [x] 1.1 Test first: `tests/core/install/json-mcp-hand-edit.test.ts` for each host: the host saves its file and the update runs, with a hash and without one; the command changed; one of two entries removed; a key of the host in the entry, alone and beside a stale one; an entry of another vault with a record there and without one; a block of another shape; the two forms of OpenCode and its old file; the block of Aider; `tests/core/install/host-repair-law.test.ts`: generated host files (hosts, entries, other servers, indentation, times): only what exists and is stale is written, a second run changes no byte of any file, every changed file has its earlier bytes beside it.
- [x] 1.2 `src/core/install/manifest.ts` (the hash of parsed entries, the rule for our own commands), `adapters/_json-mcp.ts`, `aider.ts`, `copilot-cli.ts`, `opencode.ts`, `grok-config.ts`, `payload-host.ts`, `json-merge.ts`, `update.ts`.
- [x] 1.3 Test first: `tests/core/install/host-file-copy.test.ts`: bytes, mode and path of the copy; a folder that refuses it; a link; no copy without a change; the route over the command line of Codex and of Copilot CLI.
- [x] 1.4 `replaceHostFile` in `src/core/fs-atomic.ts`; `rules-block.ts` and every adapter that writes a host file; the paths in the results and in the output of install, update, setup and uninstall; the census of writes.
- [x] 1.5 Test, then fix: the printed fix lines repair the host; a kept entry that cannot start fails doctor and names the command. `src/core/install/doctor-readiness.ts`, `src/core/install/update.ts`, `src/cli/dispatch.ts`, `tests/core/doctor-readiness.test.ts`.

## 2. The watch service on macOS (side by side)

- [x] 2.1 Test first with the scripted manager: a label that stays 300 ms, one failed load, every load failed, a label that never goes, a label that is not loaded, `bootout` in progress, an answer of `print` that proves nothing, a changed unit file whose load fails, a wanted removal. `tests/core/install/pulse-watch-unit-launchd.test.ts`, `tests/cli/update-watch-restart.test.ts`, `tests/cli/update-watch-unit-store.test.ts`, `tests/cli/update-watch-unit-command.test.ts`.
- [x] 2.2 The wait and the attempts with an injected clock: `src/cli/install/pulse-watch-unit.ts`.
- [x] 2.3 The exit code in `src/cli/update.ts`; the line of the command links without its empty field in `src/cli/launcher.ts`.

## 3. Permissions of the config file (side by side; shares `src/cli/update.ts` with 2.3)

- [x] 3.1 Test first: modes 0040 and 0020, a mode that does not take, the dry run, another owner, no file. `tests/cli/update-config-permissions.test.ts`, `tests/cli/update-config-permissions-cli.test.ts`, `tests/core/doctor-config-permissions.test.ts`.
- [x] 3.2 `src/cli/update.ts`, `src/core/doctor.ts`.
- [x] 3.3 Test, then change: the old temporary file. `tests/python/test_config_temp_files.py`, `plugins/hermes/config.py`.

## 4. Hidden AGENTS.md (side by side)

- [x] 4.1 Test first: the three places, two parent levels, the home folder, imports (relative, `~`, absolute, a space, a letter beyond ASCII, a drive letter, in a code block, over two steps, a circle), no Claude Code, the four values of the setting, the excluded file, the link, the version. `tests/core/brain/writeback-contract-claude.test.ts`, `tests/core/doctor-readiness-claude.test.ts`.
- [x] 4.2 `src/core/paths/host-memory-facts.ts`, `src/core/paths/index.ts`, `src/core/brain/notes/writeback-contract.ts`, `src/core/install/doctor-readiness.ts`.

## 5. The connection over a process (after 1)

- [x] 5.1 Test first with a small server script: every tool, one missing, one renamed, two pages, a tool profile, an early end, silence, noise before the first answer, a value of the environment in the error output, a child that stays, an address, an unreadable entry, an entry that is switched off, a profile that the environment of the entry names. `tests/core/install/wire-probe.test.ts` and its fixture, `tests/core/install/connection-check.test.ts`.
- [x] 5.2 `src/core/install/wire-probe.ts`, `src/core/install/connection-check.ts`, `src/core/install/registered-entries.ts`, `src/core/install/open.ts`, `tests/contract/install-door.test.ts`; the census of started programs.
- [x] 5.3 The three places that show it: `src/cli/setup.ts`, `src/cli/install/install.ts`, `src/cli/dispatch.ts`, `src/core/install/doctor-readiness.ts`; `tests/cli/setup-connection.test.ts`, `tests/cli/install-verb.test.ts`, `tests/cli/mcp-connection-check.test.ts`. Test first with the real server of this checkout on a brain with upkeep waiting: every tool, no process left, no byte of the store or vault changed; `src/cli/dispatch.ts` and `src/mcp/server.ts` read the variable of the check.

## 6. Hidden skills (after 4)

- [x] 6.1 Test first with a stand-in for `claude`: enabled, disabled, one skill missing, no installation of ours, another answer, silence, no `claude`. `tests/core/install/skill-visibility.test.ts`.
- [x] 6.2 `src/core/install/skill-visibility.ts`, `src/core/install/open.ts`, `src/core/install/doctor-readiness.ts`.

## 7. Closing

- [x] 7.1 The files each hook, the start of a session, the tool server and `o2b update` load are those of the base.
- [x] 7.2 `docs/cli-reference.md`, `install.md`, `docs/catalog/setup.json` within the size of the index, the flag `json` of `doctor` in `src/cli/registrations/core/install.ts`, `CHANGELOG.md` under Unreleased.
- [x] 7.3 The generated files by their commands.
- [ ] 7.4 By hand: an update over ssh on a Mac with an older watch service; a setup of one real host. (No record of either is in the repository; the tests of the capability run both against stand-ins.)
