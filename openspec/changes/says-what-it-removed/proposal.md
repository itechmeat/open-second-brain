# Proposal

## Why

The specifications were compared with release 2.7.0, and four places did not hold.

- The automatic removal of the legacy tree deletes the files that can be built again, but its record and its one line at a session start name the archive only.
- The format document written into every store says that whatever syncs the vault carries the store. A sync that skips hidden folders, as Obsidian Sync does, does not. Three comments name a period or a requirement title that no longer exists.
- Every check of `bun run verify:models` leaves a folder `SANY...` with a library of 33 MB in the temporary folder. A run stopped by a signal also leaves its scratch directory.
- Codex starts a turn by itself while a goal is active. The end-of-turn check took the text Codex wrote for it as the owner's last message, and the session import took it for words of the person.

Four more places concern the commands and secrets of a machine, which came after that release:

- Of two calls that set a command at the same time, both said that it was set, and the file held one.
- Where the folder of the brain could not be read, no doctor named the command that the configuration of the machine holds.
- A secret that could not be stored took the confirmation of the one that stayed.
- A list that was read during an import could show a secret as confirmed that nobody had confirmed.

## What Changes

- The record of the automatic removal keeps how many files and folders it deleted and their size, and the line says both. A record without them still reads, and a removal that deleted nothing says nothing about it.
- The format document, and the list of what Open Second Brain keeps outside the vault, say which sync carries the store. The format version stays, so a store keeps the copy it has: no release rewrites a copy of its own version, and no check compares the text.
- Each check gets a temporary folder of its own inside the scratch directory of the run, and the run removes that directory at its end, after a failure and on `SIGINT`, `SIGTERM` or `SIGHUP`.
- A Codex turn that a goal started counts as one without a message of the owner. The session import marks such a message as written by the host, as `board-inbox` requires of every such line. Both follow one rule in the text module.
- The call that sets a command holds the lock of the configuration while it writes, and names the line that stands where another call was first.
- Both doctors read the configuration of the machine also where the folder of the brain cannot be read.
- The confirmation is still recorded before the secret is stored, so a stop between the two asks for one and never leaves one too many. A write that fails puts the former confirmation back.
- The list reads the secrets before their confirmations.

## Capabilities

### Modified Capabilities

- `machine-commands`: the answer of the call that sets a command, and the doctors where the folder of the brain cannot be read.
- `confirmed-secrets`: no secret counts as confirmed before it is, and a write that fails takes no confirmation away.
- `brain-migration`: the automatic removal says how much it deleted.
- `pulse-owner-asks`: a turn that a Codex goal started sends no message of the owner.
- `verification-toolchain`: a run leaves nothing in the temporary folder.

## Evidence for Codex

The form is read from the public source of Codex 0.177.1, never from a transcript of a person. `ext/goal/src/runtime.rs` starts a turn when the thread is idle and a goal is active. `ext/goal/src/steering.rs` gives that turn an `InternalModelContextFragment` with the source `goal` as its input. `core/src/context/internal_model_context.rs` writes it as a message in the role `user` whose text is `<codex_internal_context source="goal">`, the instructions and `</codex_internal_context>`, and names `<goal_context>` as the older wrapper. The objective is recorded before that message, so the message is the last one in the role `user` when the turn begins.

## Impact

`src/core/store-migration/`, `src/core/store/FORMAT.md`, `src/core/install/ownership.ts`, `src/core/text/`, `src/core/brain/sessions/codex.ts`, `hooks/lib/transcript.ts`, `docs/mcp.md`, `scripts/verify-models.ts`, `scripts/verification/runner.ts`, `src/core/brain/secrets/`, `src/core/brain/policy/load.ts`, `src/core/brain/doctor/run.ts`, `src/cli/brain/verbs/settings.ts`, `src/cli/store-migration-host.ts`, comments in `src/core/pages/pulse/web-server.ts` and `src/core/pulse/rename.ts`, their tests and the golden store. No command, tool, setting or record of the store changes.
