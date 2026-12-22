# Proposal

## Why

The human view of Open Second Brain renders the store into Markdown pages in a folder the owner reads and edits, and takes the owner's edits back into the store. It is the place where a mistake either publishes private text or loses what a person wrote.

The unit has 40 files and no door. It reads six inner files of the rules module and two host files, and it resolves the vault, the agent, the device and the view folder for itself. Three hooks load 34 of its files, and up to 249 files in all, to learn the name of one audit folder. A missing operation can pass for success: with `refreshPage` missing, an automatic pass answers `rendered`.

Reading the code against the promises of the view also found four faults. Text written by an agent can be stored with the authority of the owner when the view folder is the vault root; an edit is taken into a frozen vault on a machine that has not switched to the store; an edit of a board file that repeats an older one is replaced without a recoverable version; and a large edit that repeats an older one is never offered for acceptance again. A correction that merges before this change repairs them (`view-edit-guards`).

This specification was first agreed before policy, rules, claims, notes, the link graph, portability and search got light doors. Its static door, its context object and its list of preconditions no longer fit; the design says what changed and why.

## What Changes

One pull request, after that correction. No open neighbouring change has to merge first.

- A test for every promise that has none, written before any code moves.
- The page names and page path checks that the view and the rules share become facts of the `core/paths` door, in a file that door loads already. The two files of the rules module that held them are removed.
- Host values, the two host steps of the automatic pass and the rule operations arrive through ports. A missing member is refused by name before the first read or write, and no catch hides it.
- Five files of the view that only forward names of other units are removed; their importers take the names from the owner.
- The folder of the hook audit moves to the hook library, so the three audit hooks no longer load the renderer.
- `src/core/view/index.ts` exports `openView` and types. The values are members of seven groups that load by literal dynamic imports.
- `core/view` is declared in place as a domain module of tier 1, with its contract page, seven promises, route pins and records.

Commands, tools, resources, answers, exit codes, records, pages and stored bytes do not change. No hook, route or command loads more files than on its base.

## Capabilities

### New Capabilities

- `human-view-module`: the promises, ports, refusals, declaration, light door and loads of `core/view`.

### Modified Capabilities

- `kernel-doors`: the `core/paths` door holds the page names and the page path checks of the view.
- `rules-light-door`: the rules handle gives up those names and gains the read group `personRules`.

## Impact

- Code: `src/core/view/`, `src/core/paths/view-target.ts` and its door, the opener and two guard files of the rules module, `src/core/maintenance/pulse-operations.ts`, the commands `view`, `topic`, `brain repair` and `brain migrate-store`, the callers of the dream pass, the topic tool, four hooks and the two doctor checks that read view names.
- Preconditions: `search-door`, on which this change is based, and the correction `view-edit-guards`. `store-migration-door`, `dream-door`, `topics-door`, `task-board-door` and `pulse-board-door` may merge before or after; `tasks.md` names the files each one shares.
- Not changed: commands, options, tools, settings, the store format, the page format, and the place of the board page and the page service in `core/pages`.
