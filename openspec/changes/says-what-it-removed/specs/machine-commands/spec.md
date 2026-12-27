# Spec Delta

## ADDED Requirements

### Requirement: The answer about a command says what the file holds

The call that sets a command on this machine SHALL say that it set one only where it wrote the line. Where another call wrote one first it SHALL fail, name that line and write nothing, and a call that cannot have the file to itself SHALL fail and write nothing.

#### Scenario: Two calls at once

- **WHEN** two calls set different commands at the same time
- **THEN** one line is written and its call succeeds
- **AND** the other call fails and names that line

#### Scenario: The same command stands there

- **WHEN** the configuration sets the typed command already
- **THEN** the call succeeds, says so, and writes nothing

## MODIFIED Requirements

### Requirement: Settings that cannot be read are said to be

`o2b doctor` SHALL say of settings it cannot read that they are unreadable, with the place and the reason, and never report them as naming no command. Both doctors SHALL read the configuration of this machine all the same. No doctor SHALL show the value of a block it cannot use; the kind of the value stands in its place.

#### Scenario: Settings that cannot be read

- **WHEN** `_brain.yaml` cannot be parsed, or writes the block `hygiene` as `{resolver_cmd: "x"}` in one line
- **THEN** `o2b doctor` says that the settings could not be read, does not say that no setting names a command, and shows nothing of the value

#### Scenario: The folder of the brain cannot be read

- **WHEN** the vault or its `Brain/` cannot be read, and the machine configuration names a resolver
- **THEN** `o2b doctor` says that the settings of the brain could not be read, and does not fail for them
- **AND** both doctors name the line of the machine configuration
