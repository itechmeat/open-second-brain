# Proposal

## Why

The rule writers of `core/rules` import the claims door by value. The rules door re-exports from every one of those files, so the static closure of the rules door holds the whole claims door, and every point that loads the rules door loads the claims code with it. After the rule lifecycle door, `brain note` loads 587 files where it loaded 516 before, `brain_note` loads 1699 where it loaded 1689, and twelve hook points carry the same claims files as accepted loads. None of these points writes a rule that needs a claims operation.

## What Changes

- Add the type `RuleClaimsPort` in `src/core/rules/claims-port.ts`: the claims operations the rule writers use, each typed as the claims door binding, and `RuleCallerPort`, the policy operations and the claims operations together. The rules door exports both as types.
- The rule writers read the claims operations from the context they already take as `policy`. Their `Pick` types widen with exactly the members each function reads. No parameter is added and no field is renamed.
- Lower the pure claims facts into existing kernel files of their subject: the topic key with its quote folds, the contamination marker, the provenance level and its trust ordering to `core/text`; the validity window, the memory lifecycle state with the tombstone status, the chain walk, the serve-with-correction verdict and the owner check of a preference to `core/paths`. The claims door stops exporting every lowered name, including the lifecycle state vocabulary, the serve-with-correction verdict, the trust ordering and the owner check of a preference it exported before: a door forwards nothing from another module, so the claims files that held these names are deleted and every importer takes them from the `core/text` or `core/paths` door.
- `openRulePolicy()` in the command and tool helpers loads the policy door and the claims door at the demand point and returns the joined operations. The test helper builds `testRulePolicy` the same way.
- Add the settings, scope, binding and protection members that the notes, link graph and portability modules take from the policy handle, as contract additions that load with their group.
- The lane census of durable writes resolves a call of a `RuleClaimsPort` member on the `policy` a function receives to the claims door function of that name, the edge the static import gave; four rows that listed no read before are classified again by hand (three call records and one primitive).
- `writePreference` and `mergePreferences` refuse, before any read or write, a policy that lacks a member they read, with a `TypeError` naming the member. The paths contract page states the caller preconditions of `chainVerdict` and `isPreferenceVisible`.
- The two memory hook entries load the claims door at their memory path and pass its dead-ends reader to the synchronous context assembly, which refuses a render on demand without it.
- Every hook entry gets a traced load pin at its measured figure, and the catalogue rows of `core/brain/portability` and `core/dream` follow their imports.

## Capabilities

### New Capabilities

- `rule-writer-inputs` covers how the rule writers receive the claims operations from their caller and what loading the rules door loads.

### Modified Capabilities

- `kernel-doors`: the `core/text` and `core/paths` door inventories add the lowered claims facts, and the paths contract states the preconditions of its two lowered predicates.

## Impact

Source files of `core/rules`, `core/claims`, `core/text`, `core/paths`, the policy handle, the command and tool helpers, the direct composers the type checker names, the writer paths whose annotations carry the joined operations, the two memory hook entries and the hook library, the lane census scanner and its table, the module catalogue, the test helpers, the door, route and hook pin tests, the seeded fault patches of the rule lifecycle and the module pages. The claims door changes its contract: it loses the lowered names. The rules door gains the types `RuleClaimsPort` and `RuleCallerPort`.

The outputs of commands, tools and hooks, stored bytes, the rules page, About me and every surface snapshot do not change. `brain note` loads 507 files and `brain_note` 1671, below the 516 and 1689 of the base before the rule lifecycle door; every owned rules route loads at most its former pin and is pinned at its measured figure, and every hook entry is pinned at its measured figure. The catalogue rows of `core/brain/portability` and `core/dream` change, and the rule writers refuse a partial policy that they would have accepted before.
