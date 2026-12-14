# Tasks for the pilot review

Read `openspec/project.md`, `docs/module-conventions.md`, `docs/module-catalogue.md` and `docs/verification.md`, then this change folder: `proposal.md`, `design.md` and the three spec deltas. Work in order, one section at a time. Before each section, read the design decision it names. Tick each box as soon as its work is done, so that an interrupted run resumes at the first open box. Partial edits from an earlier attempt may already be in the tree: review them, keep what is right and finish the rest. Change nothing this list does not ask for. If the brief and the code disagree, stop at that task and report the exact difference.

For every behaviour: write the failing test first, run it and see it fail, then write the code.

## Environment and rules

1. Work only in this checkout. The base is `origin/main` with the changes `pulse-verification-pilot` (archived) and `relocate-serving-and-migration` merged.
2. Run `export T="$(mktemp -d)"` once and keep every saved output and disposable copy under it, never in the checkout. Remove it at the end.
3. Never read or write real user state. Tests take temporary directories from `tempDirs()` in `tests/helpers/temp-dir.ts`.
4. English only. No exclamation marks. Write "Open Second Brain" in full. Keep every new source or test file below 700 lines.
5. Only these paths change: `docs/module-conventions.md`, `docs/module-graduation.md` (new), `docs/verification.md`, `docs/module-catalogue.md`, `docs/module-catalogue.json` (only if a row changes), `docs/README.md`, `openspec/project.md`, `src/core/brain/sessions/module.json` (the `until` texts only), `scripts/module-boundaries.ts`, new files under `scripts/boundaries/`, the report and declaration files under `scripts/boundaries/` that the levels and the `until` check need, `scripts/catalogue/measure.py` (new), `package.json` (two scripts), the new and updated tests named below, this change folder, its archive and `openspec/specs/`.
6. Known violations are made in a disposable copy: `mkdir "$T/copy" && git ls-files -co --exclude-standard | tar -cf - -T - | tar -xf - -C "$T/copy" && ln -s "$PWD/node_modules" "$T/copy/node_modules"`. In the copy the gate runs as `bun run boundaries:check`, without `--base`. Remove the copy after each control.
7. During a section, run only the tests it names. The whole local gate runs once, in section 8.

## 0. Preconditions

- [ ] 0.1 Run `bun install --frozen-lockfile`. Confirm that `boundaries/recorded.txt` names exactly the five modules `core/brain/sessions`, `core/fs`, `core/integrity`, `core/paths` and `core/text`, and that `src/core/brain/sessions/module.json` holds 34 `exceptions` entries.
- [ ] 0.2 Run `bun run boundaries:check -- --base origin/main` (expect `boundaries: ok`), `bun run boundaries:report -- --json` and `bun run boundaries:cycles -- --json`, and save the outputs under `$T/base/`. Run `python3 -I openspec/changes/archive/2026-12-13-module-catalogue/measure.py check docs/module-catalogue.json` and `doc` with both catalogue forms; both print `RESULT pass`. On any other result, stop and report.

## 1. Tests first (design Decisions 1, 4 and 7; spec `module-graduation`)

- [ ] 1.1 `tests/scripts/boundaries-levels.test.ts`: on synthetic trees built the way `tests/scripts/boundaries-modules-declarations.test.ts` builds them, a module meeting the five conditions is `graduated`; for each condition alone unmet it is `declared` and the unmet condition is named; a recorded edge from a test file leaves it `graduated`, and one from a top-level hook does not.
- [ ] 1.2 `tests/scripts/boundaries-modules-until.test.ts`: each of the five target kinds of design Decision 4 accepts its form and refuses the other four; a wrong owner is refused with a finding that names the declaration, the file and the expected form; an entry whose planned owner is declared without the file stays valid.
- [ ] 1.3 `tests/scripts/boundaries-measure-module.test.ts`: on a synthetic tree the module listing prints `file`, `planned`, `allow`, `exception` with owners, each of the four markers, `incoming` with each of the four classes, `door` lines, and `level` with `unmet` lines; it writes nothing.
- [ ] 1.4 `tests/scripts/boundaries-measure-load.test.ts`: `--save` then `--compare` on an unchanged tree prints `findings 0`; a swapped file at one load point with an unchanged count is a finding; a door of a declared module and a file of a declared kernel module are admitted; an accept file that lists exactly the added files gives exit 0 and one that lacks a file gives exit 1; a new dynamic import target prints a `route` line; one more declared module than `--declared` allows is a finding.
- [ ] 1.5 Extend `tests/scripts/boundaries-report.test.ts` for `modules.levels`, `modules.graduated` and the higher schema number.
- [ ] 1.6 `tests/contract/module-pages.test.ts`: every page under `docs/modules/` has at most 80 lines, a title naming its module, `## State`, `## Promises` with three to seven numbered promises, and well-formed `## Exceptions` lines when present; every declared module of tier 1 or 2 has a page.
- [ ] 1.7 Run the six files and see the new cases fail.

## 2. Checks (design Decisions 1, 4 and 7)

- [ ] 2.1 Compute the level in a new file under `scripts/boundaries/` from the graph, the catalogue mapping of planned files, the baseline, the shims and the contract page; add `modules.levels` and `modules.graduated` to the report and raise its schema number.
- [ ] 2.2 Check the `until` forms in the declaration rule (M1), with the planned owner from the catalogue mapping and the permitted direction from the layers and the catalogue order.
- [ ] 2.3 Add the form `--measure` to `scripts/module-boundaries.ts` with `--module`, `--save` and `--compare` as design Decision 7 states, exit codes 0, 1 and 2 for usage, and the package script `boundaries:measure`.
- [ ] 2.4 Copy the catalogue aid unchanged to `scripts/catalogue/measure.py` and add the package script `catalogue:check`, which runs its `check` on `docs/module-catalogue.json` and its `doc` on both forms.
- [ ] 2.5 Run the tests of section 1; all pass.

## 3. The sessions declaration (design Decision 4)

- [ ] 3.1 Rewrite the 34 `until` texts of `src/core/brain/sessions/module.json` in the forms of design Decision 4, with the owner the catalogue plans for each file. Change nothing else in the file.
- [ ] 3.2 Run `bun run boundaries:check -- --base origin/main` (expect `boundaries: ok`) and `bun run boundaries:measure -- --module core/brain/sessions`: `allow core/paths`, 34 `exception` lines equal to the declaration, no marker, `level declared`.

## 4. The conventions (design Decisions 1 to 5)

- [ ] 4.1 In `docs/module-conventions.md` add G1 and G2 and the vocabulary they use; add D6 with the load point and the three remedies for a heavy door; revise M1 with the table of `until` forms; revise the paragraph on exceptions (Review exceptions on the contract page, R1 and D6 without exceptions) and the status table (breaches a unit carries into its declaration); revise R1, R3 and R5 by design Decision 3; add the precise reading of S1; revise T3 and T4 by design Decision 5; rewrite the last sentence of "Changing these conventions" to say this revision took place on 2026-12-14 and that later changes need a stated reason.
- [ ] 4.2 Confirm the document holds at most 400 lines and names no module of the product outside examples marked as illustrations.

## 5. The graduation template (design "The fixed template")

- [ ] 5.1 Write `docs/module-graduation.md`: admission, the twelve steps with the decision each prescribes, the forms of `until`, the closed list of dispositions, the commands of design Decision 7 and the acceptance mechanics. Cite rules by id. Link it from `docs/README.md` beside the conventions.
- [ ] 5.2 In `openspec/project.md`, keep "Each change maps to one pull request" and add the exception of design Decision 6.

## 6. Verification rules (design Decision 8)

- [ ] 6.1 Revise rules 4, 5 and 12 of `docs/verification.md` and add rule 13 on the budget, as design Decision 8 states; refer to `verification/pulse/` as the example of the per-invariant layout. Keep the other rules unchanged.

## 7. The catalogue (design Decision 9)

- [ ] 7.1 In `docs/module-catalogue.md` replace the variable and the archive path by `bun run catalogue:check` and `scripts/catalogue/measure.py`; add to hypothesis 17 the outcome of open question 3 of the sessions change with the date 2026-12-14; state in the status that the boundaries report gives the level of each declared module.
- [ ] 7.2 Run `bun run catalogue:check`; both commands print `RESULT pass`.

## 8. Acceptance (design "Acceptance")

- [ ] 8.1 Run every row of the acceptance table of `design.md` with its known violation in a disposable copy, and record the outputs under `$T/head/`.
- [ ] 8.2 Run the local gate of `openspec/project.md`. Run `bun run catalog:check` and `bun run sync-plugin-mirrors:check`.
- [ ] 8.3 Confirm with `git status --short` that only the paths of rule 5 changed.
- [ ] 8.4 Archive the change with `openspec archive pilot-review --yes` and confirm that `openspec/specs/module-graduation/spec.md` exists and that the two modified specs read as the deltas state.

## Follow-ups in the written graduation changes

These are edits of the named changes on their own branches, made before each one is implemented. None of them is made here.

Every change of the fourteen, besides its own list:

1. Cite the steps of `docs/module-graduation.md` instead of the draft template of `sessions-module`, with the new step numbers.
2. Replace pasted programs by `bun run boundaries:measure` (`--module`, `--save`, `--compare`, `--accept`), and the catalogue aid by `bun run catalogue:check`.
3. Write every `until` in the forms of rule M1.
4. Name declared as the level, list the unmet G2 conditions with their counts, and drop the local definition of graduated.
5. Record each exception to a Review rule, and each carried C2, C3, L1 or D2 entry, under `## Exceptions` of the contract page with its end condition.
6. Keep "Vaults do not affect each other" as the last promise when the door touches a vault or a store.

Per change:

- `sessions-module` (active on `main`): replace the dispositions of `src/core/brain/recompile.ts`, `src/core/brain/handoff.ts` and `src/cli/brain/verbs/handoff.ts`, which wait for open question 3, by a cut that lowers the format names they need into a kernel file, or a demand point; state the 4 files at the MCP entry as an accepted load when `src/mcp/brain/feedback-tool.ts` moves; archive in its claim part.
- `link-graph-module`: replace "counts as declared until all M2 exceptions, incoming records and the shim are gone" by G2; replace its figures predicate by `--compare --declared 1`.
- `policy-module`: replace its three-condition graduation by G2; its load test may stay beside `--compare`.
- `notes-module`: cite the revised R1 for the move of `templates.ts` without a shim; record `REBUILT_PAGES` (S1) and, if taken, the T2 fallback on the page; plan step two for the importers left on shims, in a later part if needed; its ceiling of 75 files per route may stay with its stop.
- `portability-module`: take each owner from the catalogue for the M1 forms; keep the joint move with the link graph.
- `secret-custody-module`: map its headings to the new step numbers; record the S1 and S2 exception and the carried C2 entry on the page; turn its accepted additions per demand point into an accept file.
- `claims-module`: replace "the declaration stops" and the condition "the import moves to the core/claims door without adding a file to a load point" by an accepted load under D6 and the shim form of M1; record the three memos (S1) on the page.
- `rule-lifecycle-module`: its pinned ceiling of about 600 files per route may stay as its own, with the note that any growth of a reached module breaks it; record the carried L1 entry; write the policy shim entries in the shim form.
- `store-migration-module`: drop its R3 exception and the fallback split of Part 3, which R3 now permits; replace its count-only load listing by the set comparison.
- `dream-module`: plan step two for the importers it leaves on shims, since G2 needs the shims gone; record the three carried L1 entries with their end condition.
- `decision-model-module`: record the four memos (S1) and the carried L1 entries on the page; its graduation gains conditions 1, 4 and 5.
- `search-module`: list the growth at the 56 load points as an accept file with exact files per point; record the fourteen carried C2 entries, the five memos and the writer registry on the page; cite the revised R3 for the shim at `src/core/search/index.ts`.
- `topics-module`: record the ambient caller reach of `store/caller-reach.ts` as a C1 exception on the page, or state why the reach is no identity; map its step list to the new numbers.
- `host-group-module`: its door-only rule may stay, being stricter than D6; give maintenance and history the two-vault promise as T4 now requires; its load test may stay beside `--compare`.
- `diagnostics-module`: replace its graduation state, which counts test edges, by G2; its admission program may use the `host` marker of the module listing.
- The future declaration of `core/pulse`: switch the replay adapter of `verification/pulse/` to the door (rule 5); the archived pilot needs no edit.
