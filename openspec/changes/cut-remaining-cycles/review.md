# Review

Two rounds of two review reports each were checked against the code of this tree and the designs of the changes this one builds on. Where the two reports of a round proposed different fixes, or one found open what the other judged settled, design section "Disagreements settled in review" states which one the code supports and why.

## First round

Report 1 has twelve findings, report 2 fifteen.

### Report 1

| Finding | Disposition | Changed artifacts |
| --- | --- | --- |
| 1. Blocker, callers of the neutralize resolver | Applied. Four callers of `resolveMarkdownNeutralizeModeForProcess` are in `core/sources`, and the fifth is in `core/brain/doctor`. All are earlier than `core/machine`. The resolver moves to host code in the same part in which all five receive the resolved mode as a required input. No portable file imports the host resolver. | `design.md` Decision 2, `tasks.md` 1.4, `specs/dependency-direction/spec.md` |
| 2. Blocker, decision model against the no-move rule | Applied. New subsection "The decision model in place". The helper bodies become facts of `core/egress`, with kernel-owned types, or of `core/decision-model`, and the search files re-export them downward. Every closing edge of the module is inverted in place: the five reports, `reports/index.ts`, `thresholds-fit.ts` and `eval/grade.ts`, with `src/cli/decision-model.ts` supplying the reads. The catalogue's moves stay with the declaring change. | `design.md` Decision 2, `tasks.md` 2.3 |
| 3. Blocker, order against the store door | Applied with fix (1): the lane starts after the store door merges. `STORE_VAULT_DIR` and `isPathInside` get an owner in a kernel door the engine allows. Nothing re-exports `core/paths` through `constants.ts`, and the dual-write names stay with `core/config.ts`. `docs/modules/core/store-remainder.md` is added to the shared files and the allowlist. The `boundaries/` conflict procedure and the verification commands are stated. The store door's allowlist entries (`envelope-rules-pin.test.ts`, the fault tests, `docs/architecture.md`) are no longer reconciled one by one: they merge before the lane starts, and the store door's checks bind every part. | `proposal.md`, `design.md` Context, Decisions 2 and 6, `tasks.md` 0.1, allowlist 3 and 5, 1.4, 8.6, 8.10 |
| 4. Blocker, `import-cycles.test.ts` | Applied. The test is on allowlist item 4. The part after which the deferred graph of `src/` has no cycle replaces the one assertion: a synthetic proof of the exclusion, the edge-count check and an empty-cycle assertion on `src/`. It is stated as the one change to an existing assertion. | `design.md` Decision 5, `tasks.md` allowlist 4, 5.4 |
| 5. Blocker, reorder and unknown held proposals | Applied with one deviation. `ORDER` pins the relative order of the rows at the base of group 1. A row another change adds may appear anywhere, so a later catalogue change does not have to edit the test. A swap fails even where no import runs between the rows. The storage row is matched by its layer. `HELD_BY_SHIMS` is a recorded, exact list, with the synthetic case of a new `core/store-migration` to `core/machine` edge. | `design.md` Decisions 3 and 5, `spec.md` |
| 6. Major, cycles left after the closing cuts | Applied together with report 2 finding 1. Task 0.2 of every part computes the residual cycles on the graph without closing and exception edges. The lowest module's upward edges are cut: by its group, by the current part when that group has merged, or by group 6 when it has none. The allowlist covers those files, and assertion item 3 checks this on every head. The design cites the six-module residual cycle as evidence. | `design.md` Terms, Decisions 1, 4 and 5, `tasks.md` 0.2, 6.2, allowlist 1, `spec.md` |
| 7. Major, guard before the final form | Applied. Group 1 records every exception, and the storage row, found by its layer, is in `FINISHED` from the start. `UNLISTED` makes any new unlisted proposal fail. Acceptance item 4 holds the closing edges of unfinished owners. Assertion item 3 catches the held edge of task 4.2 in group 4. Decision 5 states that the CI test job, not the pre-commit hook, runs the test. | `design.md` Decisions 3, 4 and 5, `tasks.md` 1.1, 4.2 |
| 8. Major, M2 of `core/paths` and the secret resolver | Applied. The new files import only declared kernel doors, and `allow` and the catalogue row change together. No `exceptions` entry is added, and needed flat-root types move with a downward re-export. For the secret resolver, the install moves to host or entry code, the lazy `require` of `core/config.ts` goes, and the configuration data is passed in. The resolver is still installed before configuration use, and the OpenClaw reach stays unchanged. | `design.md` Decision 2, `tasks.md` 1.3, 2.1, `spec.md` |
| 9. Major, shim 1, storage classes, scope of the last cycle | Applied. Task 1.1 records both shim exceptions and the storage exceptions. Decision 3 has a closed list of six end conditions, including `lock-injected` for up to 4 edges outside the projection and the split between `engine-adopted` and `remainder-owner`, with the inventory row. The remaining cycle is described as one strongly connected set of modules. The figures give the 41 edges of the first change's end by target. | `design.md` Figures, Decision 3, `tasks.md` 1.1 |
| 10. Major, the search edge and sizing | Applied. The cut list holds `store-open.ts` to `ensure-current.ts` at both levels, so group 5 cuts both levels of `core/search` and group 1 keeps the 13 of `cli`. Groups are cut into parts by forecast, and group 3 has two parts, claims and then rules. `core/brain/policy` stays in group 1: without it, group 1 would be under the floor of 60, and the forecast rule would pull it back. | `proposal.md`, `design.md` Decisions 2 and 4, `tasks.md` 1.6, 3, 5.1 |
| 11. Minor, `remove` has no path filter | Applied. Group 7 writes a derived plan outside the checkout, with the `until` text copied unchanged and only the qualifying moves. `remove --dry-run` must name exactly those shims. The other 16 stay with the relocation change, whose later full `remove` classifies the removed two as removed. | `design.md` Decision 4, `tasks.md` 7.2 |
| 12. Minor, accounting of the figures | Applied. The figures now show 10 unlisted (8 closing, 2 dropping) and 112 dropping (110 listed, 2 unlisted), with 96 in the recount that also removes the claimed edges. Importing files are 277 distinct, 243 without storage, and 279 per owner and level. The program now refuses a catalogue error and prints the distinct closing files and the `all`-set file cycles. Run on this tree, it shows the two type-only file cycles. | `proposal.md`, `design.md` What remains |

### Report 2

| Finding | Disposition | Changed artifacts |
| --- | --- | --- |
| 1. Major, closing cuts are not enough, fallback mis-scoped | Applied with report 1 finding 6, (a) and (b) as proposed. The per-part check (c) runs on the graph without closing and exception edges, not without exception edges alone. Otherwise a dropping edge of a finished owner would fail early when it is in a cycle that a later group's closing cuts will end. | `design.md` Decisions 1 and 5, `tasks.md` allowlist 1, `spec.md` |
| 2. Major, the first pull request against the store door | Applied with option (a), as in report 1 finding 3. Option (b), a self-expiring exception, was rejected: it would leave `core/paths` unfinished and add an exception no other change ends. | `proposal.md`, `design.md` Context and Decision 6 |
| 3. Major, storage exceptions recorded late | Applied. The recording and the assertion that every storage-to-machine edge is named move to task 1.1. Task 6.3 keeps the final form and the temporary-worktree control. | `design.md` Decision 3, `tasks.md` 1.1, 6.3 |
| 4. Major, "only shrink" cannot fail | Applied in another form. A comparison with the base inside the test was rejected: the CI test job checks out one commit without history, so it would be skipped. A storage exception without the mark `unlisted` must be a cut list entry. The cut list gate reports grown entries against a base, in the static job and the pre-commit hook. The marked ones and the shim exceptions rest on review, and the design says so. | `design.md` Decisions 3 and 5, `spec.md` |
| 5. Major, an exception removal needs a forbidden file | Applied. The test file is a shared file, under the rule that a change removing a named edge deletes only that line. The precondition on the store door's allowlist is dropped: the lane starts after the store door merges, so the store door never meets a recorded exception. | `design.md` Decisions 5 and 6 |
| 6. Major, file-level cuts of `core/search` unguarded | Applied differently. The file-level cuts of `core/search` move to group 5 with its module level, so one `FINISHED` set is enough. `cli` has no module-level edges and enters it in group 1. | `design.md` Decisions 2 and 4, `tasks.md` 1.6, 5.1 |
| 7. Major, sizing | Applied. Fix (a): forecast at 3.08 unless a recorded pilot shows less. Fix (b): six groups, each one or more parts, with tasks numbered by group and acceptance for a partial owner by its listed units. Fix (c): group 3 in two parts. The table gives both forecasts. | `proposal.md`, `design.md` Decision 4, `tasks.md` 0.3 |
| 8. Major, the last pull request's command | Applied with option (b). The proof is `remove --dry-run` on the derived plan, not `check`, because `check` previews `move` and not the removal. | `design.md` Decision 4, `tasks.md` 7.2 |
| 9. Minor, the negative control | Applied with the second option: one control per part, from an owner it completes. The self-checking set was not taken: it would put owners that belong to no group into `FINISHED` in group 1 and pull their residual work forward. | `design.md` Decision 4 |
| 10. Minor, closing edges of unfinished owners | Applied: acceptance item 4 and task 8.11. The `UNLISTED` record also rejects any new unlisted proposal. | `design.md` Decisions 4 and 5, `tasks.md` 8.11 |
| 11. Minor, file cycles of the `all` set | Applied. Measured on this tree, the `all` set has cycles of 23, 11, 2 and 2 files, against 22, 11 and 2 at run time. `assemble.ts` joins the search cycle through a type-only import, and `dream-step.ts` and `dream-types.ts` form a type-only cycle. Both are in the scope of group 5 by name. Task 0.2 lists any others. The final form keeps "any edge set". | `design.md` What remains, Decision 2, `tasks.md` 0.2, 5.1, 5.3, `spec.md` |
| 12. Minor, the file a moved fact leaves | Applied in allowlist item 1, for the import and re-export of that fact only. | `tasks.md` allowlist 1 |
| 13. Minor, one edge in two pull requests | Applied. The edge is cut once, in group 5 rather than group 1, because the importing file has entries at both levels. Group 5 counts 61 entries, which are 60 edges. | `design.md` Decisions 2 and 4, `tasks.md` 5.1 |
| 14. Minor, end conditions without owners | Applied in part. Decision 3 has a closed list of end conditions, each naming where its end is decided, and the assertion accepts only these. Counts and importing files per condition are measured at task 0.2 of the first part, not fixed in the design. The store door makes the split between compatibility files and other feeds on its merged tree. Known members and the 41 edges by target are named. | `design.md` Figures and Decision 3 |
| 15. Minor, the projection is not reproducible | Applied. The projected row is marked indicative, no acceptance refers to it, and the proposal says so. | `proposal.md`, `design.md` Figures |

## Second round

Report 1 has six findings, report 2 six. Report 1 also checked every blocker and major finding of the first round against the text and found none open; the two residuals it names are its findings 5 and 6. Report 2 checked the recorded first-round dispositions and raised its findings against them.

### Report 1

| Finding | Disposition | Changed artifacts |
| --- | --- | --- |
| 1. Major, the reindex-start input has no carrier | Applied, with one fact the report did not count. The carrier is the required member `backgroundBuild` of `SearchOptions` whenever `selfHeal` is not `false`, which `search.ts` hands to `openReadOrSelfHeal` with `serveBuilding`. The 11 calls in 10 files that reach the background build are named, and the two calls with `selfHeal: false` need no input. Each portable caller forwards the input up to entry code. "As it does without the reindex start itself" is deleted, the class 1 callers of `captureRecallFeedback` pass the input, and the verbatim limit names the forwarded parameter. The size claims in the design and the proposal are replaced by a forecast with these callers by name. On this base 105 test files call `search()` without `selfHeal: false`, and the type check covers `tests/`, so the required member reaches each of them. No single part of 70 to 90 files holds that, so the carrier lands first in two or three parts of its own with a transitional optional member that keeps the old lazy loads, and the part that completes `core/search` makes it required. | `design.md` Decision 2 (class 1, class 3, limits), Decision 4 (rule 3, group 5), Decision 7, Risks, Disagreements, `proposal.md`, `tasks.md` allowlist 1 and 4, 0.3, 5.1, 5.1e, `spec.md` |
| 2. Minor, lazy demand points against class 3 | Applied together with report 2 finding 5. A demand point stays at its call site as a lazy load or as a host-supplied member that loads its module lazily when first called, and no module loads earlier. The host members are defined in code the route already loads. | `design.md` Decision 2 (class 3, limits), Decision 7, `spec.md` with a new scenario |
| 3. Minor, an edge held only by exception edges | Applied as proposed. Decision 1 item 4 falls back to the current part when the owner's group has merged, and allowlist item 1 includes those importing files. | `design.md` Decision 1, `tasks.md` allowlist 1 |
| 4. Minor, the control of a part that completes no owner | Applied together with report 2 finding 4. The program counted closing edges per owner, so it now prints one line per closing edge with its unit, and acceptance item 1 reads those lines for the units the part lists. | `design.md` What remains, Decision 4 |
| 5. Minor, stale pairs and the line-deletion rule | Applied as proposed, in Decision 5 and in the shared-files list of Decision 6. | `design.md` Decisions 5 and 6 |
| 6. Minor, the shrink rule in the spec | Applied as proposed. | `spec.md` |

### Report 2

| Finding | Disposition | Changed artifacts |
| --- | --- | --- |
| 1. Blocker, the storage row in the finished set | Applied. The program prints edges from a file of the storage row, found by its layer, to a file of `core/machine` as `exception` lines, apart from the closing edges, and assertion item 4 validates them. Run on the base of this branch, the program in the design prints 500 closing edges in 277 importing files and 41 `exception` edges in 35 files. Acceptance item 1 names the exception and shim lines, and the figures say which form of the program counted them. | `design.md` What remains, Figures, Decision 4 |
| 2. Major, the held check removes the exceptions | Applied as proposed. The storage-to-machine edges are closing, so the graph without every closing edge dropped them. The reduced graph keeps the exception edges and drops every other closing edge. Assertion item 3 compares its proposals with and without the exception edges, then checks the residual cycles with all of them removed. `HELD_BY_SHIMS` is measured on the same graph, and a synthetic case covers an edge that a storage exception holds while later closing edges still exist. | `design.md` Terms, Decisions 1, 3 and 5, `tasks.md` 0.2, `spec.md` |
| 3. Major, records keyed by pair alone | Applied as proposed. `HELD_BY_SHIMS` and `UNLISTED` are keyed by level, importing file and target, as `cutIdentity` in `scripts/boundaries/cuts.ts` keys a proposal, and a synthetic case and a spec scenario cover a recorded pair at its second level. | `design.md` Decisions 3 and 5, `tasks.md` 1.1, `spec.md` |
| 4. Major, the control of partial parts | Applied together with report 1 finding 4. A part that completes no owner shows the control on a unit it lists. An owner with no later module that may import it, such as `cli`, gets a lazy back reference that creates a file-level proposal, because only the entry units `mcp` and `openclaw` follow it and Y2 forbids them to import it. | `design.md` Decision 4 |
| 5. Major, lazy demand points against task 5.1e | Applied together with report 1 finding 2. The host members are invoked at the original demand points, the traces show unchanged loading, and the documented changes are named: `feedback-capture.ts` loads with `index.ts` through its static re-export, `index-repair.ts` loads with `self-heal.ts` and in its place at the lazy load of `indexStatus`, and that load drops `self-heal.ts` and `entity-refresh.ts`. | `design.md` Decision 2 (limits), Decision 7, `spec.md` |
| 6. Minor, an empty removal plan | Applied as proposed. `scripts/relocation/plan.ts` refuses a plan without moves, so when no shim qualifies group 7 writes no plan, keeps both exceptions, records the blocking importers at task 7.3 and holds only the archive. | `design.md` Decision 4, `tasks.md` 7.2, 7.3 |

## Verdict

Changes incorporated in both rounds. `openspec validate cut-remaining-cycles --strict` passes.

## Acceptance of the first part of group 1

The first part of group 1 finishes `core/fs` and `core/text`, adds `tests/core/architecture/module-cycles.test.ts` and hands the markdown neutralize mode to its seams through a required reader that entry code supplies. Its base is the branch of `decouple-storage-and-diagnostics`, which has not merged, and `store-door` has not merged either. Every test command below ran on the head of the part in the isolated environment of the `decouple-store-and-diagnostics` design: a fresh home and fresh XDG directories, `CI=true`, a short temporary directory from `mktemp -d -t XXX` and no Open Second Brain variable. No command ran the whole suite at once.

### Measurement

The program of "The measurement" and the two further commands ran on the base and on the head (tasks 0.2 and 8.11).

| Figure | Base | Head |
| --- | ---: | ---: |
| Closing edges of `core/fs` | 2 in 1 file | none |
| Closing edges of `core/text` | 6 in 2 files | none |
| Closing edges of `core/paths` | 25 in 7 files | 24 in 7 files |
| Importing files of all closing edges | 247 | 244 |
| Listed proposals (module, file) | 598 (581, 17) | 589 (572, 17) |
| Unlisted proposals | 36 | 36 |
| Cycles over the three edge sets | 10 | 10 |
| File cycles of the `all` set | 4 | 4 |
| Flat-root files without an owner | 67 | 67 |
| `exception` lines | 44 in 35 files, 2 unlisted | 44 in 35 files, 2 unlisted |
| `shim` lines | 2 | 2 |
| Residual cycles | 1, of 8 modules | 1, of 8 modules |

Every other line of the program is the same on both trees, so no owner outside the finished set gained a closing edge (acceptance item 4). `core/paths` lost `src/core/vault.ts` to `src/core/brain/scoped-rule-key.ts`, because the scoped rule key now comes from `core/text`. The residual cycle is `core/board`, `core/delivery`, `core/install`, `core/maintenance`, `core/pulse`, `core/repairs`, `core/upkeep` and `core/view`, with `core/board` of group 6 as its lowest member. The two file cycles of the `all` set outside the run-time cycles are the ones "Figures" names.

The assertion records 2 shim and 44 storage exceptions, all dated 2026-12-14, 33 `HELD_BY_SHIMS` pairs and 21 `UNLISTED` pairs, and `FINISHED` holds `core/fs` and `core/text`. No exception was removed. The update removed 9 entries from `boundaries/cycle-cuts.jsonl` and the C2 entry of `src/core/brain/text/neutralize-markdown.ts` from `boundaries/baseline/`.

The forecast of task 0.3 used neither a pilot nor the ratio 3.08. It counted callers by name: `core/fs` and the `core/brain` unit of `core/text` come to about 15 files, and the `core/brain/text` unit cannot be split, because the neutralize mode reaches every caller of its five seams, among them 48 test files that call the seams, 75 that call the doctor pass and 12 that pass it. The part changes 192 files outside this change's documents for 3 importing files, a ratio of 64. Without the reader of the neutralize mode about 15 of them would remain. The next part does not reuse this ratio.

### Acceptance items of Decision 4

1. No `closing` line of `core/fs` or `core/text` on the head.
2. `bun test tests/core/architecture/module-cycles.test.ts` passes with 18 tests. The control of group 1 names a file of `core/paths`, which this part does not finish, so the control ran from the two owners it finishes, each on a temporary worktree of the head. `export type {} from "../vault.ts";` appended to `src/core/brain/tag-syntax.ts` made the test fail with `closing: module src/core/brain/tag-syntax.ts -> src/core/vault.ts imports against the order from the finished owner core/text`, and `export type {} from "./brain/path-constants.ts";` appended to `src/core/path-safety.ts` made it fail with the same line for `core/fs`. Each raised `jq .unlisted` from 36 to 37.
3. Two runs of `bun run boundaries:update -- --base origin/main` wrote no file, and `bun run boundaries:check` passes against `origin/main` and against the branch of `decouple-storage-and-diagnostics`. `jq .cuts.listed` fell by 9, the 8 listed closing edges of the two owners and the edge of `core/paths` above, and `jq .unlisted` stayed at 36.
4. No owner outside the finished set has more closing edges than on the base.
5. No baseline entry was added or grew.
6. Section 8 below.

The selector check of Decision 5 ran on a temporary worktree with a committed one-line change to `src/core/brain/doctor/planted-rows-check.ts`: the plan is affected, selects 1524 of 3006 test files and includes `module-cycles.test.ts`. The same check with a one-line change to `src/core/text/slug.ts` gives a full plan of all 3006 files, because the common preload reaches that file, and it also includes the test. The plan of the whole part is full, through `package-files.txt`, `boundaries/cycle-cuts.jsonl` and `openclaw/index.js`.

### Gates of section 8

1. 8.1: the harness passes with 36 tests, and `bun test tests/contract --timeout 60000` with 320 tests and one skip on Linux of a Windows case, after the first fix below. It includes the start-up smoke, the stored golden data and the released stores 2.0.1, 2.2.0, 2.6.1 and 2.6.4, with snapshots and exclusions unchanged. On a temporary worktree of the head, an extra export in `src/core/text/index.ts`, a changed summary of `o2b init` and a changed description of an MCP tool made `kernel-doors.test.ts`, both tests of `cli-surface.test.ts` and `mcp-surface.test.ts` fail.
2. 8.2: `module-cycles.test.ts`, `import-cycles.test.ts`, `dependency-direction.test.ts` and `tests/scripts` pass with 1510 tests and 18 skips in 62 files.
3. 8.3: `bunx tsc --noEmit -p .`, `bun run lint`, `bun run fmt:check` and `bun run check:paths` pass. Lint reports the same 1209 warnings on the base and on the head.
4. 8.4: `bun run sync-plugin-mirrors:check`, `bun run scripts/sync-version.ts --check`, `bun run catalog:check` and `bun run link-ratchet:check` pass.
5. 8.5: both catalogue aid commands print `RESULT pass`, and no catalogue row changed. On temporary copies, `core/text` removed from the `allow` list of the storage row made `check` fail with `PROBLEM allow of an undeclared row differs from the scan: core/store`, and the tier of the `core/text` row changed to 1 in the document made `doc` fail with ``PROBLEM `core/text` column Tier: expected 0``.
6. 8.6: `bunx bun@1.4.4` built the bundle in two clean copies of the head with a frozen install. Both builds are identical to each other and to the committed `openclaw/index.js`. The bundle imports `node:child_process` twice, as on the base, and has no `bun:ffi`. Its new modules are files of `core/fs` and `core/text`, and `src/core/brain/scoped-rule-key.ts` left it. The run-time reach of `src/openclaw/` gains only files of `core/fs` and `core/text`, reaches the same external targets as on the base, `node:child_process` only through `src/core/runtime/owner-acl.ts`, and no `core/serving` file. `bun test tests/openclaw/bundle-node.test.ts` passes.
7. 8.7: `bun run pack:check` verifies 2279 paths, so the source list needed no rewrite. `bun test tests/scripts/registry-install.test.ts --timeout 30000` passes with 5 tests and reached the registry, so nothing was skipped.
8. 8.8: the Python plugin tests pass with 232 tests and 2 skips of Windows cases, and `test_static_schemas_match_live_tools_list` ran against the server of this checkout. `bun run check:hermes-scan` passes.
9. 8.9: `bun run scripts/test-mcp-modes.ts --mode shared`, which built the forwarder, failed once on the context census before the second fix below and then passed with 3916 tests and one skip.
10. 8.10: the store door has not merged, so its inventory, reach and census tests do not exist on this tree and could not run. `openspec validate cut-remaining-cycles --strict` passes. The changed paths fit allowlist items 1, 4 and 5: the moved facts and the files they left, the three importing files `src/core/path-safety.ts`, `src/core/brain/tag-syntax.ts` and `src/core/brain/text/neutralize-markdown.ts`, the callers up to the command line and MCP entry code, their tests, two census and contract tables that follow the moved sites, the records and the regenerated files. No launch route changed, and the part leaves no untracked file.
11. 8.11: the measurement above.

The lazy-loading evidence of Decision 7 passes: `tests/cli/entry-lazy.test.ts`, the fresh-process traces of `tests/cli/serving-load-trace.test.ts`, `tests/mcp/profiles.test.ts`, `tests/mcp/http*.test.ts`, `tests/mcp/stdio*.test.ts` and `tests/cli/brain-pulse-watch-shared.test.ts` with 133 tests. Both shared-mode commands of that design pass, with 46 and, after the second fix, 108 tests.

Because the plan of the part is full, the rest of the tree ran directory by directory with `bun test --parallel` and passed: `tests/hooks` 2447 tests, `tests/cli` 3106 tests and 13 skips, `tests/mcp` 3916 tests and one skip, the smaller directories with the two top-level files 738 tests and 9 skips, and `tests/core` 28709 tests and 24 skips, apart from the failure named below. The census tests, `tests/core/architecture`, `tests/core/layering.test.ts`, `tests/core/no-named-language.test.ts` and `tests/core/english-only.test.ts` pass in one run with 3891 tests and 4 skips, apart from the failure named below. The test files the part changed pass with 2010 tests on the moved base.

### Fixes made during acceptance

1. `tests/contract/kernel-doors.test.ts` pins the exact exports of each kernel door. Its inventory now names what `core/fs` and `core/text` export since this part: the unexaminable-vault looks and `BRAIN_ROOT_REL`, the slug family, the scoped rule key, the fenced-line mask and the frontmatter types.
2. `tests/mcp/shared/context-census.test.ts` pins the raw reads of `process.env` per file. The read of the neutralize mode moved with its resolver, so its row now names `src/core/runtime/markdown-neutralize-mode.ts`.

### Failure outside this part

`tests/core/brain/policy-signals.test.ts`, "the check modules and their outside readers take the codes from the lower leaf", fails on the base as well: `src/cli/store-path.ts` and `src/core/brain/doctor/store-check.ts` import `STORE_MISSING_CODE` from `src/core/brain/policy/signals/check-codes.ts`, and the test does not list them as readers. This part changes neither file nor the test.

### Boxes left open

1. 0.1: the store door has not merged, and neither has the base. The part ran on the branch of `decouple-storage-and-diagnostics`.
2. 0.2 to 0.4 and 8.1 to 8.11: they run in every part and are ticked once every part has merged. This part's evidence is above. 8.10 also waits for the store door.
3. 1.1: the storage row is not in `FINISHED`. Besides its exceptions it still holds 2 closing edges, `src/core/store/appender.ts` to `src/core/repairs/requirement-gate.ts` and `src/core/store/partition-leave.ts` to `src/core/board/session-paths.ts`, which `decouple-storage-and-diagnostics` keeps as pending pairs with their prerequisites. Recording them as exceptions would add a kind Decision 3 does not allow. Without the store door's inventory, the storage exceptions of configuration and platform directories were split by unit: files of the `core/store` unit are `engine-adopted` and every other file is `remainder-owner`, and no inventory row is named. The two unlisted ones are `src/core/migration-gate.ts` to `src/core/runtime/process-identity.ts` and `src/core/state/layout.ts` to `src/core/platform-dirs.ts`. The 44 storage exceptions are the 40 of the projection and the 4 lock probes it does not model. The other records exceed the design's figures: 21 unlisted pairs against at most 9, and 33 held pairs against the 24 the projection gives once group 4 cuts its edge.
4. 1.2 and 1.3: not needed for `core/fs` and `core/text`, whose resolver moved to host code whole. They belong to the part that cuts the configuration reads of `core/paths` and `core/brain/policy`.
5. 1.4: done for `core/fs`, `core/text` and the neutralize resolver. `core/integrity`, `core/paths` and `core/egress` remain, and the owners of `STORE_VAULT_DIR` and `isPathInside` of Decision 6 wait for the store door. The seams take a required reader of the mode rather than a resolved value, so the order of refusals, the inbox drain that asks only when it ingests and the per-capture resolution of the long-running telegram poll stay as they were. The repair planner's own doctor run passes a reader that answers `off`, because it reads findings only by code, count and page, and only the wording of the planted-rows check depends on the mode.
6. 1.5 and 1.6: later parts.
7. 1.7: `FINISHED` holds the two finished owners, no residual-cycle edge falls to this group, and the control and the selector check passed. The box stays open until the group is complete.
8. 1.8: once every part of the group has merged.
