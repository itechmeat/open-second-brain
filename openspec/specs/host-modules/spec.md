# host-modules Specification

## Purpose

The host modules of Open Second Brain, which exist only on the user's machine: how they are declared, how other code reaches them, what they take from their callers, how much code their doors may add, and the promises they keep.

## Requirements

### Requirement: The host group is declared in place

The modules `core/runtime`, `core/project-history`, `core/install`, `core/pages`, `core/maintenance` and `core/serving` SHALL be declared with layer `host` and tier 1. No file SHALL move and no shim SHALL appear. No file of a declared host module SHALL import an inner file of another declared module.

#### Scenario: The gate accepts the declarations

- **WHEN** the boundaries gate checks the tree against its base
- **THEN** it reports no finding, and no host module has an `inner`, `later` or `shim` line

#### Scenario: A new import of an inner file

- **WHEN** a file outside a declared host module newly imports one of its files other than the door
- **THEN** the gate reports rule D1

#### Scenario: A temporary exception ends

- **WHEN** a host module is declared that another declared module lists by file
- **THEN** the same change replaces that entry by an import of the door

### Requirement: Each door is as light as its callers need

The runtime SHALL have a static door over the seven files its contract test names. The doors of install, maintenance and project history SHALL export types and one opener, which loads a group of operations when it is asked for. The pages door SHALL export the values a synchronous caller needs and an opener for the rest. The serving door SHALL keep its names and load no transport.

#### Scenario: The door of install is imported

- **WHEN** only the door is loaded
- **THEN** no adapter and no readiness check is loaded

#### Scenario: The door of pages is imported

- **WHEN** maintenance builds the page operations
- **THEN** no page server and no renderer is loaded

#### Scenario: One group is opened

- **WHEN** a caller opens one group in a fresh process
- **THEN** exactly the files the contract test lists for that group are loaded

#### Scenario: Another value is exported

- **WHEN** a door exports a name that its contract test does not list
- **THEN** the contract test fails

### Requirement: Host modules take foreign operations from the caller

The install settings, the claim of the view and the operations of the view writer role at the creation of a store, that of the dream at the creation of a store for a new brain, the configuration reader of an upgrade, the settings of the quote check and the paths of the token map SHALL be passed by the caller. An ownership statement SHALL open the secrets door only when a configured key refers to the store.

#### Scenario: No key in the store

- **WHEN** an ownership statement is made and no key refers to the store
- **THEN** no file of secret custody is loaded for it

#### Scenario: A locked store

- **WHEN** a key refers to a store that is locked
- **THEN** the statement says that the secret store is locked and that the presence check cannot confirm the key, and does not count the key as present

#### Scenario: Values keep their moment

- **WHEN** the install settings change on disk between two plans of one process
- **THEN** the second plan uses the new value

### Requirement: A missing operation is refused by name

An entry of a host module SHALL check every operation its run needs before its first effect, and raise an error that names the missing member. One needed only under a condition SHALL be checked where the condition holds, still before the first effect. A check after the last write reports it as a failed step. No catch before that write SHALL turn that error into another answer. A hook or worker that is best effort SHALL name the member on standard error and keep its exit code.

#### Scenario: Install without the settings reader

- **WHEN** an install that reads the committed settings runs without the reader
- **THEN** it is refused by name and no host file is written

#### Scenario: A creation without the claim of the view

- **WHEN** `brain init` creates a store without the claim of the view
- **THEN** it is refused by name and no store exists

#### Scenario: A creation without an operation of the view writer role

- **WHEN** a store is created without one of the operations of the view writer role
- **THEN** it is refused by a name that holds the member, and no store exists

#### Scenario: A creation without the claim of the dream

- **WHEN** a store is created for a new brain without the claim of the dream owner
- **THEN** it is refused by name and no store exists

#### Scenario: A refusal after the writes

- **WHEN** the store self-test at the end of `o2b setup --apply` misses an operation
- **THEN** the report of what was written is kept and holds a failed step that names the member

#### Scenario: An installation that asks for no setting

- **WHEN** `o2b aider` runs, which builds no settings from the vault
- **THEN** it works without the reader

#### Scenario: An unreadable token map

- **WHEN** the token map cannot be read while a server that requires tokens runs
- **THEN** a caller without the shared key is refused and the shared key still answers

#### Scenario: Bringing a vault current

- **WHEN** a step fails for another reason than a missing operation
- **THEN** the failure is in the returned list and nothing is thrown

### Requirement: No load point grows

No traced command, tool, hook or worker SHALL load more files than on the base of its pull request. A file added at a load point that is neither a door nor a kernel file SHALL be listed with that point in the accept file of the change, and the design SHALL give its reason. The limits of the load test SHALL equal the figures recorded for the head and SHALL NOT exceed those recorded for the base.

#### Scenario: The routes are traced

- **WHEN** each listed route runs in a fresh process
- **THEN** it loads at most as many files as on the base

#### Scenario: The sets are compared

- **WHEN** the load sets are compared with those saved from the base
- **THEN** every added file is a door, a kernel file or an entry of the accept file, and no entry is surplus

#### Scenario: Removing an installation

- **WHEN** an uninstall of one target runs
- **THEN** no file of the page server is loaded

### Requirement: OpenClaw reaches no further program start

The entry of OpenClaw SHALL reach exactly the files that import `node:child_process` on the base, and no door of install, runtime, maintenance, project history or serving. It SHALL import no foreign function interface. One file, the reader of a process's start time, MAY ask the runtime for that interface by name, and SHALL work without it, as under Node, which has none.

#### Scenario: A launcher check takes the runtime door

- **WHEN** a file that the entry reaches imports the runtime door
- **THEN** the reach test fails and names the file

### Requirement: The runtime starts programs safely

A program SHALL get its arguments unchanged and without a shell. Its deadline SHALL end everything it started. A program that cannot start SHALL be reported as not started. Inside a connection the working folder and environment SHALL be those of that connection. A limit that a host does not publish SHALL be unknown, not unlimited.

#### Scenario: An argument with shell characters

- **WHEN** an argument holds a quote and a dollar sign
- **THEN** the program receives exactly that text

#### Scenario: A deadline

- **WHEN** a program that started another one exceeds its deadline
- **THEN** both have ended

#### Scenario: Two connections

- **WHEN** two connections with different folders ask for the working folder
- **THEN** each gets its own

### Requirement: Maintenance never harms the vault it repairs

Bringing a vault current SHALL not wait for its steps when asked to run in the background. A repeated failure SHALL double the cooldown, and an explicit upgrade SHALL clear it. An upgrade SHALL keep the values, order and comments of the user, and write nothing over a malformed file, into a frozen vault or while a migration holds the gate.

#### Scenario: A frozen vault

- **WHEN** an explicit upgrade is applied to a frozen vault
- **THEN** it is refused, no file changes and no snapshot is taken

#### Scenario: A refresh without an operation

- **WHEN** a server or a hook refreshes a vault in the background and an operation of the refresh is missing
- **THEN** the server answers, the hook goes on, and standard error names the operation

#### Scenario: Two starts at once

- **WHEN** two processes ask for the automatic upgrade of one vault
- **THEN** at most one upgrade worker runs

#### Scenario: Another vault

- **WHEN** a failure is recorded for one vault
- **THEN** the cooldown of another vault does not change

### Requirement: Project history only reads the repository

Reading a repository SHALL change nothing in it. A commit id that is not a full one SHALL be refused before git starts. A missing history and an empty one SHALL differ. A record SHALL be stored once. Text of the operator in an architecture note SHALL survive a new run. A frozen vault SHALL receive nothing.

#### Scenario: The repository is compared

- **WHEN** history, architecture and note history have been read
- **THEN** every file of the repository is the same, those of git included

#### Scenario: A frozen vault

- **WHEN** a history is read into a frozen vault, on a machine with files or with the store as the source
- **THEN** it is refused and no record is added

#### Scenario: The same commits again

- **WHEN** the same history is read twice
- **THEN** the second read stores nothing

### Requirement: Install changes only what is its own

A second apply SHALL leave every file of the host as it was; the record of installs in the vault MAY take the time of that apply. Entries and text of the user SHALL be kept, and a malformed JSON configuration SHALL be refused untouched. A TOML or YAML configuration SHALL NOT be judged: its text SHALL be kept and an uninstall SHALL give the file back. A check SHALL write nothing. A frozen vault SHALL stop an install before its first host write. A plan SHALL show no secret of another server.

#### Scenario: Install twice

- **WHEN** each adapter is applied twice
- **THEN** the second apply leaves every file of the host as it was, and in the vault nothing changes but the time in the record of installs

#### Scenario: A malformed configuration

- **WHEN** the JSON configuration of a host cannot be parsed
- **THEN** the install is refused and the file is the same

#### Scenario: A configuration only the host can judge

- **WHEN** the configuration of grok or aider does not parse, and Open Second Brain is installed and removed
- **THEN** the install keeps the text of the user before its own part, and the removal gives the file back

#### Scenario: A held migration

- **WHEN** `brain init` runs on a vault whose migration gate is held
- **THEN** it is refused and no file is written

#### Scenario: A secret of another server

- **WHEN** a plan shows a configuration that holds a token of another server
- **THEN** the token is not in the output

### Requirement: Pages stay private to the machine

A page file SHALL be readable by its owner only. Without the private partition, or below local reach, nothing SHALL be read or written. One process at a time SHALL publish a page. With an access token set, the page server SHALL answer no request but `/health` without it; by default no token is set.

#### Scenario: A remote caller

- **WHEN** a page is asked for below local reach
- **THEN** no record is read and no file is written

#### Scenario: A request without the token

- **WHEN** an access token is set and a request to the pulse page has none
- **THEN** it is refused and no item is in the answer

### Requirement: Serving fails closed

A transport SHALL refuse to start without its operations. An unknown tool profile SHALL be refused at the start. A server bound to a loopback address SHALL refuse a foreign `Host` header, and a server SHALL not listen beyond loopback without a credential.

#### Scenario: An open bind

- **WHEN** a server is asked to listen beyond loopback and no credential exists
- **THEN** it does not listen

#### Scenario: A foreign host

- **WHEN** a request to a server on a loopback address names a host the server does not serve
- **THEN** it is refused before a tool runs
