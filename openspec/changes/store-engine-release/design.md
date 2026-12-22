# Design

## Context

### Measured state

The gate's measurement of `core/store-engine` prints: level declared, 32 files under the root, 137 planned files outside it, two `allow` lines (`core/fs`, `core/integrity`), two exceptions, and no `inner`, `shim`, `host`, `later` or `carried` line. Two conditions of graduation are unmet: condition 1 with 137 files and condition 2 with 2 entries. The other figures of this section come from a static import graph of the same tree.

| Subject | Figure |
| --- | --- |
| Files planned for the row outside the root | 137 files, 36951 lines: `core/store` 104, flat roots 20, `core/state` 6, `core/reliability` 4, `core/vault-adapter` 3 |
| Import edges into them from outside the row | 2352 from 723 shipped files, 3314 from 1339 test files |
| Names they give to shipped files outside the row | 917, of them 120 from `brain/paths.ts` |
| Imports past the engine's door | none |
| Edges from them to host files | 40, to six files of `core/runtime` |
| Load points | 637; 456 load the door, 488 load a file of the row |
| Files the door loads | 49, of them 33 of the row |
| Module cycles | one: `core/store-engine`, `core/runtime`, `core/brain/policy`, `core/brain/secrets`, held by the 40 host edges |
| File cycles | none |

Shipped edges into the planned files by module, the largest first: rules 239, store-migration 232, board 129, dream 128, doctor 110, command line 108, topics 99, claims 93, view 89, audit 86, search 84, notes 80, delivery 77, pulse 71, MCP server 68, upkeep 65, hooks 65, repairs 62, policy 59, sources 55, commitments 48, surface 41, link-graph 37, temporal 22, sessions 20, pages 18, and 16 or fewer for each other module; 72 come from files no module plans.

Nineteen of the 23 top-level hooks load the door together with 30 to 107 files planned for the row. The other four do not load the door. The engine holds no process state apart from the text of the shipped format document, which does not change. The older adapters hold caches in more than 20 files.

### Safety properties

Paths are relative to `tests/`.

| Property | Test that holds it |
| --- | --- |
| One writer in a critical section, in both directions between engine and older code | `contract/store-door/writes.test.ts`, `core/store/local-lock.test.ts`, `core/store/process-lock.test.ts`, `core/store/appender-release.test.ts` |
| Order of appends, restart, two writers of one device | `contract/store-door/writes.test.ts`, `verification/store-append/replay.test.ts` |
| Nothing is written after a refusal by partition, admission, kind or link | `contract/store-door/writes.test.ts`, `contract/store-door/refusals.test.ts` |
| A freeze stops content writes and survives a move of the brain | `core/brain/freeze-write-lane.test.ts`, `core/store/storage-operations.test.ts`, `core/store-migration/freeze-carried.test.ts` |
| A running or stopped migration stops writers | `core/migration-gate.test.ts`, `core/migration-gate-refusal.test.ts` |
| One admission of writes at every open | `core/architecture/store-admission-census.test.ts` |
| Held and lost partitions | `contract/store-door/held-partitions.test.ts`, `core/store/partition-leave.test.ts` |
| Private records stay in `private` | `core/store/dual-write-operation-privacy.test.ts`, `core/store/store-privacy.test.ts`, `core/brain/store-only/private-partition-outbound.test.ts`, `mcp/lane-private-partition-reach-census.test.ts` |
| A foreign vault does not write the bound store | `core/store/foreign-vault-write.test.ts` |
| An unknown format is refused | `core/store/newer-format.test.ts` |
| Two stores in one process | `contract/store-door/isolation.test.ts`, `contract/store-door/resources.test.ts` |
| Stored bytes | `contract/store-golden.test.ts`, the released stores |
| An error of a caller's `keep` or `onGcHint` is not a gap | **none, and it does not hold** (G1) |
| A store is not created without an id source, and the refusal names it | **none**; creation fails with an unnamed error and writes nothing (G2) |
| No load point gains a file through the door | **none** (G3) |
| A damaged saved clock does not reorder records | **none, and it does not hold** (Decision 6) |

Every test file named here passed on the measured tree; the released stores were not run. The rows were assigned by reading titles and sources, so a named test that passes is not yet shown to fail without its property. Task 0.3 repeats the run on the merged base.

## Decision 1: the door stays one list of names

The accepted pattern of a light door is an opener whose groups load on demand. It is not taken here.

- 456 load points already load the whole engine, because the store adapters call it synchronously. Groups would unload nothing at any of them, and an opener in a file of its own would add one file at each.
- The operations a rare command needs alone (creation, inspection, quarantine, retirement) rest on files every append and read loads.
- The larger cold parts of the row, such as digests, relocation and partition leave, are not inside the module yet. Decision 7 states when an opener becomes worth it.

For this module light means two measured things: the door loads fewer files after the change than before, and no load point gains one. A test pins both.

The contract page groups the names by operation:

| Group | Names | Port the caller supplies |
| --- | --- | --- |
| Location and lifecycle | `initStore`, `initPreflight`, `inspectStore`, `openStore`, `openStoreReadOnly` | location, clock, `newStoreId` |
| Append | `appendRecord`, `appendRecords`, `appendedBeforeFailure`, `writeBlob`, `createFileOnce` | `StoreLockServices`, `WriteAdmission`, `nextRecordId` |
| Reads | `listShards`, `readShard`, `scanShard`, `readStreamRecords` and the reads by path | `StoreReadServices`, prefix trust |
| Records and ids | `buildRecord`, `verifyEnvelope`, `prepareRecords`, the registers and the ULID functions | the time of an id |
| Clock | the functions of `hlc.ts` | none |
| State | `createStoreResources` and the functions of `resources.ts` | none |
| Format | the names of Decision 3 | none |

No port is added. Policy, freeze, requirement and migration stay behind `WriteAdmission`; locking stays behind `StoreLockServices`.

## Decision 2: errors of callers (part 1)

`scanKeeping` of the engine and of `core/store/read/stream-read.ts` calls `keep` and the collection hint inside the `try` that turns a shard failure into an entry of `unreadable`. Only an error of `checkpoint` is carried out. On a scratch store with one record, a `keep` that throws a `TypeError` returns no records and names the healthy shard as unreadable, in both readers. `core/store/read/shards-from.ts`, which continues from recorded positions, has the same catch around its filter and answers with a gap; this one was found by reading, not by a run.

Every function the caller supplies is treated as `checkpoint` is: its error is wrapped where it is called and rethrown unchanged by all three readers. Failures of the file stay gaps. A caller that throws on purpose now sees its error. Task 1.2 lists the callers before the change, and a caller that relied on the gap is corrected with a test.

`initStore` checks that `newStoreId` is a function before any disk access, in the form `openStore` uses for its services.

These corrections share no pull request with the moves of parts 2 and 3.

## Decision 3: the format has one home (part 2)

1. `layout.ts` of the engine defines the names the engine takes from `core/store/constants.ts` today. They are 26 values: `AUTHORITIES`, `AUTHORITY_FIELD`, `BLOB_REF_BYTES_KEY`, `BLOB_REF_KEY`, `BLOB_TEMP_PREFIX`, `COMPACTED_KIND`, `DEVICE_RETIRE_KIND`, `ENVELOPE_FIELDS`, `GC_HINT_EVERY`, `LEDGER_STREAM`, `SEEN_SHARDS_FILE`, `STORE_BLOBS_DIR`, `STORE_BLOB_MAX_BYTES`, `STORE_BODY_MAX_DEPTH`, `STORE_CLOCK_DIR`, `STORE_FORMAT_FILE`, `STORE_FORMAT_VERSION`, `STORE_IDENTITY_FILE`, `STORE_LINE_CAP_BYTES`, `STORE_LOCKS_DIR`, `STORE_PARTITIONS`, `STORE_RELOCATED_FILE`, `STORE_SHARD_EXT`, `STORE_STREAMS`, `STORE_TMP_DIR` and `isKnownStoreFormat`, with the types over them. The door exports the values and the type `Authority`; it has the two other types already. An existing file is used, so no load point gains one.
2. `STORE_VAULT_DIR` belongs to `core/fs`. Its importers take it from that door; the engine's door forwards nothing.
3. `core/store/constants.ts` keeps the setting keys, the record kinds of features, the configuration keys and the digest windows, with the owners the inventory gives. It imports nothing from the engine: 28 load points load this file without the door, among them four hooks, and would gain every file of the door. `STORE_RECORD_KINDS` and `FOLD_RECORD_KINDS` join both sets and have only test users. They leave the source, and the two tests build the lists themselves.
4. `format-doc-text.ts` joins `format.ts`, and `FORMAT.md` moves beside it byte for byte. The door exports `shippedFormatDoc` and `formatDocVersion`. `format-doc.ts` has no shipped importer and ends. Each case its tests make for `writeFormatDoc` stays, driven through `openStore`.
5. `module.json` loses both exceptions.

`envelope.ts` is pinned whole by `envelope-rules-pin.test.ts`, because its rules version decides which verified lines every machine trusts. Its import line changes, so the digest changes. The rules version does not: the verdict corpus passes unchanged, and the pull request shows that the import statement is the only difference. The pins of the moved declarations keep their digests at the new path.

## Decision 4: the record helpers end (part 3)

| File of `core/store` | Importing files, shipped and other | New home of its own names |
| --- | --- | --- |
| `envelope.ts` | 113 and 146 | `envelope.ts` of the engine has them; the second copy goes |
| `ulid.ts` | 27 and 56 | `ids.ts` |
| `fold.ts` | 31 and 6 | `prepare.ts` |
| `device-retirement.ts` | 5 and 1 | `retirement.ts` |
| `torn-line.ts` | 0 and 0 | none, a forwarder |

1. The door gains the values `BODY_TOO_DEEP_REASON`, `RegisterSet`, `TOMBSTONE`, `authorityRank`, `bodyChecksum`, `bodyTooDeep`, `canonicalBodyText`, `isAuthority`, `isBlobRef`, `isRecordLabel`, `newUlid`, `recordAuthority`, `returnedAfterRetirement`, `ulidFromSeed`, `ulidTime` and `wroteAfter`, and the types `RegisterEntry`, `RegisterState` and `RejectedRecord`. The three body functions and the reason serve `core/store/blobs.ts` and leave the door with it.
2. `RegisterSet` is the rule that resolves a register by authority and then clock. It knows no feature, so the ban on feature folds stands.
3. `newUlid` takes its time as a required argument. The three shipped callers without one pass `Date.now()`. Its last time and random part stay one sequence for the process: ids of one process keep increasing within a millisecond, for all stores together. The sequence depends on no vault, store or identity, so it is no exception to rule S1; the contract page names it under State.
4. The older `buildRecord` mints an id when none is given. Its two shipped callers, `board/write.ts` and `pulse/handler.ts`, pass `() => newUlid(hlc.physical)` to the door's function, which mints after every other check as before. Tests use one helper under `tests/helpers`.
5. `compare.ts` stays. The inventory gives it to `core/text`. `retirement.ts` compares code units with a private function, as `prepare.ts` and `reads.ts` do.

Two pairs of similar files are not merged, because they differ in behaviour. `relocation-target.ts` accepts any destination that is not empty, while the engine refuses one that is relative or not normalised. `safe-fs.ts` has operations the engine has not.

## Decision 5: loads

Simulated over all 637 load points, by removing the ended files and redirecting each value import of a moved name to the door:

| Part | Files touched | Shipped, tests and scripts, ended | Points that gain a file | Points that lose files |
| --- | --- | --- | --- | --- |
| 2 | 255 | 170, 83, 2 | 0 | 456, by 1 or 2 |
| 3 | 330 | 133, 192, 5 | 0 | 456, by 1 to 4 |
| 2 and 3 | 479 | 104 files are touched twice | 0 | 456, by 3 to 5 |

The door falls from 49 files to 47. Every hook that loads the door loses 5 files: `active-inject` goes from 704 to 699, `view-render` from 482 to 477, `reground-deliver` from 167 to 162. Documents, snapshots and records are not in these counts. The simulation is a forecast of static imports. The comparison of the gate against the merged base decides, with no accept file.

## Decision 6: the damaged saved clock

`readSavedClock`, and `readClock` of the older code, answer that no clock was stored when the file exists and does not parse. `reserveStamps` then starts from zero. On a scratch store, a record is written, the clock file is emptied and a second record is written with a wall clock one minute earlier. In fold order the second record comes before the first; with the clock intact it comes after. In a register the older value would win, so the later write would have no effect and nothing would say so.

Both conditions are needed: a damaged file, and a wall clock that is not ahead of the last stamp. The clock is flushed before it replaces the old file, so an ordinary crash should not cause the first.

The repair is a choice between refusing the append and recovering the newest stamp from the device's own shards. It changes a documented rule, the older code and the verified model, so it is a change of its own. Until it merges, the contract page says that a clock that cannot be read aborts the append and that one that does not parse counts as absent. This change promises nothing beyond that.

## Decision 7: exceptions of other modules

On this tree and on the open branches of dream, topics, board, pulse, view, upkeep and the host modules, 15 modules name 87 files of the row as exceptions that wait for this module, in 337 pairs of module and file. By the operation they need:

| Operation | Files | Pairs | Modules | What ends them |
| --- | --- | --- | --- | --- |
| Format names | 1 | 9 | 9 | part 2 for notes and install; the other seven also take setting keys or record kinds, which go to their owners |
| Record helpers | 4 | 23 | 10 | part 3 for `envelope`, `fold` and `ulid`, 20 pairs; `compare` with `core/text` |
| Opening the bound store | 7 | 33 | 13 | callers that pass a location and resources |
| Appends and dual writes | 7 | 29 | 9 | callers that pass a writable context |
| Reads and ledgers | 17 | 53 | 11 | callers that pass a handle; feature readers go to the owner the inventory gives |
| Reach and privacy | 9 | 36 | 10 | the verdict of the caller as a parameter instead of a scope of the process |
| Write gates and vault identity | 9 | 32 | 13 | the migration gate with its module, the rest with an explicit vault |
| Shared settings and preference folds | 7 | 23 | 9 | the claim of these files |
| Lanes | 7 | 21 | 9 | lane pages with notes, the rest with the claim |
| Locks | 6 | 14 | 9 | the runtime module and a lock service in the context |
| Log and audit rows | 8 | 35 | 13 | the audit module |
| Machine state and vault paths | 5 | 29 | 12 | a state location in the context, after the 40 host edges are cut |

So 22 of the 337 pairs end here, and 315 remain over 84 files. Most of the remaining groups are operations over defaults of the process. Moving their files now would bring host edges and process state into the engine, which its declaration forbids. An opener with groups becomes worth it when the reads, appends and digests of this table work from an explicit context.

An exception ends in the module that holds it. Modules declared when a part is applied lose the entry in that part; a branch still open drops it when it takes the new base.

## Decision 8: alternatives not taken

- **Claim all 137 files now.** 3314 test edges and 2352 shipped edges would move at once or leave shims, and a shim is one more file at the hottest points. The 40 host edges would make the declaration invalid.
- **Declare `core/store` as a row of its own.** Every module with an exception of the table above would have to take its door in the same change.
- **Bind the facts of the host once for the process.** It ends the exceptions on paper and puts the active vault into mutable state below composition, which rule C2 forbids.
- **One pull request.** It would hold 479 files and a correction of behaviour. The correction cannot share a pull request with a move, and the two moves have separate checks: pins and documents for part 2, record identity for part 3.

## Decision 9: what the later clean-up takes

This change leaves the following to the step that removes forwarding files and flat roots:

1. The 20 flat-root files, each to the owner the inventory gives.
2. The files of `core/state`, `core/reliability` and `core/vault-adapter`.
3. The adapters over the defaults of the process: `store-open`, `appender`, `reader`, `shard-list`, `read/stream-read`, `store-paths`, `store-identity`, `clock-floor`, `clock-store`, `own-appends`, `verified-prefixes`, `seen-shards`, `blobs`.
4. The remaining forwarders and shims with their rows in `docs/modules/forwarding-paths.md`.
5. The 40 host edges and with them the module cycle.
6. The rows whose owner in the inventory differs from the catalogue: log files to audit; the lockfile and the command bridge to runtime; `reliability/probe` to doctor; `payload-json` and `compare` to text; `vault-seed` to paths; the migration gate to store-migration; and the other rows of the inventory with an owner other than this module.
7. The setting keys and record kinds left in `constants.ts`.
8. The recorded baseline entries of `core/store`: process state in four files and one `require`.
9. The two pairs of Decision 4 whose behaviour differs, after a decision which rule holds.
10. The caches of the adapters, which become state of a handle.

## Risks

- **A constant changes its value in the move.** The pins of declarations, the format document test and the golden store fail.
- **A light point reaches the door through a type import turned into a value import.** The load test and the comparison of sets fail.
- **Verified prefixes of an earlier release are no longer trusted.** The verifier string is a contract value of the surface test and stays equal.
- **An open branch still imports an ended path.** Its type check fails on the first rebase. The rewrite is a script kept in the folder of the change until the archive, so the branch runs it instead of editing by hand.
- **Fault patches of the append model no longer apply.** `tree-patch.test.ts` fails; the patches are rebased and must still turn the check red.
