# Spec Delta

## MODIFIED Requirements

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
| `core/text` | `topicKey`, `normalizeEntityShape`, `foldQuoteVariants`, `foldQuoteVariantsByClass`, `QUOTE_VARIANT_FOLD_TARGET`, `QUOTE_VARIANT_FOLD_TARGET_DOUBLE`, `ENTITY_CONTAMINATION_FRONTMATTER_KEY`, `hasEntityContaminationMarker`, `PROVENANCE_LEVELS`, `asProvenanceLevel`, `provenanceTrustRank`, `provenanceLevelOf`, `sortByProvenanceTrust` | `ProvenanceLevel` |
| `core/integrity` | `DIGEST_ALGORITHM`, `sha256Hex`, `sha256HexOfFile`, `canonicalJson`, `sealWithDigest`, `digestVerifies`, `computeContentHash`, `verifyContentHash` | `ContentHashInput`, `ContentHashVerification` |
| `core/integrity` | `GATE_MODE`, `GATE_MODES`, `isGateMode`, `STAMP_VERDICT`, `compareStamps`, `checkStamp`, `formatStampMismatch` | `GateMode`, `StampTokens`, `StampMismatch`, `StampVerdict`, `StampCheck` |
| `core/integrity` | `DEGRADATION_CODE`, `DegradationNoticeError`, `degradationNotice`, `emitDegradationNotice`, `formatDegradationNotice` | `DegradationCode`, `DegradationNotice`, `DegradationNoticeInput` |
| `core/integrity` | `SWEEP_ORIGIN`, `readSweptDir`, `readSweptFile`, `reportSweptFailure`, `reportSweptSkip`, `forwardSweepNotices`, `sweptFailureReason`, `sweptFailurePath`, `pushUncertain`, `uncertainStream`, `UNCERTAIN_MAX_PER_CODE`, `CLAUSE_SEP` | `SweptPath`, `SweepOrigin`, `UncertainAdmission`, `UncertainEntry` |
| `core/paths` | `MS_PER_DAY`, `msToWholeDays`, `fileAgeMs`, `resolveNotePathIn`, `isoSecondAt`, `isoDateAt`, `compactRunStampAt`, `relativeAgeAt` | `ResolveNotePathOptions`, `NoteContext`, `TimeContext` |
| `core/paths` | `VALID_FROM_KEY`, `VALID_UNTIL_KEY`, `boundaryToMs`, `isValidAt`, `BRAIN_TOMBSTONE_STATUS`, `LIFECYCLE_STATUS_KEY`, `LIFECYCLE_STATUS_KEY_NORMALIZED`, `TOMBSTONED_AT_KEY`, `TOMBSTONE_REASON_KEY`, `isTombstoned`, `readLifecycleState`, `SUPERSEDED_BY_KEY`, `MAX_CHAIN_DEPTH`, `readScalar`, `normalizeChainLink`, `resolveChainTip`, `chainVerdict`, `couplingVerdict`, `isPreferenceVisible`, `preferenceOwner` | `ValidityBounds`, `LifecycleState`, `ChainLookup`, `ChainLookupEntry`, `ResolveChainTipResult`, `ChainResolution`, `CouplingInput`, `CouplingVerdict`, `PreferenceOwnerField` |

#### Scenario: A storage consumer

- **WHEN** a caller imports `stampVouches` and the type `FileStamp` from `core/fs/index.ts` and `sealWithDigest` from `core/integrity/index.ts` by relative path
- **THEN** those imports type-check and need no knowledge of private files

#### Scenario: A doctor check reads a swept path

- **WHEN** a diagnostic check imports `readSweptFile`, `pushUncertain` and the type `SweptPath` from `core/integrity/index.ts` by relative path
- **THEN** those imports type-check, the reads keep their results, notices, per-code cap and clause merging, and no file of the doctor forwards them

#### Scenario: A helper remains private

- **WHEN** a caller requests `editDistance` from the text door or the default-clock `isoSecond` from the paths door
- **THEN** the named import fails to type-check
