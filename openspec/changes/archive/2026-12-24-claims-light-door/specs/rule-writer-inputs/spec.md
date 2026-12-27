# Spec Delta

## MODIFIED Requirements

### Requirement: Rule writers take claims operations from their caller

The files of `core/rules` SHALL read every claims operation they use from the context their functions already take as `policy`, and SHALL import the claims door by type only. The rules door SHALL export, as types only, `RuleClaimsPort`, whose read-only members are each typed as the member of that name of a claims group (`Claims<Name>Group["<member>"]`), and `RuleCallerPort`, the intersection of `RulePolicyPort` and `RuleClaimsPort`.

#### Scenario: No value import of the claims door

- **WHEN** the imports of every file under `src/core/rules/` are listed
- **THEN** no file has a value import of the claims door or of a claims file
- **AND** the pure claims facts that functions without a context read come from the `core/text` and `core/paths` doors

#### Scenario: The port is a type

- **WHEN** a caller imports `RuleClaimsPort` or `RuleCallerPort` from the rules door
- **THEN** the import is a whole-statement type import, the rules door inventory lists both as types, and the import loads no claims code

#### Scenario: The port members

- **WHEN** the members of `RuleClaimsPort` are listed
- **THEN** they are exactly `loadSchemaPack`, `listDeadEnds`, `buildEntityIndex`, `guardEntityMerge`, `mergeFrontmatterTiered`, `FrontmatterTierConflictError`, `buildClaimGraph`, `whatContests`, `whatReplaced`, `readClaimEvents`, `appendClaimEvent`, `ClaimWindowRefusal`, `correctionEndState` and `isValidityPoint`, each typed as the member of that name of its claims group

### Requirement: The claims door exports only names the claims module declares

The claims door and the groups of its handle SHALL hold no name declared outside the claims module. The claims module SHALL hold no file that only forwards names from another module, apart from `schema-vocab.ts`, which stays for its recorded importers outside the module and which no file of the module imports. Every name lowered to the kernel SHALL be taken by every importer from the `core/paths` or `core/text` door that declares it.

#### Scenario: The claims door inventory

- **WHEN** the claims door inventory test compares the door and the groups with their pinned lists
- **THEN** the groups hold 142 members and the door 37 inventory types, each declared by the claims file it is pinned to
- **AND** none of them is `isPreferenceVisible`, `preferenceOwner`, `LIFECYCLE_STATUS_KEY`, `LIFECYCLE_STATUS_KEY_NORMALIZED`, `TOMBSTONED_AT_KEY`, `TOMBSTONE_REASON_KEY`, `isTombstoned`, `readLifecycleState`, `chainVerdict`, `couplingVerdict`, `provenanceLevelOf`, `sortByProvenanceTrust`, `LifecycleState`, `ChainResolution`, `CouplingInput` or `CouplingVerdict`, nor the topic key and its quote folds, the contamination marker predicate, the chain walk names, the provenance level and the validity window

#### Scenario: The forwards that predate this change

- **WHEN** the members of the groups are read
- **THEN** none is `readLabels`, `normalizeSchemaToken`, `SCHEMA_VOCAB_CATEGORIES` or `isKnownSchemaToken`, and the door exports no type `BrainSchemaVocabulary`

#### Scenario: An importer of the owner check

- **WHEN** a command, a tool or a module reads `preferenceOwner` or `isPreferenceVisible`
- **THEN** it imports the name from `core/paths/index.ts`, and no file named `owner-scoped-facts.ts` exists under `src/core/claims/`

### Requirement: The lane census reads port calls

The lane census of durable writes SHALL resolve a call of a `RuleClaimsPort` member, declared `readonly <name>: Claims<Name>Group["<name>"]`, on the `policy` a function receives to the function the claims opener forwards under that name, so the decision reads of the rule writers stay listed. A member the opener does not forward, and one declared in any other form, SHALL fail the census.

#### Scenario: A port call and a static import

- **WHEN** the census scans a fixture that reads `listEnds` once through `opts.policy.listEnds(...)` and once through a static import of its file
- **THEN** both resolve to the same claims read

#### Scenario: A member the opener lacks

- **WHEN** a fixture port names a member the claims opener does not forward, or declares one in another form
- **THEN** the census fails naming the member, whether a function calls it or not
