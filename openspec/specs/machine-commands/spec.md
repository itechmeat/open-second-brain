# machine-commands Specification

## Purpose

Open Second Brain runs a command that a setting names only where the configuration or the environment of this machine names it. This specification says what the settings of a brain cannot do, how the owner sets a command on a machine, and what both doctors say of the lines that name one.

## Requirements

### Requirement: A command is named by this machine alone

A setting that names a program or a command line Open Second Brain runs SHALL count only from the configuration file of this machine or from its environment. In the settings of a brain, in `_brain.yaml` or in a record of the store, a single field or a whole block, it SHALL have no effect.

#### Scenario: A brain names a resolver

- **WHEN** a scan of a brain with a contested fact runs, `_brain.yaml` of that brain sets `hygiene.resolver_cmd`, and this machine sets none
- **THEN** the command is not started and the finding stays for review

#### Scenario: A record of the whole block

- **WHEN** a shared record of the store sets the block `hygiene` with a `resolver_cmd` in it
- **THEN** the other fields of the block apply and the command is not started

#### Scenario: This machine names its own

- **WHEN** this machine's configuration sets `brain_hygiene_resolver_cmd`
- **THEN** that command runs, on a machine with files and on a switched one, also where the brain names another

### Requirement: A command that was not taken is said once

Where a command would have run and only the brain names one, the run SHALL say once that it did not, with the name of the setting and the way to set it on this machine. It SHALL show neither the command nor a path. A run in which no command would have started SHALL say nothing.

#### Scenario: A scan at the command line

- **WHEN** `o2b brain hygiene scan` meets contested facts and only the brain names a resolver
- **THEN** standard error holds one sentence that names `hygiene.resolver_cmd` and `o2b brain settings set`

#### Scenario: A tool call

- **WHEN** `brain_hygiene` meets the same
- **THEN** its answer holds the sentence as `resolver_notice`

#### Scenario: Nothing to resolve

- **WHEN** the scan finds no contested fact
- **THEN** nothing is said about the command

### Requirement: Nothing copies a command to this machine

No start of a session, migration, install, update or settings tool SHALL write a command from the settings of a brain into the configuration of the machine. A migration that meets one SHALL name the setting in its report.

#### Scenario: A migration

- **WHEN** a vault whose `_brain.yaml` sets `hygiene.resolver_cmd` and `snapshots.retention_count` is migrated
- **THEN** the configuration gets the line of the second and not of the first, and the report names the first with the command that sets it

### Requirement: The owner sets the command on this machine

`o2b brain settings set` of such a setting SHALL write the command the owner typed into the configuration of this machine. It SHALL be refused where nothing shows that the owner makes the call. It SHALL change no line that is there already. `brain_settings` SHALL refuse the setting. Every text that shows the call SHALL show the command in quotes. A write of another key into that configuration SHALL keep the value of each `brain_*` line as it is written.

#### Scenario: The owner sets it

- **WHEN** the owner runs `o2b brain settings set hygiene.resolver_cmd "<command>"`
- **THEN** the configuration holds the line, the next scan runs the command, and no file of the brain changes

#### Scenario: The configuration holds another one

- **WHEN** the configuration sets another command already
- **THEN** the call fails, names the line, and writes nothing

#### Scenario: The quotes are left out

- **WHEN** the owner types a command of several words without quotes
- **THEN** the call fails with the quoted form and writes nothing

#### Scenario: Another key is written

- **WHEN** the configuration holds `brain_hygiene_resolver_cmd: C:\tools\resolve.exe` and another key is set
- **THEN** that line stands there unchanged

### Requirement: The doctors name what is left

`o2b brain doctor` and `o2b doctor` SHALL name each such line in the settings of the brain and in the configuration of the machine, with the place it stands at and without the text of the command. Of a line in the configuration they SHALL say that an earlier version may have copied it, and give no verdict. Where one setting stands on several lines, only the last SHALL be named as one that runs.

#### Scenario: Both lines

- **WHEN** `_brain.yaml` and the machine configuration both name a resolver
- **THEN** both doctors name both places, `o2b doctor` does not fail for them, and `o2b brain doctor` warns of the first alone

#### Scenario: Two lines of one setting

- **WHEN** the machine configuration sets `brain_hygiene_resolver_cmd` twice
- **THEN** the first line is named as one without effect and the second as the one that runs

### Requirement: Settings that cannot be read are said to be

`o2b doctor` SHALL say of settings it cannot read that they are unreadable, with the place and the reason, and never report them as naming no command. No doctor SHALL show the value of a block it cannot use; the kind of the value stands in its place.

#### Scenario: Settings that cannot be read

- **WHEN** `_brain.yaml` cannot be parsed, or writes the block `hygiene` as `{resolver_cmd: "x"}` in one line
- **THEN** `o2b doctor` says that the settings could not be read, does not say that no setting names a command, and shows nothing of the value

### Requirement: A new setting cannot go around the rule

The start of a shell for a configured command SHALL take only a value made from this machine's configuration or environment, held by the type check. The test suite SHALL fail for a source file that newly starts a process and is not listed with the origin of its program, however it takes the operation that starts it, for one that newly hands a program to such an operation, and for a brain setting that is not listed with the kind of its value or whose kind is a command without the home of one.

#### Scenario: A plain text

- **WHEN** code hands a plain text to the start of a shell
- **THEN** the type check fails
