# Tasks

Read `openspec/project.md`, `docs/module-conventions.md`, `docs/module-graduation.md` and this folder. Sections 0 to 6 are part 1, sections 7 to 10 are part 2, which starts from the merged part 1.

## Rules

1. The base of part 1 is the main branch with the declared notes, link graph and portability modules. Stop if one is missing.
2. Keep evidence of a run under one temporary directory outside the checkout and remove it at the end. Never read or write real user state.
3. Write the failing test first. Keep every new file below 700 lines. Move no file and leave no shim.
4. A load above the measured base of a hook or a foreign route stops the slice until it is compensated. No pin is raised.
5. When a figure differs from the design, the measurement holds and the design is corrected in the same pull request.

## 0. Measurement on the merged base

- [ ] 0.1 Save `bun run boundaries:measure -- --module core/search` and run `bun run boundaries:measure -- --save <dir> --base origin/main`. Compare files, names, `inner`, `host`, `allow`, exceptions and importers with the table of the design. Confirm the two link graph edges and the origins group of portability.
- [ ] 0.2 Trace all hook entries with the default settings, with the prompt recall running a search, and with `search_rerank_kind` set to `decision-model`. These figures are the base of part 1.
- [ ] 0.3 Trace every command and tool of search. Find why `search query` and the bare search do not finish under the tracer, and obtain their figures. Trace each route of another module that loads a search file.
- [ ] 0.4 Write the capture of the ordered results and run it twice on the base; the outputs are equal. Capture outputs and exit codes of the owned routes.
- [ ] 0.5 Run the search, doctor, delivery, upkeep, migration and hook tests and record the counts.

## 1. Light door of the decision model (design Decision 3)

- [ ] 1.1 List the value importers of the door again. Pin the inventory, groups and closure of two files in its door test.
- [ ] 1.2 Write `open.ts` with its groups, reduce `index.ts` to the opener and types, and convert the importers at their demand points. Pass the members to synchronous helpers.
- [ ] 1.3 Teach `tests/helpers/opener-forms.ts` the opener. Run the decision model tests and the traces of 0.2.

## 2. Facts and read groups (design Decisions 2, 3 and 5)

- [ ] 2.1 Point the names of Decision 2 items 1 and 2 at the kernel doors, make the platform directories of `brain-store/location.ts` required, and apply items 3, 4, 6, 7, 8 and 9.
- [ ] 2.2 Add the read groups of rules, claims, policy and the link graph, with their door tests. Measure the files each adds at every hook, and split `recordReads` if the pack stamp gains a file.
- [ ] 2.3 Move the trust gate mode vocabulary into `trust-gate-mode.ts` and remove the five members and the type from the rules door.
- [ ] 2.4 Remove the re-exports of `search-config.ts` and point every importer, tests included, at the declaring file.
- [ ] 2.5 Add `MissingOperationError` and `requireOperationFacts` to the paths door. The messages of the existing helper are unchanged.

## 3. Refusals (design Decision 5)

- [ ] 3.1 List every catch around a call that will take a port, inside search and outside. Give each one row: the answer it gives today, how a missing operation surfaces, what stays absorbed.
- [ ] 3.2 Write the two cases per row as failing tests before the port of that row.

## 4. Ports P1 to P4 (design Decision 4)

- [ ] 4.1 P1 on `resolveSearchConfig`, carried by the resolved configuration, with the check at its entry, the composers, the custody forwarders and the predicate for the rerank kind.
- [ ] 4.2 Pass P1 from every caller: commands, tools, hooks, doctor context, runtime notices, session lifecycle, store status, ownership measure, the duplicate detectors, onboarding, schema lint and the reindex child. The search fixture helper supplies it to the tests.
- [ ] 4.3 P2 on `walkVault`, P3 on the two queries, P4 on the pack stamp, each with its callers.

## 5. Ports P5 and P6 and the single demand points (design Decision 4)

- [ ] 5.1 P5 composed in `pipeline/request.ts`, checked before the index opens, with narrow parameters for the synchronous stages.
- [ ] 5.2 P6 in `indexVault`, `reindexVault` and `indexRootCoverage`, checked before the write lock.
- [ ] 5.3 `Store.open`, `applyDecisionModelRerank`, `loadBeliefSemanticRelevance`, `planRead` and `buildRetrievalPlan`.

## 6. Acceptance of part 1

- [ ] 6.1 The measurement prints no `inner`, `shim`, `host` or `later` line for search; `bun run boundaries:check -- --base origin/main` passes with a baseline that only lost entries.
- [ ] 6.2 Repeat the traces of 0.2 and 0.3 and state base, head and time per entry. Lower the pins that gained slack.
- [ ] 6.3 The capture is byte-identical and both controls behave as specified. The tests of 0.5 pass with the recorded counts and the added cases.
- [ ] 6.4 Run type check, lint, `fmt:check`, `check:paths:strict`, contract and architecture tests, the route tests, the census tests, the surface snapshots, `catalog:check`, the plugin mirror check, the pack manifest and the bundle check.
- [ ] 6.5 Correct figures and counts in this folder and run `openspec validate search-door --strict`.

## 7. The door and its consumers (design Decisions 6, 7 and 8)

- [ ] 7.1 Repeat 0.1 to 0.4 on the merged part 1. These figures are the base of part 2.
- [ ] 7.2 Write the door test first, then `vocabulary.ts`, `open.ts` and `index.ts`. The closure has 8 files.
- [ ] 7.3 Convert the consumers group by group: commands, tools, hooks, other modules. After each group trace every entry that reaches it. Compensate, split the group, or keep the edge and record its reason; correct the group table and the conditional rows of Decision 8.
- [ ] 7.4 Teach the opener recogniser `openSearch`; both censuses keep their populations.

## 8. Declaration (design Decision 9)

- [ ] 8.1 Write `module.json` from the printed lines, both catalogue rows and the changed exceptions of other declared modules.
- [ ] 8.2 Run `bun run boundaries:update -- --base origin/main` and compare the recorded shipped edges with the list of the door test.

## 9. Contract and tests (design Decision 10)

- [ ] 9.1 Add both route tests with a pinned figure for each owned route. State a figure above its base, at most four files.
- [ ] 9.2 Read every module-level binding again and write `docs/modules/core/search.md` with its state, promises and exceptions.
- [ ] 9.3 Write the six promise tests and record one disabled-behaviour run for each promise and guard.

## 10. Acceptance of part 2

- [ ] 10.1 The gate reports no finding and the level is declared. Repeat 6.2, 6.3 and 6.4.
- [ ] 10.2 Regenerate the module catalogue page, pack manifest, feature catalog and plugin mirrors by their commands.
- [ ] 10.3 Correct this folder, validate it, and archive the change once the changes that add the modified capabilities are archived.
