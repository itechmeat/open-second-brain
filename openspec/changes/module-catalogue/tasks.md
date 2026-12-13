# Tasks: module catalogue

Work in order, one section at a time. Before a section, read its part of
`design.md` and the spec requirement it names. Tick each box (`- [x]`) as
soon as it is done, so an interrupted run can resume from the first open
box. Partial edits from an earlier attempt may already be in the tree:
review them, keep what is right, finish the rest.

This change writes documentation and one data file. There is no behaviour
to test first; the checks of sections 6 and 8 stand in for tests.

## Environment and rules

1. Everything needed is in this change's `proposal.md`, `brainstorm.md`, `design.md`, the spec delta, `measure.py` and `starting-catalogue.json`, and in `docs/module-conventions.md`.
2. The deliverables are four files: `docs/module-catalogue.md` (new), `docs/module-catalogue.json` (new), `docs/README.md`, `docs/module-conventions.md`. Beside them only bookkeeping of this change under `openspec/` changes: the boxes of this file, and in section 10 the archive. No file under `src/`, `tests/`, `scripts/`, `.github/`, `hooks/`, `plugins/` or `skills/` changes, and neither does `package.json`, `CHANGELOG.md`, `CLAUDE.md` or any manifest. No `module.json` is created. `measure.py` is not edited; a defect found in it is reported in the summary.
3. English only, no exclamation marks, the product name written "Open Second Brain" in full, no commit hashes. No version bump and no changelog entry (design Decision 11). The deliverables name no person, no host name and no detail of anyone's own machine; `core/machine` and the word "machine" for the user's computer are ordinary vocabulary.
4. Set up the shell once, from the repository root:

   ```sh
   export O2B_CATALOGUE_AID="$PWD/openspec/changes/module-catalogue/measure.py"
   WORK="$(mktemp -d)"
   ```

   Below, `AID` stands for `python3 -I "$O2B_CATALOGUE_AID"` and `C` for `docs/module-catalogue.json`. The aid needs Python 3.10 or later. Every scratch file goes into `$WORK`, never into the checkout; section 7 removes that directory and nothing else.
5. The aid is an approximate scan. Its numbers are estimates of import occurrences and of named syntactic indicators; the document calls them estimates wherever it gives one. Nothing is accepted or refused because a number equals or differs from the import edges that the conventions define.
6. The starting list is to be verified, not copied on trust and not replaced by a new invention. A change of the list or of the order follows design Decision 4, method item 5: the conventions first, coherent ownership second, the count of imports against the plan only between alternatives that meet both. Every change is written into the summary with its reason, also one that raises the count.
7. The numbers in `design.md` were taken on an earlier tree. Where a number taken again differs, the document carries the new one, and the difference is named in the summary.
8. Flat roots: the single-file patterns already in the starting list are allowed as named anchors of a subject. The rule against single files governs additions only (design Decision 4, method item 7). The catalogue plans no module for a flat-root file that no pattern claims.

## 0. Preconditions

- [x] 0.1 Read `CLAUDE.md`, `openspec/project.md`, `docs/module-conventions.md`, then this change's `proposal.md`, `brainstorm.md`, the spec delta and `design.md`.
- [x] 0.2 Confirm that `docs/module-conventions.md` exists; if not, stop and report. If `docs/module-catalogue.md` or `docs/module-catalogue.json` exists, it is partial work on this change: read it and continue from it.
- [x] 0.3 Check design "Context" item 1 against `docs/module-conventions.md`: the definition of a unit and a module, the fields of `module.json`, what `allow` and `exceptions` hold, the layer table, the context and state rules, the tier definitions, the host kinds, the authority sentence. Note any difference for the summary; where the conventions differ from the design, the conventions win.
- [x] 0.4 Check design "Context" items 3 to 7 against the tree (`git tag -l v2.6.4` prints the tag).
- [x] 0.5 Baseline: `bun test tests/docs tests/scripts/ci-scope.test.ts --timeout 30000` passes with no failure. If it does not, stop and report.
- [x] 0.6 `find src -name module.json` prints nothing.

## 1. The data file (spec: "One row per planned module", "Dependencies of declared and undeclared rows", "Intended dependencies", "Hypotheses are marked and argued", "Every unit has exactly one planned module", "Flat roots are covered by named groups only", "The dependency plan is acyclic by its form")

- [x] 1.1 If `docs/module-catalogue.json` does not exist, copy `openspec/changes/module-catalogue/starting-catalogue.json` to it. If it exists, keep it.
- [x] 1.2 Run `AID check C` and keep the output in `$WORK`. Resolve every `PROBLEM` line by design Decision 4, method items 2 and 4.
- [x] 1.3 For every row that `check` counts as a hypothesis (its first line gives their number; the starting list has 24), run the test that its item of the evidence list of Decision 4 gives, with `AID paths`, `AID edges`, `AID into` and by reading the files the item names, and apply the consequence the item states for the outcome found. Write down for each row the numbers, the outcome and what was changed. Set `hypothesis` to `false` only for a row that the evidence settles.
- [x] 1.4 Apply the changes of 1.3 to the data file under method item 5. When a required split would put more than 38 modules below composition, do not make it, and name the rule that stands in the way in the summary.
- [x] 1.5 Review the patterns by method item 7: remove or narrow a pattern that claims files of another subject; add a pattern only under the rule for additions.
- [x] 1.6 Review every `intended` list: for `core/pages` and `core/serving` against what items 23 and 24 of the evidence list say they receive and import; for `cli` and `mcp` against who will import those two modules.
- [x] 1.7 Regenerate the dependency lists: `AID fill C > "$WORK/filled.json"`, replace the data file with it, and format it with `bun x oxfmt --write docs/module-catalogue.json`.
- [x] 1.8 Run `AID check C` again until it prints `RESULT pass`. Keep the final output in `$WORK`.

## 2. The measurements

- [x] 2.1 Touches: run the `git log` command of design Decision 8 item 1 exactly as written, into `"$WORK/touches"`.
- [x] 2.2 Tables: `AID render C "$WORK/touches" > "$WORK/render.md"`. Its blocks are the module table, the mutual pairs, the pairs against the plan in both directions (or a note that there is none), the process use and the ranking; its last line gives the rank of the 80 percent line and the number of touches.
- [x] 2.3 The four named pairs: `AID edges C core/pulse core/view`, `AID edges C core/board core/view`, `AID edges C core/topics core/view`, `AID edges C core/decision-model core/search`. Keep the counts by kind and the files on the side that goes against the plan. For the entry units: `AID edges C cli mcp`, `AID edges C openclaw mcp` and `AID into C mcp`.
- [x] 2.4 Context: the three `AID uses` commands of design Decision 7 item 7.
- [x] 2.5 From the final `check` output: the flat-root line, the line of one-way imports by target, the two totals, and the number of edges left out because an end is in no module.

## 3. The document (spec: every requirement)

- [x] 3.1 Create `docs/module-catalogue.md` with the eleven sections of design Decision 2, in that order, each a second-level heading with exactly the name given there.
- [x] 3.2 "Status" and "How to read a row", with the sentences on estimates, on the aid and its variable (design Decision 1 item 6), and on the data file as the only record of the patterns, with a link to it.
- [x] 3.3 "Modules": the first block of `render.md`, unchanged, and no other table in this section.
- [x] 3.4 "Hypotheses": one numbered item per row marked in the data file, in the order of the table, each with its four parts: what is joined, split or placed; the evidence; the test; the consequence, with the outcome of task 1.3. For `core/pages` and `core/serving`: what each receives, what stays where it is, and which modules will import it.
- [x] 3.5 "Directions": the four pairs with the counts of task 2.3 by kind, the direction, the reason and what becomes of the imports against it (design Decision 5), including where the shared HTTP helpers go and under which condition; the entry units with the count of each importer; the mutual pairs block of `render.md`, unchanged; the block of pairs against the plan in both directions, or one sentence that there is none; the paragraph on one-way imports; what the totals leave out, with the number of task 2.5; the closing sentence on acyclicity.
- [x] 3.6 "Context and host effects": the prescription of design Decision 7 items 2 to 6, without weakening it, and the three numbers of task 2.4.
- [x] 3.7 "Tiers": the criterion; as the first table of the section, the tier 2 modules with the test each meets; the candidates assessed and not made tier 2, each with its reason, the open one with its test and consequence; tier 0 (design Decision 6).
- [x] 3.8 "Host and portable": the rule, the host modules, the process use block of `render.md`, unchanged, the sentence that these are named indicators found as text, and the number of portable modules with none.
- [x] 3.9 "Where change happens": the two commands, the two snapshots, the ranking block of `render.md`, unchanged, one sentence that states the rank under which the 80 percent line falls, and the priority rule of design Decision 8 item 7 in its terms.
- [x] 3.10 "Flat roots" and "Changing the catalogue".

## 4. Links (spec: "One tracked catalogue in two forms")

- [ ] 4.1 `docs/README.md`: the line of design Decision 1 item 3, directly after the "Module conventions" line.
- [ ] 4.2 `docs/module-conventions.md`: the two links of design Decision 1 item 4. No other character changes.

## 5. Docs

- [ ] 5.1 No `CHANGELOG.md` entry and no change to `docs/catalog/` (no verb, tool, hook, skill or setting is added).

## 6. Self-check (design Decision 9)

Decided by a command:

- [ ] 6.1 `AID check C` prints `RESULT pass`.
- [ ] 6.2 `AID doc C docs/module-catalogue.md` prints `RESULT pass`.
- [ ] 6.3 `grep -c '^## ' docs/module-catalogue.md` prints 11 and the headings are those of Decision 2 in order; `wc -l docs/module-catalogue.md` gives at most 500; `grep -c "$(printf '\\041')" docs/module-catalogue.md` (the octal code stands for the exclamation mark) and `grep -c 'openspec/' docs/module-catalogue.md` each print 0.
- [ ] 6.4 `git diff --stat -- docs/module-conventions.md` shows two changed lines; `git diff -- docs/module-conventions.md docs/README.md` shows only the edits of section 4.

Decided by regeneration:

- [ ] 6.5 `AID render C "$WORK/touches" > "$WORK/render-again.md"`, then `grep -v -x -F -f docs/module-catalogue.md "$WORK/render-again.md" | grep -c '^|'` prints 0.
- [ ] 6.6 Compare by reading, one number beside one printed line: the rank of the 80 percent line and the number of touches with the last line of the `render` output; the three numbers of "Context and host effects" with task 2.4; the flat-root numbers, the two totals, the sums of one-way imports and the number of edges left out with task 2.5.

Needing judgement; write into the summary how each was assessed:

- [ ] 6.7 Each hypothesis item gives evidence that was measured, a test that was run and the consequence the outcome required.
- [ ] 6.8 Each change of the starting list follows the criteria of method item 5 and has a reason.
- [ ] 6.9 The prose states the prescription of Decision 7, the criterion of Decision 6 and the priority rule of Decision 8 without weakening them.
- [ ] 6.10 Each scenario of the spec delta can be answered from the two files alone.
- [ ] 6.11 The deliverables name no person, no host name, no detail of anyone's own machine, and nothing about how work is organised.

## 7. Clean up

- [ ] 7.1 `rm -rf "$WORK"`. Nothing else is removed.

## 8. The gate

- [ ] 8.1 `bun test tests/docs tests/scripts/ci-scope.test.ts --timeout 30000` passes with no failure, the same selection as in 0.5 (`table-columns` covers the new document). The full suite is not required: no file a test executes changes.
- [ ] 8.2 `bun run fmt:check`, `bun run link-ratchet:check`, `bun run catalog:check`, `bun run check:paths`, `bun run sync-plugin-mirrors:check`, `bun run scripts/sync-version.ts --check`, each on its own. Do not run `bun run fmt`, which rewrites files outside this change.
- [ ] 8.3 `git status --short` lists the four deliverables and, beside them, only paths under `openspec/changes/module-catalogue/`. `find src -name module.json` prints nothing. `git diff --stat -- package.json` is empty.
- [ ] 8.4 Every relative link added in the three Markdown files resolves to an existing file.

## 9. Report

- [ ] 9.1 Write a summary: the four deliverables and their line counts; the final module count; every change of the starting list or order with its reason and the total of imports against the plan before and after; any required change that the ceiling of 38 prevented; the outcome of each hypothesis; the tier 2 list; the rank of the 80 percent line; the three numbers of task 2.4; every number that differs from `design.md`; every fact of "Context" that did not match the tree; any defect found in `measure.py`; the result of each item of sections 6 and 8, with the assessment of 6.7 to 6.11.

## 10. Archive

- [ ] 10.1 After sections 6 and 8 pass, archive the change as `openspec/project.md` describes, inside the same pull request. From then on `git status --short` lists, beside the four deliverables, only paths under `openspec/changes/archive/` and `openspec/specs/module-catalogue/`. The aid then lies in the archive; the document does not name its path, so nothing in the deliverables changes.
