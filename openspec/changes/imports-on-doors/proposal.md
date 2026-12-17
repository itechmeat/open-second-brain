# Proposal

## Why

The kernel doors of Open Second Brain exist (`core/fs`, `core/integrity`, `core/paths` and `core/text` are declared) and the import cycles are gone, but the code that ships still enters those modules past their doors: 130 recorded imports of inner files in 119 shipped files, and 185 recorded imports of the six shims the doors were backed with. Each one is a baseline entry of rule D1 or R4 that only a rewrite of its importer removes. While they remain, conditions 3 and 4 of rule G2 are unmet for all four modules, the files behind the doors cannot change freely, and the shims cannot be removed.

## What Changes

- Rewrite every shipped importer of an inner file of the four kernel modules to the door of that module. Every name these 130 edges take is already exported by the door, so each rewrite changes the specifier of its statement and nothing else. A type-only import stays a whole `import type` or `export type` statement and a lazy load stays lazy.
- Rewrite every importer of the six kernel shims, in source, hooks and tests, to the door of the module that holds the target. Tests are included because a shim is removed only once nothing imports it. The `rewrite` step of the relocation tool runs once per part with a plan that holds only the moves of the shims that part takes, because it has no path filter and rewrites every eligible importer of a shim in its plan; the statements it keeps on a shim are rewritten by hand.
- State the instant at each call site of the four default-clock time operations. The paths door exports `isoSecondAt`, `isoDateAt`, `compactRunStampAt` and `relativeAgeAt` only and keeps the default-clock names private, by an earlier decision that stands. A call site that passed no instant passes `{ nowMs: new Date().getTime() }`, the read the legacy operation made; a call site that passed a `Date` passes its milliseconds. The result is the same text at the same instant, and the paths door gains no name.
- Remove the six kernel shims in the last part, once nothing imports them. The baseline loses their lines and the package list their paths. The 14 dormant shims of two open relocations stay for the changes that created them.
- Leave unchanged: the 19 shipped edges into `core/brain/sessions`, each with the disposition its own change names; the 70 test edges to inner files of the kernel modules, which rule D5 keeps working and does not rewrite merely to conform; the 36 `exceptions` entries and the 222 files of the rows that lie outside their roots, which end with the relocations that claim them.
- Land in six parts, each with its own acceptance: five of 70 to 90 changed files, and a last part of 49 that removes the shims and archives the change.

## Capabilities

### Modified Capabilities

- `declared-modules`: adds that shipped code enters the four kernel modules only through their doors and no import targets their shims once the change is complete, that the rewrite keeps every import form and every observable behaviour, and that the removal of a shim refuses while a file imports it.
- `kernel-doors`: adds that a caller of a time operation states its instant at the call site while the door keeps the default-clock names private, that a name a door exports is taken from the door with the inventories unchanged, and modifies the compatibility requirement so that it no longer promises a default instant through the old path once the shims are gone.

## Impact

Measured on the tree this change is written against, with `bun run boundaries:report -- --json`, `bun run boundaries:cycles -- --json` and the programs of the design: 6 declared modules and none graduated, 36 exceptions, 20 shims, 307 D1 entries and 227 R4 entries in the baseline; no file cycle in any edge set; one module cycle of 12 modules, held by the storage exceptions; 38 listed and 2 unlisted cut entries. The 307 door bypasses split into 130 shipped edges into the kernel modules, 70 test edges into the kernel modules and 107 edges into `core/brain/sessions`; only the first group is rewritten. The 227 shim imports split into 185 from shipped files and 42 from tests, all of them into the six kernel shims. The rewrite touches 318 files: 276 shipped, two of them hooks, and 42 tests. With their baseline files, the six parts forecast 81, 73, 72, 74, 73 and 49 changed files; the last part cannot reach 70 because five parts of at least 70 already take all but 49 of the 422 files the six change together.

The change reaches every layer of `src/` that imports a kernel file, two hooks and the OpenClaw bundle. It adds no name to any door, moves no file, changes no stored byte and no surface. One failure class moves: a caller that passes an invalid `Date` to a time operation now gets `TypeError` from the door instead of `RangeError` or a `NaN` result; nothing inspects that class.

Open Second Brain keeps its commands, tools, process model, dependencies, stored bytes and supported upgrades. No version change, release heading or changelog entry is due.
