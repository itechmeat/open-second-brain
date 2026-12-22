# Proposal

## Why

The daily pass of Open Second Brain writes, rewrites and retires the rules of a user without being watched. It must survive an interruption, a second device and a replay of missed days. The catalogue gives the unit tier 2.

The unit has 75 files and no door. Its files reach inner files of four declared modules, five host files and one file of a later module, so it cannot be declared. Code outside takes its names from inner files. A command that only changes the primary agent loads 14 files of the pass, and the note command loads 17, because two small readers of ledgers share a file with the planning.

The owner protocol has a model but no replay against the code and no seeded faults. Reading the code against the safety properties also found three that do not hold: a pass with its own configuration file mixes two brains, a failed retirement is reported as done, and the move of a consumed signal can replace another file. A correction that merges before this change repairs them. A fourth is still open: a device that gives the role up can name too old a last window when it cannot read its own coverage.

## What Changes

One pull request, after that correction.

- First, the repair of the fourth: a release that cannot read its own coverage is refused and says why.
- A test for every safety property that has none, written before any code moves.
- Names that a lower owner declares are imported from it. Operations of rules, policy, notes, search and store migration arrive through ports, loaded by one composer before a pass starts. Device, configuration, process, clock and program start come from the caller.
- A missing member is refused by name before the first read or write, and no catch hides it.
- The day check is split into a light synchronous look and a due step. The three `require` calls end.
- `src/core/dream/index.ts` exports `openDream` and types. The values are members of groups that load by literal dynamic imports.
- `core/dream` is declared as a domain module of tier 2, with its contract page, promises, route pins and records.
- The owner model gains the missing convergence row, the replay of its traces through the door and seeded faults.

Apart from that refusal, reports, exit codes, records, plans, prompts, the order of served work and stored bytes do not change. No hook and no route of another module loads more files than on its base.

## Capabilities

### New Capabilities

- `dream-module`: the safety properties, ports, declaration, light door, loads and protocol evidence of `core/dream`.

### Modified Capabilities

- `rules-light-door`: the handle gains two read groups.
- `policy-module`: the handle gains one read group.
- `search-module`: the handle gains one read group.
- `store-migration-module`: the handle gains one group.
- `kernel-doors`: the paths door holds the names of the dream session, the owner files, the steps, the gates and two refusal codes; the text door holds `describe`.

## Impact

- Code: `src/core/dream/`, the openers of the four modules, the commands and tools that run or manage the pass, the session hook, the MCP server, the maintenance lane and `verification/dream-owner/`.
- Preconditions: both parts of `search-door` and of `store-migration-door`, and the correction. The slices named in `tasks.md` start before that.
- Not changed: commands, options, tools, settings, the store format and the owner protocol.
