# Proposal

## Why

Open Second Brain moves a legacy brain into the store, imports late legacy writes, rolls a machine back and removes the legacy tree after its own backup. These operations change the only copy of a user's data, so the catalogue gives the unit tier 2.

The unit has 56 files and no door. Its files reach 15 inner files of the declared modules policy, secrets, claims and rules by 24 edges, seven host files and three files of later modules, so it cannot be declared. Six more edges reach files of search and become inner edges when search is declared. Code outside takes 120 names by 59 shipped edges. Two small readers, the removal notice and the relocation line, share a file with the whole run, so that a session start loads 36 files of a migration it does not perform, of the 51 it loads from the unit.

The protocol has a model with twelve properties and a large test suite. Two corrections that merge before this change repair the properties that did not hold when the code was read against them: the interrupted moves of a rollback and a removal, and torn state files, unchecked restored paths and unknown store formats. This change keeps those results, adds the tests that are still missing, and then changes the structure.

## What Changes

The change has two parts in one pull request.

**Part 1, safety and seams.**

- A test for every safety property that has none after the two corrections, written before any code moves.
- Names that a lower owner already declares are imported from it. Facts of legacy files that another module declares are lowered into files the unit already loads.
- The doors of policy, rules and secrets gain the names the composers of the migration take.
- Device, configuration, state folders, process identity and every operation of another module arrive from the caller. Each function names the narrow port it reads, and a missing member is refused by name before the first read or write.
- The removal notice, the start of the background removal and the relocation line leave the files of the run. The start of a session, the status and the board hooks no longer load a migration they do not perform.

**Part 2, door and declaration.**

- `src/core/store-migration/index.ts` exports `openStoreMigration` and types. The values are members of groups that load by literal dynamic imports.
- The commands and the hook that renders the view take their groups where they run them. A command loads every group and operation of a run before the run begins.
- The six names of search are lowered or taken from a read group of its handle.
- `core/store-migration` is declared as a domain module of tier 2, with its contract page, promises, route pins and records. The replay of the kept traces goes through the door.

Reports, exit codes, records, journals and stored bytes do not change, apart from the corrections the specification names: a missing operation is refused before the first effect, the records of a run that name or hold private items are readable by their owner only, a lifted freeze does not come back after two kills, and a dream pass whose lane repair failed says so in its summary. No hook and no route of another module loads more files than on its base.

## Capabilities

### New Capabilities

- `store-migration-module`: the safety properties, the ports, the declaration, the light door, the loads and the promises of `core/store-migration`.

### Modified Capabilities

- `secret-custody-module`: the door also exports the two owner-only copy functions, for the composer of the migration.
- `policy-module`: the handle gains one read group.
- `rules-light-door`: the handle gains one read group.
- `search-module`: the handle gains two read groups.

## Impact

- Code: `src/core/store-migration/`, the adapters of the storage row it calls, the openers of policy, rules and search, the secrets door, `src/cli/store-migration-host.ts`, the commands `brain migrate-store`, `store move-into-vault`, `state` and `update`, and the hooks that read the state of a migration.
- Preconditions: part 1 merges after the two corrections and after part 1 of `search-door`, part 2 after its part 2. The slices named in `tasks.md` start before that.
- Not changed: commands, options, tools, settings, the store format, the journals and the protocol evidence, except for its adapter and the listed patches.
