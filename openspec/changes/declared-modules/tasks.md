# Tasks: declared modules

Work in order, one section at a time. Before a section, read the decision of
`design.md` and the corresponding requirements of both spec deltas. Tick each box
(`- [x]`) as soon as it is done, so that interrupted work resumes from the
first open box.

For every behaviour: write the failing test first, run it and see it fail,
then write the code.

## Phases and what each may change

This change is the second of three in one pull request on the branch `chore/module-boundaries-gate`. It starts after `boundaries-gate` is implemented and archived on the branch, and it does not push.

| Phase | Sections | Deliverables it may create or change | Bookkeeping it may change |
| --- | --- | --- | --- |
| Implementation | 0 to 8 | `scripts/module-boundaries.ts`; files under `scripts/boundaries/`; new files `tests/scripts/boundaries-*.test.ts`, the test files `boundaries-gate` added, and `tests/scripts/boundaries-report.test.ts`; files under `tests/helpers/` whose name starts with `boundaries-`; `CLAUDE.md`, exactly as design Decision 12 states | `openspec/changes/declared-modules/tasks.md` (ticks) and `review.md` |
| Archive | 9 | none | the move of `openspec/changes/declared-modules/` to `openspec/changes/archive/<date>-declared-modules/` and the new file `openspec/specs/declared-modules/spec.md`, plus the update of `openspec/specs/module-boundaries/spec.md` by the archive command |

Nothing else changes in any phase: no file under `src/`, `docs/`, `boundaries/`, `hooks/`, `plugins/` or `skills/`, no file under `.github/`, not `.githooks/pre-commit`, `package.json`, `CHANGELOG.md`, no manifest and no version. The procedure after CI, timing files included, is in the `tasks.md` of the change `cycle-report`.

## Rules

1. Everything needed is in this change's `proposal.md`, `brainstorm.md`, `design.md`, both spec deltas, the archived design of `boundaries-gate` (under `openspec/changes/archive/`, in the directory whose name ends in `boundaries-gate`), `CLAUDE.md`, `openspec/project.md`, `docs/module-conventions.md` and `docs/module-catalogue.json`.
2. Each phase ends with a commit on the branch, made as `CLAUDE.md` and `openspec/project.md` describe. Nothing is pushed.
3. English only, no exclamation marks in comments and documents, the product name written "Open Second Brain" in full, no commit hashes. No version bump and no changelog line.
4. Fixed by the design and not to be changed: the class `forbidden` and the rule id of every finding; which findings can be recorded (design Decisions 1, 3 and 7); the marker line and the form of a shim; the two line kinds of `boundaries/recorded.txt`; the shim and door clauses of the successor relation; the report key; the paragraph of `CLAUDE.md`. Left to the implementation: file and function names, the types for a declaration and for the facts of doors and shims, the wording of the detail of a finding, the organisation of the tests.
5. When to stop and when not. Stop at a task, and state why in the summary, only when: the gate of `boundaries-gate` is not on the branch (`openspec/specs/boundaries-gate/spec.md` or `boundaries/recorded.txt` is missing); a name the design relies on (`declarations`, `visit`, `importerEdges`, `unresolvedDynamic`, `BoundaryPolicy.shims`) does not exist or behaves differently; the real tree holds a `module.json` or a file whose first line starts with `// relocation-shim:`; `docs/module-conventions.md` contradicts a decision of the design; or a file at a deliverable path exists and is not work of this pull request. Do not stop for a number. Partial work of this change found in the tree is reviewed, kept where right and finished.
6. Probes. Every module, door, declaration, shim and base of every check lives in a tree in a directory from `tempDirs()`. No check edits a tracked file to see a test or the gate fail, none creates a file under `src/`, and none uses a command that restores or discards files.
7. Written for Windows from the start (design Decision 13 and the Windows decision of `boundaries-gate`).
8. During a section run only the test files of this program (`bun test tests/scripts/boundaries-*`). The whole gate runs once, in section 7.

## 0. Preconditions

- [x] 0.1 Confirm that `module-graph-report` is archived and read `openspec/specs/module-boundaries/spec.md`. Read `docs/module-conventions.md` in full, then this change's artifacts, then the archived design of `boundaries-gate`, then the files under `scripts/boundaries/`.
- [x] 0.2 `openspec/specs/boundaries-gate/spec.md` and `boundaries/recorded.txt` exist, and `bun run boundaries:check -- --base HEAD` exits with code 0. `openspec/specs/declared-modules/` is absent, or this change is partly done (go on from the first open box).
- [x] 0.3 `bun run boundaries:report -- --json` gives `declarations.total` 0. Search for the marker: `zg --rg -F "// relocation-shim:" src` prints nothing. Otherwise rule 5 applies.
- [x] 0.4 Run `bun test tests/scripts/boundaries-*` and record the counts.

## 1. Declarations (design Decisions 1, 2 and 9; spec "A declaration is read and held to its form", "A declaration agrees with its catalogue row")

- [x] 1.1 Test first: the starting tree F of design Decision 14 and cases 1, 2, 14, 15, 15a and 15b. See them fail.
- [x] 1.2 Read the declarations, add the class `forbidden`, the M1 findings, the agreement with the catalogue and the host decision of a declared unit. Verified by 1.1.

## 2. Doors (design Decisions 3 and 4; spec "A module is entered only through its door", "A door holds only named re-exports of its own module")

- [x] 2.1 Test first: cases 3, 4, 7 and 7a, and the breach records of cases 5 and 6 as far as they need no recording. See them fail.
- [x] 2.2 Gather the facts of doors through `visit`; add the D1, D2, D3 and D4 findings and the D1 breach records. Verified by 2.1.

## 3. `allow`, exceptions, layers (design Decisions 5 and 6; spec "`allow` is exactly what the module imports", "Exceptions are exact and do not rot", "Layers and acyclicity of `allow`")

- [x] 3.1 Test first: cases 8 to 12 including all lettered variants. See them fail.
- [x] 3.2 Add the M2, Y1 and Y3 findings. Verified by 3.1.

## 4. `forbidExternal` (design Decision 8; spec "Forbidden external targets are not reachable")

- [x] 4.1 Test first: cases 13 through 13c. See them fail.
- [x] 4.2 Add the reachability and the M3 findings. Verified by 4.1.

## 5. Shims (design Decision 7; spec "A shim has the exact form and only appears where a file was", "No new import of a shim")

- [x] 5.1 Test first: cases 19 to 21 including 19a to 19c, the shim variants of 7a and 13b, 16a and 16b, and the R4 breach records of cases 16 and 17 as far as they need no recording. See them fail.
- [x] 5.2 Gather the facts of shim candidates through `visit`; validate them, with the base where one is given; fill the `shims` of the policy; add the R2 findings and the R4 breach records. Verified by 5.1.

## 6. Recording and successors (design Decisions 10 to 12; spec "Edges into a module and to a shim are recorded once", "Entries follow a relocation with a shim", "The real tree is not changed and the report counts modules")

- [x] 6.1 Test first: cases 5, 6, 16 to 18a and 22 to 25 including every lettered variant. See them fail.
- [x] 6.2 Add the two line kinds, their recording by the update, their findings in the gate, the shim and door clauses of the successor relation, the report key, schema 3 expectations in all earlier report fixtures and D1 and R4 counts in the baseline map, and the paragraph of `CLAUDE.md`. Verified by 6.1.

## 7. The gate of the repository

- [x] 7.1 `bun test tests/scripts/boundaries-*`: no new failure against 0.4, and every case of design Decision 14 exists.
- [x] 7.2 The real tree is untouched: `bun run boundaries:update -- --base HEAD` changes no file, `bun run boundaries:check -- --base HEAD` exits with code 0, and `bun run boundaries:report -- --json` gives `modules` with three zeros. Record the elapsed time of the check, three runs, against the ten seconds of the gate.
- [ ] 7.3 The local gate of `openspec/project.md`, each command on its own: `bun run test`, `bunx tsc --noEmit -p .`, `bun run lint`, `bun run fmt:check`, `bun run check:paths`, `bun run sync-plugin-mirrors:check`, `bun run scripts/sync-version.ts --check`. Then `bun run catalog:check`, `bun run link-ratchet:check` and `bun run pack:check`.
- [x] 7.4 `wc -l` of every file this change created or changed under `scripts/`: each below 700.
- [x] 7.5 `git status --short --untracked-files=all` lists only paths the implementation phase may change.

## 8. Summary and commit

- [x] 8.1 Write the summary for the pull request text: the files and their line counts; the result of each check of section 7; every deviation from `design.md` with its reason; every point where `docs/module-conventions.md` and the design were found to differ.
- [x] 8.2 Commit the implementation on the branch.

## 9. Archive (same pull request)

- [ ] 9.1 Tick this box and 9.2 first, so that the list holds no open box, as every archived list does. Then run `openspec archive declared-modules --yes`. It moves this directory to `openspec/changes/archive/<date>-declared-modules/` and writes `openspec/specs/declared-modules/spec.md`.
- [ ] 9.2 After the command: `openspec validate declared-modules --type spec --strict` and `openspec validate module-boundaries --type spec --strict` both pass, and `git status --short --untracked-files=all` lists only paths under `openspec/`. Commit the archive on the branch. Do not push: go on with the change `cycle-report`.

## After CI

This change has no procedure of its own after CI. The one procedure of the pull request is the last section of the `tasks.md` of `cycle-report`.
