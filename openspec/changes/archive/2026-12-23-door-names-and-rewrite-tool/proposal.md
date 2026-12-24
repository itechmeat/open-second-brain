# Proposal

## Why

The modules of Open Second Brain stand behind light doors, but about 1420 files still take names through old paths: 36 files that only forward, 11 relocation shims and many files that forward one name beside real code. A program has to rewrite them. Today's `doors` command cannot: it judges each statement alone, and on the measured tree it keeps 550 importers for `load` and 2844 as `withheld`. Some names also have no door yet.

## What Changes

1. The `doors` command gains the option `--by-load-points`: it judges the combined rewrite by what each load point loads, and it maintains the `allow` and `exceptions` lists of the declarations it touches.
2. A new command, `verify-doors`, proves a rewrite against its base. It does not trust the program that made it.
3. The paths door exports the four time functions with a default clock.
4. The door of the store engine exports the 26 format names that the engine reads, and the checks of a record body. The second copy of those checks ends.
5. Two tests stop importing the barrel `src/core/brain/index.ts`.

No importer moves to a door here, apart from what items 4 and 5 name. No command, tool, hook, setting, report or stored byte of the product changes.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `relocation-tool`: the option, the comparison, and what four guards mean with the option.
- `kernel-doors`: the paths door exports the four time functions with a default clock.
- `forwarding-paths`: the default clock is served by the door.
- `store-door`: the format names and one set of record checks.

## Impact

- About 40 files, an estimate.
- First of the series: `flat-file-owner-cuts` is independent of it, `import-path-rewrite` needs both.
- The tool part edits no file that an open branch edits. The parts in `src/core/paths/index.ts` and `src/core/store-engine/index.ts` wait for the door changes, the store migration, `store-append-safety` and `store-engine-release`.
