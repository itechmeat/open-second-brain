# Tasks: imports on doors

Work in order, one section at a time. Before a section, read its part of
`design.md` (What remains, then the decision it names) and the spec deltas
under `specs/`. The change has six parts; sections 1 to 6 are the parts and
each part lands on the merged previous one. Section 0 runs at the start of
every part and section 7 at its end. Tick each box (`- [x]`) as soon as its
evidence is complete, so an interrupted run resumes from the first open box.
Partial edits from an earlier attempt may already be in the tree: inspect them,
keep what is right, finish the rest. Change nothing this list does not ask
for, and on a mismatch between these tasks and the code stop at that task.

Every rewrite of this change preserves behaviour, so it adds no test and
changes no expectation: the existing suite is its proof.

## Environment and rules

- Work only in this checkout, on a branch cut from a fresh `main`. Install
  with `bun install --frozen-lockfile`.
- Use a temporary directory outside the checkout for the measurement output,
  the saved load listing, the materialised plans and temporary worktrees.
  Nothing under the checkout is written by hand where a command generates it.
- Never read or write real user state: not the configuration file, not a
  vault, not the state directories. Tests get temporary directories; the
  preload in `tests/` isolates them.
- Change no door, no `module.json`, no catalogue row, no cut list line, no
  snapshot, no golden file, no lockfile, no version. Edit no file under
  `boundaries/` by hand.
- English only; no exclamation marks and no em dashes in anything written;
  the product is written "Open Second Brain" in full.
- During a section run only the tests it names; the whole gate runs once at
  the end of each part (section 7).

## 0. Preconditions, at the start of every part

- [ ] 0.1 Confirm the branch, the part and that the previous part has merged. Run the measurement program of design "What remains" at the repository root and compare its first table and its shim lines with the figures of the design, and the third listing with the counts of the start table of design Decision 4, here for each part (shipped importers of a file unless the column says all):

  | At the start of | `digest` | `degradation` | `stamp` | `time` (all) | `content-hash` (all) | `fs-stamp` (all) | `fs-identity` (all) | `note-path` (all) | `normalize` (all) | Shipped edges `integrity` / `fs` / `text` | R4 entries | D1 entries of the kernel modules |
  | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: | ---: |
  | Part 1 | 80 | 24 | 20 | 153 | 21 | 27 | 11 | 12 | 3 | 124 / 5 / 1 | 227 | 200 |
  | Part 2 | 43 | 0 | 15 | 141 | 20 | 26 | 11 | 12 | 3 | 58 / 5 / 1 | 213 | 134 |
  | Part 3 | 0 | 0 | 0 | 137 | 20 | 25 | 11 | 12 | 3 | 0 / 5 / 1 | 208 | 76 |
  | Part 4 | 0 | 0 | 0 | 92 | 0 | 25 | 10 | 11 | 2 | 0 / 5 / 1 | 142 | 76 |
  | Part 5 | 0 | 0 | 0 | 58 | 0 | 0 | 10 | 11 | 2 | 0 / 5 / 1 | 81 | 76 |
  | Part 6 | 0 | 0 | 0 | 0 | 0 | 0 | 10 | 11 | 2 | 0 / 5 / 1 | 23 | 76 |

  The D1 entries of the kernel modules are 130 shipped and 70 from tests; only the shipped ones fall (124 in part 1 and part 2, 6 in part 6). Stop at this task on any other difference.
- [ ] 0.2 Cut the membership of the part from the third listing as design Decision 4 states: the sets of its row, a file that names a target of a set entering the part with every kernel target it names, a test file entering only through a shim statement, so that no file is touched twice. Save the list outside the checkout. Count the importing files and the baseline files under `boundaries/baseline/` that hold a D1 or R4 entry of one of them; confirm the forecast of the row (81, 73, 72, 74, 73 and 49) or record why it differs.
- [ ] 0.3 Run `bun run boundaries:measure -- --save <dir> --base origin/main` and keep the directory for task 7.1. For a part that hands a shim to the tool or removes one, list the open branches whose changes name the path of that shim, since the gate rejects a new importer of a shim after the part merges; the part takes their files first or waits.
- [ ] 0.4 Take the baseline of the tests the part touches: `bun test tests/contract/kernel-doors.test.ts tests/contract/kernel-fs.test.ts tests/contract/kernel-paths.test.ts tests/contract/kernel-text-integrity.test.ts tests/cli/entry-lazy.test.ts tests/contract/startup-smoke.test.ts` and, for part 6, `bun test tests/core/architecture/dependency-direction.test.ts tests/contract/store-door/inventory.test.ts tests/scripts`. All pass before any edit.
- [ ] 0.5 For a part that hands a shim to the tool, materialise its plan in a temporary directory outside the checkout: an object with the `until` text of the kernel-doors design and only the moves of the row (part 3: `content-hash` and `time`; part 4: `fs-stamp`; part 6: `fs-identity`, `note-path` and `normalize`), each with its `until` text unchanged. Run `bun scripts/relocate.ts rewrite --plan <plan> --other openspec/changes/relocate-serving-and-migration/moves.json --dry-run --json` and confirm that every edited file and every `kept on shim` file is a file of the membership, and that `refusals` is empty.

## 1. Part 1: the first digest importers and the degradation importers of `core/integrity`

- [ ] 1.1 For every file of the membership, point each statement that imports `src/core/integrity/digest.ts`, `src/core/integrity/degradation.ts` or `src/core/integrity/stamp.ts` at `src/core/integrity/index.ts` by its relative path, as design Decision 2, class A, states: names and forms unchanged, a whole `import type` or `export type` statement kept, a lazy import kept at its call site, statements of one file that now name the door joined into one, nothing else in the file changed. The 14 statements of the membership that import a shim (`time` in 12 files, `content-hash` in `src/core/brain/preference.ts`, `fs-stamp` in `src/core/brain/vault-identity.ts`) are rewritten by hand under the same rule, a time call under design Decision 3. Verify with `git diff --stat` that only files of the membership changed, and with the third listing that the membership lost exactly 80 (file, target) pairs: 66 D1 and 14 R4, and no other file lost one.
- [ ] 1.2 Run `bun run boundaries:update -- --base origin/main`, then `bun run boundaries:check -- --base origin/main`, then the update a second time and confirm with `git status` that it writes nothing. Confirm that `boundaries/recorded.txt` and `boundaries/cycle-cuts.jsonl` are unchanged and that the baseline lost 66 D1 and 14 R4 entries.
- [ ] 1.3 Run the measurement program: `digest.ts` prints 43 shipped importers (79 with tests), `degradation.ts` 0 (12), `stamp.ts` 15 (33), the shipped edges of `core/integrity` 58; the time shim prints 141 importers, `content-hash` 20, `fs-stamp` 26; no other line changed. Run `bunx tsc --noEmit -p .` and the tests of task 0.4, then `bun test` on every test file that imports a file of the membership (`git grep -l` on the paths).
- [ ] 1.4 Run section 7 and record the measured counts, the files changed and any deviation from the forecast.

## 2. Part 2: the remaining digest importers and the stamp importers of `core/integrity`

- [ ] 2.1 Rewrite the statements that import `digest.ts` or `src/core/integrity/stamp.ts` in every file of the membership as in task 1.1; the types `GateMode`, `StampMismatch` and `StampTokens` stay whole type imports from the door. The 5 statements of the membership that import a shim (`time` in 4 files, `fs-stamp` in `src/core/search/store.ts`) are rewritten by hand as in task 1.1. Verify the diff as in task 1.1: the membership lost exactly 63 pairs, 58 D1 and 5 R4.
- [ ] 2.2 Run the update, the check and the second update as in task 1.2.
- [ ] 2.3 Run the measurement program: `core/integrity` prints 0 shipped edges and keeps its 66 test edges; `digest.ts` prints 36 importers, `degradation.ts` 12, `stamp.ts` 18, all tests; the time shim 137, `fs-stamp` 25. Run the type check and the tests as in task 1.3.
- [ ] 2.4 Run section 7 and record the counts.

## 3. Part 3: the content-hash shim and the first slice of the time shim

- [ ] 3.1 Confirm the dry run of task 0.5 against the membership: it edits the 20 remaining `content-hash` statements and the constant-only time statements, 6 of shipped files and 2 of tests, and lists every other time statement of the membership as `kept on shim`. Before any edit, search the tests of the membership for a stand-in of the `Date` constructor that leaves `Date.now` alone; none is expected, since the 15 test files that replace the clock replace `Date.now`, and the rewrite keeps `new Date()`. Stop at this task on any other stand-in.
- [ ] 3.2 Run `bun scripts/relocate.ts rewrite --plan <plan> --other openspec/changes/relocate-serving-and-migration/moves.json --json` and inspect its diff: only files of the membership changed, each to `src/core/integrity/index.ts` or `src/core/paths/index.ts`. Then rewrite every kept statement by hand as design Decision 3 states: `isoSecond()` to `isoSecondAt({ nowMs: new Date().getTime() })` and likewise `isoDate`, `compactRunStamp` and `relativeAge`; a `Date` the caller held becomes its `getTime()`, and a default such as `at ?? new Date()` becomes `(at ?? new Date()).getTime()`; a constant and a time name of one file end in one import of the paths door. Search the diff for `Date.now()` and find none. Verify with `bunx tsc --noEmit -p .` that no file imports a default-clock name from the door.
- [ ] 3.3 Run the update, the check and the second update as in task 1.2; confirm that the baseline lost 66 R4 entries and nothing else.
- [ ] 3.4 Run the measurement program: the time shim prints 92 importers (80 shipped), the `content-hash` shim 0, `normalize` 2, and no other line changed. Run the tests of task 0.4, `bun test tests/scripts/relocation-rewrite.test.ts`, and `bun test` on every test file that imports a file of the membership; any test that pins a time string passes with its pinned value.
- [ ] 3.5 Run section 7 and record the counts.

## 4. Part 4: the fs-stamp shim and the second slice of the time shim

- [ ] 4.1 Confirm the dry run of task 0.5 against the membership: the `fs-stamp` statements, type `FileStamp` included, take the `core/fs` door (26 edits), the dynamic import of `tests/core/store/verified-prefixes-mid-read.test.ts` is listed as `kept on shim`, and the time statements split as in part 3.
- [ ] 4.2 Apply `rewrite`, then rewrite the kept statements by hand as in task 3.2; the dynamic import becomes `await import("../../../src/core/fs/index.ts")` at its call site. Verify the diff and the type check as in tasks 1.1 and 3.2: the membership lost exactly 61 pairs, all R4.
- [ ] 4.3 Run the update, the check and the second update as in task 1.2.
- [ ] 4.4 Run the measurement program: the time shim prints 58 importers (46 shipped), the `fs-stamp` shim 0, `fs-identity` 10, `note-path` 11, and no other line changed. Run the tests as in task 3.4.
- [ ] 4.5 Run section 7 and record the counts.

## 5. Part 5: the last slice of the time shim and its test importers

- [ ] 5.1 Rewrite the shipped files of the membership as in task 3.2; then its 12 test files by the same rule, so that no test names the shim. In `tests/core/brain.time.test.ts` the assertion `expect(isoSecond()).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/)` becomes `expect(isoSecondAt({ nowMs: new Date().getTime() })).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/)` and the five `relativeAge` calls keep the `Date` the file holds as `now.getTime()`; its declaration test still passes. The two test files of the membership that also import `digest.ts` keep that import. Verify the diff and the type check as in task 3.2: the membership lost exactly 58 pairs, all R4.
- [ ] 5.2 Run the update, the check and the second update as in task 1.2.
- [ ] 5.3 Run the measurement program: the time shim prints 0 importers; the R4 entries left are 23, those of the `fs-identity` (10), `note-path` (11) and `normalize` (2) shims. Run the tests as in task 3.4, and `bun test tests/scripts/boundaries-modules-shims.test.ts`.
- [ ] 5.4 Run section 7 and record the counts.

## 6. Part 6: the last importers, the removal of the six kernel shims, and the archive

- [ ] 6.1 Confirm the dry run of task 0.5 against the membership: 23 edits, none kept. Apply `rewrite`; then rewrite by hand as in task 1.1 the 6 statements of the shipped importers of `src/core/fs/git-discovery.ts` (3), `src/core/fs/ignore.ts` (2) and `src/core/text/nearest-name.ts` (1). The three test files that import these inner files (`tests/core/fs/git-discovery.test.ts`, `tests/core/fs/ignore.test.ts`, `tests/core/text/nearest-name.test.ts`) are not of the membership and stay as they are. Verify the diff and the type check: the membership lost exactly 29 pairs, 23 R4 and 6 D1.
- [ ] 6.2 Run the update, the check and the second update as in task 1.2. Run the measurement program: the four kernel modules print 0 shipped edges, `core/brain/sessions` keeps its 19, and every kernel shim line prints 0 importers.
- [ ] 6.3 Derive the removal plan in a temporary directory outside the checkout: the six kernel-doors moves, each with its `until` text unchanged, and no other. Run `bun scripts/relocate.ts remove --plan <plan> --dry-run --json` and confirm that it names exactly the six shims of the design table, refuses nothing and names no file under `src/mcp/` or `src/core/brain/health/`.
- [ ] 6.4 Run `bun scripts/relocate.ts remove --plan <plan> --json` without `--dry-run`; confirm that exactly the six shim files are deleted and nothing else. Run the commands its output lists in order: `bun run boundaries:update -- --base origin/main`, `bun run boundaries:check -- --base origin/main`, `bun run scripts/pack-manifest.ts --write`, `bun run fmt`, and `bunx bun@1.4.4 run build:openclaw` where it lists it. Confirm that `boundaries/recorded.txt` lost its 6 kernel `shim` lines and kept the other 14 and every other line, that `package-files.txt` lost the 6 paths and changed nothing else, that `tests/core/architecture/dependency-direction.test.ts` still lists `src/core/brain/health/edit-history.ts` as the one dormant shim among the doctor files, and that a second update writes nothing.
- [ ] 6.5 Run the measurement program: no shim line of a kernel module. Run `bun run boundaries:report -- --json | jq -c '.modules'`: 14 shims, 36 exceptions, 6 declared modules, and for `core/fs`, `core/integrity`, `core/paths` and `core/text` no unmet condition 3 and no unmet condition 4. Run `bun run boundaries:cycles -- --json | jq -c '{listed, unlisted, fileCycles: (.fileCycles | map_values(length))}'` and confirm 38 listed, 2 unlisted and no file cycle.
- [ ] 6.6 Run the negative controls. On a temporary worktree of the head, add `import { sha256Hex } from "./integrity/digest.ts";` to `src/core/vault.ts` and run `bun run boundaries:check -- --base origin/main`: observe a new breach of D1, and observe that the update adds no entry. On a second temporary worktree of the head, write the shim line of the former `src/core/brain/time.ts` at the new path `src/core/brain/time-helpers.ts` and run the same check: observe a finding of forbidden R2, because the base held no source file there.
- [ ] 6.7 Run `bun test tests/core/architecture/dependency-direction.test.ts tests/contract/store-door/inventory.test.ts tests/scripts`. Run `bun run pack:check` and `bun test tests/scripts/registry-install.test.ts --timeout 30000`.
- [ ] 6.8 Run section 7, record the counts, then archive the change with `openspec archive imports-on-doors --yes` and confirm that the deltas landed in `openspec/specs/declared-modules/spec.md` and `openspec/specs/kernel-doors/spec.md`. Run `openspec validate imports-on-doors --strict` on the tree before the archive and `openspec validate --all --strict` after it.

## 7. Gates for every part

- [ ] 7.1 `bun run boundaries:measure -- --compare <dir>` against the directory of task 0.3 prints `findings 0` with no accept file. On a temporary worktree of the head, add an import of `src/core/search/pipeline/request.ts` to one rewritten file under `src/core/brain/` and run the comparison again: observe that file, and what it loads, printed as added at each load point that reaches it, with a finding of D6; then discard the worktree. Record, as evidence and not as a gate, a cold start of the hooks `hooks/answer-quote-check.ts` and `hooks/hygiene-digest.ts`, three runs each, against the base.
- [ ] 7.2 `bun test tests/cli/entry-lazy.test.ts tests/contract/startup-smoke.test.ts` and `bun test tests/contract --timeout 60000` pass with the original snapshots, golden data and upgrade expectations.
- [ ] 7.3 Rebuild the OpenClaw bundle in a clean install: remove the installed dependencies, run `bun install --frozen-lockfile`, then `bunx bun@1.4.4 run build:openclaw`, and confirm with `git diff --exit-code openclaw/index.js` that the rebuilt bundle equals the one the part changed. `bun test tests/openclaw/bundle-node.test.ts` passes; compare the run-time reach of the bundle with the base and reject any new `node:child_process`, `bun:ffi` or `core/serving` path.
- [ ] 7.4 `bunx tsc --noEmit -p .`, `bun run lint`, `bun run fmt:check`, `bun run check:paths`, `bun run sync-plugin-mirrors:check`, `bun run scripts/sync-version.ts --check`, `bun run catalog:check` and `bun run link-ratchet:check` pass.
- [ ] 7.5 `bun test tests/scripts tests/core/architecture --timeout 60000` pass; `bun run boundaries:catalogue` passes with both catalogue forms unchanged.
- [ ] 7.6 `PATH="$PWD/scripts:$PATH" python -m unittest discover -s tests/python -v` passes.
- [ ] 7.7 `bun run test` passes in full once the files of the part are stable.
- [ ] 7.8 `openspec validate imports-on-doors --strict` passes with the ticks of this file.
