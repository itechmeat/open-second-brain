# Module `core/dream`

The domain module of Open Second Brain that runs the daily pass: it turns signals into rules, refreshes and retires rules from their evidence, plans the topics, asks closed questions through a queue of work, and decides which device of a brain may do so. It is used through its door, `src/core/dream/index.ts`. The door exports `openDream()` and types; every operation is a member of one of the 22 groups of the handle, loaded with its own files at the point of use. The groups with their files are pinned in `tests/helpers/dream-groups.ts`, to which `tests/contract/dream-door.test.ts` holds the opener. Promises 1 to 6 are tested through that door in `tests/contract/dream-promises.test.ts`, promise 7 in `tests/contract/dream-two-vaults.test.ts`.

A caller supplies the operations of the other modules, which the group `operations` composes from their doors, and one record of the machine, `DreamPlace`: the configuration, the vault, the folders, the device id, the agent name, the view target, the reader of a secret and the writer of a warning. A caller of a pass also hands over the repair of the misfiled ids, and a caller of the due start the log of its worker; both come from the door of `core/store-migration`, whose types are all this module imports of it. The programs of an agent (`DreamAgentHost`), the probe of a process and the clock are arguments of their own. A function refuses a value without a member it reads with a `MissingOperationError` that names the member, before its first read or write; no failure of another kind is turned into that refusal, and no catch of the module hides it. A command, a tool or a worker loads every group it needs before it calls a pass, so an installation replaced while a pass runs does not change its code half way.

The day check has two halves. The group `dayLook` answers whether a pass is due and stays light, because it runs at the start of a session and in the server; the group `dayDue` starts the pass, and is loaded on a due day only.

The checks of a brain read the dream through the group `diagnostics`: the owner and the status of its day, the queue with the reasons its items wait for, the replay and the agent. The command or the tool that runs the checks hands these members to `core/brain/doctor` together with the machine.

The group `restore` finds the rules a pass retired although a use of theirs was only on its way. It takes the pass's own decision again, for the time of the retirement and over the uses held now, and hands the restore to `core/rules`. It needs the brain store and refuses a brain that keeps its memory as files.

Two groups serve the modules that keep a machine current and register work: `ownerStep` binds the owner when a vault is brought current, and `registry` takes the work operations another module builds.

## State

In a store the module keeps the dream owner records of the settings stream, and the streams `dream-replay` and `dream-work`. On the device it keeps the first look at an own claim, the lock of a pass, the record of the day with its claim, the worker log, and the state of the dream agent with its runs. In a vault it keeps the staged bundles and, on a machine that keeps its pages, the run journals; on a machine served from the store alone, or without a vault, the journals lie in the state of the machine. The rules, the signals, the topics and the snapshots belong to the modules a pass calls.

Two values outlive a call. The registry of work operations (`registry` in `queue/operations.ts`) holds the code of the operations that the topics, the board and the module register while they load; it holds nothing of a brain, a store or an identity. The claims whose release failed are listed under Exceptions.

The declaration omits `forbidExternal`: the module starts no program itself, but it reaches `node:child_process` through the snapshot files, the process lock and the migration gate, so the entry can be added when none of these routes reaches it any more.

## Promises

1. A set of owner records names one owner on every device that holds it, whatever the order the records arrived in, and the gate follows that fold: a live pass runs on the named device only, and a claim of the device itself waits for one more look.
2. A pass that stopped is finished by the next one, not repeated: whatever the point of the stop, the rules and the signals are in the end those of a pass that ran through.
3. A device that takes the role over runs no day before it holds the coverage the release names, with its admission and the shards the admission names. A forced take goes on from the newest coverage the device holds.
4. In a brain with a vault no rule is retired or rewritten before a snapshot was taken; a pass without a vault takes none, because the shards of the store are append-only. Only a change that was written is reported; one that failed is a warning of the summary.
5. Work is applied once: a signal is consumed once, and an answer or a staged bundle that was applied is not applied again.
6. A dry run writes nothing.
7. Vaults do not affect each other: passes, bundles, owner looks and claims of one brain change nothing that is reported for or written into another in the same process.

## Known limits

- Two devices can pass the live gate at the same time after a forced take, after two claims that are longer in transit than one look, and when a role is given to the first of two requests while the second is in transit. The witness traces are kept in `verification/dream-owner/traces/` and named in `verification/dream-owner/invariants.md`.
- An accepted answer is written over a source that is removed between the last read of its input and its write; the witness is `verification/dream-queue/traces/removed-behind-the-recheck.json`. A note stays when its pass stopped before the record and the source is removed before the next pass; `verification/dream-queue/traces/stopped-after-the-note-then-removed.json`.
- A pass on a brain without a store that stops between its last write and its log leaves the change in the run journal only.

## Exceptions

- S1 the releases of a run claim that failed (`failedReleases` in `trigger/claim.ts`, keyed by the path of the claim): until the composition of the server holds one dream handle for its lifetime and the value becomes that handle's state
