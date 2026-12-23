# Proposal

**Status: not started. This change waits for a decision of the maintainer. Without it nothing here is carried out, and no other change depends on it.**

## Why

After `settled-file-move`, 89 files of Open Second Brain still lie directly in `src/core` and `src/core/brain`. Each has an owner in the module catalogue. 86 of them could move into a directory beside the module that owns them. They cannot move into the module: each was simulated behind its door, and each makes at least one load point gain a file.

## What Changes, if it is decided

86 files move into places beside their modules, in one direct relocation. [moves.md](moves.md) lists them. Three files stay.

| Place | Row | Files | Importers |
| --- | --- | --- | --- |
| `core/store` | `core/store-engine` | 21 | 1021 |
| `core/vault`, new | `core/paths` | 20 | 1004 |
| `core/brain/session-memory`, new | `core/brain/sessions` | 17 | 116 |
| `core/brain/text` | `core/text` | 14 | 200 |
| `core/files`, new | `core/fs` | 7 | 696 |
| `core/installation`, new | `core/install` | 4 | 68 |
| `core/config`, new | `core/runtime` | 2 | 1183 |
| `core/egress` | the same | 1 | 98 |

## What it gives

1. Two long flat lists become named directories.
2. The entries of rule L4 in the baseline fall from 89 to 3.

It gives no encapsulation, no faster start, no smaller load and no graduated module.

## What it costs

1. About 2550 files are edited for their import paths alone, and each gets one more line of history that says nothing about its content.
2. Every branch that is open on that day conflicts.
3. The places become final, because a file moves once. The rows of these modules then keep files outside their root for good and cannot reach the level graduated, unless the rule of one move is changed first.
4. Processes of a checkout have to be restarted once more.

## Recommendation

Do not do it. Rule L4 keeps the flat roots from growing, and the owners are recorded already. A file can leave its flat root once, on the day the door of its module can take it.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `source-layout`: final places beside a declared module, and the three files that stay.

## Impact

- About 2640 files. Needs `settled-file-move` merged.
