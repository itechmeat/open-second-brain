# Proposal

## Why

After `caller-report-and-flat-gate` a new command of Open Second Brain can no longer reach one more file of the flat roots. It can still reach any file of a unit that is not declared as a module. That is the larger part: 249 of the 307 undeclared files the callers take names of. And the change that declares a module records every import of its inner files, also one a command gained in that same change.

## What Changes

1. Rule D7 covers every undeclared file under `src/core`. The lists take in the files of the units once, and then only shrink.
2. A file that moves or is cut keeps its place in a list by the names it declares, not by its path.
3. A declaration of a module can no longer hide a new import of a caller among the old ones, not even one of a file the caller's list already held.
4. A declaration can be reverted without a red gate.
5. The lists become known to the selection of tests, so that a shrunk list does not run the whole suite.

No product file changes. No command, tool, hook, setting or stored byte changes, and no load point changes.

## What it does not give

The callers do not import only doors after this change. The step ends with this gate and with lists that only shrink. The rows that have no door are judged when the whole work is checked at its end.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `caller-doors`: the lists cover the units, what succeeds a listed file, and what a declaration and its revert may record.
- `modularity-conventions`: the reach of rule D7.
- `boundaries-gate`: the second line of the recording, the texts of the base, and the lists as boundary metadata.

## Impact

- The files of the callers, the gate, the reading of the base, the report and the selection of tests under `scripts/`, the conventions page, the graduation page, `CLAUDE.md`, four lists and tests.
- Needs `caller-report-and-flat-gate`. The declarations, the cuts, the removal of the forwarding files and the rewrite of the imports are in the tree the lists are recorded on.
- It can be reverted by itself. The first scope of the lists stays in force.
