# Spec Delta

## RENAMED Requirements

- FROM: `### Requirement: The handle has eighteen groups`
- TO: `### Requirement: The handle has twenty groups`

## MODIFIED Requirements

### Requirement: The door holds the opener and the types

`src/core/rules/index.ts` SHALL export the value `openRules` and type names only: the opener types
`RulesHandle`, `RulesGroups`, `RulesGroupName`, `RulesGroupsOf` and the 20 group interfaces, 75 type
names of the rule lifecycle door and `WriteDispositionPolicy`, each forwarded from the file that declares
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

### Requirement: The handle has twenty groups

The handle `openRules()` returns SHALL have the method `groups` and one method per group, 20 in all: `facts`,
`signals`, `preferencePages`, `preferences`, `pages`, `pageRecords`, `gates`, `checks`, `vaultMap`, `subjects`,
`evidence`, `lifecycle`, `expiry`, `digests`, `capture`, `extraction`, `standing`, `trust`, `mirror` and
`prefilter`, each typed by the group interface of its name, `RulesFactsGroup` to `RulesPrefilterGroup`.
`vaultMap` SHALL load `gates/role-tokens.ts` alone and `pageRecords` SHALL load `memory-page-records.ts` alone.

#### Scenario: The handle is opened

- **WHEN** `openRules()` returns
- **THEN** its keys are the 20 group names and `groups`, each a function

### Requirement: Every rule operation is a member of one group

Each group method SHALL load exactly the files pinned for its group and return their members, each member
the identical binding its file declares. Each value the rule lifecycle door exported, except the seventeen that
left the module, and `storeSignal` of `signal-state.ts`, SHALL be a member of exactly one group: 305 members
in all. The seventeen are the page axes `PAGE_LIFECYCLE`, `isMergeResolved`, `mergePointerLookup` and
`readMergedInto` and the block markers `DEFAULT_BEGIN_MARKER`, `DEFAULT_END_MARKER`, `RULES_BLOCK_ID` and
`RULES_BLOCK_MARKERS`, with `WriteRefusedError` and `OWNER_SCOPE_WRITES_KEY`, which the `core/paths` door exports, `mirrorNote` and `mirrorReportFields`, which
`src/core/brain/log.ts` exports, and the session codec `CODEC_VERSION`, `CODEC_ESC`, `CODEC_ESC_LITERAL`,
`compress` and `expand`, which the `core/text` door exports; no group SHALL hold any of them. `groups` SHALL return the members of the
named groups in one object.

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

### Requirement: Owned routes stay within their pins

Each owned route SHALL load no more source files than its pin, measured in a fresh process under the
resolve tracer, and its output and exit code SHALL equal the captured ones.

#### Scenario: The owned commands

- **WHEN** the CLI commands `brain feedback`, `apply-evidence`, `retention`, `reject`, `merge`, `audit`, `lifecycle`, `expire`, `rules`, `standing-rules`, `extract-signals`, `signal` and `lessons` run against the route fixture
- **THEN** they load no more than 478, 363, 393, 482, 463, 363, 470, 460, 335, 408, 491, 396 and 464 source files

#### Scenario: The owned tools

- **WHEN** the MCP tools `brain_feedback`, `brain_apply_evidence`, `brain_expire`, `brain_retention`, `brain_audit`, `brain_extract_signals`, `brain_lifecycle` and `brain_rules` run in a fresh server process
- **THEN** they load no more than 1657, 1656, 1663, 1655, 1655, 1682, 1661 and 1655 source files

#### Scenario: A route loads more than its pin

- **WHEN** a handler gains a file its run loads beyond its pin
- **THEN** the route test of that route fails
