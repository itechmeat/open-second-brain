# Proposal

## Why

The store engine of Open Second Brain is declared, and its protocol has a model, a replay and contract tests. It is not yet a finished module. Its declaration carries two exceptions for files that belong to it, `core/store/constants.ts` and `core/store/format-doc-text.ts`. Five files beside it, `envelope.ts`, `ulid.ts`, `fold.ts`, `device-retirement.ts` and `torn-line.ts` of `core/store`, repeat its rules, extend them or forward them, and up to seven other modules name each of the first three as an exception of their own.

Two faults were found while measuring. A stream read turns an error of the caller's own function into an unreadable shard, so a missing operation looks like a gap in the data. A saved clock that is present but damaged is read as no clock.

## What Changes

The change has three parts, one pull request each.

**Part 1, safety.** The rows of the table of safety properties that no test holds get one, apart from the damaged clock. An error a caller's function throws leaves a stream read unchanged, in the engine and in the two older readers most callers still use. Creating a store without an id source is refused by name. This is the only part that changes behaviour.

**Part 2, the format.** The names of the store format move from `core/store/constants.ts` into the engine, and the shipped format document moves beside the engine file that writes it. Both exceptions of the declaration end.

**Part 3, the records.** The five helper files end. Their names come from the engine's door.

Stored bytes, the format version, commands, tools, settings and reports do not change. No load point gains a file.

This change does not claim the other 130 files of the catalogue row. The module stays at the level declared. The design gives the reasons and lists what the later clean-up takes. The damaged clock is described there and repaired by a change of its own.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `store-door`: the pinned surface of the door, the one process-wide value of the engine, errors of callers, the refusal of a missing id source, the home of the format names and record helpers, the loads, and a declaration without exceptions.

## Impact

- Code: `src/core/store-engine/`, `src/core/store/`, and the import lines of the files that take the moved names: 255 files in part 2 and 330 in part 3, a good part of them tests.
- Documents: the contract page, the inventory of the store remainder, the feature catalogue, and `docs/brain-store.md`, `docs/how-it-works.md` and `docs/updating.md`, which name the path of the format document.
- Preconditions: part 1 needs no other open change. Parts 2 and 3 touch files that the open door changes of other modules also edit, so they are applied on the merged base.
- Not changed: the protocol model, the lock implementation, the admission of writes and the older adapters over the door, apart from the two readers of part 1.
