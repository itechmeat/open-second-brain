# Spec Delta

## ADDED Requirements

### Requirement: A given configuration decides the brain

An operation that is given a configuration path SHALL read and write only the brain that path names, for every step it takes, whatever the environment of the process or an outer scope names. This SHALL hold for the compiled digests and their cache, receipts of repeated requests, session summaries, the lineage ledger, session checkpoints and the repair of lane ids in the daily pass.

#### Scenario: A digest for another brain

- **WHEN** a program whose environment names brain B regenerates the digest with the configuration of brain A
- **THEN** the digest lies under A, and no file of B changes

#### Scenario: A checkpoint for another brain

- **WHEN** a checkpoint is saved with the configuration of A while the environment names B
- **THEN** its signals, summary, note and receipt are all in A and none of them is in B

#### Scenario: A repeated request

- **WHEN** the same checkpoint with the same key is saved again with the configuration of A
- **THEN** the receipt in A is found and nothing is written twice

### Requirement: Without a given configuration nothing changes

An operation that is given no configuration path SHALL use the scope of the running operation and, without one, the configuration of the process, as before. A scope opened for a given path SHALL end with the operation, also when it fails.

#### Scenario: A server that opened its scope

- **WHEN** a tool of a running server saves a checkpoint without naming a path
- **THEN** the records go into the brain of the server

#### Scenario: A failure inside

- **WHEN** an operation with a given path fails
- **THEN** the next operation of its caller uses the scope the caller had before
