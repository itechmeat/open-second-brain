# Spec Delta

## MODIFIED Requirements

### Requirement: Every claims operation is a member of one group

The handle `openClaims()` returns SHALL have the method `groups` and one method for each of its 24 groups. Each group method SHALL load exactly the files pinned for its group and return their members, each member the identical binding its file declares. The 142 members SHALL each be in exactly one of the first 23 groups. The group `entityReads` is a read group: it SHALL repeat the bindings a search reads, `listEntities`, `resolvePersonDerivedIndex`, `ENTITY_STATUS_SCOPE`, `entityStatusInScope`, `normalizeEntityName`, `derivePersonNameVariants`, `isPersonCategory` and `personNameComparisonForm`, without loading `entities/page-scope.ts`. `groups` SHALL return the members of the named groups in one object.

#### Scenario: The handle is opened

- **WHEN** `openClaims()` returns
- **THEN** its keys are `groups` and the group names `schemaPack`, `schemaAdmin`, `deadEnds`, `attributes`, `labels`, `labelSuggest`, `derivedFacts`, `designNotes`, `claimGraph`, `tensions`, `tensionVerdicts`, `ledger`, `truth`, `guards`, `entityNames`, `entityScope`, `entityIndex`, `entityLexicon`, `entities`, `entityMerge`, `extraction`, `decomposition`, `beliefs` and `entityReads`, each a function

#### Scenario: A group is loaded

- **WHEN** a group method resolves
- **THEN** its members are exactly the names pinned for its files, each identical to the export of its file

#### Scenario: Two groups are loaded together

- **WHEN** `groups("ledger", "guards")` resolves
- **THEN** it holds the members of both groups, identical to those of each group
