# Proposal

## Why

Once the open door changes are merged, the command line, the tool servers and the hooks of Open Second Brain still import inner files of declared modules at about 371 places. The baseline tolerates them, so none of them ends by itself. Part of them exists only because a door lacks a name. Another part becomes possible when the forwarding files leave the routes: each file a route no longer loads leaves room for one file of a door.

## What Changes

1. The doors offer the names the callers take past them: 60 names of 11 modules, listed in [names.md](names.md), as far as a caller that moves needs them.
2. A caller import of an inner file goes to the door when no load point and no route of a caller then loads more files than before `import-path-rewrite`. The numbers of that moment are in a file of this change.
3. The door files a load point gains are named in `accepted-loads.json`.
4. An import that does not fit keeps its recorded edge, with its reason in a tracked file the report reads.
5. The baseline shrinks by what ended.

No command, tool, hook, setting, answer or stored byte changes. No command, tool or hook loads more files than before the forwarding files were taken out, and no pin is raised.

## What it does not give

The forecast is 131 to 178 of the 371 edges. The others, 193 to 240, stay. A light door has at least two files, and most commands have no room for even one. The design says what would end them.

**Measured at the end.** The merged base holds 693 such edges, because four more modules were declared since the forecast. 458 stay: 332 in commands, 47 in tools, 75 in hooks and 4 in the OpenClaw plugin. No load point and no route loads more files than on that base, which is a lower limit than the one above.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `caller-doors`: what a name for the callers keeps, and the recorded reason of an edge that stays.

## Impact

- About 100 to 140 files, an estimate: 66 to 80 caller files, the doors that gain names, their contract pages and tests, the comparison of loads, and the baseline.
- Needs `import-path-rewrite` merged and the numbers it writes, and the open door changes including the second parts of the host group and of the store migration. It comes after `caller-door-gate`, so that nothing new enters behind it.
- A plain revert is refused by the gate, because it brings back entries the baseline has lost. The repair of a fault keeps the callers at the door and corrects what lies behind it. If that is not enough, the maintainer decides about the red check by hand.
