# Spec Delta

## MODIFIED Requirements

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

## REMOVED Requirements

### Requirement: The lowered refusal facts are forwarded by their former files

**Reason**: One of the three files, the one with the check of the owner protection, only forwarded and is removed.

**Migration**: Take the names from the door of `core/paths`. The requirement on the single binding below replaces this one.

## ADDED Requirements

### Requirement: The lowered refusal facts have one binding

The refusal vocabulary of a write, the key of the owner write gate and the check of the owner protection SHALL be declared in `core/paths` alone. A file that still forwards one of them SHALL forward the same binding, so that `instanceof` holds for an error raised through either path. No group of the rules handle SHALL hold `WriteRefusedError` or `OWNER_SCOPE_WRITES_KEY`.

#### Scenario: A refusal raised by the rules module

- **WHEN** a write a permissions document denies raises its refusal in `src/core/rules/write-disposition.ts`
- **THEN** a tool that imports `WriteRefusedError` from the `core/paths` door recognises it by `instanceof`
