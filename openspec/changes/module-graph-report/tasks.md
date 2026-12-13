# Tasks: module graph report

Work in order, one section at a time. Before a section, read the decision of
`design.md` and the requirement of the spec delta it names. Tick each box
(`- [x]`) as soon as it is done, so that interrupted work resumes from the
first open box.

For every behaviour: write the failing test first, run it and see it fail,
then write the code.

## Phases and what each may change

The work has three phases, all inside one pull request on the branch `chore/module-graph-report`.

| Phase | Sections | Deliverables it may create or change | Bookkeeping it may change |
| --- | --- | --- | --- |
| Implementation | 0 to 9 | the twenty new files of design Decision 1 and the one line in `package.json` of Decision 12 | `openspec/changes/module-graph-report/tasks.md` (ticks) and `review.md` |
| Archive | 10 | none | the move of `openspec/changes/module-graph-report/` to `openspec/changes/archive/<date>-module-graph-report/` and the new file `openspec/specs/module-boundaries/spec.md`, both written by the archive command |
| After CI | the last section, without boxes | `.github/windows-test-timings.json`, only under the condition stated there | none |

Nothing else changes in any phase: no file under `src/`, `docs/`, `.githooks/`, `hooks/`, `plugins/` or `skills/`, no other file under `.github/`, and not `CLAUDE.md`, `CHANGELOG.md`, `bun.lock`, `tests/core/architecture/import-cycles.test.ts` or any manifest.

## Rules

1. Everything needed is in this change's `proposal.md`, `brainstorm.md`, `design.md`, the spec delta, `docs/module-conventions.md`, `CLAUDE.md` and `openspec/project.md`.
2. Each phase ends with a commit on the branch, made as `CLAUDE.md` and `openspec/project.md` describe. The archive is committed before the branch is pushed, so the pull request holds the archived change and the new spec from its first push.
3. English only, no exclamation marks in comments and documents, the product name written "Open Second Brain" in full, no commit hashes. No version bump and no changelog entry (design Decision 13).
4. The type names, field names and report keys of design Decisions 2 and 9 are fixed.
5. When to stop and when not. Stop at a task, and state why in the summary, only when: a name or interface the design relies on does not exist or behaves differently (for example the `typescript` package cannot be imported, or `tempDirs` is gone); a safety assumption fails (a test would have to read or write real user state); or a file at a deliverable path exists and is not work of this change. Do not stop for a number: every count and timing of design "Context" is a measurement that goes stale. Re-measure it, go on, and record the old and the new value in the summary. Partial work of this change found in the tree is reviewed, kept where right and finished.
6. Every path inside the program is relative to the repository root with forward slashes, and names are compared by exact string (design Decision 1). The platform flavour of `node:path` is imported only by `scripts/boundaries/graph.ts` and `scripts/boundaries/tree-files.ts`, to reach files on disk.
7. Fixture sources are strings in the test files; a tree is written by `writeBoundariesTree` to a directory from `tempDirs()` of `tests/helpers/temp-dir.ts`. No test reads or writes real user state. No check of this list edits a tracked file to see a test fail, and none uses a command that restores or discards files: a check that needs a broken input builds it in a temporary directory or passes it as a value.
8. During a section run only the test files it names. The whole gate runs once, in section 8.

## 0. Preconditions

- [x] 0.1 Read `openspec/project.md`, `CLAUDE.md`, `docs/module-conventions.md` (sections "Vocabulary", "The baseline", "Layout", "Context", "Layers", "Relocation"), then this change's artifacts.
- [x] 0.2 Run `bun install --frozen-lockfile`. For each of the twenty deliverable paths and the package script `boundaries:report`: it is absent, or it is partial work of this change (keep it and go on from the first open box). A file at one of those paths that is something else is a conflict: stop.
- [x] 0.3 Confirm the structure the design relies on: `ls src` shows `cli`, `core`, `mcp`, `openclaw`; `tsconfig.json` includes `scripts/**/*.ts` and `tests/**/*.ts`; `package.json` `files` holds no entry that is the `scripts/` directory; `tests/helpers/temp-dir.ts` exports `tempDirs`. A difference here is a stop condition of rule 5. A file directly in `src/`, a `module.json` or a new top directory is not: the program handles them, and they are recorded for the summary.
- [x] 0.4 Run `bun test tests/scripts tests/core/architecture/import-cycles.test.ts --timeout 30000` and record the counts.

## 1. Types, tree files, units and declarations (design Decisions 2 and 3; spec "Units follow from the path", "Declarations are discovered from the inventory of all files")

- [x] 1.1 Create `scripts/boundaries/types.ts` with the types of Decision 2, verbatim in names and fields, and `EMPTY_POLICY`.
- [x] 1.2 Create `tests/helpers/boundaries-tree.ts`: `writeBoundariesTree(root: string, files: Record<string, string>): void` writes each entry below `root`, creating parent directories. Test files obtain `root` from `tempDirs()` with the prefix `o2b-boundaries-`.
- [x] 1.3 Test first: `tests/scripts/boundaries-units.test.ts` with every case Decision 3 lists. Run it and see it fail.
- [x] 1.4 Create `scripts/boundaries/tree-files.ts` and `scripts/boundaries/units.ts`. Verified by `bun test tests/scripts/boundaries-units.test.ts`.

## 2. Import collection (design Decision 4; spec "Import edges are read with a parser", "Every edge carries the kinds the conventions give it", "Excluded loading forms and export stars are counted")

- [x] 2.1 Test first: `tests/scripts/boundaries-imports.test.ts` with one case per row of both tables of Decision 4. Run it and see it fail.
- [x] 2.2 Create `scripts/boundaries/imports.ts`. It imports the parser as `import ts from "typescript"` and decides by node predicates only. Verified by `bun test tests/scripts/boundaries-imports.test.ts`.
- [x] 2.3 Confirm that no regular expression over source text decides an edge: `grep -n "RegExp\|\.match(\|\.test(" scripts/boundaries/imports.ts` prints nothing.

## 3. Counted uses (design Decision 7; spec "Uses of process state are counted by syntactic form", "Uses of child processes are counted by syntactic form", "A count is not changed by a rename or a shadowed name")

- [x] 3.1 Test first: `tests/scripts/boundaries-process-uses.test.ts` with one case per row of the table of Decision 7 and the further cases listed under it. Run it and see it fail.
- [x] 3.2 Create `scripts/boundaries/scopes.ts` and `scripts/boundaries/process-uses.ts`. Verified by `bun test tests/scripts/boundaries-process-uses.test.ts`.

## 4. Resolution, graph, cycles, directions, breaches (design Decisions 5, 6 and 8; spec "Relative specifiers resolve exactly as written", "Targets are named as the conventions name them", "Importers outside the source tree are part of the graph", "Cycles are maximal components at file level and at unit level", "Unit cycles are computed without the flat roots and again with them", "Direction faults are found", "Breaches are produced in the two shapes of a baseline entry")

- [x] 4.1 Test first: `tests/scripts/boundaries-graph.test.ts` with every case of the table of Decision 5, the six cases of Decision 6 and the six cases of Decision 8. Run it and see it fail.
- [x] 4.2 Create `scripts/boundaries/resolve.ts` (the seven items of Decision 5 in their order), `graph.ts` (with `exactFileExists`, `IMPORTER_ROOTS` and the `visit` option), `cycles.ts`, `directions.ts` and `breaches.ts`. `stronglyConnected` uses an explicit stack. Verified by `bun test tests/scripts/boundaries-graph.test.ts`.
- [x] 4.3 `grep -ln 'from "node:path"' scripts/boundaries/*.ts` prints at most `graph.ts` and `tree-files.ts` (rule 6).

## 5. Report and entry (design Decisions 9, 10 and 11; spec "The report states the progress numbers", "The report is deterministic", "The report is not a gate", "The run fits a time budget")

- [x] 5.1 Test first: `tests/scripts/boundaries-report.test.ts` with the three groups of Decision 11: the two literal reports (JSON and text, complete) and the determinism case; the four entry cases; and the real-repository group with its single `beforeAll` and nine assertions. Run it and see it fail.
- [x] 5.2 Create `scripts/boundaries/report.ts` and `scripts/module-boundaries.ts`. Verified by `bun test tests/scripts/boundaries-report.test.ts`. If a number of tree 1 or tree 2 differs from the hand count of Decision 11, follow the procedure stated there.
- [x] 5.3 In the test file, `buildGraph(` is called with the repository root in exactly one place, inside the `beforeAll` of the real-repository group, and every assertion of that group reads the values that `beforeAll` stored.
- [x] 5.4 Add the line of Decision 12 to `package.json`. Verified by `bun run boundaries:report` (text report) and `bun run boundaries:report -- --json` (stdout parses as JSON, key `schema` is 1).

## 6. Self-check on the real tree (not part of the suite)

- [x] 6.1 `bun run boundaries:report -- --json` twice into two files in a temporary directory outside the working tree; `cmp` reports no difference.
- [x] 6.2 That run exits with code 0 and its `errors` is 0. If it is not, the tree holds an extraction error: record each error line in the summary and go on; the suite does not depend on it.
- [x] 6.3 Compare the report with the figures of design "Context" that have a report key: item 2 (`sourceFiles`, `treeFiles`, `units.total`, `flatRootFiles`), item 4 (`edges.source`, `edges.external`, `edges.unresolvedDynamic`, `exportStar.uses`, `loadingForms.uses`), item 5 (`fileCycles`, `unitCyclesWithFlatRoots`), item 6 (`directionFaults`), item 7 (`reachIn`), item 9 (`importers`). Record every figure that differs, old and new. The figures of "Context" without a report key (item 8, the statement counts) are not compared. Record the three `unitCycles` entries, which "Context" item 5 leaves unmeasured.
- [x] 6.4 Run `bun run boundaries:report` three times and record the largest `elapsed` figure. It is below 8000 on Linux; if it is not, record the figure and the machine and go on.
- [x] 6.5 `wc -l` over the twenty new files: none has 700 lines or more.
- [x] 6.6 No comment of the new files and no document of this change holds an exclamation mark; the operators that contain one are written only in code.

## 7. Docs

- [x] 7.1 No `CHANGELOG.md` entry, no `CLAUDE.md` change, no change under `docs/` (design Decision 13 and Non-Goals). `bun run catalog:check` passes unchanged.

## 8. The gate

- [ ] 8.1 `bun test tests/scripts --timeout 30000`: no new failure against 0.4, and the five new files pass. Record the run time of each new file as `bun test <file>` prints it, against the budgets of design Decision 13 item 2.
- [ ] 8.2 The local gate of `openspec/project.md`, each command on its own: `bun run test`, `bunx tsc --noEmit -p .`, `bun run lint`, `bun run fmt:check`, `bun run check:paths`, `bun run sync-plugin-mirrors:check`, `bun run scripts/sync-version.ts --check`. Then `bun run catalog:check`, `bun run link-ratchet:check` and `bun run pack:check`.
- [ ] 8.3 `git status --short --untracked-files=all` lists exactly: the twenty new files, `package.json`, and files under `openspec/changes/module-graph-report/`.

## 9. Summary and commit

- [ ] 9.1 Write the summary for the pull request text: the files and their line counts; the result of each check of sections 6 and 8; the largest elapsed figure; the first real report in full (JSON); every figure of "Context" that drifted, old and new; every deviation from `design.md` with its reason; any corrected hand count of Decision 11.
- [ ] 9.2 Commit the implementation on the branch.

## 10. Archive (same pull request)

- [ ] 10.1 Tick this box and 10.2 first, so that the list holds no open box, as every archived list does. Then run `openspec archive module-graph-report --yes`. It moves this directory to `openspec/changes/archive/<date>-module-graph-report/` and writes `openspec/specs/module-boundaries/spec.md`.
- [ ] 10.2 After the command: `openspec validate module-boundaries --type spec --strict` passes, and `git status --short --untracked-files=all` lists only paths under `openspec/`. Commit the archive on the branch, then push the branch and open the pull request with the summary.

## After CI (same pull request; a procedure without boxes, because the archived list holds none that is open)

1. Read the Windows shards of the pull request for each of the five new test files.
2. For every such file above 5000 milliseconds: run `.github/scripts/windows-timings.sh <run-id>` once and commit the changed `.github/windows-test-timings.json` on the branch. If the base branch changed that file meanwhile, rebase first and run the script again, so that the entries of other changes are kept.
3. If no file is above 5000 milliseconds, no timing file changes and nothing is committed.
