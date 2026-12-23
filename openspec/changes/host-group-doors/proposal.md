# Proposal

## Why

Six units of Open Second Brain exist only on the user's machine: the runtime facts and program starts, the maintenance of an installation, the history of a project, the installers, the local pages, and serving. They write into the configuration of other programs, start processes, and open a port. None of them is a declared module. They import inner files of four modules that have doors, and of the six only serving has a door of its own.

Reading the code against the promises of these units also found two faults. Installing into a program whose configuration only its owner may read can leave that file readable by every account of the machine, secrets of other servers included. And an incremental read of a git history drops commits for good when more arrived than its bound, without a word. A separate correction repairs both; this change moves no behaviour.

This specification was first agreed before policy, rules, claims, notes, the link graph, portability and search got light doors, and before the files lay at their final paths. Its static doors, its loader file in the runtime, its list of preconditions and its single pull request no longer fit. The design says what changed and why.

## What Changes

Two pull requests.

**The first** needs one step of a neighbour, a relocation of one file:

- a test for each promise that the units it declares lack, written before any code changes;
- names that several modules share become facts of the `core/paths` door, in files that door loads already;
- the installers receive the committed install settings, and the creation of a store receives the claim of the view (that of the dream follows with `dream-door`), from the caller; a missing operation is refused by name and no catch hides it;
- forwarding files that only repeat names of a kernel door are removed, which makes room for the doors;
- `core/install` and `core/serving` are declared in place. Install gets a light door `openInstall`, and serving keeps the lazy door it has.

**The second** follows the changes that still add files to the runtime, or whose units pages and maintenance import:

- `core/runtime`, `core/pages`, `core/project-history` and `core/maintenance` are declared in place: the runtime behind one static door over six files, pages behind a door of two files, the other two behind light doors. Maintenance is declared only if a measurement shows that its hooks have room;
- pages and maintenance take the doors of the board, the pulse board, the dream, the view and the store migration;
- the declared host modules, the sessions module included, take the runtime door;
- the rows of the store remainder inventory that wait for the runtime are resolved.

Commands, tools, answers, exit codes, hook results, the content written into host configurations, service units, pages and stored bytes do not change. No route, hook or command loads more files than on its base; a file that arrives in place of others is accepted by name. OpenClaw reaches no further file that starts a program.

## Capabilities

### New Capabilities

- `host-modules`: the declarations, doors, inputs, refusals, loads and promises of the six host modules.

### Modified Capabilities

- `kernel-doors`: the `core/paths` door holds the install vocabulary, the pure checks of a secret reference, the two errors of a closed secret store and the name of the state folder of the pulse board.
- `policy-module`: the group `settingReads` gains the two readers the host modules receive.

## Impact

- Code: the six units; `src/core/paths/`; the opener of policy; the forwarding files of policy and secret custody with their importers; the commands that install, uninstall, update, set up and serve; two hooks; the exceptions of the sessions module; the module catalogue and the store remainder inventory.
- Preconditions of the first pull request: `search-door`, and for the declaration of install the move of `init-store.ts` to `src/core/install/`, slice R of `upkeep-and-diagnostics-doors`. Of the second: the first, `store-migration-door`, `dream-door`, `task-board-door`, `pulse-board-door`, `human-view-door` and `upkeep-and-diagnostics-doors`.
- The correction `host-file-and-history-guards` is a change of its own and may merge before or after either.
- Not changed: this change moves no file and no shim appears. `src/core/config.ts` and `src/core/doctor.ts` stay unclaimed.
