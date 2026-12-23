# Proposal

## Why

62 source files in the flat roots of Open Second Brain have no owner in the module catalogue. A file without an owner hides cycles, because it belongs to no module. Once owners are recorded, six imports newly run against the catalogue order inside a cycle, and one file mixes two subjects of different owners. They have to be cut before the owners are recorded.

## What Changes

1. Six imports are cut. The callers hand over what the file reached for, or a fact moves to where it belongs.
2. The inventory of snapshot files leaves `src/core/brain/manifest.ts` for the unit of snapshots.
3. Every input that is handed over is required. A caller that forgets it is refused by name and never gets a quiet default.

No answer, no stored byte and no message changes. The command `o2b brain event-trace` reads unfiltered today; it stays so and now says so by name.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `dependency-direction`: placing a file adds no closing import, and how a cut hands over its input.

## Impact

- About 240 files, counted by a text scan of callers: 32 under `src`, about 180 tests. The device id alone touches 14 source files and about 160 tests.
- Existing tests gain the new argument and nothing else.
- Independent of `door-names-and-rewrite-tool`. Must be merged before `forwarder-removal`, which records the owners.
- Two cuts touch no file of an open branch and can start now: the event trace and the write binding. The others wait for dream, view and upkeep.
