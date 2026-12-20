# Proposal

## Why

The planned modules of Open Second Brain are fed by files that lie elsewhere: in feeder directories, in the two flat roots and in units of another owner. Claiming them module by module would rewrite the same importers once per module, 1014 repeated file touches on the plan of the phase, and would leave a forwarding shim per file to be drained later. With the direct relocation of `relocation-rules` and the cuts of `preparatory-cuts` in place, every file can move once, to its final place, in one mechanical pull request whose correctness is proven by a program and not by reading its diffs.

## What Changes

- Move every file a planned row can claim without a cut, 611 source files and 10 packaged resources in the 25 rows of Decision 2 of the design (588 and 5 under the fallback of Decision 8), to its final path by one direct relocation. No shim is created and no file remains at an old path. Seven of those rows, `core/audit`, `core/sources`, `core/commitments`, `core/delivery`, `core/brain/temporal`, `core/snapshots` and `core/surface`, have no module change yet and move by the same rule, so that no second wave is needed for them.
- Make the briefs a module of their own, as hypothesis 14 of the catalogue concluded: a new row `core/brain/temporal`, placed directly before `core/delivery`, and a ceiling of 39 instead of 38 modules below composition. This catalogue decision lands with this specification, ahead of the move, since no file moves for it; the briefs then move once, in this relocation.
- State which files stay and why: the feeders of modules that are already declared, the feeders of storage, the files no row plans, the one validated shim the derivation meets, and the holds the design names: two files no row may take yet and four a direction finding would add; under the fallback, also the files that wait for the cuts of another change.
- Rewrite every importer of a moved file, under `src/`, `tests/`, `scripts/`, `hooks/` and `plugins/`, 2309 files and 6520 import pairs by a full run of this plan on a copy, to the final paths, and re-key the `exceptions` of the declarations that name a moved file. No statement other than a specifier or a path reference changes.
- The move list is not written by hand. `openspec/changes/combined-relocation/destinations.json` fixes the destination rules per catalogue row, and `bun scripts/relocate.ts derive` computes `moves.json` on the merged base at the start of the work.
- Rename the catalogue row `core/machine` to `core/runtime`, the root its files take, with every `allow`, `intended` and `until` that names it and the two registration files named after it. Give the catalogue rows their new units, and give the 33 files that move to another row than the one that plans them today the owner of their new root (11 under the fallback). No file that stays changes its planned owner.
- Regenerate, by commands only, the boundary baseline and the cut list, the package list, the feature catalogue index and the OpenClaw bundle, and take the Modules table of the page form of the catalogue from the output of its render command, which the catalogue check compares.
- Produce the equivalence report of `bun scripts/relocate.ts verify` with zero findings, and state its summary and the command that reproduces it in the pull request. The report is not committed: an installation of the product clones the whole repository and scans it, and the report quotes the diffs of the hand-edited files.

Nothing else changes: no door, no declaration, no context, no cut, no behaviour. The command, tool and plugin surfaces, stored bytes, supported upgrades and the load set of every load point are equal before and after.

## Capabilities

### New Capabilities

- `source-layout`: where the files of the planned modules lie after the combined relocation, how that place is derived, and the kept path map.

### Modified Capabilities

- `module-catalogue`: the number of modules below the composition layer may reach 39.

## Impact

About 3100 changed files under the committed rules (3722 paths without rename detection) and 2981 files under the fallback, by full runs of this plan on a copy, most of them one-line specifier edits; no limit applies to the size of a mechanical pull request, and its acceptance is the equivalence report. The change starts only when `relocation-rules`, `preparatory-cuts` and the whole foundation work (`decouple-storage-and-diagnostics`, `store-door` in both parts, `cut-remaining-cycles` in every group, `kernel-door-sweep`) are merged, the guard of `preparatory-cuts` for a checkout server is on `main`, the repaired relocation tool is on `main`, five preparatory cuts are on `main` (the two census walkers walk `src/core` as a whole, the synthetic trees of the dependency direction test and of two tool tests name no moved path, the doctor exit census selects its check modules by an explicit rule, and the Hermes scan reads no finding from the folder of this change), and while no other pull request is open against `main`. A session of a checkout install that started before the pull must be restarted after it: its writes are refused by that guard, and a read that loads a moved file lazily fails until the restart. Every branch that exists then is rebased with the committed path map. The preparatory cuts are merged, so the primary route of the design applies; only if their seam test fails on the merged base does the fallback move the main mass first and the 22 cut files afterwards. The catalogue decision on the briefs is part of this specification and is in force before the move. No version change, release heading or changelog entry is due.
