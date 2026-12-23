# Proposal

## Why

129 files of Open Second Brain lie directly in `src/core` and `src/core/brain`. For 40 of them the final place is known: a unit of their own row that no declaration closes yet. They can move once and for all. The time for it is now, since rule R3 asks that a file is claimed before its module is declared.

## What Changes

40 files move in one direct relocation, by a program. [moves.md](moves.md) lists each with its place. Every importer is rewritten in the same pull request, and no shim is left.

| Place | Files |
| --- | --- |
| `core/answers`, new | 12 |
| `core/brain/temporal` | 9 |
| `core/audit` | 6 |
| `core/repairs` | 6 |
| `core/sources` | 3 |
| `core/snapshots`, `core/commitments` | 1, 1 |
| `src/cli`, `src/openclaw`, for the only shipped importer | 1, 1 |

No behaviour changes, and every load point loads the same files as before. The other 89 files stay where they are, with the owner the catalogue gives them.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `source-layout`: when a flat-root file moves, and what the first move may change.

## Impact

- 421 files on a scratch copy of the measured tree: 40 moved, 380 edited by the tool, and the catalogue. 355 importers, 205 of them under `src`.
- Needs `forwarder-removal` merged, which records the owners and the row `core/answers`.
- Must be merged before audit, repairs, temporal, sources, snapshots or commitments is declared. No open branch declares one of them.
- The baseline loses 40 entries of rule L4.
- The changelog names the old and new paths and the processes to restart.
