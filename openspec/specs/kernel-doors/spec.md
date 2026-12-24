# kernel-doors Specification

## Purpose

Stable imports for portable file operations, text, integrity, note paths and time in Open Second Brain.

## Requirements

### Requirement: Named kernel doors

Each module SHALL expose exactly the names of its public inventory from its root `index.ts`. The contract test `tests/contract/kernel-doors.test.ts` SHALL hold the inventory in full. Except for the new context API defined below, each export SHALL be the original binding with its existing signature and semantics.

#### Scenario: Public inventory

- **WHEN** a consumer examines the four doors
- **THEN** the value and whole-statement type exports equal the inventory of the contract test, which holds the names of the following table, combining all rows of each module, and those that later requirements add
- **AND** a class listed as a value also supplies its type

| Module | Values | Types |
| --- | --- | --- |
| `core/fs` | `identityOfStats`, `pathIdentity`, `sameIdentity`, `sameDevIno` | `FileIdentity` |
| `core/fs` | `RACY_WINDOW_MS`, `stampOfStats`, `statSettled`, `timesSettled`, `stampVouches`, `stampKey` | `FileStamp` |
| `core/fs` | `IgnoreScope`, `parseIgnorePatterns`, `IGNORE_WARNING_NO_LINE`, `formatIgnoreWarning`, `buildRepositoryBaseScope`, `extendWithDirectoryIgnore`, `isNestedRepositoryBoundary` | `IgnoreLayer`, `IgnoreWarning`, `DiscoveredScope` |
| `core/text` | `nearestName`, `normalizeForDedup` | none |
| `core/integrity` | `DIGEST_ALGORITHM`, `sha256Hex`, `sha256HexOfFile`, `canonicalJson`, `sealWithDigest`, `digestVerifies`, `computeContentHash`, `verifyContentHash` | `ContentHashInput`, `ContentHashVerification` |
| `core/integrity` | `GATE_MODE`, `GATE_MODES`, `isGateMode`, `STAMP_VERDICT`, `compareStamps`, `checkStamp`, `formatStampMismatch` | `GateMode`, `StampTokens`, `StampMismatch`, `StampVerdict`, `StampCheck` |
| `core/integrity` | `DEGRADATION_CODE`, `DegradationNoticeError`, `degradationNotice`, `emitDegradationNotice`, `formatDegradationNotice` | `DegradationCode`, `DegradationNotice`, `DegradationNoticeInput` |
| `core/integrity` | `SWEEP_ORIGIN`, `readSweptDir`, `readSweptFile`, `reportSweptFailure`, `reportSweptSkip`, `forwardSweepNotices`, `sweptFailureReason`, `sweptFailurePath`, `pushUncertain`, `uncertainStream`, `UNCERTAIN_MAX_PER_CODE`, `CLAUSE_SEP` | `SweptPath`, `SweepOrigin`, `UncertainAdmission`, `UncertainEntry` |
| `core/paths` | `MS_PER_DAY`, `msToWholeDays`, `fileAgeMs`, `resolveNotePathIn`, `isoSecondAt`, `isoDateAt`, `compactRunStampAt`, `relativeAgeAt`, `isoSecond`, `isoDate`, `compactRunStamp`, `relativeAge` | `ResolveNotePathOptions`, `NoteContext`, `TimeContext` |

#### Scenario: A storage consumer

- **WHEN** a caller imports `stampVouches` and the type `FileStamp` from `core/fs/index.ts` and `sealWithDigest` from `core/integrity/index.ts` by relative path
- **THEN** those imports type-check and need no knowledge of private files

#### Scenario: A doctor check reads a swept path

- **WHEN** a diagnostic check imports `readSweptFile`, `pushUncertain` and the type `SweptPath` from `core/integrity/index.ts` by relative path
- **THEN** those imports type-check, the reads keep their results, notices, per-code cap and clause merging, and no file of the doctor forwards them

#### Scenario: A helper remains private

- **WHEN** a caller requests `editDistance` from the text door
- **THEN** the named import fails to type-check

#### Scenario: A default-clock function

- **WHEN** a caller takes `isoSecond` and `isoSecondAt` from the paths door
- **THEN** the first reads the current instant when it gets no date, and the second still refuses to work without a stated instant

### Requirement: Explicit context

The paths door SHALL provide the following new synchronous API. Composition supplies the resolved values. No door SHALL discover an active vault, store, identity, home or configuration, retain a caller's state between calls or start a process.

#### Scenario: A caller supplies only the required context

- **WHEN** the caller passes a resolved vault root to the note operation or an observation time to a time operation
- **THEN** the following signatures suffice without any unrelated fields

    type NoteContext = { readonly vaultRoot: string }
    type TimeContext = { readonly nowMs: number }

    function resolveNotePathIn(context: NoteContext, relPath: string, options?: ResolveNotePathOptions): string
    function isoSecondAt(context: TimeContext): string
    function isoDateAt(context: TimeContext): string
    function compactRunStampAt(context: TimeContext): string
    function relativeAgeAt(context: TimeContext, isoTimestamp: string): string

### Requirement: Explicit vault root

The root SHALL be a fully qualified native path. Before filesystem access, `resolveNotePathIn` SHALL reject a missing context or a missing, non-string, empty, blank, relative or drive-dependent root. For a vault-relative input, the result, refusal, readable predicate and missing-file policy SHALL match `resolveNotePath` with that explicit root and options. No input may cause a fallback to the working directory.

#### Scenario: Interleaved roots

- **WHEN** the same relative name exists under two roots and calls alternate between them
- **THEN** each result is the canonical path under the supplied root and denying access in one call changes no later result

#### Scenario: Native path rules

- **WHEN** the host is Windows
- **THEN** a fully qualified drive path or complete UNC share qualifies as a root, and a lone drive, drive-relative root, current-drive root or incomplete UNC share is refused
- **AND** a drive-relative `relPath` is refused before delegation even with `mustExist: false`

#### Scenario: A colon in a POSIX filename

- **WHEN** the host uses POSIX paths and `C:note.md` exists under an absolute root
- **THEN** the name is resolved as a filename under that root with the same result as `resolveNotePath`

#### Scenario: Refusal and absence

- **WHEN** an existing note is excluded by the readable predicate
- **THEN** it has the same missing-note error as an absent note with the default options
- **AND** a lexical escape, or an existing path whose canonical form leaves the vault through a link, is refused even if existence is optional
- **AND** with optional existence an absent path below such a link is returned lexically, as `resolveNotePath` returns it, so the caller's own existence check finds no file there

### Requirement: Explicit observation time

Before delegation, `isoSecondAt`, `isoDateAt`, `compactRunStampAt` and `relativeAgeAt` SHALL throw if the context or `nowMs` is missing, `nowMs` is not a finite number or `Number.isNaN(new Date(context.nowMs).getTime())` is true. For valid Unix milliseconds, including zero, each SHALL match its legacy operation at that instant, including UTC truncation and relative-age thresholds. None SHALL consult the ambient clock.

#### Scenario: Invalid observation time

- **WHEN** any of the four operations receives no context, a context without `nowMs` or a value of `"0"`, `NaN`, `Infinity`, `-Infinity` or `1e20` for `nowMs`
- **THEN** it throws before calling the corresponding legacy operation, even for invalid timestamp text passed to `relativeAgeAt`

#### Scenario: The instant crosses midnight

- **WHEN** the instants are one millisecond before UTC midnight, midnight, then the first instant again
- **THEN** the day and run stamp change and change back, and the whole-second text contains no fraction

#### Scenario: Invalid and future timestamps

- **WHEN** a relative age is requested for invalid text or for a timestamp after the supplied instant
- **THEN** the results are respectively the empty string and `just now`

### Requirement: File observations and discovery

The file door SHALL preserve exact device and inode comparisons, the settled-read rule, ignore precedence and discovery diagnostics. An observation SHALL belong only to its inputs. A scope extension SHALL leave its parent unchanged.

#### Scenario: Unknown or changed identity

- **WHEN** two identities are unknown, or two known inode numbers differ only beyond the precision of a number
- **THEN** neither pair establishes the same identity

#### Scenario: Same bytes cannot be inferred from size alone

- **WHEN** size matches but the change time differs or the original read was inside the racy window
- **THEN** the stamp does not vouch for the current file

#### Scenario: Local override

- **WHEN** a directory rule re-includes a path ignored by the parent
- **THEN** only the extended scope sees that override and a malformed pattern reports its source and line

### Requirement: Compatibility through relocation

A moved implementation SHALL retain its entire former API through the exact forwarding shim until the separate migration and retirement steps. Until then, existing imports SHALL continue to work without edits. Only pre-existing outside edges may be recorded at first declaration or shim creation. The change SHALL preserve the command and MCP surfaces, plugin surface, start-up behaviour, persisted bytes and ability to open released stores.

#### Scenario: A default remains available to existing callers

- **WHEN** an existing caller calls `isoSecond()` after its import moved from the old path to the paths door
- **THEN** the call still uses the current instant, and `isoSecondAt` of the same door still requires an explicit instant

#### Scenario: A new consumer arrives

- **WHEN** a new test or source file reaches through a door or imports a shim
- **THEN** the change fails acceptance even if the first recording would have admitted the edge

#### Scenario: A move changes a wire value or stored byte

- **WHEN** the command or tool projection differs, a module fails on load, the recorded store differs or a released fixture loses an earlier record
- **THEN** the change fails against the unchanged compatibility evidence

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

### Requirement: The lowered refusal facts have one binding

The refusal vocabulary of a write, the key of the owner write gate and the check of the owner protection SHALL be declared in `core/paths` alone. A file that still forwards one of them SHALL forward the same binding, so that `instanceof` holds for an error raised through either path. No group of the rules handle SHALL hold `WriteRefusedError` or `OWNER_SCOPE_WRITES_KEY`.

#### Scenario: A refusal raised by the rules module

- **WHEN** a write a permissions document denies raises its refusal in `src/core/rules/write-disposition.ts`
- **THEN** a tool that imports `WriteRefusedError` from the `core/paths` door recognises it by `instanceof`
