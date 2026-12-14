# Proposal

## Why

Two pilots have run. The sessions module was declared as the first module above the kernel, and the pulse board merge was checked against a bounded model. Fourteen graduation designs were then written against the draft template of the sessions change, and eight more changes depend on the same answers. They answer the same questions in different ways: which level a change reaches, what door load an owned command may pay, when a module gets a new root and when its files are claimed, what may ride in a relocation pull request, which conditions a temporary exception may state, where a stated exception to rule S1 is kept, who owes the two-vault test, how one change spans several pull requests, and how files and load points are measured. Three of the fourteen define "graduated" in a way the other eleven do not. The module conventions say they are revised once after the first modules are declared. This change is that revision, and it fixes the graduation template before any of those designs is implemented.

## What Changes

- Revise `docs/module-conventions.md` once: two levels of a module (G1 declared, G2 graduated, decided by a program); a door load rule (D6) with load points, load sets, succession, demand points and accepted loads; fixed forms for the `until` of an exception (M1), with what a declaring change may carry; exceptions to Review rules recorded on the contract page, which every declared module has; breaches recorded in the baseline that a unit carries into its declaration; R1 without exceptions, with path-sensitive files, catalogue scan updates, importer specifiers and the change's own archive named; R3 steps one and two allowed in one pull request, with importers outside a declared destination kept on the shim until they move to its door; when a module is declared in place and when its files are claimed first; a door at the path of a shim; S1 stated precisely; T1, T3 and T4 revised.
- Add `docs/module-graduation.md`, the fixed graduation template: admission, twelve steps, and the decisions each step now prescribes.
- Revise `docs/verification.md` from the pulse pilot: one model file per invariant where needed, trace rederivation that downloads nothing, the time budget of the verification job, how a seeded fault is staged before and after the declaration, and when tier 2 evidence must land.
- Revise the catalogue page: the committed path of the measurement aid, and the outcome of open question 3 of the sessions change (no separate module for the session formats). The data file stays unchanged.
- Add checks: the level of each declared module in the boundaries report, the `until` forms in the gate, a measurement command for one module and for load points, a shape test for contract pages, and a package script for the catalogue aid. Rewrite the 34 `until` texts of `src/core/brain/sessions/module.json` into the fixed forms, add the contract pages of the three declared tier 0 modules, and bring the existing boundary tests to the new schema and forms.
- Align the `rewrite` step of the relocation script with the revised R3: an importer outside a declared destination takes the door as a whole file or stays on the shim, never the inner path.
- State in `openspec/project.md` when one change may span several pull requests, and in `CLAUDE.md` which relocation steps may share one.

## Capabilities

### New Capabilities

- `module-graduation` covers the graduation template, the level computation, the measurement command, the `until` forms, the contract page shape and changes that span several pull requests.

### Modified Capabilities

- `modularity-conventions`: the two levels, the tier section (T1, T3, T4) and the relocation section (R1, R3).
- `relocation-tool`: the second step never gives an importer outside a declared destination an inner path.
- `verification-toolchain`: the rules page gains the time budget, the per-invariant layout, the staging of a fault in a declared module and the landing rule of tier 2 evidence.

## Impact

One pull request of documentation and checks, about 50 changed files: 10 documentation files, 1 declaration, about 14 script files with `package.json`, 12 test files (five new, seven updated), and the change with its archive and the four specs it adds or updates. It is below 70 files. Nothing compatible can join it: every graduation change starts after it (its admission needs this template), the follow-ups of the written designs are edits of changes on other branches, and the two finished parts of the storage and diagnostics sequence are archived by that sequence's last part (design, "Settled review points").

It applies on `main` with the pulse verification pilot and the serving relocation merged. It moves no source file, changes no import, and changes no command, tool, stored byte or supported upgrade; the relocation script it aligns is a development script the package does not ship. The gate gives the same verdict on the tree apart from the new `until` check, which the rewritten sessions declaration passes. No version change, release heading or changelog entry is due.
