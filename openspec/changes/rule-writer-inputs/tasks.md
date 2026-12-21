# Tasks for the rule writer inputs

## 0. Base

- [ ] 0.1 Save the base load sets with `bun run boundaries:measure -- --base origin/main --save "$T/base"`.
- [ ] 0.2 Run `bun test tests/cli/rules-door.test.ts tests/mcp/rules-door.test.ts` and record the traced figures.

## 1. Change folder

- [ ] 1.1 Write the proposal, the design, this task list and the two spec deltas, and run `openspec validate rule-writer-inputs --strict`.

## 2. Policy handle members

- [ ] 2.1 Add the settings, scope, binding and protection members of the design to the policy handle interfaces and their loaders.
- [ ] 2.2 Add the new members to `GROUPS` of `tests/contract/policy-door.test.ts`.
- [ ] 2.3 Extend the contract addition sentence of `docs/modules/core/brain/policy.md`.
- [ ] 2.4 Bind the new members in `tests/helpers/policy-capabilities.ts`.
- [ ] 2.5 Run the policy door, loads and promise tests.

## 3. Kernel cuts

- [ ] 3.1 Move the topic key and the quote folds to `src/core/text/topic-key.ts`.
- [ ] 3.2 Move the chain link facts to `src/core/text/chain-link.ts`.
- [ ] 3.3 Move the contamination marker to `src/core/text/contamination-marker.ts`.
- [ ] 3.4 Move the provenance level to `src/core/text/provenance-level.ts`.
- [ ] 3.5 Move the validity window to `src/core/paths/validity-window.ts`.
- [ ] 3.6 Export the moved names from the text and paths doors by name.
- [ ] 3.7 Point the claims importers of the moved names at the kernel doors.
- [ ] 3.8 Remove the moved names from the claims door.
- [ ] 3.9 Point the outside importers of the moved names at the kernel doors.
- [ ] 3.10 Update the kernel and claims door inventories in their tests.
- [ ] 3.11 Name the new facts in `docs/modules/core/text.md` and `docs/modules/core/paths.md`.
- [ ] 3.12 Run the type check, the kernel and claims tests and the boundary check.

## 4. The claims port

- [ ] 4.1 Add `src/core/rules/claims-port.ts` with `RuleClaimsPort` and `RuleCallerPort`.
- [ ] 4.2 Export both types from the rules door and add them to its inventory test.
- [ ] 4.3 Remove every value import of the claims door from the ten rule files.
- [ ] 4.4 Make `openRulePolicy()` of the command and tool helpers return `RuleCallerPort`.
- [ ] 4.5 Update the direct composers the type checker reports.
- [ ] 4.6 Build `testRulePolicy` with the claims operations.
- [ ] 4.7 Adjust the types of the test fakes the type checker reports.
- [ ] 4.8 Pin `brain note` and `brain_note` at their base figures.
- [ ] 4.9 State in `docs/modules/core/rules.md` that the claims operations arrive from the caller.
- [ ] 4.10 Run the rules door, promise, two-vault, output and route tests.

## 5. Writer path annotations

- [ ] 5.1 Change the annotations the type checker reports from `RulePolicyPort` to `RuleCallerPort` until the type check is clean.
- [ ] 5.2 Run the type check and the lint.

## 6. Census recognition

- [ ] 6.1 Recognise a literal dynamic import of a declared door with destructured names as the edge of the static import it replaces.
- [ ] 6.2 Run the visibility and lane census tests with unchanged populations.

## 7. Records and checks

- [ ] 7.1 Update the boundary records with `bun run boundaries:update`.
- [ ] 7.2 Write the package manifest and run its check.
- [ ] 7.3 Rebuild the OpenClaw bundle and keep it only if its bytes changed.
- [ ] 7.4 Build and check the feature catalog.
- [ ] 7.5 Run the acceptance checks of the design on the final tree.
