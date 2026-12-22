# Spec Delta

## MODIFIED Requirements

### Requirement: Every rule operation is a member of one group

Each group method SHALL load exactly the files pinned for its group and return their members, each member
the identical binding its file declares. Each value the rule lifecycle door exported, except the fifteen that
left the module, and `storeSignal` of `signal-state.ts`, SHALL be a member of exactly one group: 307 members
in all. The fifteen are the page axes `PAGE_LIFECYCLE`, `isMergeResolved`, `mergePointerLookup` and
`readMergedInto` and the block markers `DEFAULT_BEGIN_MARKER`, `DEFAULT_END_MARKER`, `RULES_BLOCK_ID` and
`RULES_BLOCK_MARKERS`, which the `core/paths` door exports, `mirrorNote` and `mirrorReportFields`, which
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

### Requirement: Owned routes stay within their pins

Each owned route SHALL load no more source files than its pin, measured in a fresh process under the
resolve tracer, and its output and exit code SHALL equal the captured ones.

#### Scenario: The owned commands

- **WHEN** the CLI commands `brain feedback`, `apply-evidence`, `retention`, `reject`, `merge`, `audit`, `lifecycle`, `expire`, `rules`, `standing-rules`, `extract-signals`, `signal` and `lessons` run against the route fixture
- **THEN** they load no more than 536, 369, 398, 537, 527, 369, 538, 518, 339, 414, 548, 400 and 532 source files

#### Scenario: The owned tools

- **WHEN** the MCP tools `brain_feedback`, `brain_apply_evidence`, `brain_expire`, `brain_retention`, `brain_audit`, `brain_extract_signals`, `brain_lifecycle` and `brain_rules` run in a fresh server process
- **THEN** they load no more than 1664, 1663, 1686, 1662, 1662, 1705, 1668 and 1662 source files

#### Scenario: A route loads more than its pin

- **WHEN** a handler gains a file its run loads beyond its pin
- **THEN** the route test of that route fails
