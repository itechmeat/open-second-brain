# Design

## Context

The rule lifecycle door declared `core/rules` with one door. Ten files of the module import the claims door by value, and the rules door re-exports from each of them, so the static closure of the rules door holds the claims door. Every point that loads the rules door loads the claims code: `brain note` went from 516 to 587 traced files, `brain_note` from 1689 to 1699, and twelve hook points carry claims files as accepted loads. This change removes every value import of the claims door from `core/rules` without changing behaviour.

## Decisions

1. **What must go.** Every value import of the claims door from a `core/rules` file. There are ten such files: `preference.ts`, `lessons.ts`, `lessons-promotion.ts`, `merge.ts`, `active.ts`, `preferences-collect.ts`, `lifecycle/correction.ts`, `lifecycle/tombstone-read.ts`, `lifecycle/validity.ts` (a forward) and `trust/retrieval-gate.ts`. While any one remains, the rules door's static closure holds the claims door. `lifecycle/correction.ts` uses six claims operations beyond the three the rule lifecycle design named: `buildClaimGraph`, `whatContests`, `whatReplaced`, `readClaimEvents`, `appendClaimEvent` and `ClaimWindowRefusal`.
2. **Port type.** `src/core/rules/claims-port.ts` holds whole-statement type imports only. `RuleClaimsPort` has read-only members, each typed `typeof` the claims door binding: `loadSchemaPack`, `listDeadEnds`, `buildEntityIndex`, `guardEntityMerge`, `mergeFrontmatterTiered`, `FrontmatterTierConflictError`, `buildClaimGraph`, `whatContests`, `whatReplaced`, `readClaimEvents`, `appendClaimEvent`, `ClaimWindowRefusal`, `correctionEndState` and `isValidityPoint`. `RuleCallerPort = RulePolicyPort & RuleClaimsPort`. The rules door exports both as types, a stated contract addition of the rules door. `isPreferenceVisible`, `chainVerdict` and `sortByProvenanceTrust` are pure facts with no storage, environment or module state, so they are lowered to the kernel (decision 7) instead of joining the port: `collectPreferences` reads `isPreferenceVisible` with no `policy` in reach, and the hand-composed policies of the active digest readers carry no claims operation.
3. **Carrier.** The object the writers already take as `policy`. The rules `Pick` types widen with exactly the claims members each function reads: `PreferencePolicy` with `loadSchemaPack`, `mergeFrontmatterTiered` and `FrontmatterTierConflictError`; `LessonsPolicy` and `LessonsPromotionPolicy` with `listDeadEnds`; `MergeOptions.policy` becomes `RuleCallerPort`, because the merge hands the same object to the preference write and the active digest; the `policy` of `CorrectInput` widens `ActivePolicy` with the eight correction members. `ActivePolicy` and `DeliveryPolicy` do not change. No new parameter, no new field name. The derived fact of claims types the policy its host's preference write receives as `DerivedPreferencePolicy`, the policy operations with the three preference write members, declared from its own claims bindings.
4. **Composition.** `openRulePolicy()` in `src/cli/brain/helpers.ts` and `src/mcp/tool-contract.ts` returns `RuleCallerPort`: it loads the policy door and the claims door by literal `await import` at the demand point and returns `{ ...(await handle.rulePolicy()), loadSchemaPack, ... }`. On the tool side the claims members are composed in `src/mcp/rule-claims-operations.ts`, which `openRulePolicy()` loads by literal `await import` and no tool registry imports: `tool-contract.ts` is imported by most tool files, and naming the claims readers there would make every one of them a note-content surface for the visibility census. `scripts/store-golden.ts` composes the three preference write members the same way. The helpers' dynamic claims door edges give the one `route` line of the claims door in the load comparison.
5. **Tests.** `tests/helpers/rule-policy.ts` builds `testRulePolicy` the same way, with one static import of the claims door in the helper (tests are no load point), and types it `RuleCallerPort`. Every existing `policy: testRulePolicy` use stays as it is.
6. **Writer paths.** The writer paths whose annotations carry the joined operations into a widened `Pick` change their annotation from `RulePolicyPort` to `RuleCallerPort`, by an `import type` line or the inline type import the file already uses. Nothing else in those files changes.
7. **Pure facts.** The pure claims facts that a function without a context reads, and the ones the brief names, are lowered to the kernel into existing files of their subject (the kernel additions below), so no route loads a file it did not load before. The claims files that held a name the claims door keeps re-export it by name from the kernel door.
8. **Acceptance.** `brain note` traced at 516 files or fewer and `brain_note` at 1689 or fewer; no route traces more files after the kernel cuts than before them; every owned rules route stays at or below its pin, and the pins are set to the measured figures. The accepted claims loads of the rule lifecycle accept file are gone at every point, the hook points included.

## Policy handle members

These members join the policy handle for the notes, link graph and portability modules. They are contract additions of the policy handle that load with their group at the demand point. `RulePolicyPort` is not widened.

| Group | Member | Defining file | Loader change |
| --- | --- | --- | --- |
| settings | `loadNotesConfigSafe` | `load.ts` | none (`load.ts` loaded) |
| settings | `BRAIN_HEALTH_DEFAULTS` | `blocks/health.ts` | add its literal import |
| settings | `BrainConfigError` | `errors.ts` | add its literal import |
| settings | `REVIEW_LANE` | `write-gate.ts` | none (`write-gate.ts` loaded) |
| settings | `resolveLinkGraph`, `BRAIN_LINK_GRAPH_DEFAULTS` | `blocks/link-graph.ts` | add `import("./blocks/link-graph.ts")` |
| scope | `matchScope`, `mayDescend` | `vault-scope/index.ts` | none |
| scope | `pathCovers` | `vault-scope/defaults.ts` | add `import("./vault-scope/defaults.ts")` |
| binding | `checkWriteBinding`, `GovernedPathWriteRefusedError` | `write-binding/index.ts` | none |
| protection | `guardBrainContextSnippet` | `safety/context-guard.ts` | add `import("./safety/context-guard.ts")` |

The five added literal imports are demand-point loaders of the policy handle. The load comparison prints one `route` line for each, with the files its static closure holds: `blocks/health.ts` 73, `blocks/link-graph.ts` 73, `errors.ts` 70, `safety/context-guard.ts` 41 and `vault-scope/defaults.ts` 163. Each file is already in the closure its group loads (`load.ts` reads every settings block, `vault-scope/index.ts` imports its defaults), so no route grows: every traced route of `evidence.md` loads three files fewer after the kernel cuts with the loaders in place than on the base, and the policy door load tests are unchanged.

## Kernel additions

Each moved binding keeps its body byte for byte apart from its import lines; no kernel file is created. The one exception is the modifier letter apostrophe of the quote class, built from its code point instead of a string escape, because the OpenClaw bundle inlines the constant and the bundle stays ASCII.

| Kernel file | Names | From |
| --- | --- | --- |
| `core/text/normalize.ts` | `topicKey`, `normalizeEntityShape`, `foldQuoteVariants`, `foldQuoteVariantsByClass`, `QUOTE_VARIANT_FOLD_TARGET`, `QUOTE_VARIANT_FOLD_TARGET_DOUBLE` with their private quote class | `claims/entities/topic-key.ts` (deleted), `claims/entities/canonical.ts` |
| `core/text/untrusted-source.ts` | `ENTITY_CONTAMINATION_FRONTMATTER_KEY`, `hasEntityContaminationMarker`, `PROVENANCE_LEVELS`, `asProvenanceLevel`, `provenanceTrustRank`, `ProvenanceLevel`, `provenanceLevelOf`, `sortByProvenanceTrust` | `claims/truth/contamination.ts`, `claims/truth/provenance-level.ts` (deleted), `claims/truth/trust-order.ts` (deleted) |
| `core/paths/time.ts` | `VALID_FROM_KEY`, `VALID_UNTIL_KEY`, `boundaryToMs`, `isValidAt`, `ValidityBounds` | `claims/truth/frontmatter-validity.ts` (deleted) |
| `core/paths/visibility.ts` | `BRAIN_TOMBSTONE_STATUS`, `LIFECYCLE_STATUS_KEY`, `LIFECYCLE_STATUS_KEY_NORMALIZED`, `TOMBSTONED_AT_KEY`, `TOMBSTONE_REASON_KEY`, `LifecycleState`, `readLifecycleState`, `isTombstoned`, `SUPERSEDED_BY_KEY`, `MAX_CHAIN_DEPTH`, `readScalar`, `normalizeChainLink`, `resolveChainTip` and the chain types, `chainVerdict`, `couplingVerdict` and their types | `brain/types.ts`, `claims/truth/memory-lifecycle-state.ts` (deleted), `claims/truth/correction-coupling.ts` (deleted) |
| `core/paths/agent-scope.ts` | `preferenceOwner`, `isPreferenceVisible`, `PreferenceOwnerField` | `claims/owner-scoped-facts.ts` |

The topic key sits beside the dedup normaliser because both build comparison keys from user text; the contamination marker, the provenance level and its trust ordering sit beside the untrusted-source stamps because each is a trust stamp of a page; the validity window sits beside the time helpers; the lifecycle state, the chain walk and the serve-with-correction verdict sit beside content visibility because each decides what a consumer reaches; the owner check of a preference sits beside agent ownership.

`brain/types.ts` and `claims/owner-scoped-facts.ts` re-export their names by name from the kernel door, and the claims door forwards the lifecycle state vocabulary, the serve-with-correction verdict and the trust ordering from `claims/owner-scoped-facts.ts`, the claims file that already re-exports the owner check of a preference from the paths door, by name from the paths and text doors, so their importers and the claims door inventory keep the same names. A door forwards only files of its own module, and the claim attribution census refuses a forwarding file under the truth folder, so the three truth files that held these names are deleted and the existing forwarding file outside that folder carries them; no claims file is added. The claims door changes its contract: it no longer exports the topic key and quote folds, the contamination marker predicate, the chain walk names, the provenance level and the validity window, and every importer takes them from the text or the paths door. The claims declaration loses its exception for `core/graph/agent-scope.ts`, which no claims file imports any more.

## Hook entries

`assembleActiveContext` of `hooks/lib/active-context.ts` stays synchronous and takes the dead-ends reader in its options (`listDeadEnds`), which the lessons digest reads when it renders on demand on a store-only machine; a render reached without it is refused with a named error, which the entries' fail-open paths treat as any other assembly failure. Whether the digest renders on demand is decided by `digestsRenderedOnDemand` of an inner rules file, which a hook may not import without a new boundary breach, so the two entries that assemble the memory context, `hooks/active-inject.ts` and `hooks/subagent-inject.ts`, load the claims door by literal `await import` before the call on their memory path and pass the reader. Their static closures hold no claims door file any more; at run time the import adds the claims door files the entry does not load otherwise, measured in `evidence.md`.

## Census recognition

The lane census of durable writes resolves a call of a `RuleClaimsPort` member on the `policy` a function receives (`opts.policy.listDeadEnds(...)`) to the claims door function of that name, the edge the static import of the door had, so the decision reads of the rule writers stay listed; a fixture test holds the port call and a static import to the same read. The composition in `rule-claims-operations.ts` passes the claims readers as values, which the census counts as calls by its stated rule, so a tool handler that opens the rule policy lists a caller read beside its writes. Four rows that listed no read before are classified again by hand: the dead-letter record, the session mining outcome and the session surveys as call records, and the receipt shard rewrite as a primitive, each note naming the composition as the read listed.

## Module catalogue

`core/brain/portability` no longer imports `core/claims`: its one claims name was the topic key, which this change lowers to `core/text`. Its catalogue row therefore drops `core/claims` and adds `core/text`, in `docs/module-catalogue.json` by `scripts/catalogue/measure.py fill` and in the table of `docs/module-catalogue.md` by `render`, as `docs/module-graduation.md` gives; `bun run boundaries:catalogue` passes on both forms.

## Stop rules

- A binding that a kernel file would need from outside its own kernel module stays where it is and is reported.
- A rule writer use site whose function receives no `policy` context stops that work and is reported; no parameter is added across callers.
- An `added` line in the load comparison means a rules file still reaches the claims door statically or a kernel file imports outside its module; the import is fixed, never accepted.
- A route test above its old pin means the composition loads more than the head did; it is reported, never raised.
- No baseline entry, allow-list entry, exception, skipped test or raised pin is added to pass a check.
