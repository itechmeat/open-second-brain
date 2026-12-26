# Spec Delta: read-only-seat

## Purpose

What a tool server started to read only offers and refuses, and how a host is set up with one.

## ADDED Requirements

### Requirement: A server started to read only writes nothing

`o2b mcp --read-only`, or a server started with `OPEN_SECOND_BRAIN_MCP_READ_ONLY=1`, SHALL refuse every call that may write, as for a token that only reads. From its start to its end it SHALL change no byte of the brain, the vault and the configuration, except what a reading call of such a token writes too: a parked result, a cache and the count of a paid model call.

#### Scenario: A note

- **WHEN** a client of such a server creates a note
- **THEN** the call is refused with `server_read_only` and nothing is written

#### Scenario: A search

- **WHEN** the client searches
- **THEN** it gets the answer, and no use of a result is recorded

#### Scenario: The refresh after the start

- **WHEN** such a server runs for longer than the delay of the refresh, lists its tools and reaches the end of its input
- **THEN** nothing was refreshed and no old parked result was removed

#### Scenario: Flag and variable

- **WHEN** only one of the two is given
- **THEN** the server reads only

#### Scenario: The shell form

- **WHEN** `o2b tool-call brain_create_note` runs with the variable set
- **THEN** it is refused in the same way

#### Scenario: A writer that may not write

- **WHEN** `--read-only` and `--writer-only` are given together
- **THEN** the command ends with exit code 2

#### Scenario: A writer under the variable

- **WHEN** a server started with `--writer-only` has the variable in its environment
- **THEN** it answers its reading forms and refuses the others

### Requirement: It lists what it can do

Such a server SHALL list the tools that have at least one reading form and no other. A call of another tool SHALL be refused with `server_read_only`, in words that speak of the server. Neither the flag nor the variable SHALL undo the other. Its instructions SHALL begin with the sentence that it reads only, and so SHALL those for a token that only reads. Every other caller SHALL get the instructions of before. A reading call SHALL answer as on another server.

#### Scenario: The list

- **WHEN** the client asks for the tools
- **THEN** `brain_search` is listed and `brain_create_note` is not

### Requirement: A shared process keeps the two apart

A program that only reads and one that writes SHALL be able to use one shared process, each with its own rights.

#### Scenario: Two programs

- **WHEN** both are connected and both create a note
- **THEN** the first is refused and the second writes

### Requirement: An install can be read-only

`o2b install --target <program> --read-only --apply` SHALL write one entry, which starts the server to read only, and SHALL take away the writer entry it wrote before. The plan SHALL show this without `--apply`. A program without a server entry SHALL refuse the flag by name.

#### Scenario: A new seat

- **WHEN** a program is installed with `--read-only`
- **THEN** its configuration holds one entry of Open Second Brain, and the check says `ok`

#### Scenario: From writing to reading

- **WHEN** a program with both entries is installed with `--read-only`
- **THEN** the writer entry is gone and the other entry reads only

#### Scenario: Later runs without the flag

- **WHEN** `o2b update`, `o2b install --check` or `o2b install --target <program> --apply` runs later
- **THEN** the seat stays read-only and is reported as right

#### Scenario: Another brain

- **WHEN** a program whose file holds a read-only entry is installed for another brain without the flag
- **THEN** its entry stays read-only

#### Scenario: A damaged record

- **WHEN** the install record cannot be read and an install, a check, an update, a setup or a plan that names no seat runs
- **THEN** it ends with an error that names the record, and nothing is written
- **AND** `o2b doctor --readiness` reports the hosts as not measured and nothing as failed for it

#### Scenario: Other entries

- **WHEN** the configuration holds entries of other programs
- **THEN** they stay byte for byte

#### Scenario: A program without a server entry

- **WHEN** `o2b install --target aider --read-only` runs
- **THEN** it is refused, the program and the flag are named, and nothing is written

### Requirement: Without the flag nothing changes

An install without the flag on a program that is not read-only SHALL write the entries it wrote before.

#### Scenario: A present install

- **WHEN** a program installed by the version before is updated
- **THEN** its two entries stay the same
