# Tasks

Read `openspec/project.md`, `docs/module-conventions.md`, `docs/module-graduation.md`, `docs/verification.md` and this folder. Sections 0 to 6 are part 1, sections 7 to 10 are part 2, which starts from the merged part 1 and the merged declaration of search.

## Rules

1. Section 1 is complete and green before any other file under `src/core/store-migration/` changes. A property test that fails on the present code is a finding: state it in the design and repair it before the slices that touch its file.
2. Never read or write real user state. Each test uses temporary folders for the vault, the store, the state and the home. Synthetic data only.
3. Keep evidence of a run under one temporary folder outside the checkout and remove it at the end. The disabled-behaviour runs, rebased patches and load sets go into `evidence.md` of this folder.
4. Write the failing test first. Keep every new file below 700 lines. Move no file and leave no shim.
5. Compare loads as sets. A file that Decision 6 does not name for a point, or a total above the base at a hook or a foreign route, stops the slice. No pin is raised and no census is loosened.
6. No new `require`, `createRequire` or other alternate loading form under `src`. No dynamic import inside an operation that writes.
7. When a figure differs from the design, the measurement holds and the design is corrected in the same pull request.

## Order of the slices

These slices of part 1 share no file with `search-door` and can start before it merges:

| Slice | Files it touches | Needs |
| --- | --- | --- |
| 1.1 to 1.11 | new tests and fixtures under `tests/core/store-migration`, `tests/core/state` and `tests/contract`; for the two repairs `rollback.ts`, `backup.ts` and `removal.ts`; for 1.8 one step name in `migrate.ts` | nothing |
| 2.1 | the direction test | nothing |
| 2.2 | `store/removal-marker.ts` and the files of the unit that read it | 1 |
| 2.3 | `ledger-shards.ts`, `path-constants.ts`, `store/preference-fields.ts`, the owners of the lowered names, `lane-map.ts`, `surface-map.ts`, `row-records.ts`, `exporters.ts`, `local-state.ts` | 1 |
| 3.1 | the storage adapters of Decision 4, item 2 | 1 |
| 3.2, 3.3 | the files of the unit that read place and process facts, except `legacy-claims.ts` and `legacy-scan.ts` | 3.1; the check helpers of `search-door` slice 2.5, or the present `requirePolicyOperations` until it merges |
| 5.1 | `hooks/lib/device-audit-dir.ts`, `auto-render.ts`, four hooks | nothing |
| 5.3 | `src/cli/store.ts` | nothing |

These wait for the merged part 1 of `search-door`, because it edits the same files: 3.4 (the openers of policy and rules, `legacy-claims.ts`, `legacy-scan.ts`), 4 (`ensure-current.ts`, `dream.ts`), 5.2 (`runtime-notices.ts`, `store-status.ts`, the doctor checks) and 5.4. All of part 2 waits for its part 2. The pin file of the hooks and the baseline files are edited by both changes, so pins are lowered in 6.2 and baselines are regenerated after the merge, not in the early slices. Compare the list again with the merged diff before a slice starts.

## 0. Base

- [x] 0.1 Measure files, names, importers, `inner`, `host`, `later`, `allow`, exceptions and carried entries. The results stand in the context of the design.
- [x] 0.2 Trace the hooks, commands and tools of Decision 6 on the tree before `search-door`.
- [ ] 0.3 Repeat both on the merged base. Add `store move-into-vault`, and migrate, resume, roll back and remove on a fixture that lets each finish. Save the file sets.
- [ ] 0.4 Run the migration suite, `tests/verification/store-migration`, `bun run verify:models --only store-migration`, the recorded reports, the released stores and the upgrade tests under `tests/e2e`. Record counts and the checksums of the evidence folders.

## 1. Safety properties (design Decision 2)

- [ ] 1.1 Go through the first table and run each named test alone. Correct a row that names the wrong one.
- [ ] 1.2 G1: the three stops inside the restore. See them fail, then repair `restoreBrain` and `restoreMigrationBackups`.
- [ ] 1.3 G2: the archive on another volume. Where the test machine has one volume only, a rename that answers `EXDEV` is injected at the file system seam the suite uses. See it fail, then repair `moveTree`.
- [ ] 1.4 G3: the fixture of runs an earlier release began, one for each stopped phase and for a stopped rollback and removal. Check its form against the code of release 2.6.4.
- [ ] 1.5 G4: a store of a newer format at each entry.
- [ ] 1.6 G5 and G6: the foreign manifest and the unknown phase.
- [ ] 1.7 G7 and G8: torn and missing files. A write takes the atomic form only when its case shows a wrong reading.
- [ ] 1.8 G9 and G10: the failed write of `state.json` and the kill after the snapshot.
- [ ] 1.9 G13: two vaults in one process.
- [ ] 1.10 Run the replay and the fault patches after 1.2 and 1.3. Rebase a patch under Decision 9 only.
- [ ] 1.11 For G1 to G10 and G13 record one run with the behaviour disabled.

## 2. Names (design Decision 3)

- [ ] 2.1 Write `tests/contract/store-migration-direction.test.ts` with the edges of the base as its list.
- [ ] 2.2 Export the three functions of the removal marker and take them there.
- [ ] 2.3 Apply items 1, 3, 4 and 5. Each owner keeps its name and its inventory; the door tests of claims, policy and rules stay unchanged.

## 3. Ports (design Decision 4)

- [ ] 3.1 Give the storage adapters their explicit parameter. Run the tests of each changed file.
- [ ] 3.2 G12: write `context.test.ts` with the decoy and see it fail. Then M4: replace each read of device, configuration, store location and home folder. Remove `resolveAppendShardId()` and `configuredStore()` without an argument.
- [ ] 3.3 M5: process identity, liveness, exit cleanup and the environment of the removal worker. Exercise a live, a stopped, a reused and an undecidable holder.
- [ ] 3.4 Add the read groups `settingsImport` of policy and `preferenceText` of rules and the two names of the secrets door, with their door tests. Then M1, M2, M3 and M6 with their callers.
- [ ] 3.5 Write the composer test of Decision 4, item 5, with its census.

## 4. Refusals (design Decision 5)

- [ ] 4.1 List every catch around a port call, inside the unit and in its callers, one row each.
- [ ] 4.2 G11: one failing case for each member and entry before the port of that row. Each row also has a case for the failure that stays absorbed.
- [ ] 4.3 `ensureVaultCurrent` takes the function that builds the record. Write the test of Decision 4, item 4.

## 5. Light readers (design Decision 6)

- [ ] 5.1 `hooks/lib/device-audit-dir.ts` and its four hooks.
- [ ] 5.2 `auto-removal-notice.ts` and `relocation-surface.ts` with their readers; the foreground import in `ensure-current.ts`.
- [ ] 5.3 The import of `store-move.ts` in `src/cli/store.ts` when its verb runs.
- [ ] 5.4 `runAutoTransition` and M3 through `runAutoViewPass` and its callers. Measure `view-render` and the dream pass.

## 6. Acceptance of part 1

- [ ] 6.1 The measurement prints no `inner`, `shim`, `host` or `later` line, and the direction list holds the six search files only. `bun run boundaries:check -- --base origin/main` passes with a baseline that only lost entries.
- [ ] 6.2 Repeat 0.3 and state for each point base, head, files left and files arrived, and the times of Decision 6. Lower the pins that gained slack.
- [ ] 6.3 Repeat 0.4. Counts differ by the added cases only; the evidence folders differ by the adapter, its mapping and the listed patches.
- [ ] 6.4 Run type check, lint, `fmt:check`, `check:paths:strict`, the contract, architecture, hook and doctor tests, the surface snapshots, `store-golden --check`, `catalog:check`, the plugin mirror check, the pack manifest and the bundle check.
- [ ] 6.5 Correct the figures here and run `openspec validate store-migration-door --strict`. It passes while the changes that add the modified capabilities are open; only the archive needs them archived.

## 7. The door and its consumers (design Decision 7)

- [ ] 7.1 Repeat 0.3 and 0.4 on the merged base of part 2.
- [ ] 7.2 Lower the names of search and add its read group `migrationReads`. The direction list is empty.
- [ ] 7.3 Split `outcome.ts` by operation. The reports stay equal.
- [ ] 7.4 Write the door test, then `open.ts` and `index.ts`. The closure has two files.
- [ ] 7.5 Convert the consumers in the order of the group table. After each group trace every point that reaches it. Compensate, or keep the edge and record its reason.
- [ ] 7.6 Write the test that a write command loads no file after its operation begins. Teach the opener recogniser the new opener.

## 8. Declaration (design Decision 8)

- [ ] 8.1 Correct the inventory row of the gate file. Write `module.json` from the printed lines and both catalogue rows.
- [ ] 8.2 Run `bun run boundaries:update -- --base origin/main` and compare the recorded edges with the list of the door test.

## 9. Contract and evidence (design Decisions 8 and 9)

- [ ] 9.1 Write `docs/modules/core/store-migration.md` and one promise test for each of its seven promises, through the door.
- [ ] 9.2 Point the replay adapter at the door. Every kept trace replays unchanged and the time budget of its capability holds.
- [ ] 9.3 Pin the owned routes. Record one disabled-behaviour run for each promise and guard.

## 10. Acceptance of part 2

- [ ] 10.1 The gate reports no finding and the level is declared. Repeat 6.2, 6.3 and 6.4.
- [ ] 10.2 Regenerate the catalogue page, pack manifest, feature catalog and plugin mirrors by their commands.
- [ ] 10.3 Correct this folder, validate it, and archive the change once the changes that add the modified capabilities are archived.
