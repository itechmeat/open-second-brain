# Design

## Context

Read in the source before this design:

1. `src/core/install/manifest.ts` holds the rule for a hand edit: `editedByHand` compares a part of a host's file with a recorded hash and, where none was recorded, asks whether a version of ours could have written it. Only the adapters of Codex and Grok Build use it. `_json-mcp.ts` (Cursor, Kiro, Gemini CLI), `opencode.ts` and `aider.ts` compare the time of the file with the time of the install, and `copilot-cli.ts` has no rule.
2. `otherBrain`, which leaves an entry that names another vault to that vault, exists for Codex and Grok Build only.
3. `runUpdate` (`src/core/install/update.ts`) never adds a host whose file holds no entry, and `o2b doctor` names a stale host in the row `host_registrations`. `keptByHand` does so for one changed by hand.
4. No adapter keeps the bytes it replaces. `backupRulesFile` (`src/core/install/rules-block.ts`) does it for instruction files. Host files are written with `HOST_FILE_WRITE` of `src/core/fs-atomic.ts`: through a link, mode 0600 for a new file; `expectBefore` refuses a file that changed in between.
5. The check of `o2b setup` (`runMcpProbe`, `src/cli/dispatch.ts`) counts tools inside its own process. The fix line of the readiness report, `o2b install <host> --apply`, lists the hosts and repairs nothing, because `--target` is missing.
6. `auditWritebackContractFile` (`src/core/brain/notes/writeback-contract.ts`) knows one file per host, at the root of the vault. Claude Code documents three names, `CLAUDE.md`, `.claude/CLAUDE.md` and `CLAUDE.local.md`, in the working folder and every folder above it; `~/.claude/CLAUDE.md` and managed files do not count. Reading `AGENTS.md` needs 2.1.277. The setting "Project instructions" is `pluginConfigs["cc-plugin-agents-md@builtin"].options.instructionFiles` in the user's settings, `agents-md@builtin` before 2.1.285, with the values `claude-md-or-agents-md` (the default), `claude-md-and-agents-md`, `claude-md` and `managed-only`.
7. `claude plugin list --json` gives one object per installation, always with `id`, `version`, `scope`, `enabled` and `installPath`. It names no skill, so the skill folders under `installPath` are what can be compared. The setting `skillOverrides` does not reach skills of a plugin from a marketplace.
8. `restartUnit` (`src/cli/install/pulse-watch-unit.ts`) calls `bootstrap` right after `bootout` and repeats it once at once, while launchd may still know the label.
9. `restrictMachineConfigPermissions` (`src/cli/update.ts`) opens the file for reading before it narrows it, so a file with mode 0040 is an error.

## Goals and Non-Goals

Goals: an update brings every entry of ours up to date and no other; a setup whose registered command does not answer fails and says so; the ways a host can lose our instructions and skills are named with a way out; an update on macOS leaves the service running or says that it does not.

Non-goals: no second command for repair, no repair at the start of a session, no entry for a host that has none. An address in a host's file is not opened: no adapter writes one, and the check says that it was not checked. No check of sign-in documents, the product has none. No skill list of a host other than Claude Code: we know no verified way to ask one. `CLAUDE.md` files are the user's text and are not repaired. The record of a host whose entries were deleted stays until `o2b uninstall --target`.

## Decisions

### D1. `o2b update` is the repair

It already leaves a host without an entry alone, and doctor already points at it. Rejected: a flag of doctor, a second way to do the same; repair at the start of a session, which would edit files of other programs unasked.

### D2. One rule for a hand edit, for every host

1. The JSON hosts, OpenCode and the file route of Copilot CLI record one hash of their entries in `written`, beside the hashes of Codex and Grok Build. The hash covers the parsed entries under our names with sorted keys, brought to one form for every host (OpenCode keeps command and arguments in one list and calls the variables `environment`), without the keys of the host (item 4). Each file is judged by itself. The old `mcp.json` of OpenCode is only emptied, so no hash of it is recorded and item 3 judges it.
2. The entries are compared in this order. Equal to what this version writes: current, and the hash is recorded where it is missing, also when the update has nothing else to do. Equal to the recorded hash: ours and stale, written again. Different, one of two entries removed included: changed by hand, kept.
3. Where no hash was recorded, or no record exists at all, an entry is ours when a version of ours could have written it: the command and arguments pass the rule `ownCommand` of `grok-config.ts`, which moves to `payload-host.ts` and learns the start flags this version writes; every variable has one of our names; no key is there that no version of ours wrote for this host. `editedByHand` in `manifest.ts` takes that rule as a function, as today, so it gains no import. The time of the file proves nothing and is no longer read, except for the hooks file of Grok Build: the releases differ in the hooks they list, so its content alone does not show one that was taken out.
4. Keys that belong to the host are listed per host beside its adapter, each with the page that documents it, among them `disabled` and `autoApprove` (Kiro), `trust`, `timeout`, `includeTools` and `excludeTools` (Gemini CLI), `tools` (Copilot CLI), `enabled`, `disabled` and `timeout` (OpenCode), `enabled` (Codex, Grok Build). A `type` belongs to the host only while it names a local server. Where the entries of OpenCode move from `mcp` to `mcp.servers`, the keys move with them in the form that version gives them. The hash, "current" and `verify` all leave them out, and a write keeps them. A switch we write ourselves is written only when the entry is new. A host key alone is therefore never drift.
5. An entry whose arguments name another vault with `--vault` belongs to another brain when that vault holds a readable record of this host, the condition Codex and Grok Build use. Without such a record, for example after the vault was moved, it is judged as any other entry.
6. A block of the host's file that has another shape than the host documents (`mcpServers` that is no object) is an error that names the file and the key, with `--force` too. Nothing is written.
7. Aider keeps a block of text and no command. Its hash covers the text of the block; without a hash the block is ours when it holds exactly the lines we write with a path that ends in the name of our context file, and the vault of that path is its brain. `verify` compares the text, an update works on the recorded file and not on that of the present folder while the block there names our context file, and a current block is not written.
8. `--force` writes an entry changed by hand again. It adds no entry to a host that has none. Where only the hooks file of Grok Build is left, that file is brought up to date, and the update names the missing tables and the `o2b install` command that writes them.
9. A kept entry whose program is proved absent makes the row `host_registrations` fail and name `o2b update --target <host> --force`. It is not written again unasked, because the program may lie on a drive that is not mounted.
10. The fix lines of the readiness report become commands that act on the host. Where only the user can act, because the program of the host cannot be reached or the host has to be started again, the line says what to do.
11. OpenCode's old `mcp.json` is read, judged and copied before the first write; its removal is a change like any other, and a failure is an error of the host instead of being swallowed. An uninstall takes our entries out of it as well, since an update would install the host again from them. Without a record of ours a file that cannot be read is not ours.
12. Copilot CLI: `apply` takes the route on which the entry was found. Its command line lists names only and does not say in which file they are, so on that route an entry cannot be compared: it is registered again at every update, as today, no copy is made, and the output says so.

Rejected: a table of the texts of past releases, which only grows.

### D3. The bytes from before

1. `backupRulesFile` moves into `src/core/fs-atomic.ts` as `replaceHostFile`: the raw bytes of the file are copied to `<file>.bak.<milliseconds>` beside the file that is written, for a link beside its target, created exclusively with mode 0600 and without a hard link, which some file systems lack; then the file is written with `expectBefore`. Its errors are neutral, and `rules-block.ts`, which refuses links and creates files with its own mode, passes its options and wraps them in its own error. No command loads a new file for it.
2. A copy that cannot be made stops the change. A change that would leave the same bytes makes no copy and no write. Removing an entry, a block or a whole file of a host is a change.
3. The paths travel in the result of the adapter, are printed by install, update, setup and uninstall, and stand in their JSON; `o2b bootstrap` prints them too. A step that fails after another one wrote raises an error that carries the copies made so far, and the hash of what was written is recorded.
4. Where Codex changes its own file through its command line, the file is copied before the call, and that copy is removed again when the bytes stayed equal. The command is not called when the entry is current. When it fails, writing the file ourselves is a second change with a copy of its own. The switch of a server is put back after the call, which drops it.
5. A run that changes no entry and no recorded hash writes no manifest.

A folder of the user at the place of the skill of Pi is moved beside `skills/`, because Pi takes every folder in it for a skill; when the link cannot be made, it is moved back.

Copies are not pruned: they appear only when an entry changes, as for instruction files today. Rejected: one folder for all copies, a second place to look for and to secure.

### D4. The check starts what the host would start

1. `src/core/install/wire-probe.ts` starts the command of one entry with its arguments, its environment over that of the caller, in the home folder or the `cwd` of the entry where the host has that key, without a shell, and speaks the protocol over standard input and output: `initialize`, `notifications/initialized`, `tools/list` with every `nextCursor`. The bytes and the pages it reads are bounded.
2. It then closes standard input, waits a moment and ends the process and what it started. The time of the check is shorter than that of the probe around it, so nothing is left running.
3. The expected names come from this version: the arguments and settings of the entry go through `resolveMcpLaunch` and the tool surface of `src/mcp`, without tools that the server never lists. `src/core` may not load `src/mcp`, so the command passes them in. They are worked out one entry after the other before the first process starts, from a copy of the environment and never by changing that of the caller. A tool profile the user chose is therefore no missing tool. A command that is not `o2b mcp` or `o2b-mcp`, or arguments this version refuses, leave only the names of a start without arguments, which are a guess.
4. The verdicts:

| What happened | Verdict |
|---|---|
| Every expected name is listed | pass, with the number of tools |
| A name is missing | fail, up to ten names and the number of the rest |
| The program is absent, ends early or does not speak the protocol | fail, with the exit code and one line of its error output, redacted |
| A name is missing and the names are a guess | not checked, with the names |
| The entry names a program without a path, and the search path of the caller has none | fail in setup and `--check`; unknown in the readiness report, because the host may have another path |
| No answer in time | fail after 10 s in setup and `--check`; unknown in the readiness report, inside its limit |
| The entry is an address, cannot be read as a command, or is switched off in the host | not checked, with the reason |
| The entry holds a placeholder or names a file of variables the host reads | not checked; nothing is filled in |
| The program cannot be given the arguments, or the time was over before its start | not checked, with the reason |
| The host keeps no entry in a file we write | not checked, with the reason |

5. Setup for a host with an adapter replaces its in-process check by this one, and runs that check too when no connection could be tried. For a host with its own plugin mechanism it keeps the in-process check and prints "connection: not checked" with the reason. `--check` runs the same check. The readiness report gets the probe `connections`, all hosts at once.
6. Only entries under our own names are started, and only from the file the host itself reads. The adapter names it from the home folder and the environment (`entriesFile`); the path in the install record does not decide it, because the record can come from the folder of the brain. A host without such a file (Aider, Pi, `generic`) is not checked. No value of the environment is printed, except those an install writes itself.
7. A server does the daily upkeep of its brain after the first `tools/list` and may start a dream at `initialize`. A check must not set that off. It therefore starts the server with a variable of its own, `OPEN_SECOND_BRAIN_CONNECTION_CHECK`, above the environment of the entry. A server that sees it answers and does nothing else: no upkeep, no migration, no dream, no repair, no shared process. It is no setting and stands in no list of settings. Turning the single switches off was rejected: with the migration off the upgrade of an old brain would start by itself. A program of an earlier version does not know the variable and does what it does for its host.
8. The check covers the registered command, not a shared server behind it, which `o2b mcp shared status` reports.

Rejected: comparing numbers of tools, which passes a renamed one; a fixed list of required tools, which is wrong under a profile; the check in every `o2b update`, which would start programs nobody asked for.

### D5. What keeps AGENTS.md from Claude Code

For Claude Code only, and only while `AGENTS.md` of the vault carries the managed block. The rows of Claude Code leave `resolveShadowedInstructionContracts` and get a function of their own, keyed by path; the other hosts keep theirs, and Claude Code keeps its row there while another file than `AGENTS.md` carries the contract.

1. The audit looks at the three names in the vault, and in every folder above it except the root of the file system, never at `~/.claude/CLAUDE.md`. The folders above are looked at only when Claude Code is present, that is `claude` is on the path or its settings folder exists: a user of another host has no reason to repair a file outside the vault. A file that carries the block, or that imports a file with the block, makes the contract seen. A marker without its pair counts only in a file of the vault that has a row of its own for a broken block. An import is resolved from the folder of its file, `~`, absolute paths, drive letters, letters beyond ASCII and spaces after a backslash included, up to four steps, outside code spans and fenced blocks.
2. Otherwise every file found is named with status fail and the way out. For a file in the vault: a line that imports `AGENTS.md`, printed in the form Claude Code reads. For a file above it: the setting "Project instructions" that reads both, because an import there would reach every project below.
3. The setting is read from the user's `settings.json` under `CLAUDE_CONFIG_DIR`, or `~/.claude`. `claude-md-and-agents-md` clears the row. `claude-md` and `managed-only` fail and name the setting, whatever files exist, unless a file that is read carries the block. The built-in plugin that reads `AGENTS.md`, switched off there (`enabledPlugins["cc-plugin-agents-md@builtin"]: false`, `agents-md@builtin` before 2.1.285; with both names there the current one decides), counts as `claude-md` and is named.
4. A file that a pattern of `claudeMdExcludes` covers, in the user's settings or in the two settings files of the vault, is not read by Claude Code, and whether it still hides `AGENTS.md` is not documented. Its row says so and does not change the result.
5. When only `AGENTS.md` carries the contract, `claude --version` is asked: below 2.1.277 is a failure that names the minimum. No `claude` on the path: no row. No answer or another text: unknown.
6. A linked file keeps its status and gets one more sentence: the file tools of Claude Code refuse to write through a link. It is neither followed nor changed.
7. Managed settings and the `--settings` file of one session are not read, and the detail of a failure says so.

The list of files that are only read is a constant of its own. `HOST_INSTRUCTION_PRECEDENCE` stays, because the installer and the lessons command choose the files to write from it.

### D6. Hidden skills of Claude Code

`src/core/install/skill-visibility.ts`, the readiness probe `host_skills`: `claude plugin list --json` is asked. Our plugin with `enabled: false`: every shipped skill is named, with the command that enables it. A shipped skill folder missing under `readFromFolder`, the folder a plugin is loaded from in place, or else under `installPath`: that skill is named. No installation of ours: no row for Claude Code. Any other answer, and a plugin with load errors: unknown.

The list holds the installations of every project, and `enabled` follows from the settings of the folder the command is started in, so it is asked in the vault. For the vault count the installations without a `projectPath` and those whose `projectPath` is the vault; one of another project does not. Where several count, a skill missing in all of them is named, and one missing in some is unknown, because which copy is loaded is not documented.

Every other registered host gets one line that says "unknown" and why. Its status is `skipped`, because `o2b doctor --readiness` ends with 6 for a row of status unknown and would then never be clean.

### D7. launchd

One function serves restart and load, with an injected clock:

1. `bootout`. Its exit code decides nothing alone: a label that is not loaded and one that is still going both give an error.
2. `launchctl print <service>` every 100 ms until it exits 113, the code for an unknown service. Any other exit is no proof. While the label is known there is no `bootstrap`. The wait ends after 30 s, more than the 20 s launchd gives a service to stop, and after it the restart failed. When `bootout` failed for another reason than "in progress" (36) and the label is still known, it failed at once.
3. `enable`, `bootstrap`. After a failure 1 s, then again from 2, five attempts at most. An agent that `print` shows running after a failed load ends the step: the old one was gone before, so this is the new one. Where no stop was asked, an agent that `print` knows ends it too.
4. After a `bootout` that went through, the advice is `launchctl bootstrap gui/<uid> <plist>` with the real values, never `kickstart`.

`o2b update` compares whether the service ran before both of its steps, the change of the unit and the restart, with whether it runs after them, and ends with 1 when it ran and does not. On Linux a unit in the substate `auto-restart` does not run: with 10 s between two starts it never reaches `failed`. Only 113, for the service, and 112, for the domain of the user, say that launchd does not know the agent. Any other failed `print` proves nothing: it loses no service whose process still answers, and a service that does not answer either counts as lost. A removal the user asked for and a unit that is no longer needed are no failure. The file of an agent goes only after an accepted `bootout` or one of these two answers: a later run finds a loaded agent by its file alone. The exits 4 and 3 go first, as today. This replaces the single further load the restart makes today. Rejected: `kickstart -k`, which does not read a changed definition.

### D8. Permissions of the config file

1. Only when opening the file is refused for want of permission, only for a file of the caller, and never as the superuser, it is narrowed by path after device and inode were compared, and looked at again afterwards. The message says that the owner still cannot read it and names `chmod 600`.
2. The mode is read back. If it did not change, the result is an error that names the file system as the likely cause.
3. A dry run changes nothing and says that a real run would remove the permissions of group and others.
4. Doctor prints `chmod 600` only for a file the user owns; for another it names the owner, and tells the superuser that their update narrows it. A missing file passes, as today.
5. The writer of the Hermes plugin removes, at its next write, a temporary file of its own name pattern that is older than an hour. A process that is killed cannot clean up after itself, and a write that keeps a hard link would not be atomic, so both stay as they are.

## Ownership and load

1. Everything under `src/core/install` belongs to the unit `core/install`; the commands reach it through its groups in `open.ts`. `wire-probe.ts` and `skill-visibility.ts` load with the readiness report and the check of a connection, never with a start of the server, a hook or a plain `o2b update`. What `module.json` gains is what the gate derives.
2. `src/core/brain/notes` keeps its door. `src/core/fs-atomic.ts` gains functions and no import.
3. No tool, resource or hook shows anything of this change: the readiness report runs in the command line only. Paths of parent folders therefore reach no remote reader.
4. The write of a copy is one line in the census of writes, the start of a host's command one line in the census of started programs.
5. Built again by their commands: the package list, the boundary records, the module catalogue, the feature catalog, the CLI snapshots, the OpenClaw bundle.
6. Windows: no modes, so a copy has the access list of the folder; expected paths in tests are built from parts; a child is ended with its tree. launchd exists on macOS alone, and its tests use a scripted manager on every system.

## Verification

None of the rules touches a protocol with a model.

| Behaviour | Level | Sentences | Pair or fault | Check |
|---|---|---|---|---|
| Repair | law | an update writes only an entry that exists and is stale, and a host with no entry is never given one; a second run right after the first changes no file; each host file that is changed has its bytes from before beside it, before the change | the update calls the install, which adds the missing entry; a block of another shape is replaced | `tests/core/install/host-repair-law.test.ts` |
| Repair, by example | example | a host saved its file after the install and the entry is brought up to date, with a hash and without one | the same file with the command changed by hand is kept | `tests/core/install/json-mcp-hand-edit.test.ts` |
| Connection | example | the check starts the server exactly as the host's file states it and runs `initialize` and `tools/list` over that connection; every expected tool absent from the answer is named and the check fails; what could not be tried is not checked, never passed; the check of the real server starts no upkeep and changes no byte of the store | a server that lists every tool passes; the same server without `brain_search` fails and names it | `tests/core/install/wire-probe.test.ts`, `tests/core/install/connection-check.test.ts`, `tests/cli/setup-connection.test.ts`, `tests/cli/mcp-connection-check.test.ts` |
| Hidden instructions | example | the report fails and names a `.claude/CLAUDE.md`, a `CLAUDE.local.md` or a `CLAUDE.md` of a parent folder without the block while `AGENTS.md` carries it, and passes when that file imports `AGENTS.md`; below 2.1.277 is a failure that names the minimum; a linked `CLAUDE.md` gives a row that the file tools refuse it, and is neither followed nor written | `CLAUDE.local.md` with free text fails; the same file with only `@AGENTS.md` passes | `tests/core/brain/writeback-contract-claude.test.ts`, `tests/core/doctor-readiness-claude.test.ts` |
| Hidden skills | example | the report names each shipped skill that Claude Code does not offer because the plugin is disabled or its copy lacks it; a host that cannot be asked is unknown with the reason and never a pass | the copy with every skill passes; without one folder it fails and names that skill | `tests/core/install/skill-visibility.test.ts` |
| Watch service | example | a service that ran before `o2b update` runs after it, also when started over ssh; when no attempt loads it the update fails and prints the exact `bootstrap` command; no `bootstrap` while the label is known | a manager whose first load fails with error 5 and whose second succeeds, against one that always fails; fault: one `bootstrap` right after `bootout` | `tests/cli/update-watch-unit-store.test.ts` (whether it runs after both steps), `tests/cli/update-watch-unit-command.test.ts` (the exit code), `tests/cli/update-watch-restart.test.ts`, `tests/core/install/pulse-watch-unit-launchd.test.ts` |
| Permissions | example | the update narrows a file whose owner has no read right and a dry run says it would; doctor passes without a file and prints `chmod 600` only for a file the user owns; the Hermes writer removes an old temporary file of its own at the next write | mode 0040 is narrowed; a file of another user gives its owner and no command | `tests/cli/update-config-permissions.test.ts`, `tests/core/doctor-config-permissions.test.ts`, `tests/python/test_config_temp_files.py` |

A real host, a real launchd over ssh and a real Claude Code stay checks by hand.

## Risks

1. The repair edits files of other programs. It is bounded to entries under our names, refuses a file that changed in between, and leaves the earlier bytes beside it.
2. An entry without a hash that a user built from our own command and flags alone counts as ours, as for Grok Build today. The copy keeps it.
3. A host may add a key we do not know to an entry. It then counts as an edit, is kept, and `--force` is named; nothing is lost.
4. A host file can hold keys of other servers, and so does its copy. It is readable by the user only and lies in the same folder.
5. The check starts a server for a moment. A registered program of an earlier version does not know that it is only checked, and does the upkeep it does for its host.
6. Copilot CLI writes a file we do not know. An update there keeps no copy and says so.
