# Proposal

## Why

The second pull request of the notes module lowers three groups of pure facts into existing files of the `core/paths` kernel, so that the notes files and the rules files read them without opening the rules handle or loading the claims door: the managed block markers of the agent rules files, the page axes of a memory page and the frontmatter tier model. The paths door then exports names that the inventory of `kernel-doors` does not list. An addition to a capability of `openspec/specs/` is carried as a change of its own.

## What Changes

- The `core/paths` door exports `DEFAULT_BEGIN_MARKER`, `DEFAULT_END_MARKER`, `RULES_BLOCK_ID`, `RULES_BLOCK_MARKERS` and the type `RulesBlockId` from `host-memory-facts.ts`; `PAGE_LIFECYCLE`, `PAGE_TIER`, `isMergeResolved`, `mergePointerLookup`, `readMergedInto` and the types `MergePointerLookup`, `PageLifecycle`, `PageTier` from `visibility.ts`; and `DEFAULT_TIER_MAP`, `FRONTMATTER_TIERS`, `resolveFieldTier`, `tieredFieldsForKind` and the types `FrontmatterTier`, `TierPack` from `schema-vocab.ts`.
- The `kernel-doors` inventory gains one `core/paths` row with these 13 values and 6 types. The delta adds a requirement of its own that extends the inventory, as the open changes `rule-writer-inputs` and `link-graph-module` do, so it repeats none of their rows and the order in which the three are archived does not matter.

- The third pull request of the notes module lowers four more pure facts: the refusal vocabulary of a write with `WriteRefusedError` (`policy-errors.ts`), `OWNER_SCOPE_WRITES_KEY` (`policy-vocabulary.ts`), and `requireOwnerProtection` and `requirePolicyOperations` (`platform-dirs.ts`), with the types of the owner protection, 7 values and 6 types. The files that defined the refusal vocabulary, the key and the owner protection forward them; the group `gates` of the rules handle drops the two it held.

- The change that declares the notes module lowers the facts of notes that other modules read: the readers of the page tier and lifecycle (`visibility.ts`), the managed block read, the agent instruction file tables and the block body the installer writes (`host-memory-facts.ts`), the vocabulary of a note write that a command or tool table reads when it is built (`policy-vocabulary.ts`) and the refusals of a note write with their codes (`policy-errors.ts`), 46 values and 18 types of `core/paths`, and the scan for hardcoded home paths (`plain-text.ts`), 2 values and 2 types of `core/text`.

## Capabilities

### Modified Capabilities

- `kernel-doors`: the `core/paths` door inventory adds the lowered page, tier and block facts, the write refusal facts and the caller checks, and the notes facts other modules read; the `core/text` door inventory adds the home path scan.

## Impact

`src/core/paths/` (six existing files and the door), `src/core/text/plain-text.ts` with its door, `tests/contract/kernel-doors.test.ts`, `docs/modules/core/paths.md` and `docs/modules/core/text.md`. No file is added to the kernel and no load point loads a file more. The groups of the rules handle and the claims door lose the names, as the `notes-module` change records.
