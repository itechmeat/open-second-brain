# Proposal

## Why

62 source files in the flat roots of Open Second Brain have no owner in the module catalogue. A file without an owner hides cycles, because it belongs to no module. Once owners are recorded, seven imports newly run against the catalogue order inside a cycle, and one file mixes two subjects of different owners. They have to be cut before the owners are recorded.

## What Changes

1. Seven imports are cut. The callers hand over what the file reached for, or a fact moves to where it belongs.
2. The inventory of snapshot files leaves `src/core/brain/manifest.ts` for the unit of snapshots.
3. Every input that is handed over is required. A caller that forgets it is refused by name and never gets a quiet default.

No answer and no stored byte changes, and one message differs in one character: the error of a missing template of the operating manual now has a hyphen where it had a longer dash. The command `o2b brain event-trace` reads unfiltered today; it stays so and now says so by name.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `dependency-direction`: placing a file adds no closing import, and how a cut hands over its input.

## Impact

- About 330 files with the event trace and the write binding, which were cut first: 60 under `src`, one hook, one script and 266 of tests. The reader of the device id alone touches 27 source files, the hook, the script and 229 files of tests.
- Existing tests gain the new argument or the new path of an import. The lists of the kernel and install doors gain the new names, two censuses follow the moved code, and the load figure of one command loses its pin because the command loads less.
- Independent of `door-names-and-rewrite-tool`. Must be merged before `forwarder-removal`, which records the owners.
