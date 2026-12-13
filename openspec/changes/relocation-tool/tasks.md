# Tasks: relocation tool

Work in order, one section at a time. Before a section, read the decision of
`design.md` and the requirement of the spec delta it names. Tick each box
(`- [x]`) as soon as it is done, so that interrupted work resumes from the
first open box.

For every behaviour: write the failing test first, run it and see it fail,
then write the code.

## Phases and what each may change

The branch `chore/relocation-and-verification-tools` carries `relocation-tool`, `verification-toolchain` and `store-compat-baseline` in one pull request. The three edits to `CLAUDE.md` belong to “Module conventions”, “Verification” and “Stored data baseline” respectively. Preserve all three and any shared `.github/windows-test-timings.json` updates. The phase limits below apply only to this change.

| Phase | Sections | Deliverables it may create or change | Bookkeeping it may change |
| --- | --- | --- | --- |
| Implementation | 0 to 7 | `scripts/relocate.ts`, files under `scripts/relocation/`, `tests/scripts/relocation-*.test.ts`, `tests/helpers/relocation-tree.ts`, and the one paragraph in `CLAUDE.md` of design Decision 9 | `openspec/changes/relocation-tool/tasks.md` (ticks) and `review.md` |
| Archive | 8 | none | the move of `openspec/changes/relocation-tool/` to `openspec/changes/archive/<date>-relocation-tool/` and the new file `openspec/specs/relocation-tool/spec.md`, both written by the archive command |
| After CI | the last section, without boxes | `.github/windows-test-timings.json`, only under the condition stated there | none |

For this change exclude files under `src/`, `docs/`, `.githooks/`, `hooks/`, `plugins/`, `skills/` or `scripts/boundaries/`, other files under `.github/`, and `package.json`, `CHANGELOG.md` or any manifest.

## Rules

1. Everything needed is in this change's `proposal.md`, `brainstorm.md`, `design.md`, the spec delta, `CLAUDE.md`, `docs/module-conventions.md` and `openspec/project.md`.
2. Keep implementation and archive commits separate. Push and open the single pull request only after `relocation-tool`, `verification-toolchain` and `store-compat-baseline` have all been archived, including each resulting spec.
3. Use English only, spell “Open Second Brain” in full and omit exclamation marks and commit hashes from prose. No version bump or changelog entry.
4. Fixed by the design and not to be changed: the command names and options, the exit codes, the keys of the report, the plan format, the reason codes, the exact bytes of a shim, the reference set and its exclusions, and the two reference forms. Free: the decomposition into files and functions, the algorithms, the names of helpers and of test cases.
5. When to stop and when not. Stop at a task, and state why in the summary, only when: a function the design relies on does not exist or behaves differently (`buildGraph`, `exactFileExists`, `unitOf`, `writeBoundariesTree`, `tempDirs`); rule R2 of `docs/module-conventions.md` no longer gives the shim form of design "Context" item 1; or a file at a new, unshared deliverable path exists and is not work of this change. Do not stop for a number: every count of design "Context" goes stale and is re-measured and recorded, old and new. Partial work of this change found in the tree is reviewed, kept where right and finished.
6. Write fixture trees only in directories from `tempDirs()`. Use the real tree read-only for protected-path checks and dry runs. Never edit or restore tracked files to induce a violation.
7. Written for Windows from the start (design Decision 9 item 3): forward slashes in every path that is compared or printed, exact-string matching through directory listings, files handled as bytes, temporary paths built with `node:path` and converted before comparison.
8. During a section run only the test files of this change. The whole gate runs once, in section 6.

## 0. Preconditions

- [x] 0.1 Read `openspec/project.md`, `CLAUDE.md` (the sections "Module conventions" and "Windows test shards" in full), `docs/module-conventions.md` (the sections "Vocabulary", "The baseline", "Layout", "The door" and "Relocation"), `scripts/boundaries/graph.ts`, `resolve.ts`, `units.ts` and `types.ts`, `tests/helpers/boundaries-tree.ts`, `tests/helpers/temp-dir.ts`, then this change's artifacts.
- [x] 0.2 Run `bun install --frozen-lockfile`. Each new, unshared deliverable path is absent, or it is partial work of this change (keep it and go on from the first open box). A file at one of those paths that is something else is a conflict: stop.
- [x] 0.3 Run the four commands of design "Context" items 3 to 5 and record their output beside the figures given there.
- [ ] 0.4 Run `bun test tests/scripts --timeout 60000` and record the counts.

## 1. Plan and validation (Decisions 1 to 3)

For sections 1 to 4 run `bun test tests/scripts/relocation-*.test.ts` after each set of fixtures and again after the corresponding change. Require the exact results below and zero writes on every preflight refusal. A refusal with the wrong code, a partial write or a silent success must fail the suite.

- [x] 1.1 Build temporary trees with `tests/helpers/relocation-tree.ts` and `writeBoundariesTree`. Cover every invalid plan, including `from === to`, duplicate and cross-role endpoints (exit 2), every ordered state and every command/state pair. Check wrong case, directories, symlinks, a destination shim with each source state and an absent source with unrelated destination (`move` exits 1, `rewrite` and `remove` exit 0). A second refused move blocks the first.
- [x] 1.2 Pair every exclusion with an allowed neighbour. Cover doors with and without declarations, whole and longer paths in `package.json` and `bin/`, `import.meta.main` and location reads in code versus comments and strings, literal versus nonliteral dynamic imports, both protected paths and combined entry and path sensitivity (only `entry`).
- [x] 1.3 Implement validation. Confirm both protected files exist in the real tree. A stale protected path fails the suite.

## 2. `move` (design Decision 4; spec "The first step moves the file and leaves the exact shim", "The first step updates references that are not imports")

- [x] 2.1 Check exact shim bytes with and without default exports, upward and downward moves, mutual imports moved together, preserved carriage returns, unchanged ordinary source and test imports, and an adjusted `.json` import retaining its extension. Missing and outside-repository relative targets must refuse with `unresolved`.
- [x] 2.2 Match whole paths and literal or same-file `const` mock arguments. Leave longer paths, prefixed paths, computed arguments, NUL data, invalid UTF-8 and one file per exclusion unchanged. Check `notes` for each computed mock and for `module.json` naming a plan path. Assert each Decision 6 command with and without its trigger, including transitive OpenClaw reachability across all steps.
- [x] 2.3 Write `move`. Verified by 2.1 and 2.2.

## 3. `rewrite` and `remove` (design Decisions 5 and 6; spec "The second step rewrites every importer", "The third step removes a shim nothing imports")

- [x] 3.1 Exercise all five forms in source and tests. An outside named value with a matching door goes there. Keep `import Def, { a }`, namespaces, values offered only by `export type`, missing names, same-module imports and tests on the inner path. Assert note scope and both allowed type export forms. In one importer split eligible and ineligible statements for the same edge between door and file.
- [x] 3.2 Check a clean post-write graph, dry-run success with the original edges intact, `not-moved` for both later commands on fresh input and `still-imported` with every importer named on removal. A remaining test alone blocks all deletions. Removing the last edge permits deletion.
- [x] 3.3 Implement `rewrite` and `remove` and pass 3.1 and 3.2.

## 4. Overlap, idempotence, dry run (design Decisions 7 and 8; spec "Overlapping plans are refused", "Every command is idempotent and resumable", "A dry run writes nothing")

- [x] 4.1 Require `overlap` and exact paths for shared sources, shared destinations, both cross-role collisions and shared document or importer edits. A completed step sharing an endpoint is ignored. Unreadable, malformed and structurally invalid `--other` plans exit 2 even alongside a conflict.
- [x] 4.2 Compare a second run of each command with the first result on disk and each dry-run report with a real run except for `dryRun`. Restart `move` after just the destination write and again after the new shim but before R4 and R5. Retarget both exports of an earlier shim, refresh stale text and preserve both first lines whose conditions include `from`. Each restart must match uninterrupted output byte for byte.
- [x] 4.3 Implement overlap, `check` and dry runs. Assert Decision 1 JSON for a fresh plan with a test importer, exit 0 and no `not-moved`. An invalid destination must still fail preflight.
- [x] 4.4 Exercise fixture CLI exits 0, 1 and 2 and the single-pass selection and explicit `CLI_SPAWN_BUDGET_MS` timeout of Decision 8 item 4. A missing importer or any real-tree write fails the dry-run case.

## 5. Self-check against the spec

- [x] 5.1 `git diff --stat "$(git merge-base HEAD main)" -- src scripts/boundaries` must print nothing. Any listed path fails this check.
- [x] 5.2 `wc -l scripts/relocate.ts scripts/relocation/*.ts tests/scripts/relocation-*.test.ts tests/helpers/relocation-tree.ts`: every file below 700.
- [x] 5.3 Run `bun test tests/scripts/relocation-*.test.ts` three times and record the largest run time it prints, against the 10 seconds of design Decision 9.
- [x] 5.4 Add the Decision 9 paragraph. `git diff CLAUDE.md` must show only the addition in “Module conventions” and any separate “Verification” and “Stored data baseline” additions.
- [ ] 5.5 `bun run catalog:check` and `bun run pack:check` pass with no change to `docs/catalog/` or `package-files.txt`.

## 6. The gate

- [ ] 6.1 `bun test tests/scripts --timeout 60000`: no new failure against 0.4.
- [ ] 6.2 The local gate of `openspec/project.md`, each command on its own: `bun run test`, `bunx tsc --noEmit -p .`, `bun run lint`, `bun run fmt:check`, `bun run check:paths`, `bun run sync-plugin-mirrors:check`, `bun run scripts/sync-version.ts --check`. Then `bun run link-ratchet:check`.
- [x] 6.3 Compare `git diff --name-only "$(git merge-base HEAD main)"` and `git status --short --untracked-files=all` with the combined deliverables, bookkeeping and archives of `relocation-tool`, `verification-toolchain` and `store-compat-baseline`. Allow their separate scripts, tests, documentation and shared edits. Fail for any unlisted path, including downloads under `.quint/`.

## 7. Summary and commit

- [x] 7.1 Write the summary for the pull request text: the files and their line counts; the outputs of 0.3 beside the figures of the design; the largest run time of 5.3; the source file the real-tree case picked; the result of each check of sections 5 and 6; every deviation from `design.md` with its reason.
- [x] 7.2 Commit the implementation on the branch.

## 8. Archive (same pull request)

- [ ] 8.1 Tick this box and 8.2 first, so that the list holds no open box, as every archived list does. Then run `openspec archive relocation-tool --yes`. It moves this directory to `openspec/changes/archive/<date>-relocation-tool/` and writes `openspec/specs/relocation-tool/spec.md`.
- [ ] 8.2 Require `openspec validate relocation-tool --type spec --strict` to pass. In `git status --short --untracked-files=all` allow only this archive and spec plus paths of `verification-toolchain` and `store-compat-baseline`, including their archives and pending deliverables. Reject unrelated edits. Commit this archive separately and apply rule 2.

## After CI (same pull request; a procedure without boxes, because the archived list holds none that is open)

1. Read the Windows shards of the pull request for the new test files `tests/scripts/relocation-*.test.ts`. A case that fails on Windows only is a defect of the tool under design Decision 9 item 3 and is fixed in the tool, never skipped for the platform.
2. For every such file above 5000 milliseconds: run `.github/scripts/windows-timings.sh <run-id>` once and commit the changed `.github/windows-test-timings.json` on the branch. If the base branch changed that file meanwhile, rebase first and run the script again, so that the entries of other changes are kept.
3. If no file is above 5000 milliseconds, no timing file changes and nothing is committed.
