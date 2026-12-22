# Tasks

Read `openspec/project.md`, `docs/module-conventions.md`, `docs/module-graduation.md`, `docs/verification.md` and this folder. Section 1 is part 1, sections 2 and 3 are part 2, sections 4 and 5 are part 3. Each part is one pull request.

## Rules

1. Behaviour changes in part 1 only. Parts 2 and 3 move names and files and change nothing else.
2. Never read or write real user state. Each test uses temporary folders for the vault, the store, the state and the home, with synthetic data.
3. Write the failing test first. No existing case is removed or loosened; a case that names an ended path keeps its assertion.
4. Add no source file under `src` and no shim. Keep every file below 700 lines.
5. Compare loads as sets. A point that gains a file stops the slice. No pin is raised.
6. Edit no generated file and no baseline by hand.
7. When a figure differs from the design, the measurement holds and the design is corrected in the same pull request.

## Order and parallel work

| Slice | Needs | Can run beside |
| --- | --- | --- |
| 1.1 to 1.5 | nothing; no open branch changes `stream.ts` or `init.ts` of the engine, `store/read/stream-read.ts` or `store/read/shards-from.ts` | everything |
| 2.1 to 2.3 | nothing | 1.x; prepared on any base, committed on the merged base |
| 2.4 to 2.6 | part 1 merged, and the open door branches of dream, topics, board, pulse, view, upkeep and the host modules merged or rebased by the script | none, they set the names |
| 3.1 to 3.5 | 2.4 to 2.6 | each other, one folder list each |
| 4.1 to 4.4 | part 2 merged | none, they set the names |
| 5.1 to 5.5 | 4.1 to 4.4 | each other, one folder list each |

Only part 1, 2.1 and 2.3 need no unfinished neighbour. The open branches change these shipped files that part 2 and part 3 also touch, counted on the present tree: dream 21 and 18, topics 25 and 21, board 30 and 20, pulse 9 and 10, view 8 and 8, upkeep 17 and 9, the host modules 10 and 7. A branch that merges later runs the script of 2.3 on itself.

## 0. Base

- [x] 0.1 Measure the module with the gate and the load points, callers, cycles and exceptions of the design.
- [x] 0.2 Reproduce the faults of Decisions 2 and 6 on scratch stores.
- [ ] 0.3 Before each part, repeat the measurement on the merged base with `bun run boundaries:measure -- --save <dir> --base origin/main` and `--module core/store-engine`. Run each test the table of safety properties names and correct a row that names the wrong one.

## 1. Part 1: safety (Decision 2; about 15 files, without callers that 1.2 corrects)

- [ ] 1.1 G1, failing first: in `tests/contract/store-door/stream.test.ts`, an error of `keep` and of `onGcHint` leaves `readStreamRecords` as the same object in both handle modes, and a damaged shard beside it is still a gap. The same cases for the older reader in `tests/core/store/stream-read-adapter.test.ts`, on its first read and on a read with kept tails, and for the filter of `store/read/shards-from.ts` in `tests/core/store/shards-from.test.ts`.
- [ ] 1.2 List every caller that passes `keep`, `checkpoint` or a hint and can throw, with what it did with the gap. Correct a caller that relied on it, with a test.
- [ ] 1.3 Wrap the caller's functions in `store-engine/stream.ts`, `store/read/stream-read.ts` and `store/read/shards-from.ts`.
- [ ] 1.4 G2: a missing or wrong `newStoreId` is refused by name in `init.test.ts`, with no file written; then the check in `init.ts`.
- [ ] 1.5 G3: `tests/contract/store-door/loads.test.ts` pins the files the door loads and the light points that must not load it. See it fail with one added import.
- [ ] 1.6 Correct promise 4 of the contract page by Decision 6 and add the promise on errors of callers. Rename the last promise "Vaults do not affect each other" and name its two-vault test. The page stays within 80 lines and seven promises.
- [ ] 1.7 Acceptance: the store contract tests, the append verification, the tests of every caller of 1.2, type check, lint and format. Record one run of 1.1, 1.4 and 1.5 with the behaviour disabled.

## 2. Part 2: the engine takes the format (Decision 3)

- [ ] 2.1 Failing first: the surface test with the 28 new values and the type `Authority`; the reach test with no edge to `core/store`; the declaration without exceptions.
- [ ] 2.2 Read the open branches again and write the list of files each shares with this part.
- [ ] 2.3 Write the rewrite script in the folder of the change. It takes a table of old path, name and new door, splits import statements, keeps type imports as type imports and prints the files it changed. Test it on a copy of the tree.
- [ ] 2.4 Move the 26 values and their types into `layout.ts`. Point the engine files at it. Export the names from the door.
- [ ] 2.5 Merge `format-doc-text.ts` into `format.ts` and move `FORMAT.md` byte for byte. Remove both exceptions, `format-doc.ts` and `format-doc-text.ts`.
- [ ] 2.6 Update the pin of the engine's `envelope.ts` as Decision 3 states and record the difference of its import statement. Rebase the fault patches of the append model and see each one turn its check red.

## 3. Part 2: importers and records (about 265 files with documents and records)

- [ ] 3.1 `src/core/store` and `src/core/state`: 50 files.
- [ ] 3.2 `src/core/store-migration`, `src/core/brain`, `src/core/audit`, `src/core/sources` and `src/cli`: 40 files.
- [ ] 3.3 `src/core/topics`, `src/core/dream`, `src/core/board`, `src/core/view`, `src/core/rules`, `src/core/search`, `src/core/repairs`, `src/core/pages`, `src/core/upkeep` and `src/core/delivery`: 60 files, with the exceptions of notes and install that end.
- [ ] 3.4 Tests and scripts: 83 files. The tests of `writeFormatDoc` drive `openStore`; the two lists of record kinds are built in their tests.
- [ ] 3.5 Documents: the contract page, `docs/module-store-remainder.md`, its check, `docs/brain-store.md`, `docs/how-it-works.md`, `docs/updating.md` and `docs/catalog/store.json`.
- [ ] 3.6 Carry the changed requirement "One portable storage boundary" as a change of its own, archived in this pull request, because the door's inventory changes here.
- [ ] 3.7 Regenerate: `bun run boundaries:update -- --base origin/main`, `bun run boundaries:catalogue`, `bun run catalog:build`, `bun run scripts/pack-manifest.ts --write`, `bunx bun@1.4.4 run build:openclaw` when the bundle reaches a moved file, and the timing files only by their scripts.
- [ ] 3.8 Acceptance: no text under `src`, `tests`, `scripts` or `docs` outside dated records names an ended path; the module measurement prints no `exception` line; the comparison of loads against the merged base reports no finding without an accept file; golden store and released stores are unchanged; an installed package from the pack list opens a store and writes the format document.

## 4. Part 3: the engine takes the record helpers (Decision 4)

- [ ] 4.1 Failing first: the surface test with the 16 new values and three types; ids of two stores minted in turn within one millisecond increase and are distinct; `newUlid` without a time is a type error.
- [ ] 4.2 Move the ULID functions into `ids.ts`, the registers into `prepare.ts` and the roster rules into `retirement.ts`, and export the names from the door.
- [ ] 4.3 Prove the two copies of the envelope helpers equal with the verdict corpus and the property tests before the older one goes.
- [ ] 4.4 Extend the table of the script with the names of this part. Add the test helper that builds a record with a fresh id.

## 5. Part 3: importers and records (about 340 files with documents and records)

- [ ] 5.1 `src/core/store`, `src/core/reliability`, `src/core/store-migration`, `src/core/audit`, `src/core/brain`, `src/cli`, `src/mcp` and `hooks`: 54 files.
- [ ] 5.2 `src/core/topics`, `src/core/pulse`, `src/core/view`, `src/core/board` and `src/core/dream`: 54 files. `board/write.ts` and `pulse/handler.ts` pass their id source.
- [ ] 5.3 `src/core/repairs`, `src/core/search`, `src/core/rules`, `src/core/claims`, `src/core/upkeep`, `src/core/pages` and `src/core/delivery`: 25 files, with the exceptions that end.
- [ ] 5.4 Tests and scripts: 192 files, in slices by folder.
- [ ] 5.5 Remove the five files, their rows in the inventory and the row of `torn-line.ts` and `envelope.ts` in `docs/modules/forwarding-paths.md`. Regenerate as in 3.7.
- [ ] 5.6 State on the contract page: the id sequence under State, the groups of Decision 1, level declared with the count of files still outside.
- [ ] 5.7 Acceptance as 3.8, with the fold, retirement, board and pulse suites. The measurement prints `unmet 1 130` and no other unmet condition, or the design is corrected.
- [ ] 5.8 Measure the exceptions of the other modules again and compare with Decision 7.
- [ ] 5.9 Run the whole suite once in its shards on the final tree of each part. Archive this change in part 3.
