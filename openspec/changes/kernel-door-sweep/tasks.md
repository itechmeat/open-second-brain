# Tasks for the kernel door sweep

Read `openspec/project.md`, then `docs/module-conventions.md` (B1, D1 to D5, L4 and R1 to R5) and the relocation paragraph of `CLAUDE.md`. Then read this change's proposal, design and both spec deltas. The work has four parts, and each part is one pull request in the order of design "Delivery". A part starts only after the previous part has merged into `main`. Before a section, read the design decision it names. Work in order. Tick each box as soon as it is done, so an interrupted run resumes at the first open box. If the tree holds partial edits of the current part, keep what matches this brief and finish the rest. If the brief and the code disagree, stop at that task and report the exact difference. Change nothing that this list does not ask for.

## Environment and rules

- Run from the repository root after `bun install --frozen-lockfile`. Keep saved evidence, temporary plans and copies used for violations under `work=$(mktemp -d)`, outside the checkout, and delete it when the part is done.
- Run Unix tests in the isolated environment of the section "Shared-mode test environment" in the archived design of `decouple-store-and-diagnostics`, found with `ls openspec/changes/archive/*-decouple-store-and-diagnostics/design.md`. On Windows, use fresh home, application data and XDG directories with `CI=true`, and leave every Open Second Brain variable unset.
- Never read or write real user state. Never stop a process that this work did not start. Do not commit, push or open a pull request. Those steps are in "Workflow follow-up".
- Write English only, use no exclamation marks and write "Open Second Brain" in full. Keep every source and test file below 700 lines. Never change tracked inputs, snapshots, fixtures, baselines or exclusions to obtain a pass, and never edit a line under `boundaries/` by hand.
- Set `O2B_CATALOGUE_AID` to the unique match of `openspec/changes/archive/*-module-catalogue/measure.py`. During a section, run only the tests it names. Run the full gate (section 9) once per part.
- `origin/main` is the merged base. If it moves during a part, merge it, run the preview again and repeat the checks of the affected section.

## 0. Preconditions, at the start of every part

Sections 0, 9 and 10 run in every part: untick their boxes when a part starts.

- [ ] 0.1 Confirm the five prerequisites. For each of `decouple-store-and-diagnostics`, `relocate-serving-and-migration`, `decouple-storage-and-diagnostics`, `store-door` and `cut-remaining-cycles`, `ls -d openspec/changes/archive/*-<name>` prints exactly one directory, and `openspec/changes/<name>` does not exist. Stop and report a missing or renamed change.
- [ ] 0.2 Run `git status --short --untracked-files=all` and `git diff --name-only origin/main`. Separate partial work of this part from unrelated work, and keep both.
- [ ] 0.3 Save the following to `$work`: the R4 and D1 listing of design Decision 2 item 2, `bun run boundaries:report -- --json`, `bun run boundaries:cycles -- --json` and the exit codes of the surface and contract commands of design Decision 6. On resume, rebuild them from `origin/main` in a temporary copy, never from the partly edited tree.

# Part A: the command, the dormant shims and importers outside `src/`

## 1. The `doors` command (design Decision 3, delta `relocation-tool`)

- [ ] 1.1 Write `tests/scripts/relocation-doors.test.ts`. Build synthetic trees in temporary directories from `tests/helpers/temp-dir.ts`, with one case for each scenario of the `relocation-tool` delta, including the exit codes and the files left unchanged. Run it and see every case fail.
- [ ] 1.2 Implement `scripts/relocation/doors.ts`. Add `doors` to `COMMANDS` and `not-candidate` to `RefusalCode` in `scripts/relocation/types.ts`. Parse `--from` and `--within` without `--plan` in `scripts/relocate.ts`, and dispatch the command from `runCommand` in `scripts/relocation/run.ts`. Export `doorFacts` and `requestedNames` of `scripts/relocation/steps.ts` for reuse, without changing their behaviour. Use `validateShims` from `scripts/boundaries/shims.ts` and `listReferenceCandidates` and `namesWholePath` from `scripts/relocation/references.ts`. Verify that the new tests pass and that `bun test tests/scripts/relocation-*.test.ts tests/scripts/boundaries-*.test.ts` passes with the existing tests unchanged. `bunx tsc --noEmit -p .` must be clean.
- [ ] 1.3 Add the command to the relocation paragraph of `CLAUDE.md`. State what it retargets, what it keeps, that it needs no plan and that its removals go through `remove` or a separate deletion.
- [ ] 1.4 Run `bun scripts/relocate.ts doors --dry-run --json > "$work/doors.json"`. Verify that every R4 and D1 entry of task 0.3 appears there as a retargeted or kept statement with the same importer and target. Report the counts by candidate, the kept reasons and the mock arguments, and compare them with the figures in design Decision 1.

## 2. Dormant shims (design Decisions 1, 4 and 5)

- [ ] 2.1 Set `plan` to the archived `moves.json` of `relocate-serving-and-migration`. Run `bun scripts/relocate.ts remove --plan "$plan" --dry-run --json` and require exit 0. Run the open-change command of design Decision 2 item 3 with the basenames of the 18 sources. Investigate every hit: a resolving hit keeps its path under `open-change`. Write a temporary plan with only the clear moves and the same `until`, then run `remove` with it. Treat a plan archived by `cut-remaining-cycles` the same way, but only for shims that it already drained.
- [ ] 2.2 Run `bun run scripts/pack-manifest.ts --write`, then the update and check of design Decision 5, and require `boundaries: ok`. Run the reference program with the removed paths and require no live reference. Run both catalogue aid commands and require `RESULT pass`.

## 3. Importers outside `src/`

- [ ] 3.1 Run `bun scripts/relocate.ts doors --within tests/ --within hooks/ --within scripts/ --within plugins/ --dry-run --json`. Inspect each kept statement and each mock argument. Point a reported mock at the implementation file that the door forwards, and show that its test fails without the mock. Then run the command without `--dry-run`, followed by `bun run fmt`, the update and the check.
- [ ] 3.2 Run every edited test file and every test that mocks a candidate. Run the bundle rebuild if the report lists it. Run design Decision 6 and the gate, and record the part's file count.

# Part B: `src/` importers of the shims and forwarders

## 4. Retarget

- [ ] 4.1 Run the preview with `--from` for each kernel shim and each store forwarder. Take the `src/` importers it lists. If that set together with its partitions exceeds 90 files, leave the importers under `src/core/store/` for Part C. Run the command with one `--within` per chosen importer file. This retargets every servable statement of those files, inner edges included. Then run `bun run fmt`, the update and the check.
- [ ] 4.2 Run the tests of the edited directories, `bun test tests/cli/entry-lazy.test.ts tests/cli/serving-load-trace.test.ts tests/openclaw` and two builds of `bunx bun@1.4.4 run build:openclaw`. The two builds must be byte-identical, and the reach inventory must match design Decision 6. Run Decision 6 and the gate.

# Part C: the rest of B and inner importers outside `src/core/brain/`

## 5. Retarget

- [ ] 5.1 Retarget any importers left from Part B. Then retarget the `src/` importers outside `src/core/brain/` whose only candidates are inner kernel files, with one `--within` per importer file from the preview and the same follow-ups as task 4.1.
- [ ] 5.2 Repeat task 4.2 for this part.

# Part D: `src/core/brain/`, removals and archive

## 6. Retarget

- [ ] 6.1 Retarget the remaining importers with `--within src/core/brain/` and the follow-ups of task 4.1. Then the whole-tree preview must list no statement to retarget, and every kept statement must have one of the four reasons.

## 7. Removals (design Decisions 4 and 5)

- [ ] 7.1 Copy the plan from Decision 2 of the archived `kernel-doors` design into `$work/kernel.json`, keeping its `until` text and only the moves that the preview reports removable. Run the open-change command for those moves, then `remove --dry-run` and `remove`. Delete each pure store forwarder that the preview reports removable with `git rm`.
- [ ] 7.2 Remove the catalogue groups that now claim no file, starting with `core/brain/content-hash.ts`, from both catalogue forms together with their text. Remove the rows of deleted forwarders from `docs/modules/core/store-remainder.md`. Show on a temporary copy that each stale group or row fails its check. Run both catalogue aid commands and `bun test tests/contract/store-door`.
- [ ] 7.3 Regenerate `package-files.txt` and, if needed, the bundle. Run the update and check, the reference program for every path removed in Parts A and D, and `bun run pack:check`.

## 8. Register

- [ ] 8.1 Write the register of design Decision 4 into `openspec/changes/kernel-door-sweep/review.md`. The register has one row for each in-scope path that the preview still lists, and each row has the exact importer count. Verify against `$work/doors.json` from a fresh preview that every path has one row and every row has a path. Add any dated references of task 7.3 that were left in place.

# Gate and report

## 9. The gate, once per part, each command separately

- [ ] 9.1 Run `TMPDIR="$short" bun run test` in the isolated environment.
- [ ] 9.2 Run `bunx tsc --noEmit -p .`, `bun run lint`, `bun run fmt:check` and `bun run check:paths:strict`.
- [ ] 9.3 Run `bun run sync-plugin-mirrors:check`, `bun run scripts/sync-version.ts --check`, `bun run catalog:check`, `bun run link-ratchet:check` and `bun run pack:check`.
- [ ] 9.4 Run `bun run boundaries:check -- --base origin/main`. Then require that `git diff --numstat origin/main -- boundaries` shows no added line and that a second update leaves identical bytes.
- [ ] 9.5 Run `PATH="$PWD/scripts:$PATH" python -m unittest discover -s tests/python -v`, and confirm that `test_static_schemas_match_live_tools_list` ran and passed. A skip counts as a failure.
- [ ] 9.6 Run `bun run check:hermes-scan`, `bun test tests/scripts/registry-install.test.ts --timeout 30000` and `bun run scripts/test-mcp-modes.ts --mode shared` with the CI forwarder setup.
- [ ] 9.7 Run every row of design Decision 6. Construct each known violation on a temporary copy and see it fail.
- [ ] 9.8 In Part D only, run `openspec validate kernel-door-sweep --strict`. Then run `openspec archive kernel-door-sweep --yes`, `openspec validate forwarding-paths --type spec --strict` and `openspec validate relocation-tool --type spec --strict`. Finally, check `git diff --name-only origin/main` and `git status --short --untracked-files=all` against the part's contents.

## 10. Report, once per part

- [ ] 10.1 Report every box ticked or why not, and the changed-file count. Give the statements retargeted and kept by reason, the paths removed, and the baseline, cut and `shim` line reductions. Include the gate results with counts, any deviation from the design with its reason, and anything in this brief that did not match the code.

## Workflow follow-up

- Open one pull request per part. Record the register of Part D in that pull request's description as well.
- After CI, inspect the Windows shard time of each new test file. If a new file takes more than 5000 milliseconds, fold that run once with `.github/scripts/windows-timings.sh <run-id>`. Fold Linux timings with `.github/scripts/linux-timings.sh <run-id>` only when the `validate-tests` shard summaries drift apart. Start from the latest base version of either file, and keep unrelated entries.
