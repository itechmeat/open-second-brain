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

### Requirement: The kernel doors hold the policy facts the rule lifecycle reads

The doors of `core/paths` and `core/text` SHALL export, from kernel files with no import outside the kernel, the pure policy facts that `core/rules` reads by value. Each policy file that declared one of these names SHALL keep exporting it by name from the kernel door, so its importers keep the same binding.

#### Scenario: The kernel inventories are checked

- **WHEN** the inventories of the `core/paths` and `core/text` doors are compared with their pinned lists
- **THEN** `core/paths` adds the standing and scoped rule caps, the recoverability vocabulary and `classifyRecoverability`, the destructive blast radius default, the guardrail, most-applied, session and lessons defaults with their bounds, `resolveSessions`, the lessons promotion scopes key and origin, the write approval keys, the review lanes, the vault map setting, path and parser, `BrainConfigError`, `BrainSettingsUnreadableError`, `resolvePermission` and `canonicalPermissionTarget` with their types, and `core/text` adds `WRITE_REFUSAL_NEXT_COMMAND` and `readLabels`, the one reader of a note's labels that the claims and decision model doors re-export by name

#### Scenario: A lowered fact imports a policy file

- **WHEN** a kernel file that holds a lowered fact imports a file outside the kernel
- **THEN** the boundary gate reports the edge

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

### Requirement: The text door owns the wiki-link format vocabulary

The `core/text` door SHALL export the value `WIKI_LINK_FORMATS`, the frozen choices `preserve`, `full` and `short` in that order, the value `isWikiLinkFormat`, which accepts exactly those choices, and the type `WikiLinkFormat` by a whole `export type` statement, each as the original binding defined in `src/core/text/plain-text.ts`. No file of the link graph SHALL define or forward these names, and the configuration reader and the links command SHALL take them from the text door.

#### Scenario: The vocabulary through the text door

- **WHEN** a consumer imports `WIKI_LINK_FORMATS`, `isWikiLinkFormat` and the type `WikiLinkFormat` from `src/core/text/index.ts`
- **THEN** the choices are the frozen `preserve`, `full` and `short`, `isWikiLinkFormat` accepts each of them and refuses any other string, and the inventory pinned by `tests/contract/kernel-doors.test.ts` holds the three names

#### Scenario: The link graph does not own the vocabulary

- **WHEN** the module `src/core/brain/link-graph/format-wikilink.ts` is loaded
- **THEN** it exports neither `WIKI_LINK_FORMATS` nor `isWikiLinkFormat`, and a named import of either or of the type `WikiLinkFormat` fails to type-check

### Requirement: The paths door owns two facts shared across modules

The `core/paths` door SHALL export `MINED_KEY_MAX_LENGTH`, the length limit of a mined mention key, and `VAULT_ADAPTER_REQUIRED_CODE`, the code of the refusal of a machine with no vault, each as the original binding of a file of that module. The tool contract, the vault adapter and the session readers SHALL take them from the paths door or forward that binding.

#### Scenario: The two names through the paths door

- **WHEN** a consumer imports both names from `src/core/paths/index.ts`
- **THEN** they are the values the mining lane, the vault adapter and the tool contract use, and the inventory pinned by `tests/contract/kernel-doors.test.ts` holds them

### Requirement: The text door holds the knowledge pack stamp read

The `core/text` door SHALL export `KNOWLEDGE_PACK_FIELD`, `parseKnowledgePackStamp` and the type `KnowledgePackStamp` from the existing kernel file of the session stamp, with the bodies, signatures and semantics they had in the rules module. No other module's door SHALL export them.

#### Scenario: The stamp names are in the text inventory

- **WHEN** the pinned inventory of the `core/text` door in the kernel door test is compared with the door
- **THEN** it holds `KNOWLEDGE_PACK_FIELD` and `parseKnowledgePackStamp` as values and `KnowledgePackStamp` as a whole-statement type

#### Scenario: The stamp read keeps its parse

- **WHEN** a frontmatter value `name@digest12` and a value of another shape are parsed through the text door
- **THEN** the first gives the name and the twelve-character digest and the second gives `null`, as the search filters and the preference reader read them before

### Requirement: The text door holds the session codec

The `core/text` door SHALL export `CODEC_VERSION`, `CODEC_ESC`, `CODEC_ESC_LITERAL`, `compress` and `expand` from the existing kernel file of the plain-text form, with the bodies, signatures and semantics they had in the rules module. No other module's door SHALL export them.

#### Scenario: The codec names are in the text inventory

- **WHEN** the pinned inventory of the `core/text` door in the kernel door test is compared with the door
- **THEN** it holds `CODEC_VERSION`, `CODEC_ESC`, `CODEC_ESC_LITERAL`, `compress` and `expand` as values

#### Scenario: The codec keeps its bytes

- **WHEN** the sample of the portability format test is compressed through the text door, and text with long whitespace runs, code spans and the codec's marker character is compressed and expanded again
- **THEN** the compressed sample equals its recorded codec form, and the expanded text equals the input

### Requirement: The text door holds the prompt injection detector

The `core/text` door SHALL export `maskPromptInjection`, `CONTEXT_GUARD_PLACEHOLDER` and the types `ContextGuardSource`, `ContextSafetyReason` and `ContextSafetyReasonCode` from the existing kernel file of the untrusted-source fence. The context guard of the policy module SHALL compose this detector, with its output and reasons unchanged.

#### Scenario: The detector names are in the text inventory

- **WHEN** the pinned inventory of the `core/text` door in the kernel door test is compared with the door
- **THEN** it holds `maskPromptInjection` and `CONTEXT_GUARD_PLACEHOLDER` as values and the three types as whole-statement types

#### Scenario: One detector for both readers

- **WHEN** a text with a prompt injection pattern passes through the context guard of the policy module and through the preview of a knowledge pack
- **THEN** both replace the whole text with `CONTEXT_GUARD_PLACEHOLDER` and give the reasons they gave before

### Requirement: The paths door holds the read side of the vault pointer

The `core/paths` door SHALL export `resolvePointerVault`, `resolveActiveProfileVault`, `readProfilesRegistry`, `profilesPath` and the type `ProfilesRegistry` from the existing kernel file of the vault pointer, with the refusals and answers they had in the portability module. `src/core/config.ts` and the writers of the registry SHALL take them from that door.

#### Scenario: The pointer names are in the paths inventory

- **WHEN** the pinned inventory of the `core/paths` door in the kernel door test is compared with the door
- **THEN** it holds the four functions as values and `ProfilesRegistry` as a whole-statement type

#### Scenario: The vault of a configuration

- **WHEN** the configuration resolves a vault through a project pointer or an active profile
- **THEN** the vault, the warnings and the refusals equal those of the base, and no file of `core/brain/portability` is loaded

### Requirement: The paths door holds the local origin and the shipped trial window

The `core/paths` door SHALL export `LOCAL_ORIGIN` and `UNCONFIRMED_WINDOW_DAYS_DEFAULT` from the existing kernel file of the policy vocabulary. The shipped defaults of the policy module SHALL read the window from there.

#### Scenario: The two names are in the paths inventory

- **WHEN** the pinned inventory of the `core/paths` door in the kernel door test is compared with the door
- **THEN** it holds `LOCAL_ORIGIN` and `UNCONFIRMED_WINDOW_DAYS_DEFAULT` as values

#### Scenario: One default window

- **WHEN** the shipped brain configuration is compared with `UNCONFIRMED_WINDOW_DAYS_DEFAULT`
- **THEN** its `unconfirmed_window_days` equals that value, 14

### Requirement: The paths door holds the refusal of a missing operation

The `core/paths` door SHALL export the class `MissingOperationError`, a subclass of `TypeError` declared in `src/core/paths/platform-dirs.ts`. `requirePolicyOperations` SHALL raise it, with the messages it has now, for a missing value and for a missing member. The door SHALL export `requireOperationFacts`, which raises it for a constant member that is undefined.

#### Scenario: Callers that test for a TypeError

- **WHEN** a note write with a missing policy member is refused
- **THEN** the error is an instance of `TypeError` and of `MissingOperationError`, and its message is unchanged

#### Scenario: A missing constant

- **WHEN** `requireOperationFacts` reads a value without `ENTITY_STATUS_SCOPE`
- **THEN** it raises `MissingOperationError` naming that member and the consumer

### Requirement: The paths door holds the names of a dream session

The `core/paths` door SHALL export the marker of a dream session, the functions that read it and the names of the session's server, each the binding of a file the module has already. Their values SHALL not change.

#### Scenario: The names

- **WHEN** the test of the kernel doors reads the `core/paths` door
- **THEN** it holds `DREAM_RUN_ENV`, `DREAM_TOKEN_ENV`, `DREAM_SESSION_WORD`, `insideDreamSession`, `dreamSessionLine`, `dreamSessionRunOf`, `beginsWithDreamSessionLine`, `DREAM_WORK_TAKE`, `DREAM_WORK_ANSWER`, `DREAM_WORK_FINISH`, `DREAM_EXECUTOR_TOOLS` and `DREAM_EXECUTOR_SERVER_NAME`

#### Scenario: A transcript is captured

- **WHEN** the sessions module asks whether a transcript belongs to a dream session
- **THEN** it reads the marker from the `core/paths` door, and its declaration names no file of `core/dream`

### Requirement: The paths door holds the vocabulary of a daily pass

The `core/paths` door SHALL export the names of the owner files, the steps, the gates, the two refusal codes and the two rollup thresholds of a daily pass, each the binding of a file the module has already. Their values SHALL not change.

#### Scenario: The names

- **WHEN** the test of the kernel doors reads the `core/paths` door
- **THEN** it holds `DREAM_OWNER_STATE_DIR`, `DREAM_PASS_LOCK`, `DREAM_STEP`, `DREAM_STEP_RUNNABLE`, `DREAM_GATE`, `DREAM_GATE_NAMES`, `DREAM_NOT_OWNER_CODE`, `DREAM_REPLAY_BEHIND_CODE`, `DEFAULT_FACT_ROLLUP_THRESHOLD` and `DEFAULT_ROLLUP_IDENTITY_THRESHOLD`

#### Scenario: A name is read while a table is built

- **WHEN** the tool schemas, the usage lines or the configuration template load
- **THEN** no file of `core/dream` is loaded for one of these names

### Requirement: The text door describes a JSON value

The `core/text` door SHALL export `describe`, the description of a JSON value that the policy module and the daily pass print. Its results SHALL not change.

#### Scenario: A refused setting

- **WHEN** a setting has a value of the wrong type
- **THEN** the message describes that value in the words it had before

### Requirement: The paths door holds the settings of the task board

The `core/paths` door SHALL export the table of the board's settings, the default number of days a card waits in Inbox, and the type of a table row, each the binding of a file the module has already. Their values SHALL not change.

#### Scenario: The names

- **WHEN** the test of the kernel doors reads the `core/paths` door
- **THEN** it holds `BOARD_SETTINGS`, `BOARD_INBOX_EXPIRY_DAYS_DEFAULT` and the type `BoardSetting`

#### Scenario: The settings registry is built

- **WHEN** the setting names of the policy module and the settings tool load
- **THEN** each reads the table from the `core/paths` door, and no file of `core/board` is loaded for it

### Requirement: The paths door reads the head of a transcript

The `core/paths` door SHALL export the two readers of a transcript's first lines, which keep the present bounds of bytes and lines and the present refusal of a file that is not regular.

#### Scenario: A transcript is detected

- **WHEN** the sessions module detects the runtime of a transcript
- **THEN** it reads the head through the `core/paths` door, and its declaration names no file of `core/board` for that read

#### Scenario: A path that is no regular file

- **WHEN** the path names a pipe, a folder or a link the readers refuse today
- **THEN** each reader gives the answer it gave before

### Requirement: The paths door parses the further roots of transcripts

The `core/paths` door SHALL export the key of the further roots of Claude Code transcripts and the two functions that parse it from a machine configuration and an environment the caller read. Their answers, with the lines that name an ignored value, SHALL not change.

#### Scenario: The sessions module asks for the roots

- **WHEN** the scanners of the sessions module read the setting
- **THEN** they import the parser from the `core/paths` door, and the declaration of the module names no file of `core/board`

#### Scenario: A configuration that cannot be read

- **WHEN** the reader of the configuration throws
- **THEN** the answer holds the roots of the environment and one fixed line that repeats nothing of the file

### Requirement: The files door compares real paths

The `core/fs` door SHALL export `inVault`, `realPathOf`, `realPathKeyLookup` and `realPathResolver`, each declared in a file the module has already. Their answers SHALL not change, for a path that exists, for one that does not and for one that leaves the vault through a link.

#### Scenario: A link that leaves the vault

- **WHEN** `inVault` is asked about a path inside the vault whose real path lies outside
- **THEN** it answers as the guard of the rules module did on the base

#### Scenario: One declaration

- **WHEN** the rules module, the host facts and the task board use one of the four functions
- **THEN** each holds the identical binding

### Requirement: The paths door holds the page names and page path checks of the view

The `core/paths` door SHALL export the names of the pages and folders the human view writes, the name of its folder of device-local state, and the checks of a page path that were declared in `src/core/rules/gates/view-names.ts` and `src/core/rules/gates/view-paths.ts`. They SHALL be declared in `src/core/paths/view-target.ts`, so the door loads no file more. The two former files SHALL be gone, with no forwarding file.

#### Scenario: The same values

- **WHEN** the test compares each exported name with the value it had in its former file
- **THEN** all are equal, and each check gives the same answer for its table of page paths

#### Scenario: The door grows no file

- **WHEN** the load of a hook that uses only the `core/paths` door is measured
- **THEN** its total equals the base

#### Scenario: A link in a page path

- **WHEN** a folder on the way to a page is a symbolic link that leaves the view folder
- **THEN** `pageFileInside` returns `null`, as before

### Requirement: The paths door holds the shared names of maintenance and diagnostics

The `core/paths` door SHALL export the detector ids, the lane limits and task names, the caps of the journal and of the dead weight list, the lint kind, the nine check codes, the storage defaults, the supported configuration versions and the storage capacity error with its codes. They SHALL be declared in files the door loads already. The files that declared them before SHALL be gone or import them, with no forwarding file.

#### Scenario: The same values

- **WHEN** the test compares each exported name with the value it had in its former file
- **THEN** all are equal, and the error class keeps its name and codes

#### Scenario: The door grows no file

- **WHEN** `o2b --version` and a hook that never opens upkeep, the render of the view, are traced
- **THEN** neither total is above the base

#### Scenario: A name declared twice

- **WHEN** a unit declares one of the names again
- **THEN** the inventory test of the door fails and names it

### Requirement: The paths door holds the install vocabulary

The `core/paths` door SHALL export the bounds of the hook time limit, the tool profile names with their default, the default install settings, the version of the vault configuration schema and the formatter of the primary agent line. They SHALL lie in files the door loads already, and the policy module SHALL use the same bindings.

#### Scenario: No file is added

- **WHEN** the door is loaded before and after the change
- **THEN** it loads the same number of files

#### Scenario: One value

- **WHEN** the default install settings are read from policy and from the door
- **THEN** both are the same object

#### Scenario: An unsafe agent name

- **WHEN** a primary agent with a line break is formatted
- **THEN** it is refused with the same error as before

### Requirement: The paths door holds the checks of a secret reference

The `core/paths` door SHALL export the pure functions that recognise a secret reference, its name in the store and an invalid body, and the two errors of a closed secret store. No export SHALL read the store or an environment variable. Secret custody SHALL raise the same error classes.

#### Scenario: One class

- **WHEN** custody refuses because the store is locked
- **THEN** the error is an instance of the class of the `core/paths` door

#### Scenario: A reference is only recognised

- **WHEN** a value that refers to a stored secret is parsed
- **THEN** the name is returned and no file is read
