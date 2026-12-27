# Evidence for `rule-lifecycle-door`

All commands ran in this worktree on branch `feat/rule-lifecycle-door`. Temporary files and saved base measurements lived under a temporary directory outside the checkout and were removed at the end. The base is this tree's HEAD, which carries the claims and decision model doors; the branch point `origin/main` is the policy door.

## Measurement pass

The design was written before the large relocation and before the policy and claims/decision doors landed. The lists below were derived with `bun run boundaries:measure -- --module core/rules` on the merged base and saved in that temporary directory.

### Paths, names, counts and commands checked on this tree

| Item named by the design or tasks | On this tree | Correction the specification needs |
| --- | --- | --- |
| Branch `refactor/rule-lifecycle-door` (task 0.1) | `feat/rule-lifecycle-door` | `tasks.md` line 7: replace the branch name with `feat/rule-lifecycle-door` (applied). |
| Preconditions as archived folders | `relocation-rules`, `policy-door`, `decision-model-and-claims-doors` and `secret-custody-door` are active folders; the other six are archived | `design.md` "Preconditions" and task 0.1: record active folders whose work is present; do not stop for them (applied). |
| Task 0.2 `accepted-loads.json` | Absent | Written from the comparison against a saved HEAD: 233 existing load points, 1757 added files (the new policy leaves and policy-door static additions), plus the decision-model route demand points. |
| Task 1.1 output compatibility test and fixtures | Already present: `tests/contract/rules-output-compat.test.ts` and `tests/fixtures/rules-output/` (22 tests pass), including the permissions warning in `commands/feedback.json` | Keep and run them; do not create them again. |
| Task 2.1/2.2 model under `verification/rule-lifecycle/` | Already present with seven row files, 26 checks, four limits, create witness and 100+ traces; `tests/verification/rule-lifecycle/` has machine, guided and trace-rederivation tests (6 pass) | Keep the existing model evidence; do not rewrite it. Task 2.4 must extend it, not recreate it. |
| Design "Module, root and ownership" / task 1.3: `validity.ts` declares `isValidAt` | `isValidAt`, `boundaryToMs`, the validity keys and `ValidityBounds` are declared in `src/core/claims/truth/frontmatter-validity.ts`; `validity.ts` only imports and forwards them. `TemporalReplaceError` and `normalizeInstant` are declared in `validity.ts`. | `design.md` item 2 and task 1.3: only `TemporalReplaceError` stays exported by name from `temporal-replace.ts`; `isValidAt` is taken from the claims door and this door never re-exports it (applied). |
| Design item 5 / task 1.5: preference file imports host warning writer | No such import exists on the merged base. `WritePreferenceOptions.warn` is optional and composition fills it on the routes that print the warning. | `design.md` correction 3: the guarantee is met at the composition point and proven by route tests; the field stays optional in inner helpers. |
| Design "Lists derived on the merged base" commands | `boundaries:measure --module core/rules` prints on the base 86 `file` lines, 96 `exception` lines, 2 `shim` lines (`note-path.ts`, `time.ts`), 14 `inner` policy targets on the base, 1293 `incoming` lines (855 development, 425 eligible, 13 reachable) and 407 `door` lines; on the head `src/core/rules/module.json` declares 7 `allow` modules and 94 exceptions | File counts are derived, not fixed; the design already says the program decides. No correction beyond the derived numbers. |
| Baseline entries carried by the module | Base: 19 R4 entries for files reaching `brain/time.ts` and `note-path.ts`, 1 D2 entry for `temporal-replace.ts`, 1 L1 entry for `preference.ts` and 57 D1 entries for the inner policy and claims imports, each with a rule file as its `file`; no C2 entry has a rule file as its `file` | Time and note-path rewrites clear all 19 R4 entries; removal of `export *` clears the D2 entry; D1 entries that were removed by the policy/claims rewrites were updated by `boundaries:update -- --base HEAD`; on the head the L1 entry of `preference.ts` is the only baseline entry whose `file` is a rule file; the incoming D1 entries that target rule files stay. |
| Task 3.5 store remainder rows | 11 rows named `core/rules` (6 whole-file, 5 mixed); whole-file rows used `unit-declared:core/rules` | Renamed to `core/store-engine`, `file-gone` for whole files and `symbols-gone` for mixed rows, merging split rows of the same file; `read/memory-ids.ts` became one whole-file `file-gone` row because every split row of it now names the same owner; the notes of the folds and their typed reads say storage folds the file. `tests/contract/store-door/inventory.test.ts` passes 37 tests. |
| Task 3.6 contract page | `docs/modules/core/rules.md` absent | Written at 24 lines with seven promises and four known limits, no Exceptions section; `tests/contract/module-pages.test.ts` passes 9 tests. |
| Design "Door" inventory | Base `door` lines: 407 lines, 406 unique names across 84 files (328 values, 78 types) | Door generated with the measured names plus replay names `moveToRetired`, `mergePreferences`, `supersede`, `tombstone`, `withRuleState`, `ruleStateFields`, `checkSubject`, `recordSubject`, `classifyRules`, `strikeGateRemedy`, `strikeLimitOf`, `foldRuleSubjects`, `ruleStrikes`, `activeStrikes`, `holdsOwnerSentence`, `personRuleProblem`, `preferenceStoreRecords`, `writePreference`, `wouldRewritePreference`, `writePreferenceTxn`, `preferencePrivacy`; `tests/contract/rules-door.test.ts` pins it (3 tests pass). |

### What already existed on this tree

1. `verification/rule-lifecycle/` (model, rows, checks, limits, traces) and `tests/verification/rule-lifecycle/` (machines, guided, traces, trace tool), complete on the base.
2. `tests/contract/rules-output-compat.test.ts` and `tests/fixtures/rules-output/` with the permissions-warning fixture.
3. Declared doors for `core/brain/policy` (`index.ts`, `module.json`, contract page, door/load/promise tests), `core/claims`, `core/decision-model` and `core/brain/secrets`; the top commit already added `OwnerProtection` to the secrets door and `ResolveDecisionSecret` to the decision door.
4. Policy door handle groups and its seven-group door test; policy `policy-loads.test.ts` pins the static closure.
5. Kernel doors `core/paths` and `core/text` already export the explicit time API and the untrusted-source values.

## Repair pass

A later pass reviewed the tree against the design before finishing it, reverting what the design does not require and resolving the edits that met a newer base.

1. The size of the change. 515 test files differ from the base only by the policy operations argument (`policy: testRulePolicy`) and reformatting: the required `policy` option of the writers of this module, which the design section "Dependencies and the policy interface" requires ("its caller resolves the value through the handle ... and passes it in"). A required warning sink had added `warn: () => {}` to 201 of them, while every inner helper still defaulted the sink to a no-op, so the required field guaranteed nothing. It was reverted: `WritePreferenceOptions.warn` is optional again, the required `MergeOptions.warn` and the two host sinks it had added to `brain merge` (warnings the base never printed there) are gone, and so are the no-op defaults added at the dream apply, preference restore, hygiene apply and derived fact paths.
2. The warning sink guarantee is held at the composition point: dropping the host writer from `brain feedback` fails `tests/contract/rules-output-compat.test.ts` (feedback fixture) and `tests/cli/rules-door.test.ts`; dropping it from `brain_feedback` fails the new case "the disposition of a feedback signal through the tool" of `tests/contract/policy-warning-routes.test.ts`, which passes on the base and on the head.
3. The deletion of the dormant shim `src/core/brain/health/edit-history.ts` was reverted with the assertion of `tests/core/architecture/dependency-direction.test.ts` it had weakened, its register row and the `core/brain/health` unit of the doctor row: the design moves no file, and the shim count is equal on the base and the head. The module listing therefore prints `unmet 4 1` (design correction 9).
4. The policy-module delta is an ADDED requirement that states what the code does (no leaf, no value; three types, `rulePolicy`, nine group members), and a kernel-doors ADDED delta states the lowered facts; the contract pages of policy, claims, paths and text name their additions.
5. The accept file lost one surplus entry (`src/core/runtime/permission-warnings.ts` at the merge handler, gone with item 1); the comparison prints `load points 301 added 3 removed 0 findings 0`.

6. Defects the whole suite found after the reverts, each fixed without an assertion changed: the dream test adapter now passes the policy operations (60 dream tests had thrown inside the pass); `tests/core/brain/provenance/session-stamp-error.test.ts` passes them to the import; `tests/core/store-migration/vault-map-setting.test.ts` stages its race on the carry-over operation the reader now takes from its caller instead of a module mock the handle never sees; `tests/mcp/config-read-failure-server.test.ts` keeps the config unreadable until the asynchronous call settles (a handler that loads the door at its point of use reads the config after its first await, so the synchronous wrapper had restored the file too early and the write went through); the census `tests/mcp/lane-private-partition-reach-census.tsv` gains three rows, classed `not-reachable`, for the operator command writers the handlers now reach through the door's names.
7. `readLabels` had been copied into `src/core/claims/labels.ts` beside the decision model's own: it now lies once in `src/core/text/tags.ts`, an existing kernel file, so no load point gains a file, re-exported by name from both files.
8. Imports that the earlier passes had appended at the end of thirteen files were moved to the import block; two host sinks added to the force-confirmed preference writes were removed (the signal write of the same call already reports the warning once per scope). The four fault patches that touch the moved lines (`retireKeeps`, `ownerWins`, `mergeOnce`, `retiredStays`) were re-derived against the new line numbers with the same change; the gate refused them before that, as it must.
9. Results after the repair: `bun tests/verification/rule-lifecycle/faults.ts` catches all eight faults with the unpatched copy agreeing (7 pass both); `traces.ts --check` reports 60 traces agree; `bun run verify:models --only rule-lifecycle --json` reports 26 checks, each as expected, no mismatch; `bun test tests/core/architecture tests/contract` 2171 pass, 1 skip, 0 fail; `bun test tests/verification` 357 pass, 0 fail.
10. Load growth at unowned points, measured after the repair. A closure walk over value imports from each point, cutting each rule file's claims door edge in turn, shows that any single remaining edge costs the whole growth: at `src/cli/brain/verbs/note.ts` cutting every edge would remove 74 files and cutting all but `preference.ts` removes none; at `hooks/stop-log-guardrail.ts` `preference.ts` alone carries 78. The edge `src/core/rules/preference.ts` (the claims door import of `loadSchemaPack`, used at its tier merge in `writePreference` and `wouldRewritePreference`) cannot become a demand-point load (both are synchronous) or a lowered fact (it reads the vault's schema pack through storage), so lowering the pure facts alone was not done: it would change no figure (design correction 12). Traced figures: `brain note` 516 on the base, 587 on the head; `brain_note` 1689 on the base, 1699 on the head. The accept file keeps 208 points, twelve of them hooks.
11. The missing-policy refusal (design correction 13) is tested in `tests/contract/rules-promises.test.ts` ("a writer named without its policy operations"); with the check removed from `writePreference` the test fails on the error text. The `testRulePolicy` import sits below the header comment of 481 test files, moved by script. The eight fault patches were re-derived again for the shifted lines.

## Final pass: declaration, model gate, routes and acceptance

### Base and measurement

The saved base is the tracked tree of `HEAD`, which carries the policy, secret-custody, decision-model and claims doors; the local `origin/main` ref is one commit behind, so `boundaries:update` and `boundaries:check` ran with `--base HEAD` and the saved base lived in a temporary directory. The working tree has no version bump, release heading or changelog entry.

`bun run boundaries:measure -- --module core/rules` on the result prints:

- `allow` lines: `core/brain/policy`, `core/brain/secrets`, `core/claims`, `core/decision-model`, `core/integrity`, `core/paths`, `core/text`;
- `exception` lines: 94, matching `src/core/rules/module.json`;
- `carried L1 src/core/rules/preference.ts` only;
- no `inner`, `host`, `later` or `shim` marker;
- `level declared`, `unmet 2 94`, `unmet 3 382`, `unmet 4 1`; conditions 1 and 5 are met.

`bun run boundaries:measure -- --compare "$T/base" --module core/rules --declared 1 --accept openspec/changes/rule-lifecycle-door/accepted-loads.json` prints `findings 0`, `load points 301 added 3 removed 0`, `figure declared 10 11`, `figure proposals 40 40`, `figure unlisted 2 2`, and one route line: `route src/core/rules/index.ts 485` files.

The accept file has 208 existing load points and 12652 file entries (125 distinct files). Every accepted set has the same reason: D1 requires the rules module's own imports of the declared claims module through `src/core/claims/index.ts`, and a static door import adds the claims door closure and its transitive runtime dependencies at every existing load point that loads a rule file; D6 admits D1/M2 growth as named accepted loads, and the file is not refitted silently. The policy facts were lowered into existing kernel modules and new kernel files under `core/paths` and `core/text`, which D6 admits as kernel module files and which therefore need no accept entry; the earlier policy-leaf entries were removed for this stated reason.

### Declaration and dormant shim

`src/core/rules/module.json` is `layer: domain`, `tier: 2`, the seven allowed modules above and 94 exceptions in the M1 `until` forms. `docs/module-catalogue.json` and `docs/module-catalogue.md` agree with the declaration (`boundaries:catalogue` prints `RESULT pass` twice). The dormant shim `src/core/brain/health/edit-history.ts` stays, with its register row and the `core/brain/health` unit of the doctor row; the register rows of `note-path.ts`, `time.ts`, `envelope.ts` and `hlc.ts` carry the counts the register test derives from the tree.

### Route tests, pins and cold start

`tests/cli/rules-door.test.ts` and `tests/mcp/rules-door.test.ts` replay every owned route through `runInProcess` and `mcpHarness` against the captured fixture and pin the resolve-tracer file counts (path helper `tests/helpers/route-load-trace.ts`; the MCP child is `tests/helpers/mcp-route-child.ts`):

| Command | Base files | Head files |
| --- | --- | --- |
| brain feedback | 435 | 650 |
| brain apply-evidence | 406 | 624 |
| brain retention | 417 | 624 |
| brain reject | 453 | 641 |
| brain merge | 438 | 639 |
| brain audit | 362 | 624 |
| brain lifecycle | 458 | 647 |
| brain expire | 436 | 638 |
| brain rules | 369 | 624 |
| brain standing-rules | 409 | 650 |
| brain extract-signals | 444 | 640 |
| brain signal | 417 | 624 |
| brain lessons | 473 | 659 |
| brain note (unowned) | 516 | 587 |

Each owned command stays within its head pin and within base plus 600. MCP owned tools: base 1689, head 1727 files each; unowned `brain_note` beside `brain_apply_evidence`: base 1689, head 1699. Cold start of the real `brain feedback` route on Linux, median of five timed runs after one warm-up: base 140.2 ms, head 160.9 ms, plus 20.7 ms, within the accepted cost of about 60 ms. The extra unowned files on the head are the accepted claims-door closure and kernel module files; a static door import in `brain.ts` raises the unowned command to 705 files and fails its pin, and a static door import in `evidence-tools.ts` raises `brain_note` to 1727 and fails its pin.

### Model checks, replay, properties and fault gate

`bun tests/verification/rule-lifecycle/traces.ts --check` prints `60 traces agree` on the head. `bun test tests/verification/rule-lifecycle --timeout 120000` passes 20 tests across the guided, machines, replay and property files. The conformance replay (`replay.ts`, `replay-more.ts`, `replay-gate.ts`, `replay-device.ts`) replays every committed trace through the rules door, the claims door for the chain walk, and the store engine door for forget and environment record delivery. The replay leaves four code-to-model projection differences stated here: product `moveToRetired` writes all current fields at the caller's authority while the model's owner-status record proposes status only, so the replay checks the invariant-bearing owner values and winners; a create over an owner-rejected rule keeps the owner's old words rather than the model's new wording; a stale merge revival keeps the old retired_reason field on the product fold; and a state record delivered over a removed preference is dropped from the fold fields though the invariant only requires the removed rule to stay absent and the state record to carry no words. No product behaviour was changed for these model projections.

`bun tests/verification/rule-lifecycle/faults.ts` copies the tracked tree into a temporary directory, links `node_modules`, compares the unpatched copy result with the checkout (`7 pass, 0 fail` both), and applies each of the eight patches with the strict applier: `retireKeeps.patch`, `retiredStays.patch`, `ownerWins.patch`, `mergeOnce.patch`, `chainTip.patch`, `stateOnly-order.patch`, `stateOnly-flag.patch` and `strikeGate.patch`; each makes its named replay test report its wrong result, and all eight are caught.

`bun run verify:models --only rule-lifecycle --json` exits 0 with 26 checks: seven invariants `PASS`, each control and witness `FAIL` as expected, and the six additional witnesses `FAIL`. Tool versions: Quint 0.35.0, Apalache 0.62.4, Bun 1.4.5, Linux x64. The per-check durations in milliseconds of the third run are: retireKeeps 15317, retireKeeps-control 8424, retireKeeps-witness 8369, retiredStays 9389, retiredStays-control 7829, retiredStays-witness 7888, ownerWins 21441, ownerWins-control 8999, ownerWins-witness 8941, mergeOnce 84783, mergeOnce-control 9540, mergeOnce-witness 8947, chainTip 5531, chainTip-control 5267, chainTip-witness 5198, stateOnly 8726, stateOnly-control 5937, stateOnly-witness 5890, strikeGate 7990, strikeGate-control 7678, strikeGate-witness 7326, retiredStays-create 8052, mergeOnce-limitA 9000, mergeOnce-limitB 8728, retiredStays-limitC 8072, mergeOnce-limitD 8337; sum 301599 ms. Three warm runs of the checks took 279.31 s, 291.86 s and 301.61 s, and three warm runs of the trace rederivation took 14.80 s, 14.87 s and 15.17 s; the slowest combined warm time is 316.78 s, within the 900 s half of the 30-minute leg timeout (1800 s). The warm times assume the pinned Quint and Apalache caches and the local Java runtime remain warm; the pull-request run is not available in this worktree because the task forbids committing or pushing, so the same CI steps record it on that run. The conformance and property suite plus the fault gate are separate steps inside the same leg and stay well below the remaining budget.

### Acceptance controls and disabled-behaviour runs

All controls ran in disposable rsync copies of the current tree (or an accept-file temporary under `"$T"`), with the copy removed or reset between controls; the source checkout was unchanged by a control. No baseline, snapshot, golden, fixture or expected output was refreshed after a fault.

| Control | Copy change | Command | Failure observed | Restored |
| --- | --- | --- | --- | --- |
| Promise 1 disabled | `moveToRetired` writes `preference-remove` (`retireKeeps.patch`) | `bun test tests/contract/rules-promises.test.ts -t "promise 1" --timeout 60000` | expected `retired`, received `absent` in both promise 1 tests | copy discarded; checkout test passes |
| Promise 2 disabled | agent writes at human authority in `writeStorePreference` | `bun test tests/contract/rules-promises.test.ts -t "promise 2" --timeout 60000` | expected `Owner wording exactly`, received `Later agent wording` | copy discarded; checkout test passes |
| Promise 3 disabled | each copied evidence record copied twice in `mergePreferences` | `bun test tests/contract/rules-promises.test.ts -t "promise 3" --timeout 60000` | expected applied count 1, received 2 | copy discarded; checkout test passes |
| Promise 4 disabled | dangling successor read as resolved tip (`chainTip.patch`) | `bun test tests/contract/rules-promises.test.ts -t "promise 4" --timeout 60000` | `resolvedAll` assertion in promise 4 fails | copy discarded; checkout test passes |
| Promise 5 disabled | `state_only` flag omitted (`stateOnly-flag.patch`) | `bun test tests/contract/rules-promises.test.ts -t "promise 5" --timeout 60000` | expected `true`, received `undefined` for the state record flag | copy discarded; checkout test passes |
| Promise 6 disabled | strike window removed (`strikeGate.patch`) | `bun test tests/contract/rules-promises.test.ts -t "promise 6" --timeout 60000` | the 31-day window test's `not.toThrow` fails | copy discarded; checkout test passes |
| Promise 7 disabled | every vault reads the first configured store (`store-entities.ts`) | `bun test tests/contract/rules-two-vaults.test.ts --timeout 60000` | two-vault test fails | copy discarded; checkout test passes |
| Rules page changed | one appended line in captured `rules.md` | `bun test tests/contract/rules-output-compat.test.ts -t "two rule pages render" --timeout 60000` | page bytes comparison fails | copy discarded; checkout test passes |
| Extra door export | extra export appended to `src/core/rules/index.ts` | `bun test tests/contract/rules-door.test.ts --timeout 60000` | inventory and forwarding tests fail | copy discarded; checkout test passes |
| Inner handler import | inner rules import added to `src/cli/brain/verbs/merge.ts` | `bun test tests/contract/rules-door.test.ts -t "each moved route handler" --timeout 60000` | handler check fails | copy discarded; checkout test passes |
| Static door in CLI dispatcher | static rules door import in `src/cli/brain.ts` | `bun test tests/cli/rules-door.test.ts -t "brain note" --timeout 120000` and `boundaries:measure --compare ...` | `brain note` rises to 705 over pin 587; compare reports findings 119 at `src/cli/brain.ts` | copy discarded; checkout passes |
| Host warning import | import of `runtime/permission-warnings.ts` added to `preference.ts` | `bun run boundaries:measure -- --module core/rules` | module listing prints `host src/core/runtime/permission-warnings.ts` | copy discarded; module listing clean |
| Runtime provider import | value import of `decision-model/provider.ts` added to `extract-signals-prefilter.ts` | `bun run boundaries:check` and `bun run boundaries:measure -- --module core/rules` | boundary check reports forbidden D1 edge; module listing prints `inner src/core/decision-model/provider.ts` | copy discarded; checkout passes |
| Edited trace | one trace JSON value changed | `bun tests/verification/rule-lifecycle/traces.ts --check` | `trace retireKeeps-left: step 1 ... differs at .vars.choice` | copy discarded; checkout traces agree |
| Accept file missing point | first accepted point removed | `boundaries:measure --compare ... --accept "$T"/acc-missing.json` | 33 `added` findings for that point | temp file only; checkout compare findings 0 |
| Accept file surplus | extra file listed for `hooks/active-inject.ts` | `boundaries:measure --compare ... --accept "$T"/acc-surplus.json` | one `surplus` finding | temp file only; checkout compare findings 0 |
| Extra policy export | extra export in `policy/index.ts` | `bun test tests/contract/policy-door.test.ts --timeout 60000` | policy inventory and forwarding tests fail | copy discarded; checkout test passes |
| C2 process.env | `process.env` added to `gates/durability.ts` | `bun run boundaries:check` | `new C2 src/core/rules/gates/durability.ts: no entry` | copy discarded; check passes |
| M2 deleted exception | first exception removed from `rules/module.json` | `bun run boundaries:check` | five findings including `forbidden M2 ... core/agent-identity.ts` | copy discarded; check passes |
| M2 unused allow | declared host module `core/brain/sessions` added sorted to `allow` | `bun run boundaries:check` | five findings including `forbidden M2 ... allow lists it and no file of the module imports it` | copy discarded; check passes |
| M1 unused allow | undeclared `core/dream` added sorted to `allow` | `bun run boundaries:check` | `forbidden M1 ... allow names core/dream, which is no declared module` | copy discarded; check passes |
| Tier mismatch | rules row tier set to 1 in catalogue JSON | `bun run boundaries:catalogue` | `PROBLEM tier differs from the declaration: core/rules` | copy discarded; catalogue passes |
| Pack list without door | `src/core/rules/index.ts` removed from `package-files.txt` | `bun run pack:check` | `unlisted packed path: src/core/rules/index.ts` | copy discarded; pack check passes |
| MCP static door | static rules door import in `src/mcp/brain/evidence-tools.ts` | `bun test tests/mcp/rules-door.test.ts -t "brain_note" --timeout 120000` and compare | `brain_note` rises to 1727 over pin 1699; compare reports findings 45 | copy discarded; checkout passes |
| Sessions static door | static rules door import in `sessions/import.ts` | `boundaries:measure --compare ...` | findings 506 at the hook load points | copy discarded; compare findings 0 |

The disabled-promise runs above are the seven rows of task 4.3; the fault patches of the seven invariants and the two stateOnly faults are recorded in the fault-gate paragraph and the `faults/` patches.

### Records, surfaces and final checks

`bun run boundaries:update -- --base HEAD` was run, never edited by hand; `bun run boundaries:check -- --base HEAD` prints `boundaries: ok`. `bun run boundaries:catalogue` prints `RESULT pass` twice; `bun run catalog:check` prints `feature catalog check: ok`; `bun run sync-plugin-mirrors` and `sync-plugin-mirrors:check` pass; `bun run scripts/pack-manifest.ts --write` writes 2474 paths and `bun run pack:check` verifies 2474 paths and 8102941 packed bytes; `scripts/cli-surface.ts --check`, `mcp-surface.ts --check`, `plugin-surface.ts --check` and `store-golden.ts --check` all exit 0. `bunx tsc --noEmit -p .` exits 0; `bun run lint`, `bun run fmt:check` and `bun run check:paths:strict` exit 0 after formatting; the Python plugin tests pass 232 tests with 2 skipped; `openspec validate rule-lifecycle-door --strict` prints `Change 'rule-lifecycle-door' is valid`. `bun test tests/core/architecture tests/contract --timeout 60000` prints 2169 pass, 1 skip, 0 fail across 118 files. The full `bun test` result is recorded in the final answer after its background run.
