# Proposal

## Why

Notes are the subject most of Open Second Brain writes through: note creation and updates, batch writes, the write ledger and its revert, the approval queue, write sessions, inline markers, note moves, page metadata and the memory pages projected from the store. The catalogue plans them as one domain module of tier 1, `core/brain/notes`. After `combined-relocation` the files lie in `src/core/brain/notes/` (51 source files and 5 resources); 88 source files reach them by final paths (138 pairs) and 139 development importers (138 tests and `scripts/store-golden.ts`) do too, and the commands and tools that own them import whatever file holds the name they need (forecast on main before the rule lifecycle door; re-measured at task 0).

## What Changes

- Keep the final paths and update no relocation: `combined-relocation` already moved every file of the row, `templates.ts` and its resource directory included, into `src/core/brain/notes/`, with no shim.
- Declare `src/core/brain/notes/` as the domain module `core/brain/notes`, tier 1, at the level declared, with a light door that exports the opener of the notes handle and the types, every operation being a member of one group loaded on demand, an `allow` of the declared modules it imports, the other planned dependencies as `intended` in the catalogue, and one exception per other imported file with the `until` form of M1.
- Rewrite the module's own imports to the doors of declared modules, kernel doors included: every edge to a `src/core/rules/` inner file goes to `src/core/rules/index.ts`, with a stated rules contract addition for each name that door lacks, and the policy operations the module needs come through a notes-owned port type built from the policy handle members that `rule-writer-inputs` adds. Take every host value from the caller, clear the review half of C2 (the `process.pid` staging token and the six `process.stderr` writes), record no S1 exception because `memory-pages.ts` (`REBUILT_PAGES`) belongs to `core/rules`, and keep every millisecond timestamp and note path result.
- Route the nine owned command handlers and the nine owned tool handler files that reach notes code (`note-history`, `tiers`, `synthesis-tools` and `admin-tools` have no notes code edge) through the door at the point of use, keeping registration order, schemas, visibility and lazy loading; values read when the tool table is built come from the `core/paths` door, and the two MCP censuses follow the opener of the notes door.
- Add the contract page with five promises that state the existing guarantees (the promise about memory pages belongs to `core/rules` and is re-homed there by a follow-up change of that module), tests through the door, route tests, the catalogue row and the records, and re-own or re-predicate the store remainder rows that name notes so that none expires at the declaration. Measure with `bun run boundaries:measure` and check the catalogue with `bun run boundaries:catalogue`.

## Capabilities

### New Capabilities

- `notes-module` covers the file set, door, declared dependencies, consumers and promises of the module that owns notes and their writes.

### Modified Capabilities

- `rules-light-door`: the door and the groups of the rules handle lose the names lowered into `core/paths` and the note mirror, and the route pins fall to the new figures.

## Impact

The module reaches the level **declared** (G1). Of the G2 conditions it leaves unmet: 73 exceptions (71 after the two kernel-shim imports are rewritten), mostly store files outside the store engine; and 138 recorded pairs from 88 shipped files before the route moves (forecast on main before the rule lifecycle door; re-measured at task 0). There is no notes shim (condition 4 is met) and no S1 exception (condition 5 is met). Two importers of class `reachable` remain (design Decision 6); each keeps a recorded edge with a dated open question.

Ingest is not part of this module. The catalogue places `src/core/sources/ingest/` in `core/sources`, a separate row above notes; the door serves it as a consumer.

Two ordered parts, each with its own acceptance: part A holds the seams, the rules door edges, the declaration, the door, the contract page and the records; part B holds the routes, the consumers, the route tests and the archive. Together they change about 85 to 95 files (forecast on main before the rule lifecycle door; re-measured at task 0). They land as one pull request unless the first measured count is above 90 changed files, in which case part B is a pull request of its own. No part holds a relocation. Design Decision 2 holds the split and the overflow rules.

Commands, tools, profiles, stored bytes, shipped resources and supported upgrades do not change, with one stated exception: `brain_write_session` approves under the configuration the server was started with, as it already submits, so a server started with a configuration other than the default enforces that configuration's write binding on approve. Every owned route has two upper bounds in a notes route test, its measured head figure and its base figure plus 600 (4 instead of 600 for the routes that open the policy groups), and the cold start of `brain note` is measured (median of five after one warm-up) and stated; startup, hooks and other commands load nothing beyond the doors and kernel files D6 admits and the growth of forced moves listed in the change's accept file. The declaring pull request states its measured figures in `evidence.md` and design Decision 13, which replace the forecasts above: 52 exceptions, no accept file, no route or hook above its base, and 29 recorded edges of 23 synchronous importers under `src/core/`, which a follow-up part moves.

No version change, release heading or changelog entry is due.
