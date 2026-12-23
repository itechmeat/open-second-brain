# Proposal

## Why

After `import-path-rewrite` no shipped file, test or script of Open Second Brain takes a name through a drained forwarder. The files are dead, but they still lie in the tree, in the register and in the baseline. The store format is still declared outside the engine that owns it, and 62 files of the flat roots have no owner, so nobody can say where they belong.

## What Changes

1. All drained shims and forwarders end, except three named files, each with a register row and an end condition.
2. The 28 names of the store format that the engine reads are declared in the engine. Its declaration loses one of its two exceptions.
3. Every file of the two flat roots gets an owner in the module catalogue. No file moves.
4. The catalogue gains the row `core/answers` for the rules that commands and tools share when they shape an answer. The upper bound of rows rises from 39 to 40, which is a change of the catalogue contract.

No command, tool, hook, setting, report or stored byte changes. No load point gains a file.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `forwarding-paths`: which forwarding files may remain, and the empty preview before a removal.
- `store-door`: the home of the format names, and the one exception that stays.
- `module-catalogue`: the new row, the bound of 40 rows, an owner for every flat-root file.
- `source-layout`: what a changelog says when shipped files go.

## Impact

- About 130 files, an estimate. Needs `flat-file-owner-cuts` and `import-path-rewrite` merged.
- Nine drained shims and `store/torn-line.ts` also wait for the open pull request that imports them. If it is still open, they stay with their rows and the rest goes on.
- The package has no `exports` map, so an outside program can import a path below `src/`. The changelog lists the removed paths.
- Processes of a checkout that started before the pull have to be restarted. This and `settled-file-move` are best merged one after the other, directly before a release, so that there is one restart.
