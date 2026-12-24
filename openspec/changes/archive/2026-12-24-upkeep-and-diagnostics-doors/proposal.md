# Proposal

## Why

Two units of Open Second Brain look after a brain. `src/core/upkeep/` finds and repairs untidy content, runs the scheduled maintenance, measures storage, recovers failed deliveries and collects unused payloads. `src/core/brain/doctor/` checks a brain, reports what is wrong with the command that repairs it, and applies approved repairs. Both delete and rewrite files, so a mistake here loses data.

Neither unit has a door. They import 45 and 64 inner files of modules that have one, read host values for themselves, start programs, and are loaded in full by every tool of the MCP server: 118 of the 1495 files each tool loads.

Reading the code against its promises also found three faults that lose data. The heal step of a dream pass rewrites the frontmatter of the user's own pages and drops comments, nested values and block text. The payload collection deletes a payload whose only reference is in a page it cannot read. On a machine that keeps its memory in the store, the collection does not look into the store at all, calls every payload unused, is recommended by the doctor, and removes them with no command that brings them back. A correction that merges first repairs them (`upkeep-data-guards`).

This specification was first agreed before policy, rules, claims, notes, the link graph, portability and search got light doors. Its static doors, its eleven preconditions and its tables no longer fit; the design says what changed and why.

## What Changes

Two pull requests after that correction, upkeep first and diagnostics second. No open neighbouring change has to merge first.

- A test for every promise that has none, written before the code it guards is touched.
- Names that several units share go down into files the kernel doors load already. The question where the search index lies becomes a fact of storage. Forwarding files leave the narrow routes, which gives them room for the doors.
- Rule, claim, policy, search and host operations arrive through ports. A missing one is refused by name before the first read or write, and no catch hides it.
- The start of custom maintenance commands and the questions to git leave the portable units for host files.
- `openUpkeep` and `openDoctor` offer groups that load on demand. Both units are declared in place as domain modules of tier 1, each with its contract page, promises, route pins and records.

Commands, tools, findings, codes, answers, exit codes, records and stored bytes do not change. No hook, route or command loads more files than on its base; tools that need neither module load about 280 fewer.

## Capabilities

### New Capabilities

- `upkeep-module`: the promises, ports, refusals, declaration, light door and loads of `core/upkeep`.
- `diagnostics-module`: the same for `core/brain/doctor`.

### Modified Capabilities

- `kernel-doors`: the `core/paths` door holds the shared names of maintenance and diagnostics.
- `policy-module`, `claims-light-door`, `rules-light-door`, `search-module`: each handle gains read groups over files the two units load today, and the location of the index leaves the search module.

## Impact

- Code: both units; `src/core/paths/`; the openers of policy, claims, rules and search; the new files `src/core/store/index-location.ts`, `src/core/runtime/custom-task-host.ts`, `src/core/brain/doctor/host.ts` and `src/core/serving/diagnostic-host.ts`; one more function in `src/core/project-history/git/reader.ts`; `init-store.ts`, which moves from upkeep to `src/core/install/`; the commands and tools that call the units; the importers of the forwarders.
- Preconditions: `search-door`, on which this change is based, and the correction `upkeep-data-guards`. `store-migration-door`, `dream-door`, `topics-door`, `task-board-door`, `pulse-board-door` and `human-view-door` may merge before or after; `tasks.md` names the files each one shares.
- Followed by: `host-group-doors`, which claims the host file of the custom commands, the creation of a store and the git reader. The record of the doctor's host reads is entry code. The installation checks stay in the doctor and import no host file, so it has no edge of theirs to redirect.
- Not changed: commands, options, tools, settings, the store format, and the place of any file with code in the two units except those the design names as moved or removed.
