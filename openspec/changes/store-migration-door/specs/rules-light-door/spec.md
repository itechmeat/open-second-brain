# Spec Delta

## MODIFIED Requirements

### Requirement: The handle has its pinned groups

The handle `openRules()` returns SHALL have the method `groups` and one method per group, 24 in all: `facts`, `signals`, `preferencePages`, `preferences`, `pages`, `pageRecords`, `gates`, `checks`, `vaultMap`, `subjects`, `evidence`, `lifecycle`, `expiry`, `digests`, `capture`, `extraction`, `standing`, `trust`, `mirror`, `prefilter`, `retrieval`, `recordReads`, `pinnedRead` and `preferenceText`, each typed by the group interface of its name. `vaultMap` SHALL load `gates/role-tokens.ts` alone and `pageRecords` SHALL load `memory-page-records.ts` alone.

#### Scenario: The handle is opened

- **WHEN** `openRules()` returns
- **THEN** its keys are the 24 group names and `groups`, each a function

#### Scenario: Groups of one file

- **WHEN** the groups `vaultMap`, `pageRecords` and `personRules` resolve
- **THEN** their methods import `gates/role-tokens.ts`, `memory-page-records.ts` and `rule-subject.ts` alone

### Requirement: Every rule operation is a member of one group

Each group method SHALL load exactly the files pinned for its group and return their members, each the identical binding its file declares. Each value the rule lifecycle door exported and `storeSignal` of `signal-state.ts` SHALL be a member of exactly one of the first 20 groups, 300 members in all, except the 22 that left the module. Seventeen of these are the page axes, the block markers, `WriteRefusedError` and `OWNER_SCOPE_WRITES_KEY`, the note mirror and the session codec that earlier changes moved to kernel doors or to `src/core/brain/log.ts`. Five are the mode vocabulary of the search trust gate, which `src/core/search/trust-gate-mode.ts` declares: `SEARCH_TRUST_GATE_MODE`, `SEARCH_TRUST_GATE_MODE_CONFIG`, `SEARCH_TRUST_GATE_MODE_ENV`, `isSearchTrustGateMode` and `resolveSearchTrustGateLegacyEnabled`. No group SHALL hold any of the 22. `groups` SHALL return the members of the named groups in one object.

The groups `retrieval`, `recordReads` and `preferenceText` are read groups: each member SHALL repeat the identical binding of a member of another group or of a file the design names, so that a reader loads fewer files.

#### Scenario: A group is loaded

- **WHEN** a group method resolves
- **THEN** its members are exactly the names pinned for its files, each identical to the export of its file

#### Scenario: The added member

- **WHEN** the group `signals` resolves
- **THEN** it holds `storeSignal`, identical to the export of `signal-state.ts`

#### Scenario: Two groups are loaded together

- **WHEN** `groups("signals", "gates")` resolves
- **THEN** it holds the members of both groups, identical to those of each group

#### Scenario: The names that left earlier

- **WHEN** all groups resolve
- **THEN** none holds one of the 22 names that left before: the page axes, the block markers, `WriteRefusedError`, `OWNER_SCOPE_WRITES_KEY`, the note mirror, the session codec, and `SEARCH_TRUST_GATE_MODE`, `SEARCH_TRUST_GATE_MODE_CONFIG`, `SEARCH_TRUST_GATE_MODE_ENV`, `isSearchTrustGateMode` and `resolveSearchTrustGateLegacyEnabled`, which `src/core/search/trust-gate-mode.ts` declares

#### Scenario: The view page names

- **WHEN** the group `facts` resolves
- **THEN** it holds 17 members of 11 files, and none of the 19 page names and page path checks of the view, which the `core/paths` door exports

#### Scenario: The rules about the person alone

- **WHEN** the group `personRules` resolves in a fresh process
- **THEN** it holds `foldRuleSubjects`, `heldBackFromAboutMe` and `PERSON_FACETS`, identical to those of `subjects`, and the door exports its type

#### Scenario: The guard still knows every page

- **WHEN** a note tool names a page of the view inside the vault
- **THEN** the guard of the group `gates` refuses it with the message it had before

#### Scenario: A lowered name

- **WHEN** the groups `facts` and `mirror` resolve
- **THEN** `facts` holds 36 members of 13 files and `mirror` holds `mirrorSignal` and `resolveSharedNamespace` only

#### Scenario: The write refusal and the owner gate key

- **WHEN** the group `gates` resolves
- **THEN** it holds 8 members, and neither `WriteRefusedError` nor `OWNER_SCOPE_WRITES_KEY` is among them

#### Scenario: The retrieval gate alone

- **WHEN** the group `retrieval` resolves in a fresh process
- **THEN** the only files its method imports are `trust/retrieval-gate.ts` and `trust/retrieval-receipts.ts`, and its shared members are identical to those of `trust` and `facts`

## ADDED Requirements

### Requirement: The preference bodies have a read group

The group `preferenceText` SHALL be a read group that holds `preferencePageBody` and `withPreferenceProse`, each the identical binding `preference-body.ts` declares, and its method SHALL import that file alone. The door SHALL export the type `RulesPreferenceTextGroup`.

#### Scenario: A legacy page is written back

- **WHEN** a caller loads the group `preferenceText` in a fresh process
- **THEN** `preference.ts` is not loaded for it, and both members are identical to those of the group that held them before
