# Review

Two rounds of two independent reviews read the proposal, design, tasks and both spec deltas against the code of `main` and the designs of the five prerequisite changes. All four returned "changes needed". Each finding below was checked against the code before it was settled. Design Decision 7 gives the reasons where the reviews disagreed or the code argued against a stated fix.

## Round 1, first review

| Finding | Disposition | Changed artifacts |
| --- | --- | --- |
| 1. Blocker: the command does not guard against M2, Y1, Y2, Y3, M3 or cycles over the `all` set and planned modules | Applied. New reasons `declaration` (a retarget that would change the importer's `allow`, leave an `exceptions` entry without an importer or reach a `forbidExternal` entry) and `boundary` (a Y2 direction fault, by `directionFaults`). `cycle` now covers edges of any kind and planned-module reach. Confirmed in `scripts/boundaries/allow.ts`, `directions.ts` and `planned.ts`. | `design.md` Decision 3, delta `relocation-tool` |
| 2. Blocker: the register is archived without live enforcement, and the one-to-one check breaks on dormant shims and non-forwarding candidates | Applied. The register is the live `docs/modules/forwarding-paths.md` with the permanent test `tests/core/architecture/forwarding-paths.test.ts` and negative controls. Its domain is the shims and forwarders of the scope list, inner files excluded; dormant shims with undeclared targets are covered through the scope list, not the command's candidates. Completeness is checked against the scope list. | `design.md` Decisions 4 and 6, delta `forwarding-paths`, `tasks.md` 2.3 and 7 |
| 3. Major: the rewrite can change what loads or binds | Applied. Rest elements and computed keys are `form`; destructured names are value requests. Forwarders are recognised in both forms with exact, unaliased names. New reason `load` for a door that adds a file outside declared modules or a new external, and for a mixed forwarder with a top-level effect. Risks cover the store engine door. | `design.md` Decision 3 and Risks, delta `relocation-tool` |
| 4. Major: removability deadlocks on documents, and one reason per row is too narrow | Applied. The preview reports importers and references separately; a reference never makes a path undrained. Part E sorts each reference before removing (remainder rows and catalogue groups go with their path, dated measurements are allowed by `dated` rows, other references are updated). Rows carry several reasons with counts, a `Details` column, and a general `withheld` end condition. | `design.md` Decisions 3, 4 and 5, `tasks.md` 2.2, 5.3 and 6 |
| 5. Major: Part D mixes retargets with removals | Applied. All removals move to Part E, which takes its removal set from a clean export of `origin/main` and retargets no importer of a shim or forwarder. | `design.md` Decision 4 and Delivery, `tasks.md` 5.1 |
| 6. Major: the split exceeds its budget, acceptance is not scoped per part, and starting facts are stale | Applied, with five parts. Decision 6 has a `Parts` column; the preview row is scoped by `covered` rows; the removal rows run in Part E only; the `still-imported` violation uses the kernel plan's `until` text, because `classify` compares exact shim bytes. Decision 1 counts at most 16 dormant shims and drops the `cut-remaining-cycles` move plan. Part E may also carry importers whose only candidates are inner files, which keeps it near 70 files without draining any removed path. | `design.md` Decisions 1 and 6, Decision 7, Delivery, `proposal.md`, `tasks.md` |
| 7. Major: three acceptance rows cannot fail | Applied. The load row uses the reach program against the base and concrete violations for start-up, the store engine door and `node:child_process`. The reference program scans `native/`, honours only `dated` rows for `docs/module-catalogue.md` and exits 1 on a hit. The tool row uses behavioural controls that disable each guard on a temporary copy, in the parts that edit the tool. | `design.md` Decisions 5 and 6, `tasks.md` 1.3 |
| 8. Minor: reason order, and prefix matching of `--within` | Applied. The order starts with `test-inner` and `form`, since an unsupported form has no names to judge. `--within` matches whole path segments. | `design.md` Decision 3, delta `relocation-tool` |

## Round 1, second review

| Finding | Disposition | Changed artifacts |
| --- | --- | --- |
| 1. Blocker: scope, command and acceptance contradict each other on out-of-scope candidates | Applied. Part A writes the scope, out-of-scope and dated tables into this file; every later run passes `--from` per scope line; `--from` leaves statements of other candidates unchanged; the preview row checks that every out-of-scope candidate keeps its importer list. | `design.md` Goals and Decisions 2, 3 and 6, both deltas, `tasks.md` 2.2 |
| 2. Major: a retargeted re-export creates a new candidate | Applied. Candidates are fixed before the first edit; a file that becomes a forwarder is reported as created, recorded in a `created` row and is a candidate of no run unless named. | `design.md` Decision 3, delta `relocation-tool`, `tasks.md` 3.1 and 4.2 |
| 3. Major: no rule looks at what loads, and the behaviour requirement is wrong as written | Applied. Reason `load` as stated, with the effect test written as new code: `CodeFacts` reports only `testsMain` and `readsLocation`. The requirement now limits start-up and OpenClaw changes to door module files, three built-ins and dropped forwarding paths. | `design.md` Decisions 3 and 7, delta `forwarding-paths` |
| 4. Major: the stay reasons do not cover every retained path | Applied. Drained named re-exports of mixed forwarders are deleted with their `symbols-gone` names; rows carry several reasons; a drained path held only by a reference gets the reference updated or recorded as dated; the register excludes inner files. | `design.md` Goals and Decisions 1, 4 and 5, delta `forwarding-paths`, `tasks.md` 5.3, 6.3 and 7.1 |
| 5. Major: the register has no failing check, exists only at the end, and kept paths are never retried | Applied with the register in a live document, as the first review asked: the permanent test checks each row and the completeness program checks for missing rows. The register lands in Part A; since every retention is decided in Part E, it fills there, and Part E runs the open-change check over the whole removal set. | `design.md` Decisions 4, 6 and 7, `tasks.md` 2.3, 5.2 and 7 |
| 6. Major: the open-change command is not usable | Applied. The check reads the import graph of the merge result through `git merge-tree` and `buildGraph`, falls back to the head on a conflict, checks drained names through the command, and has its own acceptance row with a synthetic commit. It uses the graph instead of `doors --from` because fourteen dormant shims are no candidates of the command. | `design.md` Decisions 2, 6 and 7, `tasks.md` 5.2 |
| 7. Major: the four-part split does not fit and mixes kinds of change | Partly applied. Removals are a separate last part whose set comes from `origin/main`, every importer of a shim or forwarder lands before it, and a part is added when the forecast needs one. Not applied: the separate tool part of under 15 files, which would break the 70 to 90 target, while R1 governs the first R3 step and not a rewrite part; the command's tests and controls run before Part A writes. | `design.md` Decision 7 and Delivery, `tasks.md` |
| 8. Major: four acceptance rows cannot fail on a violation of this change | Applied. The load row compares saved reach lists; the removal row requires the removed moves to equal the removal set; the reference program takes the `dated` rows as its allowlist and must print nothing. The surface row is stated as a regression guard, one of the two fixes offered. | `design.md` Decision 6 |
| 9. Minor: the command verifies after writing, and only D1 | Applied. Every edit is computed in memory and verified before any write; the declaration guard is reason `declaration`. | `design.md` Decision 3, delta `relocation-tool` |
| 10. Minor: an importer inside the target module that imports its own shim has no outcome | Applied with a guard. It is retargeted to the shim's target by its direct relative path, unless the import needs an `exceptions` entry, which the retarget would leave without an importer; then it stays under `declaration`. | `design.md` Decisions 3 and 7, delta `relocation-tool` |
| 11. Minor: starting facts the prerequisites already contradict | Applied. At most 16 dormant shims remain, `cut-remaining-cycles` adds no move plan, and the two removed sources are absent from the removal set. | `design.md` Decision 1, `proposal.md`, `tasks.md` 6.1 |
| 12. Minor: a retargeted dormant shim stops the whole `remove` | Applied. A `shim` refusal takes the current target from the shim's second line into the temporary plan and is reported. | `tasks.md` 6.1 |

## Round 2, first review

| Finding | Disposition | Changed artifacts |
| --- | --- | --- |
| 1. Major: the register test cannot accept the `open-change` rows and dormant-shim rows that Part E writes | Applied. A row's path is a shim that `validateShims` accepts or a forwarder the command lists; `open-change` carries no count and names its pull request numbers in `Details`; the other counts add up to `Importers`, which may be 0 only with `open-change`; a mixed forwarder has a row while it forwards a name from the door. Negative and positive controls for the `open-change` row. Confirmed in `scripts/boundaries/shims.ts`, which validates a shim whatever module its target lies in. | `design.md` Decisions 4 and 7, delta `forwarding-paths`, `tasks.md` 2.3 and 7.1 |
| 2. Major: the created-forwarder rule cannot hold for an unfiltered run | Applied. A run with `--from` acts on a created forwarder only when named; an unfiltered run lists it like any other forwarder; idempotence is stated for the same filters. | `design.md` Decisions 3 and 7, delta `relocation-tool` |
| 3. Major: the static `--from` list breaks once Part E removes the only outside importer of an inner file | Applied. `inner` is every non-door kernel file the first preview lists, whatever its outside importer; a `--from` path of a non-door file that is no candidate, or a path that no longer exists, selects nothing and is reported under `drained`; the out-of-scope comparison drops importers deleted in the part. Confirmed: `src/core/fs/fs-identity.ts` and `src/core/integrity/content-hash.ts` are imported outside their modules only by their kernel shims. | `design.md` Decisions 1, 2, 3, 6 and 7, both deltas, `tasks.md` 6.5 and 9.1 |
| 4. Minor: the planned-module half of `cycle` is ambiguous inside one planned module | Applied. Only two different planned modules form a module cycle, with a scenario for an importer in the door's planned module. Confirmed in `moduleCycles` of `scripts/boundaries/planned.ts`, and in the `store-door` design, which keeps the old unit in the engine's row. | `design.md` Decisions 3 and 7, delta `relocation-tool` |
| 5. Minor: the store engine control of the load row cannot fail | Applied as stated: the control imports a file whose absence from the saved base reach is asserted first. The stated cause differs from the code, as Decision 7 records: the reach program on `main` does not list `src/core/store/hlc.ts` under OpenClaw, which loads it through a `require()` call the graph does not follow. | `design.md` Decisions 6 and 7 |
| 6. Minor: the missing-row check ends with Part E | Applied with one change of source. The permanent register test fails for an existing scope path without a row, reading the scope list from the archived `review.md` only, because the register is empty until Part E while the scope tables exist from Part A. The completeness program and the sentence that no row can go missing later are gone. | `design.md` Decisions 4, 6 and 7, delta `forwarding-paths`, `tasks.md` 2.3, 7.2 and 8.8 |
| 7. Minor: the `load` guard, the effect test and the reach comparison disagree | Applied. Added files must lie in the door's own module; an import declaration without an import clause has an effect; lines that disappear from the reach must be scope shims and forwarders. | `design.md` Decisions 3 and 6, delta `forwarding-paths` |
| 8. Minor: the counting unit of the register is undefined | Applied. Each importer file counts once per path, under the first reason in the fixed order among its kept statements, with a scenario. | `design.md` Decision 4, delta `forwarding-paths`, `tasks.md` 7.1 |
| 9. Minor: "in Part E, none at all" can be read over the whole preview | Applied. Part E requires no statement to retarget whose old target is a scope candidate, whatever the importer. | `design.md` Decision 6 |

## Round 2, second review

| Finding | Disposition | Changed artifacts |
| --- | --- | --- |
| 1. Blocker: register paths must be command candidates, which dormant shims and `open-change` paths are not | Applied, as finding 1 of the first review. `open-change` is proven by the merge-result check, since the permanent test runs without network access. | `design.md` Decisions 4 and 7, delta `forwarding-paths`, `tasks.md` 2.3 |
| 2. Blocker: the recorded `--from` list is refused once an inner file loses its last outside importer | Applied through the command, as finding 3 of the first review, rather than by intersecting the list in the shell; the command alone knows whether a path is a non-door file of a declared module. The demand that each disappearance be explained is kept: each part's report names the retarget or removal behind each `drained` path. | `design.md` Decisions 2, 3 and 7, delta `relocation-tool`, `tasks.md` Environment, 6.5 and 9.1 |
| 3. Major: later unfiltered runs cannot tell created forwarders from older ones | Applied with the same-filter reading, as finding 2 of the first review. Persistent state was not chosen: the command keeps none, and the `created` rows record each such file. | `design.md` Decisions 3 and 7, delta `relocation-tool` |
| 4. Major: the declaration check looks only at the importing module, and several edits can orphan an exception together | Applied. Reason `declaration` covers a declared module that reaches the importer and would reach its `forbidExternal` through the door. The command runs the gate's declaration, direction and cycle checks on the combined graph before writing; an exception that the run would leave without an importer keeps its first importer, and any other joint finding stops the run. Both regression scenarios added. Confirmed in `reachFindings` of `scripts/boundaries/allow.ts`. | `design.md` Decisions 3 and 7, delta `relocation-tool`, `tasks.md` 1.2 and 1.3 |
| 5. Major: bypassing a mixed forwarder can stop an initialization | Applied. Reason `load` tests every file the statement no longer loads, the old target included, and counts a side-effect import as an effect; the reach comparison rejects any other line that disappears. Side-effect and only-forwarder-loads scenarios added. | `design.md` Decisions 3, 6 and 7 and Risks, both deltas |
| 6. Major: verification rejects the same-module retarget that D4 requires | Applied. The refusal covers D1 edges only, and the scenario of an importer inside the module now passes verification. | `design.md` Decisions 3 and 7, delta `relocation-tool` |
| 7. Major: a conflicting head can hide an import, and failures are not propagated | Partly applied. Open pull requests are listed with pagination, and a failed listing, fetch, export or graph, an unresolved import included, stops the check. Not applied: stopping on every conflict. Every checked path is drained on `origin/main`, so the head of a conflicting merge can only keep more, and stopping would block the removal on any stale pull request. | `design.md` Decisions 2 and 7, Risks, delta `forwarding-paths`, `tasks.md` 5.2 |
| 8. Major: external targets are deduplicated, so a second `node:child_process` caller passes | Applied. The reach program prints each external target as a pair with its importer and checks additions and removals, with a control that adds a second caller. Confirmed: on `main` both reaches already list `node:child_process`, through `src/core/reliability/command-bridge.ts` and `src/core/brain/secrets/owner-acl.ts`, so the earlier control could not fail. | `design.md` Decisions 6 and 7, delta `forwarding-paths` |
| 9. Major: the removal preview runs again after the deletion | Applied. The equality is checked with `--root` on the clean export before removal and the reports are kept; the final tree is checked for absence and the state `removed`. An empty plan is skipped. Confirmed in `classify` of `scripts/relocation/classify.ts` and `validatePlan` of `scripts/relocation/plan.ts`. | `design.md` Decisions 3, 6 and 7, `tasks.md` 6.1 and 6.2 |
| 10. Major: namespace and other unreadable consumers leave mixed-forwarder drainage ambiguous | Applied. A statement kept as `form` whose old target is the forwarder counts as a request of every forwarded name, in the preview and in the name check of open pull requests, with a namespace-consumer scenario in both deltas. | `design.md` Decisions 2 and 3, both deltas |

## Verdict

Changes of both rounds incorporated. Confirmation pending.

## Scope

| Class | Path |
| --- | --- |
| kernel-shim | `src/core/brain/content-hash.ts` |
| kernel-shim | `src/core/brain/note-path.ts` |
| kernel-shim | `src/core/brain/text/normalize.ts` |
| kernel-shim | `src/core/brain/time.ts` |
| kernel-shim | `src/core/fs-identity.ts` |
| kernel-shim | `src/core/fs-stamp.ts` |
| dormant-shim | `src/core/brain/health/edit-history.ts` |
| dormant-shim | `src/mcp/drain.ts` |
| dormant-shim | `src/mcp/http.ts` |
| dormant-shim | `src/mcp/shared/control.ts` |
| dormant-shim | `src/mcp/shared/fd-channel.ts` |
| dormant-shim | `src/mcp/shared/handed-over.ts` |
| dormant-shim | `src/mcp/shared/launch.ts` |
| dormant-shim | `src/mcp/shared/libc.ts` |
| dormant-shim | `src/mcp/shared/lock.ts` |
| dormant-shim | `src/mcp/shared/protocol.ts` |
| dormant-shim | `src/mcp/shared/server.ts` |
| dormant-shim | `src/mcp/shared/watch-module.ts` |
| dormant-shim | `src/mcp/stdio.ts` |
| dormant-shim | `src/mcp/token-source.ts` |
| store-forwarder | `src/core/store/envelope.ts` |
| store-forwarder | `src/core/store/hlc.ts` |
| store-forwarder | `src/core/store/local-lock.ts` |
| store-forwarder | `src/core/store/safe-fs.ts` |
| store-forwarder | `src/core/store/torn-line.ts` |
| inner | `src/core/fs/fs-identity.ts` |
| inner | `src/core/fs/fs-stamp.ts` |
| inner | `src/core/fs/git-discovery.ts` |
| inner | `src/core/fs/ignore.ts` |
| inner | `src/core/integrity/content-hash.ts` |
| inner | `src/core/integrity/degradation.ts` |
| inner | `src/core/integrity/digest.ts` |
| inner | `src/core/integrity/stamp.ts` |
| inner | `src/core/paths/note-path.ts` |
| inner | `src/core/paths/time.ts` |
| inner | `src/core/text/nearest-name.ts` |
| inner | `src/core/text/normalize.ts` |

## Out of scope

| Class | Path | Reason |
| --- | --- | --- |
| out-of-scope | `src/core/agent-context/session-identity.ts` | shared fact placed behind a kernel door while this file keeps its own exports, outside the scope list |
| out-of-scope | `src/core/agent-identity.ts` | forwarding file that keeps a kernel door fact at the old path, outside the scope list |
| out-of-scope | `src/core/board/regular-file.ts` | shared fact placed behind a kernel door while this file keeps its own exports, outside the scope list |
| out-of-scope | `src/core/board/state-destination.ts` | forwarding file that keeps a kernel door fact at the old path, outside the scope list |
| out-of-scope | `src/core/brain/claude-memory-plan.ts` | forwarding file that keeps a kernel door fact at the old path, outside the scope list |
| out-of-scope | `src/core/brain/claude-memory-render.ts` | forwarding file that keeps a kernel door fact at the old path, outside the scope list |
| out-of-scope | `src/core/brain/git/repo-root.ts` | forwarding file that keeps a kernel door fact at the old path, outside the scope list |
| out-of-scope | `src/core/brain/host-memory-promotions.ts` | shared fact placed behind a kernel door while this file keeps its own exports, outside the scope list |
| out-of-scope | `src/core/brain/host-memory-write.ts` | shared fact placed behind a kernel door while this file keeps its own exports, outside the scope list |
| out-of-scope | `src/core/brain/import-claude-memory.ts` | shared fact placed behind a kernel door while this file keeps its own exports, outside the scope list |
| out-of-scope | `src/core/brain/ledger-shards.ts` | shared fact placed behind a kernel door while this file keeps its own exports, outside the scope list |
| out-of-scope | `src/core/brain/path-constants.ts` | shared fact placed behind a kernel door while this file keeps its own exports, outside the scope list |
| out-of-scope | `src/core/brain/portability/pointer.ts` | shared fact placed behind a kernel door while this file keeps its own exports, outside the scope list |
| out-of-scope | `src/core/brain/safeguard.ts` | shared fact placed behind a kernel door while this file keeps its own exports, outside the scope list |
| out-of-scope | `src/core/brain/scoped-rule-axis.ts` | forwarding file that keeps a kernel door fact at the old path, outside the scope list |
| out-of-scope | `src/core/brain/scoped-rules.ts` | shared fact placed behind a kernel door while this file keeps its own exports, outside the scope list |
| out-of-scope | `src/core/brain/session-scope.ts` | forwarding file that keeps a kernel door fact at the old path, outside the scope list |
| out-of-scope | `src/core/brain/sessions/checkpoint.ts` | inner file of the declared host module core/brain/sessions, outside the four kernel directories of the inner class |
| out-of-scope | `src/core/brain/sessions/claude.ts` | inner file of the declared host module core/brain/sessions, outside the four kernel directories of the inner class |
| out-of-scope | `src/core/brain/sessions/codex.ts` | inner file of the declared host module core/brain/sessions, outside the four kernel directories of the inner class |
| out-of-scope | `src/core/brain/sessions/discover.ts` | inner file of the declared host module core/brain/sessions, outside the four kernel directories of the inner class |
| out-of-scope | `src/core/brain/sessions/dream-transcript.ts` | inner file of the declared host module core/brain/sessions, outside the four kernel directories of the inner class |
| out-of-scope | `src/core/brain/sessions/grok.ts` | inner file of the declared host module core/brain/sessions, outside the four kernel directories of the inner class |
| out-of-scope | `src/core/brain/sessions/head.ts` | inner file of the declared host module core/brain/sessions, outside the four kernel directories of the inner class |
| out-of-scope | `src/core/brain/sessions/hermes.ts` | inner file of the declared host module core/brain/sessions, outside the four kernel directories of the inner class |
| out-of-scope | `src/core/brain/sessions/import.ts` | inner file of the declared host module core/brain/sessions, outside the four kernel directories of the inner class |
| out-of-scope | `src/core/brain/sessions/mining-census.ts` | inner file of the declared host module core/brain/sessions, outside the four kernel directories of the inner class |
| out-of-scope | `src/core/brain/sessions/opencode.ts` | inner file of the declared host module core/brain/sessions, outside the four kernel directories of the inner class |
| out-of-scope | `src/core/brain/sessions/read-lines.ts` | inner file of the declared host module core/brain/sessions, outside the four kernel directories of the inner class |
| out-of-scope | `src/core/brain/sessions/registry.ts` | inner file of the declared host module core/brain/sessions, outside the four kernel directories of the inner class |
| out-of-scope | `src/core/brain/sessions/session-files.ts` | inner file of the declared host module core/brain/sessions, outside the four kernel directories of the inner class |
| out-of-scope | `src/core/brain/sessions/types.ts` | inner file of the declared host module core/brain/sessions, outside the four kernel directories of the inner class |
| out-of-scope | `src/core/brain/sessions/validate-feedback.ts` | inner file of the declared host module core/brain/sessions, outside the four kernel directories of the inner class |
| out-of-scope | `src/core/brain/signal.ts` | shared fact placed behind a kernel door while this file keeps its own exports, outside the scope list |
| out-of-scope | `src/core/brain/skill-rewrite-tasks.ts` | shared fact placed behind a kernel door while this file keeps its own exports, outside the scope list |
| out-of-scope | `src/core/brain/skill-rewrite.ts` | shared fact placed behind a kernel door while this file keeps its own exports, outside the scope list |
| out-of-scope | `src/core/brain/source-links.ts` | shared fact placed behind a kernel door while this file keeps its own exports, outside the scope list |
| out-of-scope | `src/core/brain/tag-syntax.ts` | shared fact placed behind a kernel door while this file keeps its own exports, outside the scope list |
| out-of-scope | `src/core/brain/temporal/citations.ts` | shared fact placed behind a kernel door while this file keeps its own exports, outside the scope list |
| out-of-scope | `src/core/config.ts` | shared fact placed behind a kernel door while this file keeps its own exports, outside the scope list |
| out-of-scope | `src/core/graph/agent-scope.ts` | forwarding file that keeps a kernel door fact at the old path, outside the scope list |
| out-of-scope | `src/core/graph/privacy-markers.ts` | forwarding file that keeps a kernel door fact at the old path, outside the scope list |
| out-of-scope | `src/core/graph/transport-reach.ts` | forwarding file that keeps a kernel door fact at the old path, outside the scope list |
| out-of-scope | `src/core/graph/visibility.ts` | forwarding file that keeps a kernel door fact at the old path, outside the scope list |
| out-of-scope | `src/core/install/host-kinds.ts` | shared fact placed behind a kernel door while this file keeps its own exports, outside the scope list |
| out-of-scope | `src/core/install/semver.ts` | forwarding file that keeps a kernel door fact at the old path, outside the scope list |
| out-of-scope | `src/core/platform-dirs.ts` | shared fact placed behind a kernel door while this file keeps its own exports, outside the scope list |
| out-of-scope | `src/core/runtime/host-facts.ts` | shared fact placed behind a kernel door while this file keeps its own exports, outside the scope list |
| out-of-scope | `src/core/search/chunker.ts` | shared fact placed behind a kernel door while this file keeps its own exports, outside the scope list |
| out-of-scope | `src/core/store/appender.ts` | store compatibility file that keeps its own code beside names forwarded from the store engine door, outside the store-forwarder list of Decision 1 |
| out-of-scope | `src/core/store/constants.ts` | an exception of src/core/store-engine/module.json, outside the scope list |
| out-of-scope | `src/core/store/device-retirement.ts` | store compatibility file that keeps its own code beside names forwarded from the store engine door, outside the store-forwarder list of Decision 1 |
| out-of-scope | `src/core/store/fold.ts` | store compatibility file that keeps its own code beside names forwarded from the store engine door, outside the store-forwarder list of Decision 1 |
| out-of-scope | `src/core/store/own-appends.ts` | store compatibility file that keeps its own code beside names forwarded from the store engine door, outside the store-forwarder list of Decision 1 |
| out-of-scope | `src/core/store/reader.ts` | store compatibility file that keeps its own code beside names forwarded from the store engine door, outside the store-forwarder list of Decision 1 |
| out-of-scope | `src/core/store/setting-grammar.ts` | store compatibility file that keeps its own code beside names forwarded from the store engine door, outside the store-forwarder list of Decision 1 |
| out-of-scope | `src/core/store/shard-list.ts` | store compatibility file that keeps its own code beside names forwarded from the store engine door, outside the store-forwarder list of Decision 1 |
| out-of-scope | `src/core/store/store-init.ts` | store compatibility file that keeps its own code beside names forwarded from the store engine door, outside the store-forwarder list of Decision 1 |
| out-of-scope | `src/core/store/store-open.ts` | store compatibility file that keeps its own code beside names forwarded from the store engine door, outside the store-forwarder list of Decision 1 |
| out-of-scope | `src/core/store/store-paths.ts` | store compatibility file that keeps its own code beside names forwarded from the store engine door, outside the store-forwarder list of Decision 1 |
| out-of-scope | `src/core/store/ulid.ts` | store compatibility file that keeps its own code beside names forwarded from the store engine door, outside the store-forwarder list of Decision 1 |
| out-of-scope | `src/core/store/verified-prefixes.ts` | store compatibility file that keeps its own code beside names forwarded from the store engine door, outside the store-forwarder list of Decision 1 |
| out-of-scope | `src/core/tags.ts` | forwarding file that keeps a kernel door fact at the old path, outside the scope list |
| out-of-scope | `src/core/types.ts` | shared fact placed behind a kernel door while this file keeps its own exports, outside the scope list |
| out-of-scope | `src/core/vault-unexaminable.ts` | shared fact placed behind a kernel door while this file keeps its own exports, outside the scope list |
| out-of-scope | `src/core/vault.ts` | shared fact placed behind a kernel door while this file keeps its own exports, outside the scope list |
| out-of-scope | `src/core/view/constants.ts` | shared fact placed behind a kernel door while this file keeps its own exports, outside the scope list |
| out-of-scope | `src/core/view/pages.ts` | shared fact placed behind a kernel door while this file keeps its own exports, outside the scope list |
| out-of-scope | `src/core/view/target.ts` | shared fact placed behind a kernel door while this file keeps its own exports, outside the scope list |

## Dated references

| Class | Document | Path |
| --- | --- | --- |
| dated | `docs/module-catalogue.md` | `src/core/brain/health/edit-history.ts` |
| dated | `docs/module-catalogue.md` | `src/mcp/http.ts` |
| dated | `docs/module-catalogue.md` | `src/mcp/shared/handed-over.ts` |
| dated | `docs/module-catalogue.md` | `src/mcp/shared/launch.ts` |
| dated | `docs/module-catalogue.md` | `src/mcp/shared/server.ts` |
| dated | `docs/module-catalogue.md` | `src/mcp/stdio.ts` |

## Covered

| Class | Path | Part |
| --- | --- | --- |
| covered | `tests/` | A |
| covered | `hooks/` | A |
| covered | `scripts/` | A |
| covered | `plugins/` | A |
| covered | `src/cli/brain/verbs/lessons.ts` | B |
| covered | `src/core/agent-context/topic-tail.ts` | B |
| covered | `src/core/board/fold-card.ts` | B |
| covered | `src/core/board/write.ts` | B |
| covered | `src/core/brain/context-pack.ts` | B |
| covered | `src/core/brain/dedup-index-cache.ts` | B |
| covered | `src/core/brain/doctor/preference-hygiene.ts` | B |
| covered | `src/core/brain/doctor/store-check.ts` | B |
| covered | `src/core/brain/doctor/view-writer-check.ts` | B |
| covered | `src/core/brain/dream-owner/owner.ts` | B |
| covered | `src/core/brain/dream-queue/fold.ts` | B |
| covered | `src/core/brain/dream-queue/queue.ts` | B |
| covered | `src/core/brain/dream-trigger/line.ts` | B |
| covered | `src/core/brain/entities/index-builder.ts` | B |
| covered | `src/core/brain/entities/lexicon.ts` | B |
| covered | `src/core/brain/entities/registry.ts` | B |
| covered | `src/core/brain/health/remediation.ts` | B |
| covered | `src/core/brain/lessons-promotion.ts` | B |
| covered | `src/core/brain/merge.ts` | B |
| covered | `src/core/brain/notes/folder-lifecycle.ts` | B |
| covered | `src/core/brain/notes/lifecycle.ts` | B |
| covered | `src/core/brain/page-dedup.ts` | B |
| covered | `src/core/brain/policy/settings-source.ts` | B |
| covered | `src/core/brain/preference-txn.ts` | B |
| covered | `src/core/brain/preference.ts` | B |
| covered | `src/core/brain/secrets/token-store.ts` | B |
| covered | `src/core/brain/sync-lockfile.ts` | B |
| covered | `src/core/brain/vault-identity.ts` | B |
| covered | `src/core/pulse/adopt.ts` | B |
| covered | `src/core/pulse/fold.ts` | B |
| covered | `src/core/pulse/handler.ts` | B |
| covered | `src/core/pulse/move.ts` | B |
| covered | `src/core/repairs/rules/leaked-test-samples.ts` | B |
| covered | `src/core/search/brain-store/catch-up.ts` | B |
| covered | `src/core/search/brain-store/shard-scan.ts` | B |
| covered | `src/core/search/store.ts` | B |
| covered | `src/core/store-migration/cohort-in-flight.ts` | B |
| covered | `src/core/store-migration/device-evidence.ts` | B |
| covered | `src/core/store-migration/migration-records.ts` | B |
| covered | `src/core/store-migration/rollback.ts` | B |
| covered | `src/core/store-migration/transition-watermark.ts` | B |
| covered | `src/core/store/catch-up.ts` | B |
| covered | `src/core/store/clock-store.ts` | B |
| covered | `src/core/store/device-roster.ts` | B |
| covered | `src/core/store/fold-preferences.ts` | B |
| covered | `src/core/store/lane-fold-cache.ts` | B |
| covered | `src/core/store/newest-records.ts` | B |
| covered | `src/core/store/partition-view.ts` | B |
| covered | `src/core/store/read/events-mark.ts` | B |
| covered | `src/core/store/read/read-view.ts` | B |
| covered | `src/core/store/read/shards-from.ts` | B |
| covered | `src/core/store/read/store-entities.ts` | B |
| covered | `src/core/store/read/stream-read.ts` | B |
| covered | `src/core/store/safe-fs.ts` | B |
| covered | `src/core/store/seen-shards.ts` | B |
| covered | `src/core/store/shard-quarantine.ts` | B |
| covered | `src/core/store/state-digest-compare.ts` | B |
| covered | `src/core/store/state-digest.ts` | B |
| covered | `src/core/topics/candidates.ts` | B |
| covered | `src/core/topics/decide-operations.ts` | B |
| covered | `src/cli/brain/verbs/batch-plan.ts` | C |
| covered | `src/cli/brain/verbs/schema.ts` | C |
| covered | `src/cli/brain/verbs/skill-proposals.ts` | C |
| covered | `src/cli/search/verbs/check.ts` | C |
| covered | `src/cli/search/verbs/indexing.ts` | C |
| covered | `src/cli/search/verbs/restamp.ts` | C |
| covered | `src/core/bench/embedding-cache.ts` | C |
| covered | `src/core/bench/fixture.ts` | C |
| covered | `src/core/bench/longmemeval-sample.ts` | C |
| covered | `src/core/bench/run-store.ts` | C |
| covered | `src/core/decision-model/converse.ts` | C |
| covered | `src/core/decision-model/eval-spec.ts` | C |
| covered | `src/core/decision-model/eval/mark.ts` | C |
| covered | `src/core/decision-model/eval/take.ts` | C |
| covered | `src/core/decision-model/llm-emulation.ts` | C |
| covered | `src/core/decision-model/systemone.ts` | C |
| covered | `src/core/doctor-selftest.ts` | C |
| covered | `src/core/hygiene/scan-repo.ts` | C |
| covered | `src/core/pulse/snapshot.ts` | C |
| covered | `src/core/search/brain-store/ingest.ts` | C |
| covered | `src/core/search/brain-store/location.ts` | C |
| covered | `src/core/search/brain-store/prefix-hash.ts` | C |
| covered | `src/core/search/decider-step.ts` | C |
| covered | `src/core/search/embedding-spend.ts` | C |
| covered | `src/core/search/feedback.ts` | C |
| covered | `src/core/search/indexer.ts` | C |
| covered | `src/core/search/pipeline/cache-slot.ts` | C |
| covered | `src/core/search/reinforce.ts` | C |
| covered | `src/core/search/search.ts` | C |
| covered | `src/core/search/serialize.ts` | C |
| covered | `src/core/search/store/embedding-abi.ts` | C |
| covered | `src/core/search/types.ts` | C |
| covered | `src/core/store-migration/brain-settings.ts` | C |
| covered | `src/core/store-migration/convert.ts` | C |
| covered | `src/core/store-migration/exporters.ts` | C |
| covered | `src/core/store-migration/journal-scope.ts` | C |
| covered | `src/core/store-migration/legacy-scan.ts` | C |
| covered | `src/core/store-migration/state-migrate.ts` | C |
| covered | `src/core/store/blobs.ts` | C |
| covered | `src/core/store/envelope.ts` | C |
| covered | `src/core/store/lane-entry-store.ts` | C |
| covered | `src/core/store/lane-raw.ts` | C |
| covered | `src/core/store/private-page.ts` | C |
| covered | `src/core/store/removal-backlog.ts` | C |
| covered | `src/core/topics/fold.ts` | C |
| covered | `src/core/topics/held-records.ts` | C |
| covered | `src/core/topics/writer-state.ts` | C |
| covered | `src/core/vault-adapter/index.ts` | C |
| covered | `src/core/vault.ts` | C |
| covered | `src/core/view/accept.ts` | C |
| covered | `src/core/view/catch-up.ts` | C |
| covered | `src/core/view/lane-view-pages.ts` | C |
| covered | `src/core/view/page-io.ts` | C |
| covered | `src/core/view/page-stats.ts` | C |
| covered | `src/core/view/pages.ts` | C |
| covered | `src/core/view/pulse-page.ts` | C |
| covered | `src/core/view/recover.ts` | C |
| covered | `src/core/view/retire.ts` | C |
| covered | `src/core/view/topic-edits.ts` | C |
| covered | `src/core/view/view-records.ts` | C |
| covered | `src/core/write-binding/index.ts` | C |
| covered | `src/mcp/argument-guard.ts` | C |
| covered | `src/mcp/brain/feedback-tool.ts` | C |
| covered | `src/mcp/owner-scope-refusal.ts` | C |
| covered | `src/mcp/tools.ts` | C |
| covered | `src/core/brain/anticipatory-cache.ts` | D |
| covered | `src/core/brain/attestation/digest.ts` | D |
| covered | `src/core/brain/attestation/record.ts` | D |
| covered | `src/core/brain/context-pack-evidence.ts` | D |
| covered | `src/core/brain/context-receipts-verify.ts` | D |
| covered | `src/core/brain/context-receipts.ts` | D |
| covered | `src/core/brain/continuity/promote-host-memory.ts` | D |
| covered | `src/core/brain/counterparty-brief.ts` | D |
| covered | `src/core/brain/dead-letter.ts` | D |
| covered | `src/core/brain/deep-synthesis.ts` | D |
| covered | `src/core/brain/diarization.ts` | D |
| covered | `src/core/brain/doctor/log-checks.ts` | D |
| covered | `src/core/brain/doctor/uncertainty-probes.ts` | D |
| covered | `src/core/brain/dream-plan-cross-topic.ts` | D |
| covered | `src/core/brain/dream-queue/records.ts` | D |
| covered | `src/core/brain/dream-replay/ledgers.ts` | D |
| covered | `src/core/brain/dream-replay/plan.ts` | D |
| covered | `src/core/brain/dream-stage.ts` | D |
| covered | `src/core/brain/entities/page-merge.ts` | D |
| covered | `src/core/brain/freshness.ts` | D |
| covered | `src/core/brain/generation-reports.ts` | D |
| covered | `src/core/brain/idempotency-ledger.ts` | D |
| covered | `src/core/brain/import-claude-memory.ts` | D |
| covered | `src/core/brain/ingest/batch-plan.ts` | D |
| covered | `src/core/brain/ingest/contract.ts` | D |
| covered | `src/core/brain/lineage/ledger.ts` | D |
| covered | `src/core/brain/lineage/resolve.ts` | D |
| covered | `src/core/brain/lineage/verify.ts` | D |
| covered | `src/core/brain/log-chain.ts` | D |
| covered | `src/core/brain/log.ts` | D |
| covered | `src/core/brain/manifest.ts` | D |
| covered | `src/core/brain/negative-recall.ts` | D |
| covered | `src/core/brain/notes/create-note.ts` | D |
| covered | `src/core/brain/notes/revert.ts` | D |
| covered | `src/core/brain/notes/write-record.ts` | D |
| covered | `src/core/brain/pack-stamp.ts` | D |
| covered | `src/core/brain/paths.ts` | D |
| covered | `src/core/brain/payload-registry.ts` | D |
| covered | `src/core/brain/policy/blocks/integrity.ts` | D |
| covered | `src/core/brain/policy/settings-write.ts` | D |
| covered | `src/core/brain/preference-page-write.ts` | D |
| covered | `src/core/brain/preference-store.ts` | D |
| covered | `src/core/brain/preferences-collect.ts` | D |
| covered | `src/core/brain/privacy-marker-restamp.ts` | D |
| covered | `src/core/brain/reach-view.ts` | D |
| covered | `src/core/brain/research/external-fetch.ts` | D |
| covered | `src/core/brain/schema-integrity.ts` | D |
| covered | `src/core/brain/schema-pack-store.ts` | D |
| covered | `src/core/brain/secrets/bundle.ts` | D |
| covered | `src/core/brain/session-lifecycle.ts` | D |
| covered | `src/core/brain/skill-proposals.ts` | D |
| covered | `src/core/brain/skill-rewrite-spec.ts` | D |
| covered | `src/core/brain/skill-rewrite-tasks.ts` | D |
| covered | `src/core/brain/skill-rewrite.ts` | D |
| covered | `src/core/brain/snapshot.ts` | D |
| covered | `src/core/brain/trust/owner-write-gate.ts` | D |
| covered | `src/core/brain/types.ts` | D |
| covered | `src/core/brain/untrusted-source.ts` | D |
| covered | `src/core/brain/upgrade.ts` | D |
| covered | `src/core/brain/write-batch.ts` | D |

## Created

| Class | Path |
| --- | --- |
| created | `src/core/brain/dedup-index-cache.ts` |
