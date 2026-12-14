# Tasks for the pilot review

Read `openspec/project.md`, `docs/module-conventions.md`, `docs/module-catalogue.md` and `docs/verification.md`, then this change folder: `proposal.md`, `design.md`, `review.md` and the three spec deltas. Work in order, one section at a time. Before each section, read the design decision it names. Tick each box as soon as its work is done, so that an interrupted run resumes at the first open box. Partial edits from an earlier attempt may already be in the tree: review them, keep what is right and finish the rest. Change nothing this list does not ask for. If the brief and the code disagree, stop at that task and report the exact difference.

For every behaviour: write the failing test first, run it and see it fail, then write the code.

## Environment and rules

1. Work only in this checkout. The base is `origin/main` with the changes `pulse-verification-pilot` (archived) and `relocate-serving-and-migration` merged.
2. Run `export T="$(mktemp -d)"` once and keep every saved output and disposable copy under it, never in the checkout. Remove it at the end.
3. Never read or write real user state. Tests take temporary directories from `tempDirs()` in `tests/helpers/temp-dir.ts`.
4. English only. No exclamation marks. Write "Open Second Brain" in full. Keep every new source or test file below 700 lines.
5. Only these paths change: `docs/module-conventions.md`, `docs/module-graduation.md` (new), `docs/verification.md`, `docs/module-catalogue.md`, `docs/README.md`, `docs/modules/core/integrity.md`, `docs/modules/core/paths.md` and `docs/modules/core/text.md` (new), `openspec/project.md`, `CLAUDE.md` (the relocation paragraph only), `src/core/brain/sessions/module.json` (the `until` texts only), `scripts/module-boundaries.ts`, new files under `scripts/boundaries/`, the report, declaration, allow and gate files under `scripts/boundaries/` that the levels and the `until` check need, `scripts/catalogue/measure.py` (new), `package.json` (the two scripts `boundaries:measure` and `boundaries:catalogue`), the new tests of section 1, the six existing test files of task 1.7, a run file under `.github/test-timings/<platform>/` when task 8.5 requires one, this change folder, its archive and `openspec/specs/`. `docs/module-catalogue.json` stays unchanged.
6. Known violations are made in a disposable copy: `mkdir "$T/copy" && git ls-files -co --exclude-standard | tar -cf - -T - | tar -xf - -C "$T/copy" && ln -s "$PWD/node_modules" "$T/copy/node_modules"`. In the copy the gate runs as `bun run boundaries:check`, without `--base`. Remove the copy after each control.
7. During a section, run only the tests it names. The whole local gate runs once, in section 8.

## 0. Preconditions

- [ ] 0.1 Run `bun install --frozen-lockfile`. Confirm that `boundaries/recorded.txt` names exactly the five modules `core/brain/sessions`, `core/fs`, `core/integrity`, `core/paths` and `core/text`, that `src/core/brain/sessions/module.json` holds 34 `exceptions` entries, and that `docs/modules/` holds pages for `core/fs` and `core/brain/sessions` only.
- [ ] 0.2 Run `bun run boundaries:check -- --base origin/main` (expect `boundaries: ok`), `bun run boundaries:report -- --json` and `bun run boundaries:cycles -- --json`, and save the outputs under `$T/base/`. Run `python3 -I openspec/changes/archive/2026-12-13-module-catalogue/measure.py check docs/module-catalogue.json` and `doc` with both catalogue forms; both print `RESULT pass`. On any other result, stop and report.
- [ ] 0.3 Run `rg -n 'until|schema\)\.toBe|schema: [0-9]|\.modules\)\.toEqual' tests/scripts/boundaries-*.test.ts > "$T/base/pins.txt"`. Every hit that pins the report schema, the `modules` object or an `until` text lies in one of the six files of task 1.7; a hit elsewhere stops the run with the hit reported.

## 1. Tests first (design Decisions 1, 2, 4 and 7; spec `module-graduation`)

- [ ] 1.1 `tests/scripts/boundaries-levels.test.ts`: on synthetic trees built the way `tests/scripts/boundaries-modules-declarations.test.ts` builds them, a module meeting the five conditions of design Decision 1 is `graduated`; for each condition alone unmet it is `declared` and the unmet condition is named with its count. A recorded edge into an inner file from a test file, or from a file under `scripts/` that `package-files.txt` does not list, leaves it `graduated`; one from a top-level hook does not. A shim under the root, and a missing contract page, each leave it `declared`. A declaration with a defect of form is `invalid` and counted apart.
- [ ] 1.2 `tests/scripts/boundaries-modules-until.test.ts`: each of the five rows of design Decision 4 accepts its form and refuses the other four. A shim takes the form of its target for a target planned into the module, for a permitted owner, for a forbidden owner and for an unassigned target (the shim `core/loose/old.ts` of case 13b of `boundaries-modules-allow.test.ts`). A shim at a flat-root path that a group of another row matches is read through its target. A wrong owner is refused with a finding that names the declaration, the file and the expected form. An entry whose planned owner is declared without the file stays valid. An entry that M2 refuses (no source file, a file of a declared module) gets no form finding, and a declaration with a defect of form keeps exactly its own findings. With `--base`, a module that the base's `boundaries/recorded.txt` does not name gives an M1 finding for an entry naming a shim and for an entry in the form `the import is removed`; the same entries in a module the base names give none.
- [ ] 1.3 `tests/scripts/boundaries-measure-module.test.ts`: on a synthetic tree the module listing prints `file`, `planned`, `allow`, `exception` with owners and forms, each of the four markers by its definition in design Decision 7, `carried` lines for a C2 and an R4 entry, `incoming` with each of the four classes, the precedence of the classes (an importer that is both planned and reachable is `planned`; one that is both reachable and forbidden is `reachable`), an importer outside `src/` judged as composition, `door` lines, and `level` with `unmet <n> <count>` lines. A row whose root does not exist prints no `file` line and lists its planned files. The listing writes nothing.
- [ ] 1.4 `tests/scripts/boundaries-measure-load.test.ts`, and further files `tests/scripts/boundaries-measure-*.test.ts` if one passes 700 lines:
  1. `--save` then `--compare` on an unchanged tree prints `findings 0`; a swapped file at one load point with an unchanged count is a finding; a door of a declared module and a file of a declared kernel module are admitted, and an inner file of a declared module that is not kernel is not.
  2. A relocation with a validated shim gives `findings 0`; a relocation without a shim gives a finding without `--plan` and `findings 0` with the move plan.
  3. An accept file that lists exactly the added files gives exit 0; one that lacks a file, one with a surplus file and one with an unknown load point each give exit 1; an unsorted or duplicated list gives exit 2.
  4. A new dynamic import target prints a `route` line with its count, and so does an existing load point that gains a dynamic importer; a type-only edge adds no file.
  5. `--save --base <ref>` in a temporary git repository measures the tree of the ref, not the working tree.
  6. Figures: one more declared module than `--declared` allows is a finding; an import from a lower planned module to a higher one that the higher one reaches back gives a finding naming the new proposal and the new cycle member; an added proposal that is not listed is a finding of the unlisted figure; an added proposal that is listed is a finding of the proposal figure; a new cycle member is found in each edge set separately; a catalogue change between the saved tree and the head is measured with the head catalogue for both.
- [ ] 1.5 Extend `tests/scripts/boundaries-report.test.ts` for `modules.levels`, `modules.graduated`, the `invalid` level and the higher schema number.
- [ ] 1.6 `tests/contract/module-pages.test.ts`: every page under `docs/modules/` has at most 80 lines, a title naming its module and `## State`; a page of a module of tier 1 or 2 has `## Promises` with three to seven numbered promises; `## Exceptions` lines, when present, read `- <rule id> <subject>: until <condition>` with the id of a Review rule; every declared module has a page. Each failure names the page or the module.
- [ ] 1.7 Update the existing tests: in `tests/scripts/boundaries-modules-allow.test.ts`, `boundaries-modules-shims.test.ts` and `boundaries-modules-declarations.test.ts`, give every `until` of a case that is not about a defect of form the M1 form its target takes, and leave the `until` texts of the defect cases as they are; raise the schema pins in `boundaries-modules-declarations.test.ts`, `boundaries-cycles-list.test.ts`, `boundaries-gate-policy.test.ts` and `boundaries-report.test.ts`, and widen the expected `modules` objects by `levels` and `graduated`. Every other assertion stays unchanged, the finding lists of the negative cases included.
- [ ] 1.8 Run the eleven files and see the new cases fail.

## 2. Checks (design Decisions 1, 2, 4 and 7)

- [ ] 2.1 Compute the level in a new file under `scripts/boundaries/` from the graph, the catalogue mapping of planned files, the baseline, the shims, `package-files.txt` and the contract page; add `modules.levels` and `modules.graduated` to the report and raise its schema number.
- [ ] 2.2 Check the `until` forms in the declaration rule (M1): the rows in order, the shim read through its validated target, the planned owner from `plannedModules`, the permitted direction from the layers of Y1 and the catalogue order; no form finding for an entry M2 refuses; the fields stay in use. With `--base`, apply the restriction of a declaring change from the module lines of the base's `boundaries/recorded.txt`.
- [ ] 2.3 Add the form `--measure` to `scripts/module-boundaries.ts` with `--module`, `--save` (with `--base`), `--compare` (with `--accept`, `--declared` and `--plan`) as design Decision 7 states, exit codes 0, 1 and 2, and the package script `boundaries:measure`. The base tree of `--save --base` is written with git, started with an argument list, into a directory under the system temporary directory, and removed afterwards.
- [ ] 2.4 Copy the catalogue aid unchanged to `scripts/catalogue/measure.py` and add the package script `boundaries:catalogue`, which runs its `check` on `docs/module-catalogue.json` and its `doc` on both forms and exits 1 when either fails.
- [ ] 2.5 Run the tests of section 1; all pass.

## 3. Declarations and pages (design Decisions 4 and 5)

- [ ] 3.1 Rewrite the 34 `until` texts of `src/core/brain/sessions/module.json` in the forms of design Decision 4, with the owner the catalogue plans for each file. Change nothing else in the file.
- [ ] 3.2 Write `docs/modules/core/integrity.md`, `docs/modules/core/paths.md` and `docs/modules/core/text.md` in the tier 0 shape: a title naming the module and `## State` stating what state the module owns, read from its source files. They have no exception to a Review rule, so no `## Exceptions` section.
- [ ] 3.3 Run `bun run boundaries:check -- --base origin/main` (expect `boundaries: ok`) and `bun run boundaries:measure -- --module core/brain/sessions`: `allow core/paths`, 34 `exception` lines equal to the declaration, no marker, `level declared` with `unmet` lines for conditions 1 to 3 only.

## 4. The conventions (design Decisions 1 to 5)

- [ ] 4.1 In `docs/module-conventions.md`:
  1. add G1 and G2 with the five conditions of design Decision 1, the `invalid` level and the vocabulary they use;
  2. add D6 with load points, load sets, succession, demand points and the three remedies for a heavy door;
  3. revise M1 with the table of `until` forms in its order, the meaning of "may import by layers and order", what a declaring change may carry, and the catalogue as the only source of the owner;
  4. revise the paragraph on exceptions (Review exceptions on the contract page with a Review rule id, every declared module with a page, R1 and D6 without exceptions) and the status table (the entries a unit carries into its declaration, by file or importing file);
  5. revise R1, R3 and R5 by design Decision 3, R1 with "in one pull request" for a file that depends on its location;
  6. add the precise reading of S1, the object-keyed case included;
  7. revise T1, T3 and T4 by design Decision 5;
  8. rewrite the last sentence of "Changing these conventions" to say this revision took place on 2026-12-14 and that later changes need a stated reason.
- [ ] 4.2 Confirm the document holds at most 400 lines and names no module of the product outside examples marked as illustrations.

## 5. The template, the project page and `CLAUDE.md` (design "The fixed template", Decisions 3 and 6)

- [ ] 5.1 Write `docs/module-graduation.md`: admission, the twelve steps with the decision each prescribes, the root rule and the order of claims, the forms of `until`, the classes of importers, the closed list of dispositions, the commands of design Decision 7 with the accept file, and the acceptance mechanics. Cite rules by id. Link it from `docs/README.md` beside the conventions.
- [ ] 5.2 In `openspec/project.md`, keep "Each change maps to one pull request" and add the exception of design Decision 6: the parts, an earlier part pushed without an archive, the archive sentence binding the last part, and the carried change of a part that would falsify an existing requirement.
- [ ] 5.3 In `CLAUDE.md`, rewrite only the relocation paragraph: `move` and `rewrite` may share a pull request, `remove` never shares one with `move`.

## 6. Verification rules (design Decision 8)

- [ ] 6.1 Revise rules 4, 5 and 12 of `docs/verification.md` and add rule 13 on the budget and rule 14 on landing, as design Decision 8 states; refer to `verification/pulse/` as the example of the per-invariant layout. Keep the other rules unchanged.

## 7. The catalogue page (design Decision 9)

- [ ] 7.1 In `docs/module-catalogue.md` replace the variable and the archive path by `bun run boundaries:catalogue` and `scripts/catalogue/measure.py`; add to hypothesis 17 the outcome of open question 3 of the sessions change with the date 2026-12-14; state in the status that the boundaries report gives the level of each declared module.
- [ ] 7.2 Run `bun run boundaries:catalogue`; both commands print `RESULT pass`.

## 8. Acceptance (design "Acceptance")

- [ ] 8.1 Run every row of the acceptance table of `design.md` with its known violation in a disposable copy, and record the outputs under `$T/head/`.
- [ ] 8.2 Run the local gate of `openspec/project.md`. Run `bun run catalog:check` and `bun run sync-plugin-mirrors:check`.
- [ ] 8.3 Confirm with `git status --short` that only the paths of rule 5 changed, and count the changed files against the estimate of `proposal.md`.
- [ ] 8.4 Archive the change with `openspec archive pilot-review --yes` and confirm that `openspec/specs/module-graduation/spec.md` exists and that the two modified specs read as the deltas state.
- [ ] 8.5 After CI, read the duration of each new test file on both platforms. A file above 5000 ms on a platform folds that run once with `.github/scripts/<platform>-timings.sh <run-id>` and commits the run file, as `CLAUDE.md` states.

## Follow-ups in the written changes

These are edits of the named changes on their own branches, made before each one is implemented. None of them is made here.

Every graduation change, and every other change below where the item applies:

1. Cite the steps of `docs/module-graduation.md` instead of the draft template of `sessions-module`, with the new step numbers.
2. Replace pasted programs by `bun run boundaries:measure` (`--module`, `--save --base`, `--compare` with `--accept`, `--declared` and `--plan`), and the catalogue aid, by variable or by archive path, by `bun run boundaries:catalogue`.
3. Write every `until` in the forms of rule M1, with the owner from the catalogue; a declaring part carries no shim and no `the import is removed` entry; a file whose intended owner differs from the catalogue's is moved or re-planned first.
4. Name declared as the level, list the unmet G2 conditions with their counts, and drop the local definition of graduated.
5. Record each exception to a Review rule under `## Exceptions` of the contract page with its end condition; carried C2, C3, L1, D2, Y2 and R4 entries stay in the baseline and are not written on the page.
6. Keep "Vaults do not affect each other" as the last promise when the door touches a vault or a store.
7. A tier 2 change aligns its verification part with rules 4, 5, 12, 13 and 14: faults of a declared module in a disposable copy, rederivation in CI, the names the adapter needs on the door, the warm sum recorded with the three escalations.
8. Every relocation part rewrites, in the same pull request, the `until` of every entry of another declaration whose form the move changes, and the rename of a row rewrites every `allow`, `intended` and `until` that names it.
9. Every part runs `--compare` against its merged base; growth at an existing load point, from the inner files of an allowed module that is not kernel included, goes into `openspec/changes/<change>/accepted-loads.json` with its reason.
10. Order claims and the declaration by template step 3.

Per change:

- `sessions-module` (active on `main`): replace the dispositions of `src/core/brain/recompile.ts` and `src/cli/brain/verbs/handoff.ts`, which wait for open question 3, by a cut that lowers the format names they need into a kernel file, or a demand point; require the `SessionTurn` cut for `src/core/brain/handoff.ts`, which is planned into the domain module `core/delivery`, may not import a host module and whose type-only edge `boundaries/cycle-cuts.jsonl` lists; state the files `src/mcp/index.ts` gains when `src/mcp/brain/feedback-tool.ts` moves as an accept file with the measured paths; restate the disposition of `hooks/backlog-nudge.ts` as an accepted load with its exact files; name the claim part with its own acceptance and its own section of `tasks.md`, and before archiving in it, update the delta, whose 16 source files and 34 exceptions describe the tree before the claim.
- `link-graph-module`: replace "counts as declared until all M2 exceptions, incoming records and the shim are gone" by G2; replace its figures predicate by `--compare --declared 0` for the move part and `--declared 1` for the declaration.
- `policy-module`: replace its three-condition graduation by G2; its load test may stay beside `--compare`.
- `notes-module`: cite the revised R1 for the move of `templates.ts` without a shim; record `REBUILT_PAGES` (S1) and, if taken, the T2 fallback on the page; plan step two for the importers left on shims, in a later part if needed; its ceiling of 75 files per route may stay with its stop, but growth from forced moves is an accepted load (D6), not a reason to stop the declaration, and its evidence table drops the statement that only claims holds forced moves to the load rule; the entry for a file moved later takes its target's form instead of the removal of the shim; no form from the store remainder inventory; growth from the inner files of the store engine door goes into the accept file.
- `portability-module`: take every owner from the catalogue for the M1 forms, not from the store remainder inventory; keep the joint move with the link graph; growth from the inner files of the policy and store engine doors goes into the accept file.
- `secret-custody-module`: map its headings to the new step numbers; record the S1 and S2 exception on the page and leave the carried C2 entry to the baseline; turn its accepted additions per demand point into an accept file; item 7.
- `claims-module`: replace "the declaration stops" and the condition "the import moves to the core/claims door without adding a file to a load point" by an accepted load under D6; rewrite its own shim imports to their targets before the declaration (step 6); record the three memos (S1) on the page.
- `rule-lifecycle-module`: its pinned ceiling of about 600 files per route may stay as its own, with the note that any growth of a reached module breaks it; leave the carried L1 entry to the baseline; rewrite the policy shim imports to their targets before the declaration (step 6); item 7.
- `store-migration-module`: drop its R3 exception and the fallback split of Part 3, which R3 now permits; replace its count-only load listing by the set comparison; size every part at 90 files or fewer; count the trace rederivation in the warm sum, against the job timeout in force (30 minutes), and rederive in CI as rule 5 requires, not only in the normal suite; item 7.
- `dream-module`: plan step two for the importers it leaves on shims, since G2 needs the shims gone; leave the three carried L1 entries to the baseline; item 7.
- `decision-model-module`: record the four memos (S1) on the page and leave the carried L1 entries to the baseline; its graduation gains conditions 1, 4 and 5.
- `search-module`: list the growth at the 56 load points as an accept file with exact files per point; cut the 14 `later` targets before the declaration and carry none; record the five memos and the writer registry on the page and leave the fourteen carried C2 entries to the baseline; cite the revised R3 for the shim at `src/core/search/index.ts`.
- `topics-module`: record the ambient caller reach of `store/caller-reach.ts` as a C1 exception on the page, or state why the reach is no identity; map its step list to the new numbers.
- `host-group-module`: its door-only rule may stay, being stricter than D6; give maintenance and history the two-vault promise as T4 now requires; its load test may stay beside `--compare`; the rename of `core/machine` to `core/runtime` rewrites every `allow`, `intended` and `until` that names it in the same pull request, the sessions entry of `core/runtime/host-facts.ts` included.
- `diagnostics-module`: replace its graduation state, which counts test edges, by G2; its admission program may use the `host` marker of the module listing; the three host-group shims it keeps under `doctor/` leave condition 4 unmet until they are removed, and its level says so.
- `search-cycle-cut`: replace its pasted program by `bun run boundaries:measure`.
- `store-door`: the rename of `core/store` to `core/store-engine` rewrites every `allow`, `intended` and `until` that names it in the same pull request, the sessions entries of `core/brain/sync-lockfile.ts` and `core/state/machine-state.ts` included; its own entries for `core/store/constants.ts` and `core/store/format-doc-text.ts` take the M1 form the catalogue gives, or the files move into the unit of the owner the remainder inventory names before the declaration; replace the archive path of the aid; item 7.
- `kernel-door-sweep`: replace its pasted programs and the aid path by the committed commands, and write its `until` texts in the M1 forms.
- `cut-remaining-cycles`: replace the aid path, the old `until` forms and its pasted programs by the committed commands and the M1 forms.
- `decouple-storage-and-diagnostics`: replace the aid path and its pasted program; its last part also archives `decouple-store-and-diagnostics`, once that change's task 4.5b and open gate boxes are closed, and `relocate-serving-and-migration`, whose sequence it completes.
- `pulse-board-module` (this item replaces the former line on the future declaration of `core/pulse`): map its steps to the new numbers; write its `until` texts in the M1 forms, the store remainder entries with the catalogue's owner; replace the archive path of the aid; the 13 shims it leaves in `src/core/pulse/` keep condition 4 unmet until removed, and its level says so; its tests are rewritten in step two, or the shims stay with that condition stated; move the replay adapter of `verification/pulse/` to the door in the declaring part (rules 5 and 14); item 7.
- `human-view-module` and `hygiene-module`: cite the fixed template instead of the draft, with the new step numbers, the committed commands and the M1 forms.
- `task-board-module` (being written): write it against the fixed template from the start; the pulse board takes the names it needs from its door.
