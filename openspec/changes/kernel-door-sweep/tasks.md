# Tasks for the kernel door sweep

Read `openspec/project.md`, then `docs/module-conventions.md` (B1, D1 to D5, L4, M2, M3, Y1 to Y3 and R1 to R5) and the relocation paragraph of `CLAUDE.md`. Then read this change's proposal, design, both spec deltas and `review.md`. The work has five parts, A to E, and each part is one pull request in the order of design "Delivery"; a part added under that section's rule is worked like Parts B to D. A part starts only after the previous part has merged into `main`. Before a section, read the design decision it names. Work in order. Tick each box as soon as it is done, so an interrupted run resumes at the first open box. If the tree holds partial edits of the current part, keep what matches this brief and finish the rest. If the brief and the code disagree, stop at that task and report the exact difference. Change nothing that this list does not ask for.

## Environment and rules

- Run from the repository root after `bun install --frozen-lockfile`. Keep saved evidence, temporary plans, merge results and copies used for violations under `work=$(mktemp -d)`, outside the checkout, and delete it when the part is done.
- A temporary copy is a directory `copy=$(mktemp -d "$work/copy.XXXXXX")` filled with `git ls-files -z -co --exclude-standard | tar --null --ignore-failed-read -T - -cf - | tar -xf - -C "$copy"` and given `ln -s "$PWD/node_modules" "$copy/node_modules"`. A clean export of the base is the same with `git archive origin/main | tar -x -C "$work/base"`.
- Run Unix tests in the isolated environment of the section "Shared-mode test environment" in the archived design of `decouple-store-and-diagnostics`, found with `ls openspec/changes/archive/*-decouple-store-and-diagnostics/design.md`. On Windows, use fresh home, application data and XDG directories with `CI=true`, and leave every Open Second Brain variable unset.
- Never read or write real user state. Never stop a process that this work did not start. Do not commit, push or open a pull request. Those steps are in "Workflow follow-up".
- Write English only, use no exclamation marks and write "Open Second Brain" in full. Keep every source and test file below 700 lines. Never change tracked inputs, snapshots, fixtures, baselines or exclusions to obtain a pass, and never edit a line under `boundaries/` by hand.
- Set `O2B_CATALOGUE_AID` to the unique match of `openspec/changes/archive/*-module-catalogue/measure.py`. Define the functions `scope`, `merge_imports` and `open_change` of design Decision 2 in the shell. During a section, run only the tests it names. Run the full gate (section 8) once per part.
- After task 2.2, every run of the command passes `$(scope kernel-shim store-forwarder inner | sed 's/^/--from /')`, written below as `$from`. A path of it that an earlier part drained or removed is reported under `drained`; note for the report the retarget or removal that explains each one.
- `origin/main` is the merged base. If it moves during a part, merge it, run the preview again and repeat the checks of the affected section.

## 0. Preconditions, at the start of every part

Sections 0, 8 and 9 run in every part: untick their boxes when a part starts.

- [ ] 0.1 Confirm the five prerequisites. For each of `decouple-store-and-diagnostics`, `relocate-serving-and-migration`, `decouple-storage-and-diagnostics`, `store-door` and `cut-remaining-cycles`, `ls -d openspec/changes/archive/*-<name>` prints exactly one directory, and `openspec/changes/<name>` does not exist. Stop and report a missing or renamed change.
- [ ] 0.2 Run `git status --short --untracked-files=all` and `git diff --name-only origin/main`. Separate partial work of this part from unrelated work, and keep both.
- [ ] 0.3 In a clean export of `origin/main` under `$work/base`, save to `$work`: the R4 and D1 listing of design Decision 2 item 2, `bun run boundaries:report -- --json`, `bun run boundaries:cycles -- --json`, the exit codes of the surface and contract commands of design Decision 6, the output of the reach program of design Decision 6 as `$work/reach-base.txt` and, from Part B on, the unfiltered preview as `$work/doors-base.json`. On resume, rebuild them the same way, never from the partly edited tree.

# Part A: the command, the scope, the register and importers outside `src/`

## 1. The `doors` command (design Decision 3, delta `relocation-tool`)

- [ ] 1.1 Write `tests/scripts/relocation-doors.test.ts`, and a second file of the same table sharing one fixture module when one file would pass 700 lines. Build synthetic trees in temporary directories from `tests/helpers/temp-dir.ts`, with one case for each scenario of the `relocation-tool` delta, including the exit codes and the files left unchanged. Run them and see every case fail.
- [ ] 1.2 Implement `scripts/relocation/doors.ts`, with the guards in `scripts/relocation/door-guards.ts` if one file would pass 700 lines. Add `doors` to `COMMANDS` and `not-candidate` to `RefusalCode` in `scripts/relocation/types.ts`. Parse `--from` and `--within` without `--plan` in `scripts/relocate.ts`, and dispatch the command from `runCommand` in `scripts/relocation/run.ts`. Export `doorFacts` and `requestedNames` of `scripts/relocation/steps.ts` for reuse, without changing their behaviour. Use `validateShims` from `scripts/boundaries/shims.ts`, `allowFindings` from `scripts/boundaries/allow.ts`, `directionFaults` from `scripts/boundaries/directions.ts`, the cycle functions of `scripts/boundaries/cycles.ts` and `scripts/boundaries/planned.ts`, `buildGraph` from `scripts/boundaries/graph.ts`, and `listReferenceCandidates` and `namesWholePath` from `scripts/relocation/references.ts`. Compute every edit in memory and verify before writing. Verify that the new tests pass and that `bun test tests/scripts/relocation-*.test.ts tests/scripts/boundaries-*.test.ts` passes with the existing tests unchanged. `bunx tsc --noEmit -p .` must be clean.
- [ ] 1.3 On a temporary copy, disable in turn the `test-inner`, `form`, `declaration`, `boundary`, `withheld`, `load` and `cycle` guards, the check of the combined graph and the D1 refusal before writing, and run the new tests each time. Each change must fail its matching case. Record each result for the report.
- [ ] 1.4 Add the command and the register to the relocation paragraph of `CLAUDE.md`. State what the command retargets, what it keeps and why, that it needs no plan, that every run names the scope with `--from`, and that its removals go through `remove` or a separate deletion. State that a change that removes a registered path deletes its row of `docs/modules/forwarding-paths.md`, and that the register test fails for a retained path of the archived scope list without a row.

## 2. Scope and register (design Decisions 1, 2 and 4)

- [ ] 2.1 Run `bun scripts/relocate.ts doors --dry-run --json > "$work/doors-all.json"`. Verify that every R4 and D1 entry of task 0.3 appears there as a retargeted or kept statement with the same importer and target. Report the counts by candidate, the kept reasons and the mock arguments, and compare them with the figures in design Decision 1. Inspect the whole preview before any write.
- [ ] 2.2 Add to `review.md` a section "Scope" with one row per path of design Decision 1 in the form `| <class> | <path> |`, a section "Out of scope" with one row `| out-of-scope | <path> | <reason> |` for every other candidate of the preview, and a section "Dated references". For the dated references, run the reference program of design Decision 5 with every `kernel-shim`, `dormant-shim` and `store-forwarder` path, and add `| dated | docs/module-catalogue.md | <path> |` for each hit that is a dated measurement in that file. Leave every other hit for task 5.3. Check that `scope` prints each table.
- [ ] 2.3 Create `docs/modules/forwarding-paths.md` with its purpose, the column and counting rules of design Decision 4 and an empty table. Write `tests/core/architecture/forwarding-paths.test.ts`, which checks every row and the missing rows as design Decision 4 states. On a temporary copy, add a row for `src/core/state/migrate.ts`, a row with a wrong importer count, a row with an unknown reason, a row without `Ends when` and, for a drained shim, an `open-change` row with `Importers 1`. Each must fail the test. The same `open-change` row with `Importers 0` and a pull request number must pass. Then move the change folder under `openspec/changes/archive/` as `openspec archive` names it: the test must fail and name each existing scope path without a row.

## 3. Importers outside `src/`

- [ ] 3.1 Run `bun scripts/relocate.ts doors $from --within tests --within hooks --within scripts --within plugins --dry-run --json`. Inspect each kept statement and each mock argument. Point a reported mock at the implementation file that the door forwards, and show that its test fails without the mock. Then run the command without `--dry-run`, followed by `bun run fmt`, the update and the check. Add `| covered | <prefix> | A |` rows for the four prefixes, and a `| created | <path> |` row for each created forwarder.
- [ ] 3.2 Run every edited test file and every test that mocks a candidate. Run the bundle rebuild if the report lists it. Run the design Decision 6 rows for Part A and the gate, and record the part's file count.

# Parts B, C and D: `src/` importers

## 4. Retarget, once per part (design Decision 3 and "Delivery")

- [ ] 4.1 Forecast the part from `$work/doors-base.json`: list the `src/` importers with a statement to retarget whose old target is a scope candidate and that no `covered` row holds, group them by importer prefix, and count each file plus the baseline partitions its edits change. Part B takes importers of the kernel shims and store forwarders in path order. Part C takes the rest of those importers, then importers whose only candidates are inner kernel files, outside `src/core/brain/`. Part D takes further importers whose only candidates are inner kernel files, `src/core/brain/` included. If a part exceeds 90 files, move its last prefix to the next part. If the importers left for Part E would take it past 90 files with its removals, add a part before Part E. Stop if an importer of a shim or forwarder would be left for Part E.
- [ ] 4.2 Run the command with `$from` and one `--within` per chosen prefix or file, first with `--dry-run`, then without. This retargets every servable statement of those files. Run `bun run fmt`, the update and the check. Add the `covered` rows of the part and a `created` row for each created forwarder.
- [ ] 4.3 Run the tests of the edited directories and the load row of design Decision 6: `bun test tests/cli/entry-lazy.test.ts tests/cli/serving-load-trace.test.ts tests/openclaw`, the reach program compared with `$work/reach-base.txt`, and two builds of `bunx bun@1.4.4 run build:openclaw`. Run the other design Decision 6 rows of the part and the gate, and record the part's file count.

# Part E: removals, register and archive

## 5. Removal set (design Decisions 2 and 4)

- [ ] 5.1 In the clean export `$work/base`, run `bun scripts/relocate.ts doors --root "$work/base" --dry-run --json`. Stop if it lists a statement to retarget whose old target is a `kernel-shim` or `store-forwarder` path: a draining importer was left out of the rewrite parts. The removal set is every scope shim and pure forwarder that is drained there, every drained forwarded name of a mixed forwarder, and every `dormant-shim` path that still exists and has no importer in either graph list of the base. Write it to `$work/removal.txt`. Never recompute it from the working tree.
- [ ] 5.2 Run `open_change` of design Decision 2 item 3 with the paths of the removal set, and the name check for each drained forwarded name in each `$work/merge-<number>`. Any failure stops the part: report it. Take every kept path or name out of the set, and note its pull request number for the register.
- [ ] 5.3 Run the reference program of design Decision 5 with the paths of the set. Sort each hit into one of three kinds. A row of `docs/modules/core/store-remainder.md` or a catalogue group goes with its path in tasks 6.3 and 6.4. A dated measurement in `docs/module-catalogue.md` that must stay gets a `dated` row in `review.md`. Every other hit is a live reference: update it now as R5 demands. Task 6.6 runs the program again and requires exit 0.

## 6. Removals and the last inner importers (design Decisions 3 and 5)

- [ ] 6.1 Write `$work/dormant.json`: the archived `moves.json` of `relocate-serving-and-migration` with its `until` text and only the moves whose source is in the removal set. If it holds no move, skip this task: `remove` refuses an empty plan. Run `bun scripts/relocate.ts remove --plan "$work/dormant.json" --root "$work/base" --dry-run --json > "$work/remove-dormant.json"`, require exit 0 and that the moves it would remove equal those sources. A `shim` refusal means that a later relocation retargeted that shim under R4: take the move's current target from the shim's second line into the plan, run again and report it. Then run `remove --plan "$work/dormant.json"` without `--root` and `--dry-run`, check that each source is absent, and that `remove --dry-run` now gives each move the state `removed`. The two sources that `cut-remaining-cycles` removed are absent from the set.
- [ ] 6.2 Copy the plan from Decision 2 of the archived `kernel-doors` design into `$work/kernel.json`, keeping its `until` text and only the moves whose source is in the removal set. If it holds no move, skip this task. Run `bun scripts/relocate.ts remove --plan "$work/kernel.json" --root "$work/base" --dry-run --json > "$work/remove-kernel.json"`, require that the moves it would remove equal those sources, then run `remove` on the working tree, and check the absence and the state `removed` as in task 6.1.
- [ ] 6.3 Delete each pure forwarder of the set with `git rm`. In each mixed forwarder, delete the export of each drained name of the set, and keep the import when the file uses the binding. In `docs/modules/core/store-remainder.md`, remove the row of each deleted file and drop each deleted name from its row, together with the row when it names nothing else.
- [ ] 6.4 Remove the catalogue groups that now claim no file, starting with `core/brain/content-hash.ts`, from both catalogue forms together with their text. Show on a temporary copy that a stale group fails the catalogue aid and that a stale row or a kept deleted name fails `bun test tests/contract/store-door`. Run both catalogue aid commands and `bun test tests/contract/store-door`.
- [ ] 6.5 If task 4.1 left importers whose only candidates are inner kernel files for this part, retarget them as in task 4.2 with `$(scope inner | sed 's/^/--from /')` only, and add their `covered` rows. An inner file whose last outside importer was a shim removed in task 6.1 or 6.2 is reported under `drained`, which is expected.
- [ ] 6.6 Regenerate `package-files.txt` and, if needed, the bundle. Run the update and check, the reference program with every path removed in this part, which must exit 0, and `bun run pack:check`.

## 7. Register (design Decision 4)

- [ ] 7.1 Run the unfiltered preview. Write a row into `docs/modules/forwarding-paths.md` for each `kernel-shim`, `dormant-shim` and `store-forwarder` path that still exists: its kind, each reason with its importer count, each importer file counted once under the first reason in the order of design Decision 3, `open-change` without a count, the importer count, the details (withheld names, forms, pull request numbers from task 5.2), the date of this part and the end condition of design Decision 4. A mixed forwarder gets a row while it forwards a name from the door.
- [ ] 7.2 Run `bun test tests/core/architecture/forwarding-paths.test.ts`. On a temporary copy, move the change folder under `openspec/changes/archive/` as `openspec archive` names it, run the test and see it pass, then delete one row and see it fail and name the path.

# Gate and report

## 8. The gate, once per part, each command separately

- [ ] 8.1 Run `TMPDIR="$short" bun run test` in the isolated environment.
- [ ] 8.2 Run `bunx tsc --noEmit -p .`, `bun run lint`, `bun run fmt:check` and `bun run check:paths:strict`.
- [ ] 8.3 Run `bun run sync-plugin-mirrors:check`, `bun run scripts/sync-version.ts --check`, `bun run catalog:check`, `bun run link-ratchet:check` and `bun run pack:check`.
- [ ] 8.4 Run `bun run boundaries:check -- --base origin/main`. Then require that `git diff --numstat origin/main -- boundaries` shows no added line and that a second update leaves identical bytes.
- [ ] 8.5 Run `PATH="$PWD/scripts:$PATH" python -m unittest discover -s tests/python -v`, and confirm that `test_static_schemas_match_live_tools_list` ran and passed. A skip counts as a failure.
- [ ] 8.6 Run `bun run check:hermes-scan`, `bun test tests/scripts/registry-install.test.ts --timeout 30000` and `bun run scripts/test-mcp-modes.ts --mode shared` with the CI forwarder setup.
- [ ] 8.7 Run every row of design Decision 6 whose `Parts` cell names this part. Construct each known violation on a temporary copy and see it fail.
- [ ] 8.8 In Part E only, run `openspec validate kernel-door-sweep --strict`. Then run `openspec archive kernel-door-sweep --yes`, `openspec validate forwarding-paths --type spec --strict`, `openspec validate relocation-tool --type spec --strict` and `bun test tests/core/architecture/forwarding-paths.test.ts`, which now reads the archived scope list. Finally, check `git diff --name-only origin/main` and `git status --short --untracked-files=all` against the part's contents.

## 9. Report, once per part

- [ ] 9.1 Report every box ticked or why not, and the changed-file count against the forecast. Give the statements retargeted and kept by reason, the created forwarders, each `--from` path reported under `drained` with the retarget or removal that explains it, the paths and names removed, and the baseline, cut and `shim` line reductions. Include the gate results with counts, the result of each known violation, any deviation from the design with its reason, and anything in this brief that did not match the code.

## Workflow follow-up

- Open one pull request per part. Record the register of Part E in that pull request's description as well.
- After CI, inspect the Windows shard time of each new test file. If a new file takes more than 5000 milliseconds, fold that run once with `.github/scripts/windows-timings.sh <run-id>`. Fold Linux timings with `.github/scripts/linux-timings.sh <run-id>` only when the `validate-tests` shard summaries drift apart. Start from the latest base version of either file, and keep unrelated entries.
