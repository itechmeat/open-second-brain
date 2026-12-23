# Tasks

Read `openspec/project.md`, `docs/module-conventions.md`, `docs/module-graduation.md` and this folder. One pull request, on a base that holds `store-append-safety` and the door branches.

## Rules

1. No behaviour changes. A fault found on the way is another pull request.
2. Each test uses temporary folders for the vault, the store, the state and the home, with synthetic data.
3. Write the failing test first. No existing case is removed or loosened.
4. Add no source file under `src` and no shim. A new file stays below 700 lines, and a file above that does not grow.
5. Compare raw load sets. A point that gains a file stops the slice. No pin is raised.
6. Edit no generated file and no baseline by hand.
7. When a figure differs from the design, the measurement holds and the design is corrected in the same pull request.

## 0. Base

- [x] 0.1 Measure the module, the load points and the neighbour exceptions, and simulate the cut.
- [x] 0.2 On the merged base, save the loads with `bun run boundaries:measure -- --save <dir>` and repeat the figures of the design.

## 1. The comparison of loads (Decision 4)

- [x] 1.1 Failing first: a saved base and a point that gains a kernel file and a declared door; the default reports nothing, the raw option names both.
- [x] 1.2 The option in `scripts/boundaries/measure-compare.ts` and its line in `docs/module-graduation.md`.

## 2. Minting apart from checking (Decision 3)

- [x] 2.1 Failing first: a load test that `core/store/ulid.ts` and `core/search/schema.ts` do not reach the door.
- [x] 2.2 Remove the forward and point the callers of the check at the door.

## 3. Types and paths (Decision 2, rows 1 to 3)

- [x] 3.1 Failing first: the surface test with `StoreDescriptor` and `partitionDir`, and the compile-time case that a descriptor is no live handle.
- [x] 3.2 Move the descriptor, point `store-open.ts` at it, and redirect policy, rules, claims and notes.
- [x] 3.3 Remove the ended exceptions and add the `allow` lines.

## 4. The two leaves (Decision 2, row 4)

- [x] 4.1 Failing first: the surface tests of the engine and of `core/fs` with the names of the two leaves.
- [x] 4.2 Move the declarations unchanged, the report into the engine and the guard into `core/fs`, redirect their importers, remove the two paths and their rows of the inventory. The existing tests of both leaves keep every assertion.

## 5. Documents and records

- [x] 5.1 The contract page: the groups of the door, the level, the count of files outside, the two exceptions with owner and end. At most 80 lines and seven promises.
- [x] 5.2 Regenerate: `bun run boundaries:update -- --base origin/main`, `bun run boundaries:catalogue`, `bun run catalog:build`, `bun run scripts/pack-manifest.ts --write`, and `bunx bun@1.4.4 run build:openclaw` when the bundle reaches a moved file.

## 6. Acceptance

- [x] 6.1 The store contract tests, the append verification, the tests of every redirected module, type check, lint, format, `boundaries:check`, `catalog:check` and strict validation.
- [x] 6.2 The raw comparison reports no added file at any existing point.
- [x] 6.3 The neighbour exceptions are twelve fewer than on the base, 491 against 503; the design explains the two above the first plan.
- [x] 6.4 The golden store and the released stores are unchanged.
- [x] 6.5 The whole suite once, in its shards, on the final tree. Archive this change.
