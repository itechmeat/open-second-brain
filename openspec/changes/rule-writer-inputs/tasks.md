# Tasks for the rule writer inputs

## 0. Base

- [x] 0.1 Save the base load sets with `bun run boundaries:measure -- --base origin/main --save "$T/base"`.
- [x] 0.2 Run `bun test tests/cli/rules-door.test.ts tests/mcp/rules-door.test.ts` and record the traced figures of the head of the rule lifecycle door.

## 1. Change folder

- [x] 1.1 Write the proposal, the design, this task list, the evidence and the two spec deltas, and run `openspec validate rule-writer-inputs --strict`.

## 2. Policy handle members

- [x] 2.1 Add the settings, scope, binding and protection members of the design to the policy handle interfaces in `src/core/brain/policy/open.ts`, with the five literal loaders of `blocks/health.ts`, `blocks/link-graph.ts`, `errors.ts`, `safety/context-guard.ts` and `vault-scope/defaults.ts`.
- [x] 2.2 Add the new members to `GROUPS` of `tests/contract/policy-door.test.ts`.
- [x] 2.3 Extend the contract addition sentence of `docs/modules/core/brain/policy.md`.
- [x] 2.4 Bind the new members in `tests/helpers/policy-capabilities.ts`.
- [x] 2.5 Run the policy door, loads and promise tests.

## 3. Kernel cuts

- [x] 3.1 Lower the topic key and the quote folds into the existing `src/core/text/normalize.ts`, deleting `claims/entities/topic-key.ts` and the folds of `claims/entities/canonical.ts`.
- [x] 3.2 Lower the contamination marker, the provenance level and the trust ordering into the existing `src/core/text/untrusted-source.ts`, deleting `claims/truth/provenance-level.ts` and `claims/truth/trust-order.ts`.
- [x] 3.3 Lower the validity window into the existing `src/core/paths/time.ts`, deleting `claims/truth/frontmatter-validity.ts`.
- [x] 3.4 Lower `BRAIN_TOMBSTONE_STATUS`, the memory lifecycle state, the chain walk and the serve-with-correction verdict (`chainVerdict`, `couplingVerdict` and their types) into the existing `src/core/paths/visibility.ts`, deleting `claims/truth/memory-lifecycle-state.ts` and `claims/truth/correction-coupling.ts`; `brain/types.ts` re-exports its names by name.
- [x] 3.5 Lower `preferenceOwner` and `isPreferenceVisible` into the existing `src/core/paths/agent-scope.ts`.
- [x] 3.6 Export the lowered names from the text and paths doors by name.
- [x] 3.7 Point every claims importer and every outside importer of a lowered name at the kernel door that declares it.
- [x] 3.8 Remove the lowered names from the claims door and delete `claims/owner-scoped-facts.ts`, which held nothing of its own, so the claims door forwards none of the lowered names.
- [x] 3.9 Drop the exception for `core/graph/agent-scope.ts` from `src/core/claims/module.json`.
- [x] 3.10 Update the kernel and claims door inventories in their tests (claims: 150 values, 39 types).
- [x] 3.11 Name the lowered facts in `docs/modules/core/text.md` and `docs/modules/core/paths.md`, state the caller preconditions of `chainVerdict` and `isPreferenceVisible` on the paths page, and state the removed names on `docs/modules/core/claims.md`.
- [x] 3.12 Run the type check, the kernel and claims tests and the boundary check.

## 4. The claims port

- [x] 4.1 Add `src/core/rules/claims-port.ts` with `RuleClaimsPort` and `RuleCallerPort`.
- [x] 4.2 Export both types from the rules door and add them to its inventory test.
- [x] 4.3 Remove every value import of the claims door from the ten rule files.
- [x] 4.4 Make `openRulePolicy()` of `src/cli/brain/helpers.ts` and `src/mcp/tool-contract.ts` return `RuleCallerPort`, composing the claims members on the tool side in `src/mcp/rule-claims-operations.ts`.
- [x] 4.5 Update the direct composers the type checker reports, `scripts/store-golden.ts` included.
- [x] 4.6 Build `testRulePolicy` with the claims operations.
- [x] 4.7 Adjust the types of the test fakes the type checker reports.
- [x] 4.8 Pin every owned rules route and `brain note` and `brain_note` at their measured figures, at or below the pins they replace, with the base figures kept as ceilings.
- [x] 4.9 State in `docs/modules/core/rules.md` that the claims operations arrive from the caller.
- [x] 4.10 Make `writePreference` and `mergePreferences` refuse, before any read or write, a policy that lacks a member they read, and add the contract tests that refuse each missing member and compare every file under the vault and the store.
- [x] 4.11 Run the rules door, promise, two-vault, output and route tests.

## 5. Writer path annotations

- [x] 5.1 Change the annotations the type checker reports from `RulePolicyPort` to `RuleCallerPort` until the type check is clean.
- [x] 5.2 Run the type check and the lint.

## 6. Census recognition

- [x] 6.1 Make the lane census scanner resolve a call of a `RuleClaimsPort` member on the received `policy` to the claims door function of that name, with a fixture test that holds the port call and a static import to the same read.
- [x] 6.2 Classify again by hand the four rows that list a read through the composition: the dead-letter record, the session mining outcome and the session surveys as call records, and the receipt shard rewrite as a primitive.
- [x] 6.3 Run the visibility and lane census tests.

## 7. Hook entries

- [x] 7.1 Make `assembleActiveContext` take the dead-ends reader as its `listDeadEnds` option and refuse a lessons render on demand without it with `MissingDeadEndsReaderError`.
- [x] 7.2 Load the claims door by literal dynamic import on the memory path of `hooks/active-inject.ts` and `hooks/subagent-inject.ts` and pass its reader.
- [x] 7.3 Add `traceHookEntry` to `tests/helpers/route-load-trace.ts` and pin all 23 hook entries at their measured figures in `tests/hooks/hook-load-pins.test.ts`, with a second row for the sub-agent delivery of `subagent-inject`; the two memory entries require the claims door among their resolved files.

## 8. Catalogue and verification

- [x] 8.1 Change the rows of `core/brain/portability` and `core/dream` in `docs/module-catalogue.json` and `docs/module-catalogue.md` as the scan lists them, and run `bun run boundaries:catalogue`.
- [x] 8.2 Rebase the seeded fault patches of `verification/rule-lifecycle/faults/` onto the shifted lines of `merge.ts` and `preference.ts`, and run the seeded fault gate.

## 9. Records and checks

- [x] 9.1 Update the boundary records with `bun run boundaries:update -- --base origin/main`.
- [x] 9.2 Write the package manifest and run its check.
- [x] 9.3 Rebuild the OpenClaw bundle and keep it only if its bytes changed.
- [x] 9.4 Build and check the feature catalog and the plugin mirrors.
- [x] 9.5 Measure the pinned routes and the hook pins on the final tree, and record the figures in `evidence.md`.
- [x] 9.6 Run the acceptance checks of the design on the final tree.

## 10. Archive

- [x] 10.1 Archive the change after it merges. Done: archived with the other merged changes.
