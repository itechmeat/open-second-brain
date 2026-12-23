# Proposal

## Why

The task board of Open Second Brain keeps a user's private cards on one machine. Below local reach it answers nothing, and a machine without the private partition has no board. These promises are held by guards spread over 56 files, and the unit has no door: code outside imports its inner files.

Three things stand in the way of a declaration. The board resolves the machine configuration, the store and the device itself, although a domain module may not. It takes run-time values from inner files of the daily pass. Four of its imports reach inside the policy and rules modules.

The first of these is also a fault. A tool server that was given one configuration, on a machine whose environment names another, mixed two brains: closing a pledge read one store and wrote into the other. The correction `dream-one-brain` closes this at the entry of the server. This change removes the cause inside the board, by passing the value instead of asking for a default.

Removing thirty guards one at a time showed that eight have no test that fails. Those tests come first.

## What Changes

One pull request.

- A test for every promise that has none, written before the code it covers changes.
- Names that the kernel already declares are imported from its doors. Two forwarding files of the board are deleted, and a few pure names move to kernel files that every caller loads already.
- The store, the configuration, the session environment and the repository layout come from the caller. A missing operation is refused by name before anything is read or written.
- The values of the daily pass arrive from the caller, and the reads of a running apply arrive with the work item. The memory of unreachable work items is kept per store.
- `src/core/board/index.ts` exports `openBoard`, the vocabulary that tables read at load, and types. Every operation is a member of a group loaded where it runs.
- `core/board` is declared as a domain module of tier 1, with its contract page, promises, route pins and records.

Commands, options, tools, answers, stored records and device files do not change. No hook, command or tool loads more files than on the base.

## Capabilities

### New Capabilities

- `task-board-module`: the promises, inputs, declaration, light door and loads of `core/board`.

### Modified Capabilities

- `kernel-doors`: the paths door holds the settings of the board and the reader of a transcript head; the files door holds three path helpers.
- `dream-module`: the context of a work operation carries the functions of the queue and the reads of its pass; the group `queue` gains the hash of an item's input.

## Impact

- Code: `src/core/board/`, a new `src/core/maintenance/board-store.ts`, `src/core/install/board-host.ts`, the commands, tools and hooks that call the board, and the callers of the briefs and of the doctor.
- Preconditions: the correction `dream-one-brain`, and the change `dream-door` for the slices that touch the pass. Topics is declared: its door is on the base (`topics-door`). The slices of `tasks.md` marked free start now.
- Not changed: the store format, the board's rules, the page files under `src/core/pages/`, the reach of the tool.
