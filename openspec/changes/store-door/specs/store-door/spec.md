## ADDED Requirements

### Requirement: One portable storage boundary

Open Second Brain SHALL expose one tier 2 storage module at `src/core/store-engine/index.ts`. Its declaration and catalogue row SHALL agree. Its only public operations SHALL be explicit initialisation, inspection, opening, reading, appending, closing and the generic layout, clock and record operations of the engine. It SHALL have no dependency on a feature, host or entry unit, including through a shim. It SHALL keep the same protocol for existing and new callers.

#### Scenario: An outside caller reaches the engine

- **WHEN** a source or test uses a private engine file directly, even in a type position
- **THEN** the change fails acceptance even if the first declaration could record that edge

#### Scenario: The door spreads

- **WHEN** a feature fold is exported, an operation is missing or a context parameter becomes optional
- **THEN** the surface check fails and identifies the differing name or signature

#### Scenario: An old writer and a new reader

- **WHEN** an existing product command and a door call append in turn to the same temporary store
- **THEN** each interface can read the other's records with the same identities, contents and order

### Requirement: State and lifetime follow the supplied context

The engine SHALL obtain every store, local state location, device, time input and host-dependent decision explicitly. It SHALL keep state in owned handles or explicitly supplied resources. Closing a handle SHALL release its resources, be idempotent and make every subsequent operation other than close fail before doing work.

#### Scenario: Conflicting defaults

- **WHEN** a third temporary store is configured as the process default and two other stores are opened and used in alternating order
- **THEN** only the requested roots and their respective state directories are used, even after a failed operation and a change of defaults

#### Scenario: Independent copies

- **WHEN** a copy with the same identity and different root and machine state is opened beside the original
- **THEN** an observation, cached result, refusal or close in one does not affect the other

#### Scenario: Two handles on one store

- **WHEN** one handle appends and closes while another on the same store remains open
- **THEN** the other reads the append, can still write and observes the applicable clock floor

#### Scenario: A closed handle is reused

- **WHEN** a handle is closed twice and then used for a read or even an empty append
- **THEN** the second close succeeds, each operation reports a closed handle and no file changes

### Requirement: Store identity and partition membership survive the transition

Only explicit initialisation SHALL create a store or add a requested partition. Inspection SHALL be read-only. Opening SHALL honour held-partition history and existing relocation and link checks. The engine SHALL refuse a batch containing an unavailable partition before writing any part of it.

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

### Requirement: Appends and reads preserve the storage protocol

The engine SHALL preserve the published store format, ordering, device-local durability, verified read and gap semantics. A successful append SHALL be readable after reopen. Failed batches SHALL retain the existing accounting for completed writes. Record preparation SHALL be deterministic under duplicate and reordered deliveries.

#### Scenario: A reply with a slow clock

- **WHEN** a reader observes an admissible future stamp and the device replies with a wall clock behind it
- **THEN** the reply orders after the observation and a subsequent send after reopen orders after the reply

#### Scenario: A partial write

- **WHEN** a batch fails after a shard was written and before another was written
- **THEN** the completed inputs are identifiable by original position, the untouched inputs are absent and the next writer can take the lock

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

Every deferred domain responsibility SHALL have a named owner, exact present paths and a removal condition outside the declaration. Every remaining direct dependency on undeclared code SHALL separately satisfy M2. Whole-file moves SHALL preserve old imports through valid single-hop shims and preserve non-import references at their new targets.

#### Scenario: A responsibility is added or removed

- **WHEN** an unclassified file appears, an exception loses its last subject or its removal condition is met
- **THEN** the inventory check reports the difference until the ownership record matches the remaining work

#### Scenario: A shim gains a caller

- **WHEN** a new import targets a shim alongside old imports
- **THEN** comparison with the pre-change edges rejects the new caller while the old ones still resolve

### Requirement: Declaration carries protocol and compatibility evidence

The change SHALL meet T2 through T4 and the verification rules for a real store protocol. Existing surface records, start-up coverage, golden data and every released-store upgrade SHALL pass unchanged on the resulting tree. Proofs SHALL use disposable inputs and leave tracked data and user state alone.

#### Scenario: A model misses its subject

- **WHEN** a control passes, a witness cannot be reached, a trace diverges, a required case has no coverage or a seeded fault escapes its check
- **THEN** the protocol proof fails even if all ordinary tests pass

#### Scenario: Compatibility regresses

- **WHEN** a surface changes, a module fails to load, a golden byte differs, an earlier shard prefix changes or the second upgrade pass writes again
- **THEN** the existing corresponding proof fails and the change cannot be accepted by replacing its reference data
