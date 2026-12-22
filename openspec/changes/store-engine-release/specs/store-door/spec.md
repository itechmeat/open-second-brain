# Spec Delta

## ADDED Requirements

### Requirement: Errors of a caller leave a stream read

A stream read SHALL rethrow unchanged every error that a function supplied by the caller throws, the filter, the checkpoint, the listing observer and the collection hint included. It SHALL report a shard as unreadable only for a failure of that shard. The rule SHALL hold for the engine, for the older stream reader and for the reader that continues from recorded positions.

#### Scenario: A filter throws

- **WHEN** `keep` throws an error for a record of a healthy shard
- **THEN** the read throws the same error object, and no result names the shard as unreadable

#### Scenario: A hint is missing its operation

- **WHEN** the collection hint throws because an operation is missing
- **THEN** the error leaves the read and is not turned into a gap

#### Scenario: A shard is damaged

- **WHEN** a shard cannot be read and the caller's functions succeed
- **THEN** the read names the shard as unreadable and returns the records of the others

### Requirement: Creation without an id source is refused by name

`initStore` SHALL refuse a `newStoreId` that is missing or not a function before any disk access, with an error that names `newStoreId`.

#### Scenario: The id source is absent

- **WHEN** `initStore` is called for an empty root without `newStoreId`
- **THEN** it throws an error that names `newStoreId`, and the root and the state folder hold no new file

### Requirement: The format has one home

The names of the store format and the shipped format document SHALL be defined in the engine and nowhere else under `src/`. Files outside the engine SHALL take them from its door. The file of setting keys and feature record kinds SHALL import nothing from the engine. The bytes of the format document, the format version and the rules version of the envelope check SHALL not change by the move.

#### Scenario: A second definition

- **WHEN** a source file outside the engine declares a format name again or forwards it
- **THEN** the reach test fails and names the file

#### Scenario: Verified prefixes of an earlier release

- **WHEN** a hook starts on a store whose verified prefixes the previous release recorded
- **THEN** it accepts them, because the verifier string is unchanged

#### Scenario: An installed package

- **WHEN** a store is created from the files the package ships
- **THEN** its root and each partition hold the format document with the bytes of the previous release

### Requirement: Record helpers have one implementation

Building and checking a record, minting and reading ids, resolving a register by authority and clock, and judging a retired device that writes again SHALL have one implementation, in the engine. A caller SHALL supply the time of a minted id. The door SHALL export no fold of a feature.

#### Scenario: A record is refused

- **WHEN** a caller builds a record with an invalid kind and passes an id source
- **THEN** the record is refused before an id is minted

#### Scenario: Two authorities meet

- **WHEN** a model record with a later clock and a human record offer a value to one register
- **THEN** the human value wins, and both offers stay in the history

### Requirement: The door adds no file to a load point

A change that moves names behind the door SHALL add no file to the load set of any existing load point and SHALL need no accepted load. A test SHALL pin the files the door loads and the entry points that must not load it.

#### Scenario: A light hook reaches the door

- **WHEN** a hook that loads only setting keys gains a value import that reaches the door
- **THEN** the load test fails and names the hook

#### Scenario: The door gains a dependency

- **WHEN** a file of the engine imports a file the pinned set does not hold
- **THEN** the load test fails and names the file

### Requirement: The release states its level and its limits

The declaration of the engine SHALL hold no exception. The contract page SHALL group the names of the door by operation, name every value of the process, state the level and the number of files of the row still outside, and state how a saved clock that does not parse is treated. Its last promise SHALL be "Vaults do not affect each other", held by a test with two vaults.

#### Scenario: An exception returns

- **WHEN** a file of the engine imports a source file outside its allowed modules
- **THEN** the gate fails, because the declaration lists no exception

#### Scenario: Two vaults in one process

- **WHEN** two vaults with separate stores are written, read, refused and closed in turn in one process
- **THEN** neither shows an effect of the other, and every handle is closed at the end

## MODIFIED Requirements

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
- **THEN** it finds the operations of the protocol, the legacy adapter values `buildRecord`, `initPreflight`, `createFileOnce` and `writeBlob`, the format names and the record helpers, and nothing else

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

The engine SHALL obtain every store, state location, device, time input and host-dependent decision explicitly, through typed contexts. Private state SHALL live in handles, and cross-handle facts in `StoreResources`. The one value of the process SHALL be the sequence of minted ids, which depends on no store. Identity binding SHALL remain at `store-write.ts`. Closing a handle SHALL release its resources, be idempotent and make every later operation except close fail before doing work.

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

#### Scenario: Ids of two stores in one millisecond

- **WHEN** ids are minted in turn for two stores with the same time
- **THEN** all ids are distinct and increase, and neither store reads a value of the other
