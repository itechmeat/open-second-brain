# Spec Delta: host-connection

## Purpose

How a registered connection is tried, and what the result says.

## ADDED Requirements

### Requirement: The connection is tried as the host would try it

`o2b setup` for a host whose file it writes, `o2b install --target <host> --check` and `o2b doctor --readiness` SHALL start the command the host's file holds, with its arguments and environment and in the folder the entry names where the host has such a key, and run `initialize` and `tools/list` over that connection. The check SHALL end every process it started itself.

#### Scenario: A working registration

- **WHEN** the registered command answers with every expected tool
- **THEN** the check passes and names the number of tools

#### Scenario: The command does not answer

- **WHEN** the registered program is absent, ends early, or answers with something that is not the protocol
- **THEN** the check fails, setup exits with a failure, and the reason is one line without the values of the entry's environment, those an install writes excepted, and without a credential of its arguments or of the caller's environment

#### Scenario: The search path has no such program

- **WHEN** the entry names its program without a path and the search path of the caller has none of that name
- **THEN** setup and `--check` fail, and the readiness report says unknown, because the host may have another search path

#### Scenario: The command is silent

- **WHEN** the registered command starts and does not answer in time
- **THEN** setup and `--check` fail, the readiness report says unknown, and the process is ended

### Requirement: The file of the host decides what is tried

The file whose entries are tried SHALL be the one the host reads, found by the home folder and the environment; the path in the install record SHALL NOT decide it. Only the entries of Open Second Brain SHALL be started. An error that befalls the check of one entry SHALL be the result of that entry and of no other.

#### Scenario: The record names another file

- **GIVEN** an install record whose path is not the file of the host
- **WHEN** the connection is checked
- **THEN** the entry in the host's own file is tried, nothing of the recorded file is started, and without an entry in the host's own file the result is "not checked"

### Requirement: A check leaves the brain as it is

A server of this version that is started by the check SHALL answer and do nothing else: it SHALL start no upkeep, no migration, no dream, no repair and no shared process, and SHALL change no byte of the store or the vault.

#### Scenario: A brain with work waiting

- **GIVEN** a brain whose upkeep of the day has not run
- **WHEN** its registered server is checked
- **THEN** the check passes, no process is left, and the store and the vault keep their bytes

### Requirement: Missing tools are named

The check SHALL compare the names of the listed tools with the names this version lists for the same arguments and settings. It SHALL fail and name each missing tool, at most ten, with the number of the rest. A tool that a chosen tool profile withholds SHALL NOT count as missing.

#### Scenario: A tool is missing

- **WHEN** the server lists every expected tool but `brain_search`
- **THEN** the check fails and names `brain_search`

#### Scenario: A tool is missing and another one is new

- **WHEN** the server lists as many tools as expected, one of them under another name
- **THEN** the check fails and names the expected one

#### Scenario: The command is not ours

- **WHEN** the entry starts another program, or arguments this version refuses, and an expected tool is not listed
- **THEN** the check names the tool and says "not checked", because the names are those of a start without arguments

#### Scenario: A tool profile

- **WHEN** the registration names a tool profile and the server lists the tools of that profile
- **THEN** the check passes

### Requirement: What was not tried is not passed

A connection that could not be tried SHALL be reported as not checked, with the reason.

#### Scenario: The entry is an address

- **WHEN** the entry under one of our names is an address instead of a command
- **THEN** the check says "not checked" and why, and nothing is sent to the address

#### Scenario: The host completes the entry

- **WHEN** the entry holds a placeholder, or names a file of variables where the host has such a key
- **THEN** the check says "not checked" and which part the host completes, and fills in nothing

#### Scenario: The check itself cannot start it

- **WHEN** the program cannot be given these arguments, or the time was over before its start
- **THEN** the check says "not checked" and why

#### Scenario: The host has the entry switched off

- **WHEN** the host keeps the entry with its own switch set to off
- **THEN** the check says "not checked" and that the host has it switched off

#### Scenario: A host with its own plugin mechanism

- **WHEN** setup finishes for a host whose registration is in no file Open Second Brain writes
- **THEN** the result says that the connection was not checked

#### Scenario: Setup could try no connection

- **WHEN** setup finishes and every connection of the host is "not checked"
- **THEN** a server inside the process of setup is asked for its tools, and setup fails when it does not answer

#### Scenario: The check breaks off

- **WHEN** the check itself ends with an error in setup or `--check`
- **THEN** the connection of each host is told as failed with the reason, and what else was found out is still told
