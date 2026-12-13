# Tasks: CLI surface snapshot

Work in order, one section at a time. Before a section, read the decision of
`design.md` and the requirement of the spec delta it names. Tick each box
(`- [x]`) as soon as it is done, so that interrupted work resumes from the
first open box.

For every behaviour: write the failing test first, run it and see it fail,
then write the code.

## Phases and what each may change

The work has three phases, all inside one pull request on the branch `test/cli-surface-snapshot`.

| Phase | Sections | Deliverables it may create or change | Bookkeeping it may change |
| --- | --- | --- | --- |
| Implementation | 0 to 7 | `scripts/cli-surface.ts`, `tests/contract/cli-surface.test.ts`, the three files `cli-surface.txt`, `cli-help.txt` and `cli-usage.txt` under `tests/contract/snapshots/`, and one new section in `CLAUDE.md` | `openspec/changes/cli-surface-snapshot/tasks.md` (ticks) and `review.md` |
| Archive | 8 | none | the move of `openspec/changes/cli-surface-snapshot/` to `openspec/changes/archive/<date>-cli-surface-snapshot/` and the new file `openspec/specs/cli-surface-snapshot/spec.md`, both written by the archive command |
| After CI | the last section, without boxes | `.github/windows-test-timings.json`, only under the condition stated there | none |

Nothing else changes in any phase: no file under `src/`, `docs/`, `.githooks/`, `hooks/`, `plugins/` or `skills/`, no other file under `.github/`, and not `package.json`, `CHANGELOG.md`, an existing test or any manifest. The directory `tests/contract/snapshots/` is created when it does not exist; files of another change in it are left alone.

## Rules

1. Everything needed is in this change's `proposal.md`, `brainstorm.md`, `design.md`, the spec delta, `CLAUDE.md` and `openspec/project.md`.
2. Each phase ends with a commit on the branch, made as `CLAUDE.md` and `openspec/project.md` describe. The archive is committed before the branch is pushed, so the pull request holds the archived change and the new spec from its first push.
3. English only, no exclamation marks in comments and documents, the product name written "Open Second Brain" in full, no commit hashes. No version bump and no changelog entry (design Decision 7).
4. The exported names of design Decision 3, the file format of Decision 2 and the message texts of Decision 3 item 3 are fixed. The three snapshot files are written by the script only, never by hand.
5. When to stop and when not. Stop at a task, and state why in the summary, only when: a name or interface the design relies on does not exist or behaves differently (`manifestForJson`, `renderHelp`, `renderUsage`, the fields of design "Context" item 1, `tempDirs`); a safety assumption fails (a test would have to read or write real user state); or a file at a deliverable path exists and is not work of this change. Do not stop for a number or for a sibling change: every count of design "Context" goes stale and is re-measured and recorded, old and new; files of `mcp-surface-snapshot` in the shared directory and its section in `CLAUDE.md` are expected. Partial work of this change found in the tree is reviewed, kept where right and finished.
6. The test starts no child process and writes only below directories from `tempDirs()` of `tests/helpers/temp-dir.ts`. No test reads or writes real user state. No check of this list edits a tracked file to see a test fail, and none uses a command that restores or discards files: a check that needs a changed manifest builds one as a value in the test.
7. During a section run only the test file it names. The whole gate runs once, in section 6.

## 0. Preconditions

- [x] 0.1 Read `openspec/project.md`, `CLAUDE.md`, then this change's artifacts.
- [x] 0.2 Run `bun install --frozen-lockfile`. For each of the five new deliverable paths and the `CLAUDE.md` section "CLI surface snapshot": it is absent, or it is partial work of this change (keep it and go on from the first open box). A file at one of those paths that is something else is a conflict: stop.
- [x] 0.3 Confirm the interfaces of design "Context" items 1 and 3 in `src/cli/command-manifest.ts` and `src/cli/help-render.ts`, and the anchor of item 8: `grep -n "^## " CLAUDE.md` lists "Feature catalog" directly before "Module conventions" (or before "CLI surface snapshot" when 0.2 found the section).
- [x] 0.4 Run `bun test tests/contract tests/cli/manifest-completeness.test.ts tests/cli/help-surface-parity.test.ts --timeout 60000` and record the counts.

## 1. The renderer (design Decision 2; spec "The command tree is recorded in a checked-in file", "The record cannot silently miss a part of the manifest")

- [x] 1.1 Test first: in `tests/contract/cli-surface.test.ts` write the cases "a small manifest renders to the documented form", "order is kept", "the root command is rendered" and the table-driven case "a manifest the format cannot hold is refused" with every row of design Decision 4. Run the file and see them fail.
- [x] 1.2 Create `scripts/cli-surface.ts` with `CLI_SURFACE_UPDATE_COMMAND` and `renderCliSurface`. Verified by those cases.

## 2. The run function and the entry (design Decision 3; spec "A difference fails the test and says what to do", "One command regenerates the record")

- [x] 2.1 Test first: add the cases "the write form creates the files", "the check form passes on what the write form wrote", "a changed summary in the manifest fails the check", "a changed line fails the check", "a missing file fails the check", "a truncated file fails the check", "a missing final line feed fails the check", "bytes that are not UTF-8 fail the check" and "the check form writes nothing". Run and see them fail.
- [x] 2.2 Add `CLI_SURFACE_SNAPSHOTS`, `runCliSurface` with the byte comparison, the three diagnostics and the line rule, and the entry to the script. Verified by the nine cases.
- [x] 2.3 `bun run scripts/cli-surface.ts --frobnicate` prints a usage line to stderr and exits with code 2.

## 3. The snapshot and the gate case (design Decisions 1, 4 and 5; spec "The outputs of the help renderers are recorded byte for byte", "The check is cheap and the same on every platform")

- [x] 3.1 Test first: add the cases "the recorded command surface matches the code", "the snapshot is not vacuous" and "the help records are the renderer outputs". Run and see them fail with the three files reported as missing.
- [x] 3.2 Run `bun run scripts/cli-surface.ts`. It prints `wrote` for the three files. Run it again: it prints `unchanged` for the three files.
- [x] 3.3 `bun test tests/contract/cli-surface.test.ts` passes. `bun run scripts/cli-surface.ts --check` exits with code 0.
- [x] 3.4 Check the files by eye: `cli-surface.txt` starts with the two header lines and the root block of design Decision 2; `cli-help.txt` starts with `usage: o2b <command> [args...]`; no file holds a carriage return (`grep -c $'\r' tests/contract/snapshots/cli-*.txt` prints 0 for each).

## 4. The section in `CLAUDE.md` (design Decision 6; spec "One command regenerates the record")

- [x] 4.1 Add the section of design Decision 6 to `CLAUDE.md`, directly after "Feature catalog" and before "Module conventions", verbatim. `git diff CLAUDE.md` shows only added lines in one hunk.

## 5. Self-check against the spec

- [x] 5.1 Neither file starts a process: `grep -n "Bun\.spawn\|spawnSync\|execPath\|child_process" tests/contract/cli-surface.test.ts scripts/cli-surface.ts` prints nothing.
- [x] 5.2 `grep -c "^[^ #]" tests/contract/snapshots/cli-surface.txt` prints a number above 100; record it for the summary.
- [x] 5.3 `wc -l scripts/cli-surface.ts tests/contract/cli-surface.test.ts`: both below 700.
- [x] 5.4 No `CHANGELOG.md` entry, no `package.json` change, no change under `docs/`. `bun run catalog:check` passes unchanged.

## 6. The gate

- [x] 6.1 `bun test tests/contract tests/cli/manifest-completeness.test.ts tests/cli/help-surface-parity.test.ts --timeout 60000`: no new failure against 0.4. Record the run time `bun test tests/contract/cli-surface.test.ts` prints, against the 1000 milliseconds of design Decision 7.
- [x] 6.2 The local gate of `openspec/project.md`, each command on its own: `bun run test`, `bunx tsc --noEmit -p .`, `bun run lint`, `bun run fmt:check`, `bun run check:paths`, `bun run sync-plugin-mirrors:check`, `bun run scripts/sync-version.ts --check`. Then `bun run catalog:check`, `bun run link-ratchet:check` and `bun run pack:check`. The whole suite (`bun run test`) is left to the pull request gate and CI; see `review.md`.
- [x] 6.3 `git status --short --untracked-files=all` lists exactly: the five new files, `CLAUDE.md`, and files under `openspec/changes/cli-surface-snapshot/`. With both changes on one branch, the list also holds the other change's files and the two shared files; see `review.md`.

## 7. Summary and commit

- [x] 7.1 Write the summary for the pull request text: the files and their line counts; the number of command blocks in the snapshot; the result of each check of sections 3, 5 and 6; the run time of the test file; every figure of "Context" that drifted, old and new; every deviation from `design.md` with its reason.
- [x] 7.2 If the base branch gained a change to the command manifest or the help renderer meanwhile, rebase and run `bun run scripts/cli-surface.ts` again. Commit the implementation on the branch.

## 8. Archive (same pull request)

- [x] 8.1 Tick this box and 8.2 first, so that the list holds no open box, as every archived list does. Then run `openspec archive cli-surface-snapshot --yes`. It moves this directory to `openspec/changes/archive/<date>-cli-surface-snapshot/` and writes `openspec/specs/cli-surface-snapshot/spec.md`.
- [x] 8.2 After the command: `openspec validate cli-surface-snapshot --type spec --strict` passes, and `git status --short --untracked-files=all` lists only paths under `openspec/`. Commit the archive on the branch, then push the branch and open the pull request with the summary. Pushing and opening the pull request belong to the pull request preparation that follows this run.

## After CI (same pull request; a procedure without boxes, because the archived list holds none that is open)

1. Read the Windows shards of the pull request for the new test file `tests/contract/cli-surface.test.ts`.
2. For every such file above 5000 milliseconds: run `.github/scripts/windows-timings.sh <run-id>` once and commit the changed `.github/windows-test-timings.json` on the branch. If the base branch changed that file meanwhile, rebase first and run the script again, so that the entries of other changes are kept.
3. If no file is above 5000 milliseconds, no timing file changes and nothing is committed.
