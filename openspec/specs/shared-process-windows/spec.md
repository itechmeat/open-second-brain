# shared-process-windows Specification

## Purpose

How the shared server process works on Windows: its pipe, who may reach it, and its lock.

## Requirements

### Requirement: Sessions on Windows can share one process
On Windows on x64 the forwarder SHALL join a stdio session to the shared process with the same words, the same recovery and the same fallback as on Linux and macOS.

#### Scenario: Two sessions
- **WHEN** the switch is on and two sessions start on Windows
- **THEN** one process serves both, and a session started by `scripts\o2b.cmd` or `scripts\o2b-mcp.cmd` holds no JavaScript runtime of its own (the launcher of a registry install keeps its own)

#### Scenario: The process is ended by force
- **WHEN** the shared process of an open session is ended by force
- **THEN** a call in flight is answered with one error and the next call is served by a new process

#### Scenario: The host closes the input
- **WHEN** a host closes the input of a session while a call runs
- **THEN** the answer of that call is still written, and then the forwarder exits

### Requirement: Only the user's own processes meet on the pipe
The address of the process SHALL lie in a folder of the user, the forwarder SHALL send a hello only to a pipe that the user, the administrators or the system own, and the process SHALL refuse every first line that does not carry the word stored with the address.

#### Scenario: A pipe of another user
- **WHEN** the address names a pipe that another user owns
- **THEN** the forwarder sends nothing to it, and the session runs a server of its own

#### Scenario: A program with raised rights
- **WHEN** a user of the administrators group starts a session with raised rights first
- **THEN** a later session without them runs a server of its own and does not wait

#### Scenario: A connection without the word
- **WHEN** a program that cannot read the user's folder connects to the pipe and sends a hello
- **THEN** it is refused and no session opens

### Requirement: The lock on Windows ends with its process
The single-instance lock on Windows SHALL be free as soon as its process is gone, in whatever way it ended, and a child of the process SHALL NOT keep it.

#### Scenario: The holder is ended by force
- **WHEN** the process that holds the lock is ended by force
- **THEN** the next start takes the lock

#### Scenario: Another program reads the file
- **WHEN** a virus scanner has the lock file open
- **THEN** a start still takes the lock
