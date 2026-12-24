# Tasks

Read `openspec/project.md`, `docs/module-conventions.md`, `docs/module-graduation.md`, `docs/verification.md` and this folder. Sections 0 to 6 are part 1, sections 7 to 10 are part 2, which starts from the merged part 1 and the merged declaration of search.

## Rules

1. The tests of section 1 that concern a file are green before that file changes. A property test that fails on the present code is a finding: state it in the design and repair it before the slices that touch its file.
2. Never read or write real user state. Each test uses temporary folders for the vault, the store, the state and the home. Synthetic data only.
3. Keep evidence of a run under one temporary folder outside the checkout and remove it at the end. The disabled-behaviour runs, rebased patches and load sets go into `evidence.md` of this folder.
4. Write the failing test first. Keep every new file below 700 lines. Move no file and leave no shim.
5. Compare loads as sets. A file that Decision 6 does not name for a point, or a total above the base at a hook or a foreign route, stops the slice. No pin is raised and no census is loosened.
6. No new `require`, `createRequire` or other alternate loading form under `src`. No dynamic import inside an operation that writes.
7. When a figure differs from the design, the measurement holds and the design is corrected in the same pull request.

## Order of the slices

"Corrections" are the two of the design's context, which merge before part 1. "Search" is part 1 of `search-door`.

**Can start now.** These slices share no file with the corrections or with search:

| Slice                   | Files it touches                                                                                                                                                                                                                                                                                                                                            |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1.1, 1.3 to 1.5, 1.7    | new tests under `tests/core/store-migration`, `tests/core/state` and `tests/contract`                                                                                                                                                                                                                                                                       |
| 1.2, the stopped import | a new fixture and its test                                                                                                                                                                                                                                                                                                                                  |
| 2.1                     | the direction test                                                                                                                                                                                                                                                                                                                                          |
| 2.2                     | `ledger-shards.ts`, `path-constants.ts`, `store/preference-fields.ts`, `rules/preference-store.ts`, `store-facts.ts`, `schema-integrity.ts`, `truth/store.ts`, `skills-dir.ts`, `decisions/receipts.ts`, `permissions/ledger.ts`; of the unit `surface-map.ts`, `lane-map.ts`, `row-records.ts`, `brain-settings.ts`, `auto-worker.ts`, `migration-host.ts` |
| 3.1                     | the storage adapters of Decision 4, item 2                                                                                                                                                                                                                                                                                                                  |
| 5.3                     | `src/cli/store.ts`                                                                                                                                                                                                                                                                                                                                          |

Compare the file lists with the open branches again before a slice starts.

**Wait for the corrections:** 1.2 for a stopped rollback and removal, 1.6 and 1.8; 2.3 (`removal-marker.ts`, `exporters.ts`, `local-state.ts`, `backup.ts` and the readers of the marker); 5.1, whose test `view-characterization.test.ts` the second correction edits; every other change of a file of the unit.

**Wait for the corrections and for search:** section 3 from 3.2 on, because its refusals need `MissingOperationError` of the paths door; 4; 5.2; 5.4. All of part 2 waits for part 2 of `search-door`. The pin file of the hooks and the baseline files are edited by both changes, so pins are lowered in 6.2 and baselines are regenerated after the merge, not in the early slices.

## 0. Base

- [x] 0.1 Measure files, names, importers, `inner`, `host`, `later`, `allow`, exceptions and carried entries. The results stand in the context of the design.
- [x] 0.2 Trace the hooks, commands and tools of Decision 6 on the tree before `search-door`.
- [x] 0.3 Repeat both on the merged base. Add `store move-into-vault` (traced up to its refusal of a store root the person set; the move that finishes is traced with M4), the applying forms of `state`, and migrate, resume, roll back and remove on a fixture that lets each finish. Save the file sets. Compare the table "Repaired before this change" with the merged corrections, name the tests of its last row, and move a line that nothing holds to the table of missing tests.
- [x] 0.4 Run the migration suite, `tests/verification/store-migration`, `bun run verify:models --only store-migration`, the recorded reports, the released stores and the upgrade tests under `tests/e2e`. Record counts and the checksums of the evidence folders.

## 1. Safety properties (design Decision 2)

- [x] 1.1 Go through the tables of held and repaired properties and run each named test alone. Correct a row that names the wrong one. G1: write `step-order.test.ts`.
- [x] 1.2 G2: the fixture of runs an earlier release began, one for each stopped phase of a migration, then for a stopped rollback and removal. Check its form against the code of release 2.6.4.
- [x] 1.3 G4: the foreign manifest.
- [x] 1.4 G5: the unknown phase.
- [x] 1.5 G6: the failed write of `state.json`.
- [x] 1.6 G6: the step `snapshot-taken` in `migrate.ts` and the kill there.
- [x] 1.7 G9: two vaults in one process.
- [x] 1.8 G3: a store of an unknown format at the entries `newer-format.test.ts` does not cover.
- [x] 1.9 Run the replay and the fault patches. For G1 to G6 and G9 record one run with the behaviour disabled.

## 2. Names (design Decision 3)

- [x] 2.1 Write `tests/contract/store-migration-direction.test.ts` with the edges of the base as its list.
- [x] 2.2 The rows of part 1 that touch no file of the corrections: the kernel doors, the audit facts, the two schema names, the three grammars, the truth folder, `SWITCHED_SKILLS_DIR` and the preference field. Each owner keeps its name and its inventory; the door tests of claims, policy and rules stay unchanged.
- [x] 2.3 The rest: the three functions of the removal marker, `secretFolderOf`, and the imports of these names in the files the corrections change.

## 3. Ports (design Decision 4)

Each of 3.2 to 3.5 begins with the failing rows of G7 for its port, one for each entry and member, with a case for the failure that stays absorbed, and brings the catches of Decision 5 that lie around it.

- [x] 3.1 Give the storage adapters their explicit parameter. Run the tests of each changed file. `store-relocation.ts` follows with 3.2.
- [x] 3.2a The four refusal helpers raise `MissingOperationError`.
- [x] 3.2 G8: write `context.test.ts` with the decoy and see it fail; M4: replace each read of device, configuration, store location, machine state and home folder. Remove `resolveAppendShardId()` and `configuredStore()` without an argument. The move into the vault passes its place to `store-relocation.ts`, and the configuration path leaves that file. `inspectStore()` and the ledger of seen shards still read the platform folders of the process: give both the folders of the caller.
- [x] 3.3 M5: process identity, host name, liveness, exit cleanup and the environment of the removal worker, `upgrade-state.ts` included. Exercise a live, a stopped, a reused and an undecidable holder.
- [x] 3.4 Add the read groups `settingsImport` of policy and `preferenceText` of rules and the two names of the secrets door, with their door tests, group types and the lines of their contract pages. Look whether one of the three capabilities is in `openspec/specs/` by now, and if so carry its delta as Decision 1 states.
- [x] 3.5 M1, M2, M3, M6 and M7 with their callers.
- [x] 3.6 Write the composer test of Decision 4, item 5, with its census: `tests/contract/store-migration-composers.test.ts`. It holds the bindings of M4 and M5 and the two switches of the automatic runs too.

## 4. Refusals (design Decision 5)

- [x] 4.1 List every catch around a port call, inside the unit and in its callers, one evidence row each with its rule. A row without a case of G7 gets one.
- [x] 4.2 `ensureVaultCurrent` takes the function that builds the record. Write the test of Decision 4, item 4.
- [x] 4.3 The callers outside check their members at their entry, or compose the place themselves. Prove for the doctor, the status and the notices that a missing operation of another module leaves by name and that any other failure costs one block only.

## 5. Light readers (design Decision 6)

- [x] 5.1 `hooks/lib/device-audit-dir.ts` and its four hooks.
- [x] 5.2 `auto-removal-notice.ts` and `relocation-surface.ts` with their readers; the foreground import in `ensure-current.ts`.
- [x] 5.3 The import of `store-move.ts` in `src/cli/store.ts` when its verb runs.
- [x] 5.4 M3 through `runAutoViewPass` and its callers of Decision 4; `runAutoTransition` stays a static import until 7.5. Measure `view-render` and the dream pass.

## 6. Acceptance of part 1

- [x] 6.1 The measurement prints no `inner`, `shim`, `host` or `later` line, and the direction list holds the six search files only. `bun run boundaries:check -- --base origin/main` passes with a baseline that only lost entries.
- [x] 6.2 Repeat 0.3 and state for each point base, head, files left and files arrived, and the times of Decision 6. Lower the pins that gained slack.
- [x] 6.3 Repeat 0.4. Counts differ by the added cases only; the evidence folders differ by the adapter, its mapping and the listed patches.
- [x] 6.4 Record one disabled-behaviour run for G7, for G8 and for each composer binding.
- [x] 6.5 Run type check, lint, `fmt:check`, `check:paths:strict`, the contract, architecture, hook and doctor tests, the surface snapshots, `store-golden --check`, `catalog:check`, the plugin mirror check, the pack manifest and the bundle check.
- [x] 6.6 Correct the figures here and run `openspec validate store-migration-door --strict`. It passes while the changes that add the modified capabilities are open; only the archive needs them archived.

## 7. The door and its consumers (design Decision 7)

- [x] 7.1 Repeat 0.3 and 0.4 on the merged base of part 2.
- [x] 7.2 Move the names of search (Decision 3) with the row of the storage inventory, and add its read groups `migrationReads` and `writerLock` with their types. The direction list is empty.
- [x] 7.3 Split `outcome.ts` by operation. The reports stay equal.
- [x] 7.4 Write the door test, then `open.ts` and `index.ts`. The closure has two files.
- [x] 7.5 Convert the consumers in the order of the group table; `auto-render.ts` takes `runAutoTransition` as a member. After each group trace every point that reaches it. Compensate, or keep the edge and record its reason and disposition.
- [x] 7.6 Write the test that a write command loads no file after its operation begins. Teach the opener recogniser the new opener.

## 8. Declaration (design Decision 8)

- [x] 8.1 Correct the inventory row of the gate file. Write `module.json` from the printed lines and both catalogue rows. Record the `unmet` counts.
- [x] 8.2 Run `bun run boundaries:update -- --base origin/main` and compare the recorded edges with the list of the door test.

## 9. Contract and evidence (design Decisions 8 and 9)

- [x] 9.1 Write `docs/modules/core/store-migration.md` and one promise test for each of its seven promises, through the door.
- [x] 9.2 Point the replay adapter at the door. Every kept trace replays unchanged and the time budget of its capability holds.
- [x] 9.3 Pin the owned routes. Record one disabled-behaviour run for each promise and guard.

## 10. Acceptance of part 2

- [x] 10.1 The gate reports no finding and the level is declared. Repeat 6.2, 6.3 and 6.5.
- [x] 10.2 Regenerate the catalogue page, pack manifest, feature catalog and plugin mirrors by their commands.
- [x] 10.3 Correct this folder, validate it, and archive the change once the changes that add the modified capabilities are archived. Done: archived with the other merged changes.
