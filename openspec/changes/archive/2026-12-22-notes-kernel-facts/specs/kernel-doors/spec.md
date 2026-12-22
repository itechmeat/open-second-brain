# Spec Delta

## ADDED Requirements

### Requirement: The paths door holds the page, tier and block facts

The door of `core/paths` SHALL export, from existing kernel files with no import outside the kernel, the pure facts of a memory page, of a frontmatter tier and of a managed rules block that the notes files, the rule writers, the claims files and the installer read by value, in addition to the names its inventory held before. Each moved binding SHALL keep its signature and semantics. Neither the rules door, a group of its handle nor the claims door SHALL hold these names.

#### Scenario: The added row of the paths inventory

- **WHEN** the inventory of the `core/paths` door is compared with its pinned list in `tests/contract/kernel-doors.test.ts`
- **THEN** besides the names it held before, it includes the row of the following table

| Module | Values | Types |
| --- | --- | --- |
| `core/paths` | `DEFAULT_BEGIN_MARKER`, `DEFAULT_END_MARKER`, `RULES_BLOCK_ID`, `RULES_BLOCK_MARKERS`, `PAGE_LIFECYCLE`, `PAGE_TIER`, `isMergeResolved`, `mergePointerLookup`, `readMergedInto`, `DEFAULT_TIER_MAP`, `FRONTMATTER_TIERS`, `resolveFieldTier`, `tieredFieldsForKind` | `RulesBlockId`, `MergePointerLookup`, `PageLifecycle`, `PageTier`, `FrontmatterTier`, `TierPack` |

#### Scenario: A pure page, tier or block fact from the paths door

- **WHEN** a caller imports `RULES_BLOCK_MARKERS`, `PAGE_TIER` and `resolveFieldTier` with the types `RulesBlockId`, `PageTier` and `FrontmatterTier` from `core/paths/index.ts` by relative path
- **THEN** those imports type-check, each value is the binding its kernel file defines, and the same names are absent from the rules door, the groups of its handle and the claims door

### Requirement: The paths door holds the write refusal facts and the caller checks

The door of `core/paths` SHALL export, from existing kernel files, the refusal vocabulary of a write with its error class, the key of the owner write gate and the two checks of a value a caller supplies, in addition to the names its inventory held before.

#### Scenario: The added row of the inventory

- **WHEN** the inventory of the `core/paths` door is compared with its pinned list in `tests/contract/kernel-doors.test.ts`
- **THEN** besides the names it held before, it includes the row of the following table

| Module | Values | Types |
| --- | --- | --- |
| `core/paths` | `requireOwnerProtection`, `requirePolicyOperations`, `OWNER_SCOPE_WRITES_KEY`, `WRITE_REFUSAL_CODE_LIST`, `WRITE_REFUSAL_CODES`, `WriteRefusedError`, `isWriteRefusalCode` | `OwnerProtection`, `OwnerRestriction`, `OwnerWarning`, `WriteRefusalCode`, `WriteRefusalVia`, `WriteRefusedFields` |

#### Scenario: A value without an operation

- **WHEN** `requirePolicyOperations` is called with a value that lacks a named member
- **THEN** it throws a `TypeError` naming the consumer and the member

### Requirement: The lowered refusal facts are forwarded by their former files

The three files that defined the refusal vocabulary, the key and the check of the owner protection SHALL forward the same bindings, so that `instanceof` holds for an error raised through either path. No group of the rules handle SHALL hold `WriteRefusedError` or `OWNER_SCOPE_WRITES_KEY`.

#### Scenario: A refusal raised by the rules module

- **WHEN** a write a permissions document denies raises its refusal in `src/core/rules/write-disposition.ts`
- **THEN** a tool that imports `WriteRefusedError` from the `core/paths` door recognises it by `instanceof`

### Requirement: The kernel doors hold the notes facts other modules read

The door of `core/paths` SHALL export, from existing kernel files, the readers of the page tier and lifecycle, the read of a marker-fenced managed block, the agent instruction file tables with the block body the installer writes, the vocabulary of a note write and the refusals of a note write. The door of `core/text` SHALL export the scan for hardcoded home paths. Both in addition to the names their inventories held before, and lowering them SHALL add no file to any load point.

#### Scenario: The added rows of the inventory

- **WHEN** the inventories of the two doors are compared with their pinned lists in `tests/contract/kernel-doors.test.ts`
- **THEN** besides the names they held before, they include the rows of the following table

| Module | Values | Types |
| --- | --- | --- |
| `core/paths` | `AGENT_INSTRUCTION_FILES`, `ARTIFACT_MAX_BYTES`, `CANONICAL_WRITEBACK_BLOCK_BODY`, `CREATE_NOTE_IF_EXISTS`, `CreateNoteError`, `HOST_INSTRUCTION_PRECEDENCE`, `INDEX_EVIDENCE`, `INDEX_EVIDENCE_STATES`, `INDEX_REFRESH`, `INDEX_REFRESHES`, `MAX_BATCH_OPERATIONS`, `NOTE_CONFIG_INVALID_CODE`, `NOTE_LIFECYCLE_ACTION`, `NOTE_LIFECYCLE_ACTIONS`, `NOTE_REVERT_ERROR`, `NOTE_WRITE_OP`, `NOTE_WRITE_OPS`, `NoteLifecycleError`, `NoteRevertError`, `NoteTemplateError`, `NoteTitleResolutionError`, `PAGE_STALE_DAYS_DEFAULT`, `PAGE_TIER_DEFAULT`, `PENDING_STAGED_DIAGNOSTIC_CODE`, `PENDING_STAGE_CONFLICT_CODE`, `PendingStageConflictError`, `ScaffoldStubError`, `WRITE_BATCH_RECEIPT_STATUS`, `WRITE_PATH_ADVISORY_KEY`, `WriteBatchError`, `ageDaysFromIso`, `extractManagedBlock`, `findBlockMarkers`, `hasManagedBlock`, `isIndexEvidenceState`, `isIndexRefresh`, `isNoteLifecycleAction`, `isNoteWriteOp`, `isPageLifecycle`, `isPageTier`, `isStale`, `readLifecycle`, `readTier`, `resolveBlockMarkers`, `splitBlockLines`, `tierWeight` | `BlockOpts`, `CreateNoteErrorCode`, `CreateNoteIfExists`, `HostInstructionName`, `IndexEvidenceState`, `IndexRefresh`, `LineMatches`, `NoteDocumentViolation`, `NoteLifecycleAction`, `NoteLifecycleErrorCode`, `NoteRevertErrorCode`, `NoteTemplateErrorCode`, `NoteTitleResolutionErrorCode`, `NoteWriteOp`, `ResolvedOpts`, `ScaffoldStubErrorCode`, `WriteBatchErrorCode`, `WriteBatchReceiptStatus` |
| `core/text` | `HYGIENE_ALLOW_MARKER`, `scanHardcodedPaths` | `HardcodedPathDetector`, `HardcodedPathFinding` |

#### Scenario: A refusal raised by the notes module

- **WHEN** a note creation raises `CreateNoteError` in `src/core/brain/notes/create-note.ts`
- **THEN** the error code registry of the tools, which imports the class from the `core/paths` door, classifies it by `instanceof`
