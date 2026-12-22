# Spec Delta

## MODIFIED Requirements

### Requirement: The handle has its pinned groups

The handle `openRules()` returns SHALL have the method `groups` and one method per group, 24 in all: `facts`, `signals`, `preferencePages`, `preferences`, `pages`, `pageRecords`, `gates`, `checks`, `vaultMap`, `subjects`, `evidence`, `lifecycle`, `expiry`, `digests`, `capture`, `extraction`, `standing`, `trust`, `mirror`, `prefilter`, `retrieval`, `recordReads`, `pinnedRead` and `personRules`, each typed by the group interface of its name.

#### Scenario: The handle is opened

- **WHEN** `openRules()` returns
- **THEN** its keys are the 24 group names and `groups`, each a function

#### Scenario: Groups of one file

- **WHEN** the groups `vaultMap`, `pageRecords` and `personRules` resolve
- **THEN** their methods import `gates/role-tokens.ts`, `memory-page-records.ts` and `rule-subject.ts` alone

### Requirement: Every rule operation is a member of one group

Each group method SHALL load exactly the files pinned for its group and return their members, each the identical binding its file declares. Each value the rule lifecycle door exported and `storeSignal` SHALL be a member of exactly one of the first 20 groups, 281 members in all, except the 41 that left the module, which no group SHALL hold. The other four groups are read groups, whose members repeat bindings. `groups` SHALL return the members of the named groups in one object.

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

#### Scenario: A lowered name

- **WHEN** the group `mirror` resolves
- **THEN** it holds `mirrorSignal` and `resolveSharedNamespace` only

#### Scenario: The write refusal and the owner gate key

- **WHEN** the group `gates` resolves
- **THEN** it holds 8 members, and neither `WriteRefusedError` nor `OWNER_SCOPE_WRITES_KEY` is among them

#### Scenario: The retrieval gate alone

- **WHEN** the group `retrieval` resolves in a fresh process
- **THEN** the only files its method imports are `trust/retrieval-gate.ts` and `trust/retrieval-receipts.ts`, and its shared members are identical to those of `trust` and `facts`

#### Scenario: The rules about the person alone

- **WHEN** the group `personRules` resolves in a fresh process
- **THEN** it holds `foldRuleSubjects`, `heldBackFromAboutMe` and `PERSON_FACETS`, identical to those of `subjects`, and the door exports its type

#### Scenario: The guard still knows every page

- **WHEN** a note tool names a page of the view inside the vault
- **THEN** the guard of the group `gates` refuses it with the message it had before
