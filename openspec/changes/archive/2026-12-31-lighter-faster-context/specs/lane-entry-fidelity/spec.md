# Spec Delta

## ADDED Requirements

### Requirement: A caller that names no folder has no pinned note

A pinned note belongs to the project of the caller's folder, and a caller
below local reach or over HTTP names no folder of this machine. Its pinned
read SHALL answer that there is no note and SHALL NOT read, name or count
one; it may still say that a shared note of an earlier version is kept, and
nothing of its text. Its pinned write SHALL be refused with that reason, the same whatever
either partition holds, and SHALL write nothing.

#### Scenario: A remote pinned read returns no note

- **GIVEN** a store-only machine whose project note a local caller set, in
  `private` or in `shared`
- **WHEN** a caller below local reach reads the pinned context, or the
  session context that embeds it
- **THEN** the answer carries no note, its text and its project's name
  included, and a local read in the project still returns it

#### Scenario: A remote pinned write is refused

- **GIVEN** a store-only machine, whether or not one of its partitions
  holds a pinned note, a clear or an unread row
- **WHEN** a caller below local reach writes, appends to or clears the
  pinned context, or applies a batch of operations to it
- **THEN** the call is refused before any operation reads a text, with the
  same answer each time, which says that the connection names no folder
  and how to pin the note on this machine, and the raw records of both
  partitions are unchanged

#### Scenario: A client over HTTP on this machine

- **GIVEN** a server started in the folder of a project that holds a note
- **WHEN** a client reads or writes the pinned context over HTTP
- **THEN** it gets no note and its write is refused, since the server's
  folder is not the client's

### Requirement: The receipt ledger follows the lane rule below local reach

Below local reach a `private` row of the receipt ledger SHALL NOT be read,
named or written over. A keyed call's receipt SHALL lie with its records;
a keyed call meeting a `private` receipt (its own too) or a `private`
ledger that may miss a row SHALL get the fixed answer.

#### Scenario: A remote checkpoint retry that meets a private receipt is refused

- **GIVEN** a session checkpoint whose idempotency receipt is held in
  `private`
- **WHEN** a caller below local reach retries a checkpoint with the same
  session id, with the same payload or another
- **THEN** the call is refused with the fixed answer, the answer carries
  no signal id, summary id, key or hash, and the raw records of both
  partitions are unchanged

#### Scenario: A remote checkpoint retry against its own private receipt is refused

- **GIVEN** a store-only machine holding `private`, and a session
  checkpoint a caller below local reach made whose signal carries a
  private region, so its signal and its receipt are held in `private`
- **WHEN** the same caller retries the checkpoint with the same session id
  and the same payload
- **THEN** the retry is refused with the fixed answer, the raw records of
  both partitions are unchanged by the retry, and the first call's signal
  is the only signal of that checkpoint

#### Scenario: A remote feedback retry that meets a private receipt is refused

- **GIVEN** a feedback call whose idempotency receipt is held in `private`
- **WHEN** a caller below local reach records feedback with the same
  idempotency key
- **THEN** the call is refused with the fixed answer, the answer carries
  no id, key or hash, and the raw records of both partitions are
  unchanged

#### Scenario: A keyed call while the private ledger cannot be read in full is refused

- **GIVEN** a store-only machine whose `private` ledger shard cannot be
  read
- **WHEN** a caller below local reach makes a checkpoint call, which
  carries an idempotency key
- **THEN** the call is refused with the fixed answer and nothing is
  written, and the same call at local reach answers as it does today

## REMOVED Requirements

### Requirement: A machine register and the receipt ledger follow the lane rule below local reach

**Reason**: The pinned register is one of a project now, and a caller below
local reach has none, so a remote write no longer lands in `shared`. The
rule of the receipt ledger is unchanged and stands by itself.

**Migration**: None. A shared note a remote caller wrote earlier is kept
and delivered to no session (`project-pinned-notes`).
