# Proposal

## Why

The store engine of Open Second Brain is declared, and its protocol has a model, a replay and contract tests. Other declared modules still reach past its door: they name 111 files of its catalogue row as exceptions of their own, 503 entries in 19 declarations. Several of those entries ask for a type, a path helper or a record function that the door has already or can give without new behaviour.

An identifier helper also costs a load. `core/store/ulid.ts` forwards the identifier check of the engine, so 18 load points of search that only mint an identifier load the whole engine with it.

## What Changes

1. The door gives the legacy store descriptor as a type of its own, apart from the live handle, and the partition path. Policy and rules take both from the door, and policy names a store by the fields of an inspection.
2. Claims, rules and notes take the record type, the record order and the vault folder name from the modules that own them.
3. Two flat leaves of the row leave the root of `core`: `core/reconciliation-report.ts` enters the engine, and `core/derived-store-guard.ts` enters the file kernel `core/fs`, because a hook uses it without the engine.
4. Minting an identifier no longer loads the engine: `core/store/ulid.ts` stops forwarding the check, and callers of the check take it from the door.
5. The comparison of loads can hold every added file against every existing load point, the files of a door and of the kernel included.

Stored bytes, commands, tools, settings and reports do not change. No load point gains a file.

## The goal is smaller than it was

The first version of this change promised a declaration without exceptions and one home for the format names and the record helpers. That needed about 480 files, most of them import lines that every open door change also edits, and it ended eight neighbour exceptions. This change touches 52 shipped source files and ends twelve. What it no longer promises:

- The engine keeps its two exceptions, `core/store/constants.ts` and `core/store/format-doc-text.ts`. Their owner is `core/store-engine`, and they end in the change that removes the forwarding files.
- `envelope.ts`, `ulid.ts`, `fold.ts`, `device-retirement.ts` and `torn-line.ts` of `core/store` stay until the same change.
- The module stays at the level declared. It does not graduate.

The faults found while measuring were repaired by the change `store-append-safety`, which stood on its own and is merged.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `store-door`: the names the door gains, the stated level with its two exceptions, and the rule on loads.

The door of `core/fs` gains three values and one type; no requirement of `kernel-doors` changes.

## Impact

- Code: `src/core/store-engine/`, `src/core/store/ulid.ts`, `src/core/store/store-handle.ts`, the two leaves, `src/core/fs/`, the importers of the moved names, `scripts/boundaries/measure-compare.ts` with its command line and seven declarations: 52 shipped source files, two of them removed.
- Documents: the contract pages of the engine and of `core/fs`, the inventory of the store remainder and the feature catalogue.
- Preconditions, met: `store-append-safety` and the door changes of dream, topics, board, pulse, view, upkeep and the first host modules are in the base. The figures are measured on it.
- Not changed: the protocol, its model, the locks, the admission of writes and the adapters over the door.
