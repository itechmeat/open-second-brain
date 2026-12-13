# Review

## R1 exception

Rule R1 (a relocation and a behaviour change never share a pull request) is waived once, for this first declaration only, under the exception provision of `docs/module-conventions.md`. The mechanical move of six files with their shims shares the pull request with the additive doors, the context adapter `src/core/paths/context.ts`, the door tests, the catalogue and the records the first declaration needs. The exception ends when these four declarations and six shims land. It permits no change to existing behaviour or to the moved bodies: each destination is byte-identical to its original, and each old path holds exactly the shim of the plan.

## Shared paths and reconciliation

- Base: `origin/main` at the merge of the boundary baseline (pull request 434). It did not advance during the work, so no reconciliation was needed.
- The partition command of Decision 5 printed 48 baseline files on the base. The recording changed exactly those 48 (25 existing, 23 new) plus `boundaries/recorded.txt`, which gained four `module` lines and six `shim` lines and kept every rule line and the `cuts` line.
- R5: the relocation tool edited the comments of `tests/core/fs-identity.test.ts` and `tests/core/brain/time.test.ts`. The two computed references were edited by hand: the census in `tests/core/brain.time.test.ts` now expects `core/paths/time.ts`, and the child script of `tests/core/fs-stamp.test.ts` imports the file door through a file URL. The old census path fails the census, and a missing child module fails the process test (both run as temporary copies). The tool's two notes on unreadable mock arguments in `tests/core/pulse/board-write-store.test.ts` concern pulse modules, not a moved path. Historical notes under `docs/brainstorm/` and `docs/plans/` name the old paths and were left as they are.
- Generated outputs: `openclaw/index.js` (rebuilt with Bun 1.4.4, twice, identical bytes) and `package-files.txt` (every old source path kept, the 15 new runtime files added: six destinations, four doors, four declarations and the context adapter). A synthetic list that omits a shim or a declaration fails the path comparison.

## Graph and baseline deltas

- Added baseline entries: 442, all distinct `(rule, file, target)` identities, equal to the entitlement computed from the base graph: 236 R4 (every outside edge to a plan source), 206 D1 (every outside edge to an existing inner file of a declared root), no L4. The comparison passes for equal synthetic inventories and fails for a missing edge and for a same-count substitution.
- Outside source and importer edges to the old paths and the existing inner files, with their kinds and forms: 442 before and after, identical sets.
- Report: 4 declarations, 4 declared units, 6 shims, 0 exceptions; 21 new source edges (6 forwarding, 13 door, 2 adapter), 5 new importer edges (the door tests). Cycle report identical to the base for every edge kind, proposal and count; `boundaries/cycle-cuts.jsonl` unchanged. A second update leaves identical bytes. `bun run boundaries:check -- --base origin/main` prints `boundaries: ok`.

## Drift from the original measurements

- The catalogue rows of the four modules now state their declarations: `core/integrity` and `core/paths` depend on nothing, and `core/paths` is fed by its own unit. The measurement aid still scans dependencies of the planned feeders (for example `core/paths` on `core/fs` 11), which no declared directory holds; the page explains that, and the dated estimates elsewhere on the page are kept as measured.
- Premise refuted by the code: the legacy resolver `resolveNotePath` refuses the filesystem root `/` as a vault root (its containment check compares against `"/" + sep`). The door accepts `/` as a qualified root, as Decision 3 requires, and then returns the legacy refusal, as the requirement "Explicit vault root" requires; `tests/contract/kernel-paths.test.ts` pins that answer.

## Gate results

Each command ran in the isolated environment of the QA gate, on the base and on the finished tree.

- `bun run scripts/cli-surface.ts --check`, `bun run scripts/mcp-surface.ts --check`, `bun run scripts/store-golden.ts --check`, `bun run scripts/plugin-surface.ts --check`, `bun run sync-plugin-mirrors:check`, `bun run check:hermes-scan`: pass before and after.
- `PATH="$PWD/scripts:$PATH" python3 -m unittest discover -s tests/python -v`: 232 tests, 2 Windows-only skips, `test_static_schemas_match_live_tools_list` ran and passed, before and after.
- `bun test tests/contract --timeout 60000`: 199 pass on the base; 259 tests after (258 pass, one Windows-only case skipped), including the four door test files.
- `bun test tests/scripts/boundaries-*.test.ts tests/scripts/relocation-*.test.ts`: 573 pass before; 573 pass after.
- Door tests `tests/contract/kernel-*.test.ts`: 59 pass, one Windows-only case skipped on Linux. They failed first on the absent doors, then on six behavioural cases while the adapter only delegated, then passed.
- Old-path suites `tests/core/fs-identity.test.ts`, `tests/core/fs-stamp.test.ts`, `tests/core/brain.time.test.ts`, `tests/core/brain/time.test.ts`, `tests/core/brain/content-hash.test.ts`, `tests/core/store/verified-prefixes-mid-read.test.ts`: 37 pass before and after.
- `bunx tsc --noEmit -p .`, `bun run lint`, `bun run fmt:check`, `bun run check:paths:strict`, `bun run scripts/sync-version.ts --check`, `bun run catalog:check`, `bun run link-ratchet:check`, `bun run pack:check`: pass.
- `bun run test` (the whole suite) is left to CI under the rules of this run.

## Remaining discrepancies

None known. The Windows cases of the paths door (drive and UNC roots, drive-relative note paths, the junction) run only on the Windows CI job.

## Legacy calls for the migration

The rewrite step (R3, step two) must give real contexts to these calls before the shims can go:

- every call of `isoSecond()`, `isoDate()`, `compactRunStamp()` and `relativeAge(timestamp)` without an instant, through `src/core/brain/time.ts`, becomes `isoSecondAt`, `isoDateAt`, `compactRunStampAt` or `relativeAgeAt` with an explicit `TimeContext`;
- every call of `resolveNotePath(vault, relPath, options)` through `src/core/brain/note-path.ts` becomes `resolveNotePathIn({ vaultRoot }, relPath, options)` with a fully qualified root;
- the tests that import names the doors do not export (`editDistance` in `tests/core/text/nearest-name.test.ts`, `parseIgnoreLayer` in `tests/core/fs/ignore.test.ts`, `MAX_IGNORE_FILE_BYTES` in `tests/core/fs/git-discovery.test.ts`, `FILE_DIGEST_CHUNK_BYTES` in `tests/core/integrity/digest.test.ts`) keep their recorded inner edges until a decision on each name; `fdIdentity` has no importer outside its file;
- the 206 recorded D1 edges into `core/fs`, `core/text` and `core/integrity` are rewritten to the doors.

## Verdict

Implemented; the declarations, shims and records agree with the base graph.
