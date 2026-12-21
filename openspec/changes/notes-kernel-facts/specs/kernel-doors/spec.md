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

The door of `core/paths` SHALL export, from existing kernel files, the refusal vocabulary of a write with its error class, the key of the owner write gate and the two checks of a value a caller supplies, in addition to the names its inventory held before. The files that defined the first two SHALL forward the same bindings, so that `instanceof` holds for an error raised through either path.

#### Scenario: The added row of the inventory

- **WHEN** the inventory of the `core/paths` door is compared with its pinned list in `tests/contract/kernel-doors.test.ts`
- **THEN** besides the names it held before, it includes the row of the following table

| Module | Values | Types |
| --- | --- | --- |
| `core/paths` | `requireOwnerProtection`, `requirePolicyOperations`, `OWNER_SCOPE_WRITES_KEY`, `WRITE_REFUSAL_CODE_LIST`, `WRITE_REFUSAL_CODES`, `WriteRefusedError`, `isWriteRefusalCode` | `WriteRefusalCode`, `WriteRefusalVia`, `WriteRefusedFields` |

#### Scenario: A refusal raised by the rules module

- **WHEN** a write a permissions document denies raises its refusal in `src/core/rules/write-disposition.ts`
- **THEN** a tool that imports `WriteRefusedError` from the `core/paths` door recognises it by `instanceof`

#### Scenario: A value without an operation

- **WHEN** `requirePolicyOperations` is called with a value that lacks a named member
- **THEN** it throws a `TypeError` naming the consumer and the member
