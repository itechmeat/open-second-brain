# Design

## Context

The gate's measurement of `core/store-engine` prints: level declared, 32 files under the root, 137 planned files outside it, two exceptions, no recorded breach. Conditions 1 and 2 of rule G2 are unmet. The other figures come from a static import graph of the same tree; a forecast holds only until the measurement on the merged base.

| Subject | Figure |
| --- | --- |
| Neighbour exceptions on this tree | 202 entries, 68 files, 9 declarations |
| The same with the open door branches counted | about 336 entries, 86 files, 14 declarations; the branches move, so this figure is repeated, not relied on |
| Load points | 637, of them 456 load the door |
| Files the door loads | 49, of them 33 of the row |
| Edges from the row to host files | 40, to six files of `core/runtime` |
| Files that would have to move for graduation | 137 |

The 40 host edges alone keep the module from claiming its row: the engine may not depend on a host file.

## Decision 1: the bulk rewrites wait

Moving the format names and ending the record helpers touches about 480 files, 104 of them twice. It overlaps every open door branch and ends eight neighbour exceptions. It moves to the change that removes the forwarding files, which edits the same import lines anyway. The two exceptions of the engine stay with their recorded condition, and the contract page names them and their owner.

## Decision 2: the smaller cut

| Change | Exceptions ended |
| --- | --- |
| The legacy descriptor of `core/store/store-handle.ts` moves into `types.ts` of the engine under the name `StoreDescriptor`. Policy and rules take it and `StoreInspection` from the door | 2 |
| Policy names a store by `Pick<StoreInspection, "root" \| "storeId">` instead of `StoreIdentity` of `dual-write.ts`, and takes `partitionDir` from the door | 2 |
| Claims and rules take `StoreRecord` from the door, notes takes `STORE_VAULT_DIR` from `core/fs` | 3 |
| `core/derived-store-guard.ts` and `core/reconciliation-report.ts` join files of the engine and its door | 3 |

1. The descriptor is a plain object and proves nothing. The live handle is branded. The door exports the two under different names, and the compile-time test that a descriptor is no live handle stays.
2. `partitionDir` of the engine and of `store-paths.ts` are the same function. The older one forwards to the engine's.
3. An `allow` line for `core/store-engine` is added where a declaration has none. An exception is removed only when no import of its file is left in the module.
4. Policy keeps its exception for `store/fold.ts`, and rules keeps `fold.ts`, because the register rules stay outside until the clean-up.
5. The names of the reconciliation report are accounting, not storage. They enter the engine because the inventory gives them to this row; the door lists them in a group of their own.

`core/store/compare.ts` is not taken. The inventory gives it to `core/text`, and it ends one exception with 29 importers.

## Decision 3: minting apart from checking

`core/store/ulid.ts` forwards `isUlid` of the engine. `core/search/schema.ts` needs only `newUlid`. Without the forward, 16 load points of search lose 33 files each. The first version of this design said that every point that loads the engine needs it; that was wrong.

The savings of Decisions 2 and 3 are not independent. The embedder audit of search uses the reconciliation report by value, so with that leaf inside the engine six of the 16 points reach the door again. The figures, over 637 points, none of which gains a file:

| Cut | Files touched | Points that lose files | Points that load the door |
| --- | --- | --- | --- |
| Decision 3 alone | 24 | 16, by 33 | 440 |
| Everything but the reconciliation report | 44 | 64 | 440 |
| Everything | 58 | 75 | 446 |

Everything is taken: the report ends two exceptions, and the six points stay as they are today. Its functions may leave the door again when search takes them by another way.

## Decision 4: the comparison of loads

`measure-compare.ts` leaves out a file that is the door of a declared module or belongs to the kernel, because a new door is expected to appear in load sets. A point that already loads the engine can therefore gain a kernel file with no finding. A new option holds the raw sets: every existing point's new set is a subset of the saved one. The option has a test that adds a kernel file and a door and sees both named. This change is accepted with it.

`bun run boundaries:measure -- --compare` keeps its default, because other changes rely on it.

## Decision 5: the door stays one list of names

456 load points use the engine synchronously or reach it through an adapter that does. An opener with groups would add a file to each and unload nothing at them. It becomes worth it when reads, appends and digests work from an explicit context.

## Decision 6: what the clean-up of forwarding files takes

1. The format names of `core/store/constants.ts` and the format document, with every consumer that assembles its path from parts: `tests/contract/released-stores.ts`, the fault runner of the store migration, the seeded faults of the append model and the pulse verification packet. The document code imports `node:url`, which the reach test refuses today.
2. The record helpers `envelope.ts`, `ulid.ts`, `fold.ts`, `device-retirement.ts` and `torn-line.ts`. Vectors of the older body, depth, blob and label helpers are recorded before the second copy goes, since the older verifier is the engine's already. The lazy mint of `board/write.ts` and `pulse/handler.ts` and an id the caller gives are kept. Ids increase only for calls in a row with one time.
3. The text of the shipped format document, which the process remembers, stated as process state.
4. The flat-root files, each to the owner the inventory gives, and the files of `core/state`, `core/reliability` and `core/vault-adapter`.
5. The adapters over the defaults of the process, and their caches.
6. The remaining forwarders with their rows in `docs/modules/forwarding-paths.md`; `torn-line.ts` only after the open change that names it has ended.
7. The 40 host edges and the module cycle they hold.
8. The setting keys and record kinds of features left in `constants.ts`, and `compare.ts` to `core/text`.
9. The recorded process state and the one `require` of `core/store`.
10. The two pairs that differ in behaviour, `relocation-target.ts` and `safe-fs.ts`, after a decision which rule holds.

## Alternatives not taken

- **Claim all 137 files now.** The host edges make the declaration invalid.
- **One pull request with the safety repair.** A correction of behaviour and a relocation never share one, and the repair must not wait for the open branches.
- **Leave the reconciliation report out.** It would keep six points of search lighter and end two exceptions fewer. Nothing gets heavier than today by taking it.

## Risks

- **A descriptor is taken for a live handle.** The compile-time test fails at the assertion.
- **A type import becomes a value import.** The raw comparison names the point.
- **An open branch imports a moved name.** Its type check fails on the first rebase; the moved names keep their spelling except the descriptor.
