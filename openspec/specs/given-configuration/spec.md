# given-configuration Specification

## Purpose

State that a configuration given to an operation decides the brain and the settings of every step of it, whatever the environment names.

## Requirements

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

### Requirement: Partitions, set-up and plans follow the given configuration

The pinned context, a schema change, the write protection of a host, the apply step of the daily pass and the capture of a session with its work id SHALL ask the brain of the configuration they are given which partitions it holds, whether it is set up and what it declares, and SHALL write there alone.

#### Scenario: Private words and the partitions of a brain

- **WHEN** the pinned context is written, or a schema change gives a reason, with the configuration of A, and only one of A and B holds the `private` partition
- **THEN** the partitions of A decide where the text lies, and no file of B changes

#### Scenario: A plan applied to another brain

- **WHEN** a plan that retires a rule is applied with the configuration of A, and B holds an active rule of the same name
- **THEN** the rule of A is retired and that of B stays active

### Requirement: The router and the command read one configuration

A command line on which another flag takes `--` or `--config` as its value, so that the value of `--config` read before the command is known differs from the one the command reads, SHALL be refused by name before anything is written.

#### Scenario: A flag that takes the separator as its value

- **WHEN** a decision is recorded with `--title -- --config` of A
- **THEN** the command is refused, the message names `--config`, and no file of A or B changes

### Requirement: A command given a configuration works under it

A command that takes `--config` SHALL run whole under the configuration file it names, whatever file the environment names. A command line that gives `--config` more than once SHALL follow the last one, and nothing after `--` SHALL count as a flag.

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

#### Scenario: A token for another brain

- **WHEN** a person mints an agent token with `--config` of A while the environment names the file of B
- **THEN** the token is listed for A, and no file of B changes

### Requirement: A printed command acts on the brain of the run

When a command is given a configuration file other than the one the environment names, a next step it prints or returns SHALL name that file, so that the step run as printed acts on the same brain. Where no form of the step can carry the file, or a sentence names a command without it, the run SHALL end with one line on standard error that says what to set. When the environment names the same file, and in an answer of the server, a next step SHALL be printed as before.

#### Scenario: The release of a parked index

- **WHEN** a person reads the search status with `--config` of A while the environment names the file of B, both indexes are parked, and the person runs the printed command
- **THEN** the parked index of A is set aside and that of B stays

#### Scenario: The status of one index

- **WHEN** a person reads the search status with `--config` of A while the environment names the file of B
- **THEN** no file of B is read or written to word the printed command

#### Scenario: A next step that takes no such flag

- **WHEN** the next step of a run given A is a command that takes no `--config`
- **THEN** it is printed behind `OPEN_SECOND_BRAIN_CONFIG` with the file of A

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
