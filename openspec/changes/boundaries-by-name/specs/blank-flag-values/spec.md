# Spec Delta: blank-flag-values

## Purpose

What a command does with a value flag whose value is empty: a boundary the user meant to name is never replaced by the default without a word.

## ADDED Requirements

### Requirement: A blank value is refused before anything is written

A flag that takes a value SHALL refuse an empty value and one of white space only. The command SHALL end with exit code 2, name the flag, and write nothing. The message SHALL NOT contain another value of the command line. A command that only the owner may run SHALL refuse an agent first, as before.

#### Scenario: An empty variable

- **WHEN** `o2b brain writes --since=` runs
- **THEN** it ends with exit code 2, the message names `--since`, and no list is printed

#### Scenario: The key of a server

- **WHEN** `o2b mcp --api-key ""` runs
- **THEN** it ends with exit code 2 and no server starts

#### Scenario: A repeated flag

- **WHEN** one of several values of a repeatable flag is blank
- **THEN** the command is refused as a whole

### Requirement: An absent flag keeps its default

A flag that is not given SHALL have the effect it had before. A blank environment variable SHALL count as not set, as before.

#### Scenario: No flag

- **WHEN** `o2b brain writes` runs without `--since`
- **THEN** the full list is printed

### Requirement: Blanks with a meaning stay

A flag whose blank value has a meaning SHALL keep it. These flags SHALL be marked where the command declares them, and a test SHALL hold the complete list.

#### Scenario: No scope

- **WHEN** `o2b search query <text> --agent-scope=` runs
- **THEN** nothing is filtered by agent

#### Scenario: Records without a device

- **WHEN** `o2b brain writes --device ""` runs
- **THEN** the records without a device are listed

#### Scenario: An entry of the board without a project

- **WHEN** `o2b brain board edit <id> --project ""` runs
- **THEN** the entry belongs to no project

#### Scenario: A marked flag that has no use here

- **WHEN** a marked flag of the board is given blank to an action that does not read it
- **THEN** the board refuses it as it refuses any flag the action does not read
