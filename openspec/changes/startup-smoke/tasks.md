# Tasks: start-up smoke test

Work in order, one section at a time. Before a section, read the decision of
`design.md` and the requirement of the spec delta it names. Tick each box
(`- [x]`) as soon as it is done, so that interrupted work resumes from the
first open box.

For every behaviour: write the failing test first, run it and see it fail,
then write the code.

## Phases and what each may change

The work has three phases, all inside one pull request on the branch `test/startup-smoke`.

| Phase | Sections | Deliverables it may create or change | Bookkeeping it may change |
| --- | --- | --- | --- |
| Implementation | 0 to 6 | `tests/contract/startup-smoke-child.ts` and `tests/contract/startup-smoke.test.ts` | `openspec/changes/startup-smoke/tasks.md` (ticks) and `review.md` |
| Archive | 7 | none | the move of `openspec/changes/startup-smoke/` to `openspec/changes/archive/<date>-startup-smoke/` and the new file `openspec/specs/startup-smoke/spec.md`, both written by the archive command |
| After CI | the last section, without boxes | `.github/windows-test-timings.json`, only under the condition stated there | none |

Nothing else changes in any phase: no file under `src/`, `docs/`, `.githooks/`, `hooks/`, `plugins/`, `scripts/` or `skills/`, no other file under `.github/`, and not `package.json`, `CLAUDE.md`, `CHANGELOG.md` or any manifest.

## Rules

1. Everything needed is in this change's `proposal.md`, `brainstorm.md`, `design.md`, the spec delta, `CLAUDE.md` and `openspec/project.md`.
2. Each phase ends with a commit on the branch, made as `CLAUDE.md` and `openspec/project.md` describe. The archive is committed before the branch is pushed, so the pull request holds the archived change and the new spec from its first push.
3. English only, no exclamation marks in comments and documents, the product name written "Open Second Brain" in full, no commit hashes. No version bump and no changelog entry (design Decision 8).
4. The exported names, the two line prefixes, the report shape, the two exclusions and the approved entry path of design Decision 2 are fixed.
5. When to stop and when not. Stop at a task, and state why in the summary, only when: a name or interface the design relies on does not exist or behaves differently (`buildToolTable`, `TOOL_SCOPES`, `manifestForJson`, `tempDirs`, `CLI_SPAWN_BUDGET_MS`); the safety assumption of design "Context" item 3 no longer holds in a way the exclusion check does not cover (for example a second file under `src/` that runs a program when loaded); a module of the real tree fails to load (rule 6); or a file at a deliverable path exists and is not work of this change. Do not stop for a number: every count and timing of design "Context" goes stale and is re-measured and recorded, old and new. Partial work of this change found in the tree is reviewed, kept where right and finished.
6. If a module of the real tree fails to load, on any platform, do not add it to the exclusion list and do not change it: record the module and the error and stop. An exclusion is allowed only for the two kinds of design Decision 2.
7. Safety. The child is never started on the real tree before `validateSmokeExclusions` returned an empty list for the real exclusions, and never with a changed exclusion map. Every check of this list that needs a wrong exclusion, a wrong output or a failing module uses a synthetic value or a tree in a directory from `tempDirs()`. No check edits a tracked file to see a test fail, none creates a file under `src/`, and none uses a command that restores or discards files. No test reads or writes real user state.
8. Written for Windows from the start (design "Context" item 11): every scanned path has its backslashes replaced by forward slashes before it is sorted or compared; paths and exclusion keys are compared by exact string; the child's output is accepted with a line feed or with a carriage return and a line feed; modules are loaded by file URL.
9. During a section run only `tests/contract/startup-smoke.test.ts`. The whole gate runs once, in section 5.

## 0. Preconditions

- [ ] 0.1 Read `openspec/project.md`, `CLAUDE.md` (the section "Windows test shards" in full), `tests/helpers/fresh-process.ts`, `tests/helpers/temp-dir.ts`, `tests/helpers/cli-timeout.ts`, then this change's artifacts.
- [ ] 0.2 Run `bun install --frozen-lockfile`. Each of the two deliverable paths is absent, or it is partial work of this change (keep it and go on from the first open box). A file at one of those paths that is something else is a conflict: stop.
- [ ] 0.3 Confirm the safety facts of design "Context" items 2 to 4: `grep -n "import.meta.main" src/cli/main.ts` prints a line; `grep -c "import.meta.main" src/cli/deps-bootstrap.ts` prints 0; `grep -c "main(process.argv" src/cli/deps-bootstrap.ts` prints 1 or more; `grep -n 'from "openclaw' src/openclaw/index.ts` prints a line; `openclaw` is no key of `dependencies`, `devDependencies` or `optionalDependencies` in `package.json`. Other files with an `import.meta.main` guard are harmless and are no mismatch.
- [ ] 0.4 Run `bun test tests/contract --timeout 60000` and record the counts.

## 1. The shared functions (design Decision 2; spec "Exclusions are few, typed and verified", "A module that ends the process or prints while loading is detected", "Command modules and tool modules are covered by enumeration")

- [ ] 1.1 Test first: create `tests/contract/startup-smoke.test.ts` with `setDefaultTimeout(CLI_SPAWN_BUDGET_MS)` and the cases of design Decision 6 for the exclusion check (the nine rows and the two further cases), the output parser, and the order and the digest. Run the file and see the cases fail because the child module does not exist.
- [ ] 1.2 Create `tests/contract/startup-smoke-child.ts` with the exports of design Decision 2: the types, `SMOKE_EXCLUSIONS` with its two entries, `APPROVED_ENTRY_PATHS`, `ENTRY_EVIDENCE`, `scanSmokeTree`, `orderSmokeModules`, `digestSmokeModules`, `validateSmokeExclusions`, the prefixes and `parseSmokeOutput`. No program part yet. Verified by the cases of 1.1.

## 2. The child on fixture trees (design Decisions 3, 4 and 6; spec "Every source module is loaded in a fresh process", "The registries assemble in the same process", "The test proves that it can fail")

- [ ] 2.1 Test first: add the helpers `runSmoke` and `describeSmokeFailure` of design Decision 4 and the nine cases of the last table of Decision 6 on trees A, B and C. Run and see them fail because the child has no program part.
- [ ] 2.2 Add the program part of design Decision 3 to the child, under `if (import.meta.main)`: the exit listener, the one loading loop that the entry goes through as well, the registry steps each in a `try` of its own, the report with `modules` counted from the attempts and the digest of the attempts, both lines written with `writeSync(1, text)`. Verified by the nine cases.
- [ ] 2.3 Confirm that the child imports nothing from `src/` statically: `grep -n 'from "\.\./\.\./src' tests/contract/startup-smoke-child.ts` prints nothing.

## 3. The real tree (design Decisions 4 and 5; spec "The child never runs on the real tree with an unproven exclusion list", "Every source module is loaded in a fresh process", "Command modules and tool modules are covered by enumeration")

- [ ] 3.1 Add the `beforeAll` of design Decision 4 with its three steps in order, and the six cases of Decision 5. In the code, the call `runSmoke(repositoryRoot, true)` stands inside the branch that is taken only when `exclusionProblems` is empty. Run the file. All cases pass; if "every source module loads in a fresh process" fails, apply rule 6.
- [ ] 3.2 Run the child directly once, `bun tests/contract/startup-smoke-child.ts "$PWD" --registries`, with `OPEN_SECOND_BRAIN_CONFIG` pointing at an empty file in a temporary directory outside the working tree and `XDG_STATE_HOME`, `XDG_DATA_HOME` and `XDG_CONFIG_HOME` pointing into that directory. Standard output is exactly one line that starts with `startup-smoke `, the exit code is 0, and no file appeared in that directory apart from the empty configuration file. Record `modules`, the three tool counts and `commands` for the summary.

## 4. Self-check against the spec

- [ ] 4.1 `grep -c "spawnSync" tests/contract/startup-smoke.test.ts` prints 1 (the call inside `runSmoke`), and `runSmoke(` is called exactly four times in the file: once in `beforeAll` and once per fixture tree.
- [ ] 4.2 `wc -l tests/contract/startup-smoke-child.ts tests/contract/startup-smoke.test.ts`: both below 700.
- [ ] 4.3 Run `bun test tests/contract/startup-smoke.test.ts` three times and record the largest run time it prints, against the 3000 milliseconds of design Decision 8.
- [ ] 4.4 No `CHANGELOG.md` entry, no `CLAUDE.md` change, no `package.json` change, no change under `docs/` or `src/`. `bun run catalog:check` passes unchanged.

## 5. The gate

- [ ] 5.1 `bun test tests/contract --timeout 60000`: no new failure against 0.4.
- [ ] 5.2 The local gate of `openspec/project.md`, each command on its own: `bun run test`, `bunx tsc --noEmit -p .`, `bun run lint`, `bun run fmt:check`, `bun run check:paths`, `bun run sync-plugin-mirrors:check`, `bun run scripts/sync-version.ts --check`. Then `bun run catalog:check`, `bun run link-ratchet:check` and `bun run pack:check`.
- [ ] 5.3 `git status --short --untracked-files=all` lists exactly: the two new files, and files under `openspec/changes/startup-smoke/`.

## 6. Summary and commit

- [ ] 6.1 Write the summary for the pull request text: the two files and their line counts; the numbers of 3.2; the largest run time of 4.3; the result of each check of sections 3, 4 and 5; every figure of "Context" that drifted, old and new; every deviation from `design.md` with its reason; every module that failed to load, if any.
- [ ] 6.2 Commit the implementation on the branch.

## 7. Archive (same pull request)

- [ ] 7.1 Tick this box and 7.2 first, so that the list holds no open box, as every archived list does. Then run `openspec archive startup-smoke --yes`. It moves this directory to `openspec/changes/archive/<date>-startup-smoke/` and writes `openspec/specs/startup-smoke/spec.md`.
- [ ] 7.2 After the command: `openspec validate startup-smoke --type spec --strict` passes, and `git status --short --untracked-files=all` lists only paths under `openspec/`. Commit the archive on the branch, then push the branch and open the pull request with the summary.

## After CI (same pull request; a procedure without boxes, because the archived list holds none that is open)

1. Read the Windows shards of the pull request for the new test file `tests/contract/startup-smoke.test.ts`. If the test fails on Windows only because a module does not load there, rule 6 applies: record the module and the error; do not exclude it.
2. For every such file above 5000 milliseconds: run `.github/scripts/windows-timings.sh <run-id>` once and commit the changed `.github/windows-test-timings.json` on the branch. If the base branch changed that file meanwhile, rebase first and run the script again, so that the entries of other changes are kept.
3. If no file is above 5000 milliseconds, no timing file changes and nothing is committed.
