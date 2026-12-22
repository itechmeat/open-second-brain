# Spec Delta

## ADDED Requirements

### Requirement: A given configuration decides the brain

An operation that is given a configuration path SHALL take its settings from that file for every step, and not from the file the environment or an outer scope names. This SHALL hold for the compiled digests, their cache and their readers, receipts of repeated requests, session summaries, the lineage ledger, session checkpoints with their board step, and the repairs of lane ids and of drifted rules.

#### Scenario: A digest for another brain

- **WHEN** a program whose environment names the configuration file of brain B regenerates the digest with the configuration of brain A
- **THEN** the digest lies under A, and no file of B changes

#### Scenario: A checkpoint for another brain

- **WHEN** a checkpoint is saved with the configuration of A while the environment names the file of B
- **THEN** its signals, summary, note and receipt are all in A and none of them is in B

#### Scenario: A repeated request

- **WHEN** the same checkpoint with the same key is saved again with the configuration of A
- **THEN** the receipt in A is found and nothing is written twice

#### Scenario: A reader of the digest

- **WHEN** the doctor or the quote check of an answer reads the digest of A while the environment names the file of B
- **THEN** it reads the digest that was written with the configuration of A

#### Scenario: The board step of a checkpoint

- **WHEN** a checkpoint given A calls the board step of its caller
- **THEN** the step runs under the configuration of A, unless it opens a scope of its own

#### Scenario: A keyed rule and a batch of notes

- **WHEN** a rule with a key, or a batch of notes with a request id, is written twice with the configuration of A while the environment names the file of B
- **THEN** the receipt lies in A, and the second call finds it there

### Requirement: A command given a configuration works under it

The commands `brain`, `search`, `status`, `doctor`, `onboarding` and `decision-model` SHALL run whole under the configuration file `--config` names, whatever file the environment names. A command line that gives `--config` more than once SHALL follow the last one, and nothing after `--` SHALL count as a flag.

`topic` is a known limit: it SHALL write into the brain of the given file and SHALL record the agent name of the configuration the environment names, as before.

#### Scenario: A decision for another brain

- **WHEN** a person records a decision with `--config` of A while the environment names the file of B
- **THEN** the decision and its log line are in A, and no file of B changes

#### Scenario: The claims of another brain

- **WHEN** a person lists the claims with `--config` of A while the environment names the file of B
- **THEN** the answer holds the rules of A and none of B

#### Scenario: A topic for another brain

- **WHEN** a person creates a topic with `--config` of A, and A and B name different agents
- **THEN** the topic lies in A and carries the agent name of B, which the environment names

### Requirement: Direct settings of the environment keep their rank

A given configuration path SHALL NOT outrank a setting that names a store or a vault directly. `OPEN_SECOND_BRAIN_STORE_ROOT` SHALL win over the store root of the given file, and `VAULT_DIR` and a project pointer SHALL win over its vault, as they do without this change.

#### Scenario: A store root in the environment

- **WHEN** an operation is given the configuration of A while the environment names a store root
- **THEN** the operation uses that store root

#### Scenario: A vault variable or a project pointer

- **WHEN** the vault is resolved from the configuration of A while `VAULT_DIR` or a project pointer names another vault
- **THEN** the other vault is used

### Requirement: Without a given configuration nothing changes

An operation that is given no configuration path SHALL use the scope of the running operation and, without one, the configuration of the process, as before. A scope opened for a given path SHALL end with the operation, also when it fails.

#### Scenario: A server that opened its scope

- **WHEN** a tool of a running server saves a checkpoint without naming a path
- **THEN** the records go into the brain of the server

#### Scenario: A failure inside

- **WHEN** an operation with a given path fails
- **THEN** the next operation of its caller uses the scope the caller had before
