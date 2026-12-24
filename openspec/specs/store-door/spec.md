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

Open Second Brain SHALL expose one tier 2 storage module at `src/core/store-engine/index.ts`, whose declaration and catalogue row agree. The door SHALL expose exactly the names its surface test pins, by named exports of files of the module, and share one protocol with legacy callers. The engine SHALL have no feature, host or entry dependency, even through a shim. A file SHALL enter the module without a new shim and without a change of behaviour in the same pull request.

#### Scenario: The implementation diff is checked

- **WHEN** a pull request moves names or files into the engine
- **THEN** its difference holds the moved declarations, import statements, references and generated records only, and a correction of behaviour is in another pull request

#### Scenario: An outside caller reaches the engine

- **WHEN** a source or test uses a private engine file directly, even in a type position
- **THEN** the change fails acceptance even if the first declaration could record that edge

#### Scenario: The legacy adapter values

- **WHEN** the surface check compares the door with its literal list of values, types and signatures
- **THEN** it finds the operations of the protocol, the legacy adapter values `buildRecord`, `initPreflight`, `createFileOnce` and `writeBlob`, the descriptor type, the partition path and the reconciliation report, and nothing else

#### Scenario: The door spreads

- **WHEN** a feature fold is exported, an operation is missing or a context parameter becomes optional
- **THEN** the surface check fails and identifies the differing name or signature

#### Scenario: Type-only drift

- **WHEN** a synthetic consumer loses a result type, a required location or service becomes optional, or a descriptor is passed as a live handle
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

### Requirement: A damaged saved clock is refused

Only a missing clock file SHALL count as no saved clock. A clock file that does not hold exactly one valid stamp SHALL be refused under the clock lock by every append. The refusal SHALL keep the bytes of the file, write no blob and no line, release the lock, and name the file and `o2b store clock restore`. A pass that writes files beside its records SHALL be refused before its first file.

#### Scenario: The clock file is damaged

- **WHEN** the clock file is empty, cut, of another shape or holds an invalid stamp, and a record is appended with a wall clock behind, equal to or ahead of the last record
- **THEN** the append is refused, and the store and the device-local state hold the bytes they held before

#### Scenario: A pass that writes pages

- **WHEN** a render of the view, a topic planning or a live dream pass starts over a damaged clock
- **THEN** it is refused before it writes a page or asks a model

#### Scenario: The clock file is missing

- **WHEN** no clock file exists for the device
- **THEN** the append is stamped by the wall clock and what the process has read

#### Scenario: The doctor looks at the clock

- **WHEN** the clock file of this device is damaged or cannot be read
- **THEN** the doctor reports an error that names the file and what to do

### Requirement: A read over a damaged clock is answered

A command, a tool or a hook that only reads SHALL answer over a damaged clock file as over a good one. Raising the clock from a read SHALL then save nothing and leave the bytes of the file. The process SHALL name the file and `o2b store clock restore` once on the error stream. A write that a read makes on the way SHALL wait: a status that finds a pending hand-over of the dream owner role SHALL leave it pending and say why.

#### Scenario: A read command

- **WHEN** a command that reads the store runs over a damaged clock file
- **THEN** it exits as with a good one, says once what is damaged, and the file keeps its bytes

#### Scenario: A hand-over is pending

- **WHEN** the owner's device is asked for the dream owner status while a request for the role waits and the clock is damaged
- **THEN** the status names the damaged clock as what holds the hand-over back, and the first look after the restore releases the role

### Requirement: No stamp is issued that no reader accepts

After the largest counter a stamp can hold, the send rule SHALL go to the next millisecond with counter 0. A stamp whose text would not read back, or whose month names no shard, SHALL be neither saved nor written; the append SHALL be refused before a blob or a line is written. A saved clock that holds such a stamp SHALL count as damaged.

#### Scenario: The largest counter

- **WHEN** the saved clock stands at the largest counter, ahead of the wall clock, and one or more records are appended
- **THEN** every new record reads back and orders after the ones before it

#### Scenario: The end of the calendar

- **WHEN** the next stamp would stand past year 9999
- **THEN** the append is refused, and the store and the saved clock keep their bytes

### Requirement: A lost clock is set again from the store

`o2b store clock restore` SHALL set the saved clock no lower than every record of this device on this machine, every other record the receive rule admits, and the wall clock. It SHALL keep a damaged file aside and leave a clock that reads as it is. While a shard cannot be read in full or holds a stamp this device cannot have issued, it SHALL name it and go on only with `--force`. It SHALL say what the records cannot tell, and when it sets the clock over a day ahead.

#### Scenario: The next record after a restore

- **WHEN** the clock is damaged, the wall clock stands behind the last record, and the command has run
- **THEN** the next record orders after every record of this device and the damaged bytes are in a file beside the clock

#### Scenario: A stamp from a broken clock

- **WHEN** a record of another device is stamped more than a day ahead of the wall clock
- **THEN** the restored clock does not take it over, and the answer names the shard, the number of such records and the reason

#### Scenario: A stamp this device cannot have issued

- **WHEN** a record of this device is stamped for another month than its shard is named by
- **THEN** the stamp does not count, and the command refuses and names the shard, the records and the month
- **AND** with `--force` it sets the clock without them

#### Scenario: A line past the largest counter

- **WHEN** an earlier release wrote a line whose only fault is a counter past the largest one
- **THEN** the command sets the clock past it without `--force`, names the line, and changes no line
- **AND** the next record reads back and orders after every record of this device

#### Scenario: A shard cannot be read

- **WHEN** a shard has a gap or cannot be opened
- **THEN** the command changes nothing, names the shard and exits 1
- **AND** with `--force` it sets the clock and names the shard as not counted

#### Scenario: The clock reads

- **WHEN** the saved clock is valid
- **THEN** the command changes nothing and exits 0

### Requirement: Errors of a caller leave a stream read

A stream read SHALL rethrow unchanged every value that a function supplied by the caller throws: the filter, the month test, the checkpoint, the listing observer and the collection hint. It SHALL name a shard as unreadable only for a failure of that shard. The rule SHALL hold for the engine, the older stream reader, the reader that continues from recorded positions and the reader of a dream window on both sides of its boundary.

#### Scenario: A filter throws

- **WHEN** the filter throws for a record of a healthy shard, the record's body having arrived or not
- **THEN** the read throws the same value and no result names the shard as unreadable

#### Scenario: A shard is damaged

- **WHEN** a shard has a gap and the caller's functions succeed
- **THEN** the read names the shard and returns the records it could read

#### Scenario: A record of an odd shape

- **WHEN** a verified log event holds an object as its type, or an application carries a stamp no date can hold
- **THEN** the read leaves the record out and returns the others

### Requirement: Creation without an identifier source is refused by name

`initStore` SHALL refuse a `newStoreId` that is not a function before any disk access, with an error that names it, also when a store id is given. It SHALL not call the source when a store id is given.

#### Scenario: The source is missing

- **WHEN** `initStore` is called without `newStoreId`, or with a value that is no function
- **THEN** it throws an error that names `newStoreId` and touches no file

### Requirement: The door adds no file to a load point

A change that moves names behind the door SHALL add no file to the load set of any existing load point, a door or a kernel file included, and SHALL need no accepted load. Minting an identifier SHALL not load the engine.

#### Scenario: A kernel file joins the engine's imports

- **WHEN** a point that already loads the engine gains a kernel file
- **THEN** the raw comparison of loads names the point and the file

#### Scenario: Search mints an identifier

- **WHEN** a load point uses only the function that mints identifiers
- **THEN** its load set holds no file of the engine

### Requirement: The release states its level and its limits

The contract page SHALL group the names of the door by operation and state the level, the number of files of the row still outside and each exception of the declaration with its owner and the change that ends it. The engine SHALL gain no exception.

#### Scenario: A reader asks what is left

- **WHEN** the contract page and the declaration are compared
- **THEN** both name the same single exception, `core/store/format-doc-text.ts`

#### Scenario: An exception is added

- **WHEN** a file of the engine imports another source file outside its allowed modules
- **THEN** the gate fails, because the declaration does not list it

### Requirement: The format names have one home

The names of the store format that the engine reads SHALL be declared in the engine. `src/core/store/constants.ts` SHALL keep only names the engine does not read, and SHALL import nothing from the engine.

#### Scenario: A setting key without the engine

- **WHEN** a load point takes only setting keys from `core/store/constants.ts` after the names have left it
- **THEN** its load set holds no file of the engine

#### Scenario: A released store

- **WHEN** a store of each released version is opened
- **THEN** it is read and upgraded as before

### Requirement: The door offers the format names and the record checks

The door of the engine SHALL export the 26 names of the store format that the engine reads and the checks of a record, each as the binding its file declares. The older record file SHALL take the checks from the door, and SHALL hold no copy of a body, depth, blob, label or kind check of its own.

#### Scenario: The older checks and the engine's

- **WHEN** the recorded vectors run: body text, checksum, depth at and past the limit, blob references and labels
- **THEN** the engine gives the result that the older copy gave for each vector

#### Scenario: A record with a minted id

- **WHEN** a writer builds a record without an id and one of its fields is refused
- **THEN** no id is minted, and an id the caller gives is used as it is
