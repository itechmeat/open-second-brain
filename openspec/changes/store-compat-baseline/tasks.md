# Tasks: compatibility baseline for stored data

Work in order, one section at a time. Before a section, read the decision of
`design.md` and the requirement of the spec delta it names. Tick each box
(`- [x]`) as soon as it is done, so that interrupted work resumes from the
first open box.

For every behaviour: write the failing test first, run it and see it fail,
then write the code.

## Phases and what each may change

The work has three phases, all inside one pull request on the branch `test/store-compat-baseline`.

| Phase | Sections | Deliverables it may create or change | Bookkeeping it may change |
| --- | --- | --- | --- |
| Implementation | 0 to 9 | the files of design Decision 1: the three scripts, `tests/helpers/tree-archive.ts` and its test, the eight files under `tests/contract/` named there, the two files under `tests/contract/snapshots/`, the four files under `tests/fixtures/released-stores/`, and the one section of `CLAUDE.md` | `openspec/changes/store-compat-baseline/tasks.md` (ticks) and `review.md` |
| Archive | 10 | none | the move of `openspec/changes/store-compat-baseline/` to `openspec/changes/archive/<date>-store-compat-baseline/` and the new file `openspec/specs/store-compat-baseline/spec.md`, both written by the archive command |
| After CI | the last section, without boxes | `.github/windows-test-timings.json`, only under the condition stated there | none |

Nothing else changes in any phase: no file under `src/`, `docs/`, `.githooks/`, `hooks/`, `plugins/` or `skills/`, no other file under `scripts/`, `tests/` or `.github/`, and not `package.json`, `package-files.txt`, `CHANGELOG.md` or any manifest.

## Rules

1. Everything needed is in this change's `proposal.md`, `brainstorm.md`, `design.md`, the spec delta, `CLAUDE.md` and `openspec/project.md`.
2. Each phase ends with a commit on the branch, made as `CLAUDE.md` and `openspec/project.md` describe. The archive is committed before the branch is pushed, so the pull request holds the archived change and the new spec from its first push.
3. English only, no exclamation marks in comments and documents, the product name written "Open Second Brain" in full, no commit hashes. Every text a fixture or a scenario holds is one of the English sentences of design Decisions 3 and 4. No version bump and no changelog entry (design Decision 8).
4. Fixed by the design: the paths of Decision 1, the archive format of Decision 2, the command lines and exit codes of Decisions 3, 4 and 6, the scenario, the environment and the three replacements of Decision 3, the list of versions and the six commands of Decision 4, the assertions, the working directory and the timeouts of Decision 5, the sources and renderings of Decision 6, and the place of the `CLAUDE.md` section. Everything else (names of functions, the division of code between a script and its test, helper reuse) is free.
5. When to stop and when not. Stop at a task, and state why in the summary, only when:
   - `setSystemTime` does not fix the clock in a plain `bun` process (task 0.4);
   - a value differs between two runs of the golden scenario and the three replacements of design Decision 3 do not make it equal, or the render refuses a digest of a digest;
   - the second view pass of the scenario does not answer `rendered`, or a page of it is refused: record the report;
   - an operation of step 1 of the scenario cannot be driven in process without a change under `src/`;
   - a listed release cannot be extracted or installed, or one of its six commands does not exit with 0: record the command and its output;
   - a released vault fails an assertion of design Decision 5 with the current code: record the version, the command and the output. That is a finding about the product; the fixture is not rebuilt and the assertion is not weakened;
   - a file at a deliverable path exists and is not work of this change.

   Do not stop for a number: every count, size and timing of design "Context" goes stale and is re-measured and recorded, old and new. Partial work of this change found in the tree is reviewed, kept where right and finished.
6. No fourth replacement and no platform rule for the golden. If the golden differs on one platform, record the differing lines as a finding.
7. Safety. No test and no script reads or writes real user state: every variable design Decision 3 "The environment" lists is set or removed before any product code runs, and every child of the builder and of the released-store tests has its vault as working directory. A tree a view pass or a repair run may have written is made writable with `makeTreeWritable` before it is removed. Every negative case uses a synthetic value or a tree in a directory from `tempDirs()`. No check edits a tracked file to see a test fail, and none uses a command that restores or discards files. The builder extracts a tag with `git archive` into a temporary directory and registers no worktree. A test that fixes the clock or sets an environment variable restores both, also when it fails.
8. Written for Windows from the start: every path of a scanned tree has its backslashes replaced by forward slashes before it is sorted, compared or recorded; recorded files are compared as text with line feeds; the output of a child process is accepted with a line feed or with a carriage return and a line feed; paths are compared by exact string. The builder alone is for Linux and macOS.
9. During a section run only the test files of that section. The whole gate runs once, in section 8.
10. Temporary directories of the builder and of the probes lie under one named parent outside the working tree and are removed when the work ends.

## 0. Preconditions

- [ ] 0.1 Read `openspec/project.md`, `CLAUDE.md` (the sections "Windows test shards" and "Languages" in full), `src/core/store/FORMAT.md`, `tests/setup.ts`, `tests/helpers/temp-dir.ts`, `tests/helpers/cli-timeout.ts`, `tests/helpers/run-cli.ts`, `tests/e2e/fixtures/update-machine.ts`, `tests/core/store/dual-write-legacy-bytes.test.ts`, then this change's artifacts.
- [ ] 0.2 Run `bun install --frozen-lockfile`. Each deliverable path of design Decision 1 is absent, or it is partial work of this change (keep it and go on from the first open box). A file at one of those paths that is something else is a conflict: stop. The directory `tests/contract/snapshots/` may exist with files of other snapshots; they are not touched.
- [ ] 0.3 `git tag --list v2.0.1 v2.2.0 v2.6.1 v2.6.4` prints four lines. If a tag is missing, fetch the tags of the remote once; if it is still missing, stop.
- [ ] 0.4 In a temporary directory outside the working tree, run a three-line script with plain `bun` that imports `setSystemTime` from `bun:test`, sets `2026-11-06T10:00:00.000Z` and prints `new Date().toISOString()`. It prints that instant. Otherwise stop (rule 5).
- [ ] 0.5 Run `bun test tests/contract --timeout 60000` and record the counts.

## 1. The tree archive (design Decision 2; spec "A file tree is recorded as one text file")

- [ ] 1.1 Test first: create `tests/helpers/tree-archive.test.ts` with the four rows of cases of design Decision 2, every refusal of the two last rows a case of its own. Run it and see the cases fail because the module does not exist.
- [ ] 1.2 Create `tests/helpers/tree-archive.ts`. Verified by the cases of 1.1.

## 2. The golden store (design Decision 3; spec "The files of a store are compared with a recorded state", "Only generated ids are replaced before the comparison", "The scenario covers every stream of the store", "Each record has one update command and a check form")

- [ ] 2.1 Test first: create `tests/contract/store-golden.test.ts` with the cases on synthetic inputs (the four replacement cases: ids by rank, a sum beside an id, a digest that follows its content, a digest of a digest; and the check form). Run and see them fail.
- [ ] 2.2 Create `scripts/store-golden.ts` with the replacements and the check form. Verified by the cases of 2.1.
- [ ] 2.3 Add the scenario and the cases "two runs give the same text", "every stream is recorded", "the view pass rendered", "no project is recorded", "the sums are true before replacement" and "no machine path is recorded". If two runs differ or the view pass does not render, apply rule 5.
- [ ] 2.4 Run `bun run scripts/store-golden.ts`; it writes `tests/contract/snapshots/store-golden.txt`. Add the case "the recorded golden is current". Run `bun run scripts/store-golden.ts --check`: exit code 0. Record for the summary: the number of entries of the archive, the streams step 2 of the scenario had to fill, and the size of the file.
- [ ] 2.5 Confirm that the script left nothing behind. With two empty directories `<fake>` and `<tmp>` under the parent of rule 10, run `HOME=<fake> XDG_STATE_HOME=<fake>/s XDG_DATA_HOME=<fake>/d XDG_CONFIG_HOME=<fake>/c XDG_CACHE_HOME=<fake>/k TMPDIR=<tmp> VAULT_DIR=<fake>/vault OPEN_SECOND_BRAIN_VIEW_TARGET=<fake>/view bun run scripts/store-golden.ts --check`. Success: exit code 0, and `find <fake> <tmp> -mindepth 1 -not -path '<fake>/.bun' -not -path '<fake>/.bun/*'` prints nothing (the runtime keeps its own transpiler cache under `<fake>/.bun`, design Context item 20). Known violation: a script that leaves its temporary directory, or that follows `VAULT_DIR` or the view target, leaves a path the `find` prints.

## 3. The released vaults (design Decision 4; spec "Vaults written by released versions are kept in the repository")

- [ ] 3.1 Create `tests/contract/released-stores.ts` with the list of versions and the texts of the scenario, and `scripts/released-store-fixture.ts`.
- [ ] 3.2 Test first: create `tests/contract/released-stores-inventory.test.ts` with its five rows of cases (design Decision 5). Run and see the first two fail because no fixture exists, and the last two fail because the comparison function and the command assertions do not exist.
- [ ] 3.3 For each of the four versions run `bun run scripts/released-store-fixture.ts <version>`. Each writes its file. If one fails, apply rule 5. Record for the summary, per version: the number of entries, the shard paths, the size of the file.
- [ ] 3.4 Add the comparison function and the command assertions of design Decision 5 to `tests/contract/released-stores.ts`. The inventory cases pass.
- [ ] 3.5 `git status --short --untracked-files=all tests/fixtures/released-stores` lists exactly the four files, and the builder's temporary directories are gone.

## 4. Opening the released vaults (design Decision 5; spec "A released vault opens and reads with the current code", "Opening a released vault changes no earlier byte")

- [ ] 4.1 Add the shared steps to `tests/contract/released-stores.ts` and create the four test files, each with its version, the three cases and the timeouts of design Decision 5. Run each file on its own.
- [ ] 4.2 If a case fails for a version, apply rule 5: the fixture stays as built and the assertion stays as specified.
- [ ] 4.3 Record for the summary, per version: the status each repair rule reported in pass one, and the run time of the test file.

## 5. The plugin surface (design Decision 6; spec "The plugin surface is compared with a recorded state", "Each record has one update command and a check form")

- [ ] 5.1 Test first: create `tests/contract/plugin-surface.test.ts` with every case of design Decision 6 that runs on the synthetic tree. Run and see them fail.
- [ ] 5.2 Create `scripts/plugin-surface.ts`. Verified by the cases of 5.1.
- [ ] 5.3 Run `bun run scripts/plugin-surface.ts`; it writes `tests/contract/snapshots/plugin-surface.txt`. Add the case "the recorded surface is current". Run the `--check` form: exit code 0. Confirm by reading the file that it holds twelve kinds of section, that no line holds the current version of `package.json` as the value of a `version` key, and that the tool names are those of `MEMORY_TOOLS` in order.

## 6. The section in `CLAUDE.md` (design Decision 7)

- [ ] 6.1 Insert the section `## Stored data baseline` immediately before `## Git hooks`, with the content design Decision 7 lists. No other line of `CLAUDE.md` changes.

## 7. Self-check against the spec

- [ ] 7.1 `wc -l` of every new `.ts` file: each below 700.
- [ ] 7.2 `git diff --stat "$(git merge-base HEAD main)" -- src docs hooks plugins skills .githooks package.json package-files.txt CHANGELOG.md .github` prints nothing (with `origin/main` in place of `main` where no local `main` exists). Known violation: an edit of any file under those paths is printed.
- [ ] 7.3 No test of this change starts a script of this change as a child process, and none reaches the network. Two commands, each printing nothing:
  - `grep -nE 'spawn|runCli|child_process|Bun\.\$' tests/contract/store-golden.test.ts tests/contract/plugin-surface.test.ts tests/contract/released-stores-inventory.test.ts tests/helpers/tree-archive.test.ts`: these four files start no process at all. Known violation: a case that starts `bun run scripts/store-golden.ts --check` is printed.
  - `grep -nE '(store-golden|plugin-surface|released-store-fixture)\.ts' tests/contract/released-store-*.test.ts tests/contract/released-stores.ts`: the files that start the command line name none of the three scripts, in code or in a comment. Known violation: a shared step that runs the builder is printed.

  The pattern is not run over every file of `tests/contract/`: the start-up smoke test there starts a child of its own and is not part of this change.
- [ ] 7.4 Run `bun test tests/contract tests/helpers/tree-archive.test.ts --timeout 60000` three times and record the largest run time and the result of `wc -c tests/contract/snapshots/store-golden.txt tests/contract/snapshots/plugin-surface.txt tests/fixtures/released-stores/*.txt`.

## 8. The gate

- [ ] 8.1 `bun test tests/contract --timeout 60000`: no new failure against 0.5.
- [ ] 8.2 The local gate of `openspec/project.md`, each command on its own: `bun run test`, `bunx tsc --noEmit -p .`, `bun run lint`, `bun run fmt:check`, `bun run check:paths`, `bun run sync-plugin-mirrors:check`, `bun run scripts/sync-version.ts --check`. Then `bun run catalog:check`, `bun run link-ratchet:check` and `bun run pack:check`.
- [ ] 8.3 `git status --short --untracked-files=all` lists exactly: the new files of design Decision 1, `CLAUDE.md` as modified, and files under `openspec/changes/store-compat-baseline/`.

## 9. Summary and commit

- [ ] 9.1 Write the summary for the pull request text: the new files; the figures recorded in 2.4, 3.3, 4.3 and 7.4; the result of each check of sections 7 and 8; every figure of design "Context" that drifted, old and new; every deviation from `design.md` with its reason; every finding of rules 5 and 6.
- [ ] 9.2 Commit the implementation on the branch.

## 10. Archive (same pull request)

- [ ] 10.1 Tick this box and 10.2 first, so that the list holds no open box, as every archived list does. Then run `openspec archive store-compat-baseline --yes`. It moves this directory to `openspec/changes/archive/<date>-store-compat-baseline/` and writes `openspec/specs/store-compat-baseline/spec.md`.
- [ ] 10.2 After the command: `openspec validate store-compat-baseline --type spec --strict` passes, and `git status --short --untracked-files=all` lists only paths under `openspec/`. Commit the archive on the branch, then push the branch and open the pull request with the summary.

## After CI (same pull request; a procedure without boxes, because the archived list holds none that is open)

1. Read the Windows shards of the pull request for the eight new test files. If the golden or the plugin record differs on Windows only, rule 6 applies: record the differing lines; do not add a replacement.
2. For every new test file above 5000 milliseconds on Windows: run `.github/scripts/windows-timings.sh <run-id>` once and commit the changed `.github/windows-test-timings.json` on the branch. If the base branch changed that file meanwhile, rebase first and run the script again, so that the entries of other changes are kept.
3. If no file is above 5000 milliseconds, no timing file changes and nothing is committed. `.github/linux-test-timings.json` is not edited by this change.
4. If the base branch changed `CLAUDE.md` meanwhile, rebase and keep every section, as design Decision 7 says.
