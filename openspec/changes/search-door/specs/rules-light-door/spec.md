# Spec Delta

## RENAMED Requirements

- FROM: `### Requirement: The handle has twenty groups`
- TO: `### Requirement: The handle has its pinned groups`

## MODIFIED Requirements

### Requirement: The door holds the opener and the types

`src/core/rules/index.ts` SHALL export the value `openRules` and type names only: the opener types
`RulesHandle`, `RulesGroups`, `RulesGroupName`, `RulesGroupsOf` and the 23 group interfaces, 74 type
names of the rule lifecycle door, `RankAdjustExclusion`, `RankAdjustVerdict` and `WriteDispositionPolicy`, each forwarded from the file that declares
it. The types `MergePointerLookup`, `PageLifecycle` and `RulesBlockId` SHALL be exports of the `core/paths`
door and the type `MirrorOutcome` an export of `src/core/brain/log.ts`, never of this door. No value the rule
lifecycle door exported SHALL be an export of the door. Loading the door SHALL load the door and
`src/core/rules/open.ts` and no other source file.

#### Scenario: The inventory is checked

- **WHEN** the exports of the door are compared with the pinned inventory
- **THEN** the only value is `openRules` and every type name is forwarded from the file that declares it

#### Scenario: A value returns to the door

- **WHEN** a value re-export such as `appendApplyEvidence` is added to the door
- **THEN** the door test fails on the inventory of values

#### Scenario: The door is loaded

- **WHEN** the static closure of the door is computed
- **THEN** it holds `src/core/rules/index.ts` and `src/core/rules/open.ts`

### Requirement: The handle has its pinned groups

The handle `openRules()` returns SHALL have the method `groups` and one method per group, 23 in all: `facts`, `signals`, `preferencePages`, `preferences`, `pages`, `pageRecords`, `gates`, `checks`, `vaultMap`, `subjects`, `evidence`, `lifecycle`, `expiry`, `digests`, `capture`, `extraction`, `standing`, `trust`, `mirror`, `prefilter`, `retrieval`, `recordReads` and `pinnedRead`, each typed by the group interface of its name. `vaultMap` SHALL load `gates/role-tokens.ts` alone and `pageRecords` SHALL load `memory-page-records.ts` alone.

#### Scenario: The handle is opened

- **WHEN** `openRules()` returns
- **THEN** its keys are the 23 group names and `groups`, each a function

### Requirement: Every rule operation is a member of one group

Each group method SHALL load exactly the files pinned for its group and return their members, each the identical binding its file declares. Each value the rule lifecycle door exported and `storeSignal` of `signal-state.ts` SHALL be a member of exactly one of the first 20 groups, 300 members in all, except the 22 that left the module. Seventeen of these are the page axes, the block markers, `WriteRefusedError` and `OWNER_SCOPE_WRITES_KEY`, the note mirror and the session codec that earlier changes moved to kernel doors or to `src/core/brain/log.ts`. Five are the mode vocabulary of the search trust gate, which `src/core/search/trust-gate-mode.ts` declares: `SEARCH_TRUST_GATE_MODE`, `SEARCH_TRUST_GATE_MODE_CONFIG`, `SEARCH_TRUST_GATE_MODE_ENV`, `isSearchTrustGateMode` and `resolveSearchTrustGateLegacyEnabled`. No group SHALL hold any of the 22. `groups` SHALL return the members of the named groups in one object.

The groups `retrieval`, `recordReads` and `pinnedRead` are read groups: each member SHALL repeat the identical binding of a member of another group or of a file the design names, so that a reader loads fewer files.

#### Scenario: A group is loaded

- **WHEN** a group method resolves
- **THEN** its members are exactly the names pinned for its files, each identical to the export of its file

#### Scenario: The added member

- **WHEN** the group `signals` resolves
- **THEN** it holds `storeSignal`, identical to the export of `signal-state.ts`

#### Scenario: Two groups are loaded together

- **WHEN** `groups("signals", "gates")` resolves
- **THEN** it holds the members of both groups, identical to those of each group

#### Scenario: A lowered name

- **WHEN** the groups `facts` and `mirror` resolve
- **THEN** `facts` holds 36 members of 13 files and `mirror` holds `mirrorSignal` and `resolveSharedNamespace` only

#### Scenario: The write refusal and the owner gate key

- **WHEN** the group `gates` resolves
- **THEN** it holds 8 members, and neither `WriteRefusedError` nor `OWNER_SCOPE_WRITES_KEY` is among them

#### Scenario: The retrieval gate alone

- **WHEN** the group `retrieval` resolves in a fresh process
- **THEN** the only files its method imports are `trust/retrieval-gate.ts` and `trust/retrieval-receipts.ts`, and its shared members are identical to those of `trust` and `facts`
