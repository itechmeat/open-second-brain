# Spec Delta

## ADDED Requirements

### Requirement: The kernel doors hold the claims facts the rule writers read

The doors of `core/text` and `core/paths` SHALL export, from existing kernel files with no import outside the kernel, the pure claims facts that the rule writers and their readers use by value, in addition to the names their inventories held before. Each moved binding SHALL keep its signature and semantics. No other door SHALL forward these names.

#### Scenario: The added rows of the kernel inventories

- **WHEN** the inventories of the `core/text` and `core/paths` doors are compared with their pinned lists in `tests/contract/kernel-doors.test.ts`
- **THEN** besides the names they held before, they include the rows of the following table
- **AND** a class listed as a value also supplies its type

| Module | Values | Types |
| --- | --- | --- |
| `core/text` | `topicKey`, `normalizeEntityShape`, `foldQuoteVariants`, `foldQuoteVariantsByClass`, `QUOTE_VARIANT_FOLD_TARGET`, `QUOTE_VARIANT_FOLD_TARGET_DOUBLE`, `ENTITY_CONTAMINATION_FRONTMATTER_KEY`, `hasEntityContaminationMarker`, `PROVENANCE_LEVELS`, `asProvenanceLevel`, `provenanceTrustRank`, `provenanceLevelOf`, `sortByProvenanceTrust` | `ProvenanceLevel` |
| `core/paths` | `VALID_FROM_KEY`, `VALID_UNTIL_KEY`, `boundaryToMs`, `isValidAt`, `BRAIN_TOMBSTONE_STATUS`, `LIFECYCLE_STATUS_KEY`, `LIFECYCLE_STATUS_KEY_NORMALIZED`, `TOMBSTONED_AT_KEY`, `TOMBSTONE_REASON_KEY`, `isTombstoned`, `readLifecycleState`, `SUPERSEDED_BY_KEY`, `MAX_CHAIN_DEPTH`, `readScalar`, `normalizeChainLink`, `resolveChainTip`, `chainVerdict`, `couplingVerdict`, `isPreferenceVisible`, `preferenceOwner` | `ValidityBounds`, `LifecycleState`, `ChainLookup`, `ChainLookupEntry`, `ResolveChainTipResult`, `ChainResolution`, `CouplingInput`, `CouplingVerdict`, `PreferenceOwnerField` |

#### Scenario: A lowered fact imports outside the kernel

- **WHEN** a kernel file that holds a lowered claims fact imports a file outside the kernel
- **THEN** the boundary gate reports the edge

#### Scenario: A claims importer of a lowered fact

- **WHEN** a module reads `preferenceOwner`, `isTombstoned` or `sortByProvenanceTrust`
- **THEN** it imports the name from the `core/paths` or `core/text` door, and the claims door does not export it

### Requirement: The paths contract states the preconditions of its lowered predicates

The contract page of `core/paths` SHALL state the caller preconditions of `chainVerdict` and `isPreferenceVisible`, which check nothing beyond their arguments: `chainVerdict` trusts a resolution walked over a chain lookup built only from the pages the caller may read at its reach, and `isPreferenceVisible` takes a requested scope already normalized by `normalizeAgentScope` and decides ownership only, after the caller has refused a preference file it may not read.

#### Scenario: A reader of the paths contract

- **WHEN** a caller reads `docs/modules/core/paths.md` before calling `chainVerdict` or `isPreferenceVisible`
- **THEN** the page names the reach-filtered chain lookup, the normalized scope and the readability check the caller must supply
