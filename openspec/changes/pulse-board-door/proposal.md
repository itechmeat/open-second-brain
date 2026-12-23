# Proposal

## Why

The pulse board of Open Second Brain merges what several agents and the owner write on several devices into one board. Its merge has a bounded model with fifteen rows, kept traces and seeded faults, and the catalogue gives it tier 2.

The unit has 55 files and no door. It reads 14 inner files of four declared modules and 6 host files, takes the environment, the account and signal handlers from the process, and starts programs itself. Because the board imports the settings writer, `o2b brain pulse list` loads about 40 files of policy that a list never uses. The record of view operations a caller passes is checked as a whole and not by member: with `refreshPage` missing, a write answers `ok` and the page is silently not written.

Reading the code against the board's promises also found three faults: the watch service can append its renumber records to another store than the one it read, a frozen store with a displaced item stops the updates of the web page, and a write inside a private operation is answered as recorded and then shown on no board. A correction that merges before this change repairs them (`pulse-renumber-store`).

This specification was first agreed before policy, rules, claims, notes, the link graph, portability and search got light doors. Its static door of about 130 names, its preconditions and its host files no longer fit; the design says what changed and why.

## What Changes

One pull request, together with the task board and on top of the dream and the topics.

- A test for every promise that has none, written before any code moves.
- Names that a kernel door already declares are imported from it. Host values, settings writes, model questions and program starts arrive through ports.
- A missing member is refused by name before the first read or write, and no catch hides it.
- The view writer and the check of the owner's quoted words arrive as operations: the topics and the task board are declared modules, and no inner file of theirs is imported.
- `src/core/pulse/index.ts` exports `openPulse` and types. The values are members of groups that load by literal dynamic imports.
- `core/pulse` is declared in place as a domain module of tier 2, with its contract page, seven promises, route pins and records.
- The replay, the fault loader and the property tests of the merge model reach the fold through the door. The model, its bounds, its traces, its fault patches and `fold.ts` stay byte-identical.

Commands, tools, answers, exit codes, records, pages, the change command's input and stored bytes do not change. No hook, route or command loads more files than on its base.

## Capabilities

### New Capabilities

- `pulse-board-module`: the promises, ports, refusals, declaration, light door, loads and protocol evidence of `core/pulse`.

### Modified Capabilities

- `policy-module`: the handle gains the group `boardSettings`, the settings writes bound to a given store, with no raw commit among them.

## Impact

- Code: `src/core/pulse/`, the opener of policy, `src/core/maintenance/pulse-operations.ts`, two host files under `src/core/runtime/`, the pulse commands and tool, three hooks and their helpers, the page service where a signature gains a member, and the adapter under `tests/verification/pulse/`.
- Preconditions: `search-door`, on which this change is based, and the correction `pulse-renumber-store`. `dream-door` and `topics-door` are on the base, and `task-board-door` is part of the same pull request. `store-migration-door` and `human-view-door` may merge before or after; `tasks.md` names the files each one shares.
- Not changed: commands, options, tools, settings, the store format, the page service's place in `core/pages`, and the merge protocol.
