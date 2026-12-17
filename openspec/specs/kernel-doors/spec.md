# kernel-doors Specification

## Purpose

Stable imports for portable file operations, text, integrity, note paths and time in Open Second Brain.

## Requirements

### Requirement: Named kernel doors

Each module SHALL expose exactly the names in the public inventory from its root `index.ts`. Except for the new context API defined below, each export SHALL be the original binding with its existing signature and semantics.

#### Scenario: Public inventory

- **WHEN** a consumer examines the four doors
- **THEN** the value and whole-statement type exports match the following table, combining all rows of each module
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
| `core/paths` | `MS_PER_DAY`, `msToWholeDays`, `fileAgeMs`, `resolveNotePathIn`, `isoSecondAt`, `isoDateAt`, `compactRunStampAt`, `relativeAgeAt` | `ResolveNotePathOptions`, `NoteContext`, `TimeContext` |

#### Scenario: A storage consumer

- **WHEN** a caller imports `stampVouches` and the type `FileStamp` from `core/fs/index.ts` and `sealWithDigest` from `core/integrity/index.ts` by relative path
- **THEN** those imports type-check and need no knowledge of private files

#### Scenario: A doctor check reads a swept path

- **WHEN** a diagnostic check imports `readSweptFile`, `pushUncertain` and the type `SweptPath` from `core/integrity/index.ts` by relative path
- **THEN** those imports type-check, the reads keep their results, notices, per-code cap and clause merging, and no file of the doctor forwards them

#### Scenario: A helper remains private

- **WHEN** a caller requests `editDistance` from the text door or the default-clock `isoSecond` from the paths door
- **THEN** the named import fails to type-check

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

A moved implementation SHALL retain its entire former API through the exact forwarding shim until the separate migration and retirement steps. Existing imports SHALL continue to work without edits. Only pre-existing outside edges may be recorded at first declaration or shim creation. The change SHALL preserve the command and MCP surfaces, plugin surface, start-up behaviour, persisted bytes and ability to open released stores.

#### Scenario: A default remains available to existing callers

- **WHEN** an existing import calls `isoSecond()` through its old path
- **THEN** the call still uses the current instant and the paths door still requires an explicit instant for that format

#### Scenario: A new consumer arrives

- **WHEN** a new test or source file reaches through a door or imports a shim
- **THEN** the change fails acceptance even if the first recording would have admitted the edge

#### Scenario: A move changes a wire value or stored byte

- **WHEN** the command or tool projection differs, a module fails on load, the recorded store differs or a released fixture loses an earlier record
- **THEN** the change fails against the unchanged compatibility evidence
