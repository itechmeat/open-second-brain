# store-door Specification

## Purpose

`store-door` defines the portable boundary of the storage engine of Open
Second Brain: what its one declared door exposes, the state a caller
supplies and the lifetime that reads and writes follow, the store format and
append protocol that legacy callers keep sharing, the files that still belong
to other subjects, and the model and compatibility evidence a declaration of
the module carries.

## Requirements

### Requirement: One portable storage boundary

Open Second Brain SHALL expose one tier 2 storage module at `src/core/store-engine/index.ts`. Its declaration and catalogue row SHALL agree. The door SHALL expose exactly the Decision 2 surface and the four legacy adapter values below, and share one protocol with legacy callers. The engine SHALL have no feature, host or entry dependency, even through a shim. Implementation SHALL follow the Decision 8 allowlist without an R1 exception, whole-file relocation or new shim.

#### Scenario: The implementation diff is checked

- **WHEN** the changes of each pull request of Decision 9 are compared with its base
- **THEN** the Decision 8 list permits the retirement and collection adapters, the format text leaf, both view-writer input shapes, the six existing fault tests, the verified-prefix pin test and affected rows of `tests/mcp/lane-private-partition-reach-census.tsv`, and excludes relocation bookkeeping

#### Scenario: An outside caller reaches the engine

- **WHEN** a source or test uses a private engine file directly, even in a type position
- **THEN** the change fails acceptance even if the first declaration could record that edge

#### Scenario: The legacy adapter values

- **WHEN** the surface check compares the door with Decision 2 of the archived change `2026-12-18-store-door`
- **THEN** it requires the four values the legacy adapters use beyond that table, `buildRecord`, `initPreflight`, `createFileOnce` and `writeBlob`, with no signature changed

#### Scenario: The door spreads

- **WHEN** a feature fold is exported, an operation is missing or a context parameter becomes optional
- **THEN** the surface check fails and identifies the differing name or signature

#### Scenario: Type-only drift

- **WHEN** a synthetic consumer loses a result type, a required location or service becomes optional, or a legacy descriptor is passed as a live handle
- **THEN** the TypeScript compiler checks fail at the intended assertion even if the runtime export names are unchanged

#### Scenario: A failure crosses the boundary

- **WHEN** a legacy caller receives any error class the door exports, from an open, an initialisation, an append, a lock, an envelope or an unsafe path
- **THEN** the old and door constructors are identical for every such class, `instanceof` and the discriminants agree across both interfaces and existing recovery still runs

#### Scenario: An old writer and a new reader

- **WHEN** an existing product command and a door call append in turn to the same temporary store
- **THEN** each interface can read the other's records with the same identities, contents and order

### Requirement: State and lifetime follow the supplied context

The engine SHALL obtain every store, local state location, device, time input and host-dependent decision explicitly. It SHALL use the typed contexts and explicit resources of Decisions 2 and 3, keeping private state in handles and cross-handle facts in `StoreResources` created by `createStoreResources()`. Identity binding SHALL remain at `store-write.ts`. Closing a handle SHALL release its resources, be idempotent and make every subsequent operation other than close fail before doing work.

#### Scenario: Conflicting defaults

- **WHEN** a third temporary store is configured as the process default and two other stores are opened and used in alternating order
- **THEN** only the requested roots and their respective state directories are used, even after a failed operation and a change of defaults

#### Scenario: Independent copies

- **WHEN** a copy with the same identity and different root and machine state is opened beside the original
- **THEN** an observation, cached result, refusal or close in one does not affect the other

#### Scenario: Two handles on one store

- **WHEN** one handle appends and closes while another on the same store remains open
- **THEN** the other reads the append, can still write and observes the applicable clock floor

#### Scenario: A read precedes a later writing open

- **WHEN** a read-only handle observes an admissible peer stamp, closes and a later writer opens with the same resources and store location
- **THEN** the read took no clock lock and made no clock write, and the next reservation orders after the peer even with a slow wall clock

#### Scenario: Prefix trust ends with its scope

- **WHEN** a command verifies once, a hook opts into persistent trust and another handle disables trust
- **THEN** the command starts empty, the opted-in writable handle flushes eligible dirty prefixes on close and the independent reader verifies without trusting either scope

#### Scenario: Legacy calls share the engine state

- **WHEN** a legacy read raises a clock floor, a legacy caller reads prefix statistics or asks whether this process appended a shard, and an engine handle shares the same resources
- **THEN** both interfaces see the same floor, counters and append evidence, and a second resource object sees none of them

#### Scenario: A direct write requires enforcement

- **WHEN** the write check is unavailable, isolation fails, a pending freeze marker settles or a recorded requirement blocks the last input
- **THEN** even a direct batch fails before clock advancement, blob creation or line publication and preserves the applicable refusal

#### Scenario: A second write admission appears

- **WHEN** a source file under `src/` defines another `assertWriteAllowed` or passes the door's `openStore` an admission that `storeWriteAdmission()` did not produce
- **THEN** the write-site census fails and names the file

#### Scenario: A closed handle is reused

- **WHEN** a handle is closed twice and then used for a read or even an empty append
- **THEN** the second close succeeds, each operation reports a closed handle and no file changes

### Requirement: Store identity and partition membership survive the transition

Only explicit initialisation SHALL create a store or add a requested partition. Inspection SHALL be read-only. Opening SHALL honour held-partition history and existing relocation and link checks. The engine SHALL refuse a batch containing an unavailable partition before writing any part of it.

#### Scenario: A location depends on the working directory

- **WHEN** either `root` or `storesStateDir` passed to `initStore`, `inspectStore`, `openStore` or `openStoreReadOnly` is relative, contains a raw `..` component or on Windows uses `C:foo` or `\foo`
- **THEN** the call refuses before any I/O or working-directory lookup

#### Scenario: Invalid creation inputs

- **WHEN** `initStore` receives `partitions: []` or `newStoreId` returns a non-ULID candidate
- **THEN** it refuses before disk access and the empty selection never calls the id source

#### Scenario: An incomplete installation

- **WHEN** a root has no identities and is inspected and then opened
- **THEN** inspection reports absence, open refuses and neither creates a file

#### Scenario: Completion and loss

- **WHEN** initialisation adds a partition to a store and that partition's identity later disappears
- **THEN** the added identity was the original one and both inspection and open with the recording machine's state report the loss

#### Scenario: A mixed batch

- **WHEN** the last input names an unheld partition and the first would spill to a blob
- **THEN** neither a shard line nor a blob nor a clock advance is produced

#### Scenario: A destination changes while waiting

- **WHEN** the destination of a moved store is replaced with a different identity before a waiting write takes its shard lock
- **THEN** the operation refuses and neither root receives the write

### Requirement: Device-free reads respect held partitions

The door SHALL expose `openStoreReadOnly(context)` without a device and `listShards(handle, partition, ref)` returning `ShardEntry[]`. Both handle modes SHALL enforce partition membership on listing and on every handle read. Read-only handles SHALL leave synced files, local markers, clock and ledgers untouched. Seen recording SHALL be scoped explicitly by `recordSeen`.

#### Scenario: Reading without a local device

- **WHEN** a read-only caller opens a store with an outdated format document, lists peer and compaction shards and reads them by relative key or stream
- **THEN** listing preserves code-unit order, existing gaps remain visible and neither open, read nor close refreshes the format, records held partitions, persists prefixes or changes seen state

#### Scenario: Append through a read-only handle

- **WHEN** a read-only handle reaches `appendRecord` or `appendRecords`, even with an empty batch
- **THEN** the operation refuses before callbacks and I/O and the type contract also rejects both calls

#### Scenario: An unheld partition is requested

- **WHEN** either handle mode receives a partition outside `handle.partitions` in `listShards`, `readShard`, `scanShard` or `readStreamRecords`
- **THEN** each throws `PartitionUnavailableError` before I/O, distinct from an empty stream on a held partition

### Requirement: Reads by path need no open store

The door SHALL expose the path reads `listShardFiles`, `readShardFile` and `scanShardFile`. They SHALL need no handle, SHALL take prefix trust and the state base only explicitly and SHALL change no store, clock, seen or append state.

#### Scenario: A store cannot be opened

- **WHEN** a root has mixed identities or has lost a held partition and a doctor reads its shards by path
- **THEN** `openStoreReadOnly` refuses while `listShardFiles`, `readShardFile` and `scanShardFile` without persistent trust still return their entries and diagnostics, raise no clock floor, record nothing and leave every byte unchanged

#### Scenario: A legacy reader keeps the receive rule

- **WHEN** a legacy caller reads a shard by path and then writes to the same store with a wall clock behind the newest stamp it read
- **THEN** the legacy adapter raised the floor before handing each record on, so the write orders after that stamp, while a direct path read alone raises no floor

### Requirement: Appends and reads preserve the storage protocol

The engine SHALL preserve the published store format, ordering, device-local durability, verified read and gap semantics. A successful append SHALL be readable after reopen. Failed batches SHALL retain the existing accounting for completed writes. Record preparation SHALL be deterministic under duplicate and reordered deliveries.

#### Scenario: A reply with a slow clock

- **WHEN** a reader observes an admissible future stamp and the device replies with a wall clock behind it
- **THEN** the reply orders after the observation and a subsequent send after reopen orders after the reply

#### Scenario: A saved clock cannot be read

- **WHEN** `appendRecord` encounters a non-`ENOENT` read error at `clock/<device>.json`
- **THEN** the error propagates, the saved clock remains intact and neither a blob nor a shard line is written

#### Scenario: Two writers contend on one device

- **WHEN** two writers at fixed wall time contend for the same device clock and shard under the bounded clock-lock exclusion of Decision 6
- **THEN** the acknowledged occurrences carry distinct stamps and a send after restart exceeds both

#### Scenario: A legacy lock holder meets an engine append

- **WHEN** a legacy caller holds a shard or clock target while an engine append needs it, or an engine append holds it while a legacy caller waits
- **THEN** the waiting side waits until release, or refuses with `LockBusyError` when the hold outlasts its budget, under the same stale rule, and neither writes inside the other's critical section

#### Scenario: A partial write

- **WHEN** a batch fails after a shard was written and before another was written, whether from the filesystem, an `onShardAppended` observer or the legacy `afterShard` option, and the handle closes in `finally`
- **THEN** an outer catch can still call `appendedBeforeFailure(error)` to identify completed inputs by original position, unwritten positions are undefined and the next writer can take the lock

#### Scenario: Bytes arrive late

- **WHEN** a valid line lacks its terminator or a verified reference lacks its blob
- **THEN** the reader withholds the unfinished line or body and the next read after completion returns the record without a duplicate

#### Scenario: An earlier shard disappears

- **WHEN** a previously observed shard vanishes without an applicable replacement or retirement
- **THEN** a stream read names the gap even when other records are readable

#### Scenario: Delivery order differs

- **WHEN** two deliveries contain the same conflicting versions, exact duplicates and distinct occurrences in different orders
- **THEN** the same winners, ordered records, pending records, conflicts and duplicate counts result

### Requirement: Exceptions are finite and attributable

Every deferred domain responsibility SHALL have a named owner, exact present paths and a removal condition outside the declaration. Every remaining direct dependency on undeclared code SHALL separately satisfy M2. The deferred inventory SHALL use the six-column table, exact TypeScript exports and executable removal predicates in Decision 4.

#### Scenario: A responsibility is added or removed

- **WHEN** an unclassified file appears, an exception loses its last subject or its removal condition is met
- **THEN** the inventory check reports the difference until the ownership record matches the remaining work

#### Scenario: A mixed file survives

- **WHEN** an inventoried export disappears while other exports in the same file remain
- **THEN** the inventory check reports the stale symbol even though the path still exists

### Requirement: Declaration carries protocol and compatibility evidence

The change SHALL meet T2 through T4 and the verification rules for a real store protocol. Existing surface records, start-up coverage, golden data and every released-store upgrade SHALL pass unchanged on the resulting tree. Proofs SHALL use disposable inputs and leave tracked data and user state alone.

#### Scenario: A model misses its subject

- **WHEN** a control passes, a witness cannot be reached, a trace diverges, a required case has no coverage or a seeded fault escapes its check
- **THEN** the protocol proof fails even if all ordinary tests pass

#### Scenario: A trace is stale

- **WHEN** the pinned Quint invocation from the trace manifest produces a different intermediate state or action
- **THEN** structured ITF comparison fails before replay even if the final state matches, while non-semantic metadata and document line endings alone have no effect

#### Scenario: Compatibility regresses

- **WHEN** a surface changes, a module fails to load, a golden byte differs, an earlier shard prefix changes or the second upgrade pass writes again
- **THEN** the existing corresponding proof fails and the change cannot be accepted by replacing its reference data
