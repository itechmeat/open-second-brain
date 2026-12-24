# Tasks

Read `openspec/project.md`, `docs/module-conventions.md`, `docs/module-graduation.md` and this folder. Sections 0 to 6 are part 1, sections 7 to 10 are part 2, which starts from the merged part 1.

## Rules

1. The base is the tree with the declared notes, link graph and portability modules, before part 1. It is the base of both parts. Stop if a declaration is missing.
2. Keep evidence of a run under one temporary directory outside the checkout and remove it at the end. Never read or write real user state.
3. Write the failing test first. Keep every new file below 700 lines, the opener excepted, which holds one type and one method per group. Move no file and leave no shim.
4. Compare loads as sets. The evidence of each slice lists for each traced point the files that left and the files that arrived. A file that Decision 7 does not name for the point, or a total above the base at a hook or a foreign route, stops the slice until it is compensated. No pin is raised.
5. When a figure differs from the design, the measurement holds and the design is corrected in the same pull request.
6. No new `require`, `createRequire` or other alternate loading form under `src`.

## Order of the slices of part 1

The follow-up of the notes module is open while part 1 starts. These slices share no file with it and can start first, in this order where one needs another:

| Slice | Files it touches | Needs |
| --- | --- | --- |
| 1 | the decision model door, its opener, its importers and door tests | nothing |
| 2.2 | the openers of rules, claims, policy and the link graph, and their door tests | nothing |
| 2.3 | the trust gate file, the rules door and opener, six search files and their tests | 2.2, because both edit the rules opener |
| 2.4 | `search-config.ts`, 2 files of search, 17 shipped importers, the test importers | 2.3, because both edit `search-config.ts` |
| 2.5 | the paths door and `platform-dirs.ts` | nothing |
| 2.6 | `src/cli/search.ts` and four tool files | nothing |
| 2.1 | search files, the callers of `brain-store/location.ts`, the importers of the audit vocabulary | 2.5; one shared test, `tests/core/lanes/lane-modules.test.ts`, is edited last if its import has to change |
| 3 | the catch list and its failing tests, for the rows of P2, P5 and P6 | 2.5 |
| 4.3 | P2 and its callers, which take the group `scope` from a policy handle they open, so that no composer file is edited | 2.2, 2.5 |
| 5.1 to 5.3 | the pipeline, the indexer and the single demand points | 2.1 to 2.5, 4.3 |

These slices wait for the follow-up, because they edit files it edits: 4.1 (the composers in `src/cli/helpers.ts` and `src/mcp/rule-claims-operations.ts`), 4.2 (among others `src/cli/brain/verbs/doctor.ts`, `src/mcp/brain/health-tools.ts` and `notes-write-tools.ts`) and 4.4 (`src/cli/brain/verbs/query.ts`, `src/mcp/resources-shared.ts` and `resources-digest-readers.ts`). `probeRetrievalCorpus` keeps its signature. A slice that has to rewrite the baseline file of a unit the follow-up also rewrites regenerates it after the merge.

## 0. Measurement on the merged base

- [x] 0.1 Measure files, names, `inner`, `host`, `allow`, exceptions and importers, and the groups and members of the neighbours. The results stand in the context of the design. Compare the group and member counts again when a fix to a neighbour merges.
- [x] 0.2 Trace all hook entries with the default settings, with the prompt recall, the navigation map and the hygiene digest running, and with `search_rerank_kind` set to `decision-model`.
- [x] 0.3 Trace the commands and tools of search and the routes of other modules that load a search file. Find why `search query` and the bare search did not finish under the tracer.
- [x] 0.4 Write the capture of the ordered results and run it twice on the base; the outputs are equal. Capture outputs and exit codes of the owned routes.
- [x] 0.5 Run the search, doctor, delivery, upkeep, migration and hook tests and record the counts.
- [x] 0.6 Save the file sets of the traces of 0.2 and 0.3 as the base of both parts, with those of the routes the present tests trace. Trace the routes of Decision 7 with a configured secret reference, whose figures are projected only.

## 1. Light door of the decision model (design Decision 3)

- [x] 1.1 The value importers of the door are the six files of Decision 3. Pin the inventory, groups and closure of two files in its door test.
- [x] 1.2 Write `open.ts` with its groups, reduce `index.ts` to the opener and types, and convert the importers at their demand points. Pass the members to synchronous helpers. Replace the call of `decisionTokenImpactSource` at load by the literal and its equality test.
- [x] 1.3 Teach `tests/helpers/opener-forms.ts` the opener. Run the decision model tests and the traces of 0.2.

## 2. Facts and read groups (design Decisions 2, 3 and 5)

- [x] 2.1 Point the names of Decision 2 items 1 and 2 at the kernel doors, make the platform directories of `brain-store/location.ts` required, and apply items 3, 4, 6, 7, 8 and 9.
- [x] 2.2 Add the read groups of rules, claims, policy and the link graph, with their door tests. Measure the files each adds at every hook against Decision 7.
- [x] 2.3 Move the trust gate mode vocabulary into `trust-gate-mode.ts` and remove the five members and the type from the rules door. `ActiveSearchTrustGateMode` becomes a literal union.
- [x] 2.4 Remove the re-exports of `search-config.ts` and point every importer, tests included, at the declaring file.
- [x] 2.5 Add `MissingOperationError` and `requireOperationFacts` to the paths door. The messages of the existing helper are unchanged.
- [x] 2.6 Import each verb file of `src/cli/search.ts` where its verb runs, and the four search files of Decision 7 where their tool handlers run. The surface snapshots stay equal.

## 3. Refusals (design Decision 5)

- [x] 3.1 List every catch around a call that will take a port, inside search and outside. Give each one row: the answer it gives today, how a missing operation surfaces, what stays absorbed.
- [x] 3.2 Write the two cases per row as failing tests before the port of that row.

## 4. Ports P1 to P4 (design Decision 4)

- [x] 4.1 `searchConfigNeeds` and P1 on `resolveSearchConfig`, carried by the resolved configuration, with the check at its entry. The three composers await the secrets door and the decision group only on demand. Write the composer tests of Decision 4, item 6.
- [x] 4.2 Pass P1 from every caller: commands, tools, hooks (`hooks/hygiene-digest.ts` among them), doctor context, runtime notices, session lifecycle, store status, ownership measure, the duplicate detectors, onboarding, schema lint and the reindex child. The search fixture helper supplies it to the tests.
- [x] 4.3 P2 on `walkVault`, `indexBehindCount` and `measureVault`, checked at their entry, each with its callers.
- [x] 4.4 P3 on the two queries and P4 on the pack stamp, each with its callers.

## 5. Ports P5 and P6 and the single demand points (design Decision 4)

- [x] 5.1 Split `search` into validation with composition and the inner `runSearch`, whose operations are required. P5 is composed in `pipeline/request.ts`, checked before the index opens, with narrow parameters for the synchronous stages.
- [x] 5.2 The same split for `indexVault`, `reindexVault` and `indexRootCoverage` with P6, checked before the write lock.
- [x] 5.3 `Store.open`, `applyDecisionModelRerank`, `loadBeliefSemanticRelevance`, `planRead` and `buildRetrievalPlan`. The three catches of `openReadOrSelfHeal` rethrow `MissingOperationError`.

## 6. Acceptance of part 1

- [x] 6.1 The measurement prints no `inner`, `shim`, `host` or `later` line for search; `bun run boundaries:check -- --base origin/main` passes with a baseline that only lost entries.
- [x] 6.2 Repeat the traces of 0.2, 0.3 and 0.6 and state base, head, files left, files arrived and time per entry. Lower the pins that gained slack.
- [x] 6.3 The capture is byte-identical and both controls behave as specified. The tests of 0.5 pass with the recorded counts and the added cases.
- [x] 6.4 Run type check, lint, `fmt:check`, `check:paths:strict`, contract and architecture tests, the route tests, the census tests, the surface snapshots, `catalog:check`, the plugin mirror check, the pack manifest and the bundle check.
- [x] 6.5 Correct figures and counts in this folder and run `openspec validate search-door --strict`. It passes while the changes that add the modified capabilities are open; only the archive of task 10.4 needs them archived.

## 7. The door and its consumers (design Decisions 6, 7 and 8)

- [x] 7.1 Repeat 0.1 to 0.4 on the merged part 1. They show the room part 1 left; the base stays that of task 0.6.
- [x] 7.2 Write the door test first, then `vocabulary.ts`, `open.ts` and `index.ts`. The closure has 4 files.
- [x] 7.3 Convert the consumers group by group, the tool files of the server first, then commands, hooks and other modules. After each group trace every entry that reaches it. Compensate, split the group, or keep the edge and record its reason; correct the group table and the list of Decision 8.
- [x] 7.4 Teach the opener recogniser `openSearch`; both censuses keep their populations.

## 8. Declaration (design Decision 9)

- [x] 8.1 Write `module.json` from the printed lines, both catalogue rows and the changed exceptions of other declared modules.
- [x] 8.2 Run `bun run boundaries:update -- --base <branch of part 1>` and compare the recorded shipped edges with the list of the door test.

## 9. Contract and tests (design Decision 10)

- [x] 9.1 Add both route tests with a pinned figure for each owned route. No route may exceed its base.
- [x] 9.2 Read every module-level binding again and write `docs/modules/core/search.md` with its state, promises and exceptions.
- [x] 9.3 Write the six promise tests and record one disabled-behaviour run for each promise and guard.
- [x] 9.4 Test a refused group load at every entry that holds something while it runs, and read every expression of a promise type for one that is dropped.

## 10. Acceptance of part 2

- [x] 10.1 The gate reports no finding and the level is declared. Repeat 6.2, 6.3 and 6.4.
- [x] 10.2 Regenerate the module catalogue page, pack manifest, feature catalog and plugin mirrors by their commands.
- [x] 10.3 Correct this folder and validate it.
- [x] 10.4 Archive the change once the changes that add the modified capabilities are archived. Done: archived with the other merged changes.
