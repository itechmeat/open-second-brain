# Proposal

## Why

The rule writers of `core/rules` import the claims door by value. The rules door re-exports from every one of those files, so the static closure of the rules door holds the whole claims door, and every point that loads the rules door loads the claims code with it. After the rule lifecycle door, `brain note` loads 587 files where it loaded 516 before, `brain_note` loads 1699 where it loaded 1689, and twelve hook points carry the same claims files as accepted loads. None of these points writes a rule that needs a claims operation.

## What Changes

- Add the type `RuleClaimsPort` in `src/core/rules/claims-port.ts`: the claims operations the rule writers use, each typed as the claims door binding, and `RuleCallerPort`, the policy operations and the claims operations together. The rules door exports both as types.
- The rule writers read the claims operations from the context they already take as `policy`. Their `Pick` types widen with exactly the members each function reads. No parameter is added and no field is renamed.
- Lower the pure claims facts into existing kernel files of their subject: the topic key with its quote folds, the contamination marker, the provenance level and its trust ordering to `core/text`; the validity window, the memory lifecycle state with the tombstone status, the chain walk, the serve-with-correction verdict and the owner check of a preference to `core/paths`. The claims door stops exporting the topic key, the quote folds, the contamination predicate, the chain walk, the provenance level and the validity window; the files that held the other names re-export them by name.
- `openRulePolicy()` in the command and tool helpers loads the policy door and the claims door at the demand point and returns the joined operations. The test helper builds `testRulePolicy` the same way.
- Add the settings, scope, binding and protection members that the notes, link graph and portability modules take from the policy handle, as contract additions that load with their group.
- The visibility census recognises a literal dynamic import of a declared door with destructured names as the same edge as the static import it replaces.

## Capabilities

### New Capabilities

- `rule-writer-inputs` covers how the rule writers receive the claims operations from their caller and what loading the rules door loads.

### Modified Capabilities

- `kernel-doors`: the `core/text` and `core/paths` door inventories add the lowered claims facts.

## Impact

Source files of `core/rules`, `core/claims`, `core/text`, `core/paths`, the policy handle, the command and tool helpers, the direct composers the type checker names, the writer paths whose annotations carry the joined operations, the test helpers, the door tests and the module pages. The claims door changes its contract: it loses the lowered names. The rules door gains the types `RuleClaimsPort` and `RuleCallerPort`.

Commands, tools, hooks, stored bytes, the rules page, About me and every surface snapshot do not change. `brain note` loads 508 files and `brain_note` 1672, below the 516 and 1689 of the base before the rule lifecycle door; every owned rules route loads at most its former pin and is pinned at its measured figure.
